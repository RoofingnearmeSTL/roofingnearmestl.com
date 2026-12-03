#!/usr/bin/env node
// Facts sync (trusted job): read site_facts, rewrite the SITE_FACTS block in src/lib/facts.ts. Prints changed=true/false.
// The workflow then opens a PR on autoship/facts-<run id> (label autoship-facts) that the "facts" gate profile checks.
// Each fact is checked on its own with the same rules as that gate (lintFact + emails/secrets): one answer the site cannot
// show is left out (written as null) and gets a note in the cockpit, so it never blocks the other answers.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FACTS_FILE } from './config.mjs'
import { normalizeFacts, rewriteFactsFile } from './lib/facts-block.mjs'
import { checkFactValue } from './gate-content.mjs'
import { dbClient, stores } from './lib/db.mjs'
import { loadTs } from './lib/ts.mjs'
import { setOutput } from './lib/output.mjs'

export function syncFacts({ root, values, lintFact }) {
  const file = path.join(root, FACTS_FILE)
  const source = fs.readFileSync(file, 'utf8')
  const { FACT_KEYS } = loadTs(FACTS_FILE, { root })
  const rejected = {}
  const kept = { ...(values ?? {}) }
  if (typeof lintFact === 'function') {
    const normalized = normalizeFacts(values, FACT_KEYS)
    for (const k of FACT_KEYS) {
      if (normalized[k] === null || normalized[k] === undefined) continue
      const errs = checkFactValue(k, normalized[k], lintFact)
      if (errs.length) { rejected[k] = errs; kept[k] = null }
    }
  }
  const res = rewriteFactsFile(source, kept, FACT_KEYS)
  if (res.changed) fs.writeFileSync(file, res.text)
  return { ...res, rejected }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const client = dbClient()
  if (!client) { setOutput('changed', 'false'); console.log('facts sync skipped: AUTOSHIP_SUPABASE_* not set'); process.exit(0) }
  const s = stores()
  const { lintFact } = loadTs('src/lib/content-lint.ts', { root: process.cwd() })
  s.facts.setFactValues(client)
    .then(async (values) => {
      const r = syncFacts({ root: process.cwd(), values, lintFact })
      for (const [k, errs] of Object.entries(r.rejected)) {
        const why = errs.map((e) => e.replace(/^[a-z0-9_]+: /, '')).join('; ').slice(0, 300)
        await s.facts.noteFact(client, k, `Not on the website yet: ${why}. Reword the answer in the cockpit.`).catch(() => undefined)
      }
      setOutput('changed', r.changed ? 'true' : 'false')
      setOutput('rejected', Object.keys(r.rejected).join(','))
      console.log(r.changed ? 'facts.ts updated' : 'facts.ts already up to date')
      if (Object.keys(r.rejected).length) console.log(`left out (content rules): ${Object.keys(r.rejected).join(', ')}`)
    })
    .catch((e) => { setOutput('changed', 'false'); console.error(`facts sync failed: ${String(e?.message ?? e).replace(/[^\w :().-]/g, '').slice(0, 80)}`); process.exit(1) })
}
