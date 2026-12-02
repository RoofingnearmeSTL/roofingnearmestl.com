#!/usr/bin/env node
// Facts sync (trusted job): read site_facts, rewrite the SITE_FACTS block in src/lib/facts.ts. Prints changed=true/false.
// The workflow then opens a PR on autoship/facts-<date> (label autoship-facts) that the "facts" gate profile checks.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FACTS_FILE } from './config.mjs'
import { rewriteFactsFile } from './lib/facts-block.mjs'
import { dbClient, stores } from './lib/db.mjs'
import { loadTs } from './lib/ts.mjs'
import { setOutput } from './lib/output.mjs'

export function syncFacts({ root, values }) {
  const file = path.join(root, FACTS_FILE)
  const source = fs.readFileSync(file, 'utf8')
  const { FACT_KEYS } = loadTs(FACTS_FILE, { root })
  const res = rewriteFactsFile(source, values, FACT_KEYS)
  if (res.changed) fs.writeFileSync(file, res.text)
  return res
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const client = dbClient()
  if (!client) { setOutput('changed', 'false'); console.log('facts sync skipped: AUTOSHIP_SUPABASE_* not set'); process.exit(0) }
  stores().facts.setFactValues(client)
    .then((values) => {
      const r = syncFacts({ root: process.cwd(), values })
      setOutput('changed', r.changed ? 'true' : 'false')
      console.log(r.changed ? 'facts.ts updated' : 'facts.ts already up to date')
    })
    .catch((e) => { setOutput('changed', 'false'); console.error(`facts sync failed: ${String(e?.message ?? e).replace(/[^\w :().-]/g, '').slice(0, 80)}`); process.exit(1) })
}
