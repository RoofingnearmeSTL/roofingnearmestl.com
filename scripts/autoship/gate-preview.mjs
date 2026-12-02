#!/usr/bin/env node
// autoship/preview: smoke + Lighthouse on the Vercel preview, compared with the live site. Reads public pages only; it never
// submits a lead or calls /api/*. Usage: node gate-preview.mjs --url <preview> [--live <https://www...>] [--lighthouse 1]
// The preview may sit behind Vercel deployment protection: set VERCEL_AUTOMATION_BYPASS_SECRET (sent as a header).
import { execFileSync } from 'node:child_process'
import { LIGHTHOUSE_PATHS, SITE_URL } from './config.mjs'
import { smokeSite } from './lib/smoke-checks.mjs'
import { browserSmoke } from './smoke-browser.mjs'
import { compareLighthouse, scoresFromLhr } from './lib/lighthouse.mjs'
import { parseArgs } from './lib/cli.mjs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function lighthouseScores(url, { run = defaultLighthouse } = {}) {
  return scoresFromLhr(run(url))
}
function defaultLighthouse(url) {
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
  const extra = bypass && !url.startsWith(SITE_URL) ? [`--extra-headers=${JSON.stringify({ 'x-vercel-protection-bypass': bypass })}`] : []
  const out = execFileSync('npx', ['--yes', 'lighthouse@12.8.2', url, '--output=json', '--quiet', '--only-categories=performance,accessibility,best-practices,seo', '--chrome-flags=--headless=new --no-sandbox', ...extra], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 240000 })
  return JSON.parse(out)
}

export async function checkPreview({ preview, live = SITE_URL, withLighthouse = false, withBrowser = false, fetchImpl = fetch, headers = {}, lighthouse = lighthouseScores, browser = browserSmoke }) {
  const errors = []
  const warnings = []
  const smoke = await smokeSite(preview, { fetchImpl, headers })
  errors.push(...smoke.errors)
  if (withBrowser) {
    try {
      const b = await browser(preview, { headers })
      errors.push(...b.errors)
    } catch (e) {
      warnings.push(`browser smoke could not run (${String(e?.message ?? e).slice(0, 60)})`)
    }
  }
  let lh = null
  if (withLighthouse) {
    lh = []
    for (const p of LIGHTHOUSE_PATHS) {
      try {
        const cmp = compareLighthouse(lighthouse(new URL(p, live).toString()), lighthouse(new URL(p, preview).toString()))
        lh.push({ path: p, ...cmp })
        errors.push(...cmp.errors.map((e) => `${p}: lighthouse ${e}`))
      } catch (e) {
        warnings.push(`${p}: lighthouse could not run (${String(e?.message ?? e).slice(0, 60)})`)
      }
    }
  }
  return { gate: 'autoship/preview', ok: errors.length === 0, errors, warnings, smoke: smoke.results, lighthouse: lh }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2))
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
  checkPreview({
    preview: String(args.url),
    live: String(args.live ?? SITE_URL),
    withLighthouse: !!args.lighthouse,
    withBrowser: !!args.browser,
    headers: bypass ? { 'x-vercel-protection-bypass': bypass } : {},
  })
    .then((r) => { console.log(JSON.stringify(r, null, 2)); process.exit(r.ok ? 0 : 1) })
    .catch((e) => { console.error(JSON.stringify({ ok: false, crashed: true, error: String(e?.message ?? e).slice(0, 200) })); process.exit(2) })
}
