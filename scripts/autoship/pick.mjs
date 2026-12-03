#!/usr/bin/env node
// Autoship step 1 (trusted job; holds the Supabase key): decide whether to start and which queue item to build.
// Outputs: go, reason, mode, item_id, run_id. Writes autoship-item.json (the fields the builder is allowed to see).
// Env: AUTOSHIP (off|shadow|on), AUTOSHIP_SUPABASE_URL, AUTOSHIP_SUPABASE_SERVICE_KEY, GITHUB_TOKEN, GITHUB_REPOSITORY,
//      FORCE_ITEM (optional queue id from "Run now").
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_MODE, FACTS_LABEL, MODES, PR_LABEL, REVERT_LABEL } from './config.mjs'
import { countsTowardDailyLimit, decide, selectItem } from './lib/pick.mjs'
import { dbClient, stores } from './lib/db.mjs'
import { loadTs } from './lib/ts.mjs'
import { setOutput, summary } from './lib/output.mjs'

export const modeOf = (v) => (MODES.includes(String(v ?? '').toLowerCase()) ? String(v).toLowerCase() : DEFAULT_MODE)

export async function openBotPrs(env, fetchImpl = fetch) {
  const repo = env.GITHUB_REPOSITORY
  if (!repo || !env.GITHUB_TOKEN) throw new Error('github_not_configured')
  const res = await fetchImpl(`https://api.github.com/repos/${repo}/pulls?state=open&per_page=100`, { headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' } })
  if (!res.ok) throw new Error(`github_${res.status}`)
  const prs = await res.json()
  // facts and revert PRs do not count: one content PR at a time, but a revert must never be blocked by a content PR
  return prs.filter((p) => (p.labels ?? []).some((l) => l.name === PR_LABEL) && !(p.labels ?? []).some((l) => l.name === FACTS_LABEL || l.name === REVERT_LABEL)).length
}

// What the builder may know about an item: no evidence/links/source (they can quote scraped pages); detail is capped and
// fenced as untrusted text in the prompt.
export function publicItem(row, factValues = {}) {
  const facts = {}
  for (const k of row.facts_needed ?? []) facts[k] = factValues[k] ?? null
  return {
    id: row.id, title: String(row.title ?? '').slice(0, 200), area: row.area, lane: row.lane, priority: row.priority,
    detail: String(row.detail ?? '').replace(/https?:\/\/\S+/g, '[link]').slice(0, 800),
    target_files: (row.target_files ?? []).slice(0, 20), verify: String(row.verify ?? '').slice(0, 400), facts_needed: row.facts_needed ?? [], facts,
  }
}

export async function main(env = process.env) {
  const mode = modeOf(env.AUTOSHIP)
  setOutput('mode', mode)
  if (mode === 'off') { setOutput('go', 'false'); setOutput('reason', 'autoship_off'); return }
  const client = dbClient(env)
  if (!client) { setOutput('go', 'false'); setOutput('reason', 'supabase_not_configured'); return }
  const s = stores()
  const now = new Date()
  const force = env.FORCE_ITEM && /^[A-Z0-9-]{2,12}$/.test(env.FORCE_ITEM) ? env.FORCE_ITEM : null

  const since24 = new Date(now.getTime() - 24 * 3600 * 1000).toISOString()
  const sinceWin = new Date(now.getTime() - 7 * 24 * 3600 * 1000).toISOString()
  const [runsDay, rollbacks, prs] = await Promise.all([
    s.autoship.listAutoshipRuns(client, { since: since24, limit: 200 }),
    s.autoship.rollbackCount(client, sinceWin),
    openBotPrs(env),
  ])
  const d = decide({ mode, now, openBotPrs: prs, runsLast24h: runsDay.filter(countsTowardDailyLimit).length, rollbacksInWindow: rollbacks, force: !!force })
  if (!d.go) { setOutput('go', 'false'); setOutput('reason', d.reason); summary(`Autoship did not start: ${d.reason}`); return }

  const [rows, factValues, runs] = await Promise.all([
    s.queue.listQueue(client, { status: ['queued', 'needs_fact', 'needs_decision'], limit: 1000 }),
    s.facts.setFactValues(client),
    s.autoship.listAutoshipRuns(client, { limit: 500 }),
  ])
  const repoFacts = loadTs('src/lib/facts.ts', { root: process.cwd() })
  const { item, skipped } = selectItem(rows, {
    factSet: (k) => s.facts.isFactSet(factValues[k]),
    inRepo: (k) => repoFacts.hasFact(k),
    runs, mode, now, forceId: force,
  })
  if (!item) { setOutput('go', 'false'); setOutput('reason', 'nothing_ready'); summary(`Nothing ready to build. Skipped: ${skipped.slice(0, 20).map((x) => `${x.id} (${x.why})`).join(', ')}`); return }

  const run = await s.autoship.createAutoshipRun(client, { queue_id: item.id, branch: `autoship/item-${item.id.toLowerCase()}`, state: mode === 'shadow' ? 'shadow' : 'planned', detail: `picked by autoship (${mode})` })
  if (mode === 'on') await s.queue.setQueueRuntime(client, item.id, { runtime_status: 'building' })
  fs.writeFileSync(path.join(process.cwd(), 'autoship-item.json'), JSON.stringify(publicItem(item, factValues), null, 2))
  setOutput('go', 'true')
  setOutput('reason', 'ok')
  setOutput('item_id', item.id)
  setOutput('run_id', run.id ?? '')
  summary(`Autoship picked ${item.id}: ${String(item.title).slice(0, 120)} (mode ${mode})`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    setOutput('go', 'false')
    setOutput('reason', `pick_error: ${String(e?.message ?? e).replace(/[^\w :().-]/g, '').slice(0, 80)}`)
    process.exit(0)
  })
}
