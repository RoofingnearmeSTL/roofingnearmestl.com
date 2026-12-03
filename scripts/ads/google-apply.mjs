#!/usr/bin/env node
// GP-05 (Growth Plan v4 section 3) for Google Ads: phrase + exact negatives on the Search and PMax campaigns, four new Search
// keywords (phrase + exact), Search location option = Presence, read-only PMax Illinois check, and (opt-in) remarketing lists.
//
//   node scripts/ads/google-apply.mjs                      dry-run (default). Without keys: prints the offline plan.
//                                                          With keys: reads the account and shows what would change.
//   node scripts/ads/google-apply.mjs --validate           with keys: asks Google to validate the changes (nothing applied)
//   node scripts/ads/google-apply.mjs --apply              writes, but ONLY when ADS_AUTOMATION=on and every Google Ads key is set
//   --steps negatives,keywords,presence,pmax_il_check,remarketing   restrict the steps (remarketing is opt-in: not in the default)
//   --json                                                  machine-readable output
//
// Keys come from the environment only (never a file in the repo): GOOGLE_ADS_DEVELOPER_TOKEN, GOOGLE_ADS_CLIENT_ID,
// GOOGLE_ADS_CLIENT_SECRET, GOOGLE_ADS_REFRESH_TOKEN, GOOGLE_ADS_CUSTOMER_ID (+ GOOGLE_ADS_LOGIN_CUSTOMER_ID).
// Safe to re-run: existing negatives/keywords/lists are detected and skipped.
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const realRequire = createRequire(import.meta.url)
const cache = new Map()

function resolveFile(base) {
  for (const ext of ['', '.ts', '/index.ts']) {
    const p = base + ext
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p
  }
  return null
}

// Loads the shared TypeScript logic (src/lib/connectors/google/*) so the script and the app can never drift apart.
function load(abs) {
  if (cache.has(abs)) return cache.get(abs).exports
  const code = ts.transpileModule(fs.readFileSync(abs, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const mod = { exports: {} }
  cache.set(abs, mod)
  const fn = vm.runInThisContext('(function (exports, require, module) {' + code + '\n})', { filename: abs })
  fn(mod.exports, (name) => {
    if (name.startsWith('.')) {
      const f = resolveFile(path.resolve(path.dirname(abs), name))
      if (!f) throw new Error('Cannot resolve ' + name)
      return load(f)
    }
    return realRequire(name)
  }, mod)
  return mod.exports
}

const args = process.argv.slice(2)
const flag = (n) => args.includes(n)
const value = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined }

const { runGoogleApply, ALL_STEPS } = load(path.join(root, 'src/lib/connectors/google/ads-apply.ts'))
const stepsArg = value('--steps')
const defaultSteps = ALL_STEPS.filter((s) => s !== 'remarketing')
const steps = stepsArg ? stepsArg.split(',').map((s) => s.trim()).filter(Boolean) : defaultSteps
const bad = steps.filter((s) => !ALL_STEPS.includes(s))
if (bad.length) { console.error('Unknown step(s): ' + bad.join(', ')); process.exit(2) }

try {
  const report = await runGoogleApply({ env: process.env, apply: flag('--apply'), validateOnly: flag('--validate'), steps })
  if (flag('--json')) console.log(JSON.stringify(report, null, 2))
  else {
    console.log('Mode: ' + report.mode.replace(/_/g, ' '))
    for (const s of report.steps) console.log(`- [${s.status}] ${s.step}: ${s.action} (${s.target})${s.count ? ' x' + s.count : ''}${s.detail ? ' - ' + s.detail : ''}`)
    for (const w of report.warnings) console.log('! ' + w)
  }
  process.exit(report.steps.some((s) => s.status === 'error') ? 1 : 0)
} catch {
  console.error('google-apply failed (details withheld: they can contain account information)')
  process.exit(1)
}
