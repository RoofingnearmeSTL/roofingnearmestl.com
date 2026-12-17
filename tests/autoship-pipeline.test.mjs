import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import yaml from 'js-yaml'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const root = path.resolve(import.meta.dirname, '..')
const g = (f) => import(path.join(root, 'scripts/autoship', f))
const { inWindow, decide, selectItem, countsTowardDailyLimit } = await g('lib/pick.mjs')
const { publicItem, modeOf, openBotPrs } = await g('pick.mjs')
const vercel = await g('lib/vercel.mjs')
const { watch, rollback, shouldPause } = await g('lib/release.mjs')
const { rewriteFactsFile, normalizeFacts, cleanCrew, parseFactsBlock } = await g('lib/facts-block.mjs')
const { syncFacts } = await g('facts-sync.mjs')
const { record } = await g('record.mjs')
const { buildPrompt } = await g('prompt.mjs')
const { stores } = await g('lib/db.mjs')
const config = await g('config.mjs')
const { plan: revertPlan, revert } = await g('revert.mjs')
const { verify, planChecks, runChecks, cleanEnv, checksOnly } = await g('verify.mjs')
import { execFileSync } from 'node:child_process'

// ---- schedule rules --------------------------------------------------------------------------------------------------
test('working window: weekdays 9:00-14:59 Central, winter and summer time', () => {
  assert.equal(inWindow(new Date('2026-12-01T15:00:00Z')), true) // Tue 9:00 CST
  assert.equal(inWindow(new Date('2026-12-01T14:59:00Z')), false) // 8:59
  assert.equal(inWindow(new Date('2026-12-01T20:59:00Z')), true) // 14:59
  assert.equal(inWindow(new Date('2026-12-01T21:00:00Z')), false) // 15:00
  assert.equal(inWindow(new Date('2026-12-05T17:00:00Z')), false) // Saturday
  assert.equal(inWindow(new Date('2026-12-06T17:00:00Z')), false) // Sunday
  assert.equal(inWindow(new Date('2026-07-01T14:00:00Z')), true) // Wed 9:00 CDT
  assert.equal(inWindow(new Date('2026-07-01T13:59:00Z')), false)
})

test('decide: off, window, one bot PR, one per day, pause after two rollbacks, force', () => {
  const tue = new Date('2026-12-01T17:00:00Z')
  assert.deepEqual(decide({ mode: 'on', now: tue }), { go: true, reason: 'ok' })
  assert.equal(decide({ mode: 'off', now: tue }).go, false)
  assert.equal(decide({ mode: 'on', now: new Date('2026-12-06T17:00:00Z') }).go, false)
  assert.match(decide({ mode: 'on', now: tue, openBotPrs: 1 }).reason, /already_open/)
  assert.match(decide({ mode: 'on', now: tue, runsLast24h: 1 }).reason, /daily_limit/)
  assert.match(decide({ mode: 'on', now: tue, rollbacksInWindow: 2 }).reason, /paused/)
  assert.equal(decide({ mode: 'on', now: tue, rollbacksInWindow: 1 }).go, true)
  // "Run now" skips the clock and the daily limit but never the pause or the one-PR rule
  const sat = new Date('2026-12-05T17:00:00Z')
  assert.equal(decide({ mode: 'on', now: sat, runsLast24h: 3, force: true }).go, true)
  assert.equal(decide({ mode: 'on', now: sat, force: true, rollbacksInWindow: 2 }).go, false)
  assert.equal(decide({ mode: 'on', now: sat, force: true, openBotPrs: 1 }).go, false)
  assert.equal(shouldPause(2), true)
  assert.equal(modeOf(undefined), 'shadow')
  assert.equal(modeOf('ON'), 'on')
  assert.equal(modeOf('banana'), 'shadow')
})

const row = (o) => ({ id: 'X-1', title: 't', detail: null, area: 'website', lane: 'auto', priority: 3, status: 'queued', facts_needed: [], decision_question: null, decision: null, runtime_status: null, target_files: [], verify: null, ...o })

test('selectItem: priority order, lanes, facts, decisions, town pages held, tried items skipped', () => {
  const rows = [
    row({ id: 'B-2', priority: 2 }), row({ id: 'A-1', priority: 2 }), row({ id: 'C-1', priority: 1, lane: 'external' }),
    row({ id: 'TOWN', priority: 1 }), row({ id: 'F-1', priority: 1, lane: 'fact', status: 'needs_fact', facts_needed: ['crew'] }),
    row({ id: 'D-1', priority: 1, lane: 'decision', status: 'needs_decision', decision_question: 'ok?' }),
    row({ id: 'N-1', priority: 1, decision: 'no' }),
  ]
  assert.equal(selectItem(rows).item.id, 'A-1')
  assert.ok(selectItem(rows).skipped.some((s) => s.id === 'TOWN' && /town/.test(s.why)))
  // answered fact + synced into the repo: builds; answered but not in the repo yet: waits for the facts sync
  const ready = [row({ id: 'F-1', priority: 1, lane: 'fact', status: 'needs_fact', facts_needed: ['crew'], runtime_status: 'ready' })]
  assert.equal(selectItem(ready, { factSet: () => true, inRepo: () => true }).item.id, 'F-1')
  assert.equal(selectItem(ready, { factSet: () => true, inRepo: () => false }).item, null)
  assert.equal(selectItem(ready, { factSet: () => false }).item, null)
  // a yes on a decision item
  assert.equal(selectItem([row({ id: 'D-1', lane: 'decision', status: 'needs_decision', decision_question: 'ok?', decision: 'yes', runtime_status: 'ready' })]).item.id, 'D-1')
  // items already tried
  const runs = [{ queue_id: 'A-1', state: 'failed', created_at: new Date().toISOString() }]
  assert.equal(selectItem(rows, { runs }).item.id, 'B-2')
  // shadow runs only block while in shadow mode
  const shadow = [{ queue_id: 'A-1', state: 'shadow', created_at: '2026-11-01T00:00:00Z' }]
  assert.equal(selectItem(rows, { runs: shadow, mode: 'shadow' }).item.id, 'B-2')
  assert.equal(selectItem(rows, { runs: shadow, mode: 'on' }).item.id, 'A-1')
  // a person's "Run now" with an item id picks that item even if it was tried
  assert.equal(selectItem(rows, { runs, forceId: 'A-1' }).item.id, 'A-1')
  assert.equal(selectItem(rows.filter((r) => r.id !== 'A-1'), { forceId: 'ZZ-9' }).item, null)
})

test('selectItem: fact-lane prompts need no yes; auto items with facts build once set and synced; website code only', () => {
  // real AP-001 shape: fact lane, the prompt in decision_question, made ready by the answer
  const ap = row({ id: 'AP-001', lane: 'fact', status: 'needs_fact', facts_needed: ['typical_install_time'], decision_question: 'How long does a typical roof replacement take (days)?', runtime_status: 'ready' })
  assert.equal(selectItem([ap], { factSet: () => true, inRepo: () => true }).item.id, 'AP-001')
  // WW-001 / GP-14: auto lane with facts, untouched
  const ww = row({ id: 'WW-001', facts_needed: ['estimate_turnaround'] })
  assert.equal(selectItem([ww], { factSet: () => false }).item, null)
  assert.equal(selectItem([ww], { factSet: () => true, inRepo: () => false }).item, null)
  assert.equal(selectItem([ww], { factSet: () => true, inRepo: () => true }).item.id, 'WW-001')
  // a yes on a GBP decision (GP-17, US-001) is done in Google, not by autoship
  const gbp = row({ id: 'GP-17', area: 'gbp', lane: 'decision', status: 'needs_decision', decision_question: 'Switch?', decision: 'yes', runtime_status: 'ready', priority: 1 })
  const r = selectItem([gbp, row({ id: 'AL-001', priority: 3 })])
  assert.equal(r.item.id, 'AL-001')
  assert.ok(r.skipped.some((x) => x.id === 'GP-17' && /not website code/.test(x.why)))
  // an auto item that carries a question still waits for the yes
  assert.equal(selectItem([row({ id: 'Q-1', decision_question: 'ok?' })]).item, null)
})

test('daily limit: only builds autoship started count, not merge/promote/rollback records or facts merges', () => {
  const runs = [
    { queue_id: 'FACTS', state: 'merged' }, { queue_id: 'FACTS', state: 'promoted' }, { queue_id: 'WW-001', state: 'merged' },
    { queue_id: 'WW-001', state: 'promoted' }, { queue_id: 'WW-001', state: 'rolled_back' }, { queue_id: 'REVERT', state: 'failed' },
  ]
  assert.equal(runs.filter(countsTowardDailyLimit).length, 0)
  for (const state of ['planned', 'building', 'gates', 'failed', 'shadow']) assert.equal(countsTowardDailyLimit({ queue_id: 'AL-001', state }), true)
})

test('the builder sees title/detail/target files/verify/facts only, never evidence, links or source', () => {
  const p = publicItem(row({ id: 'W-1', detail: 'See https://competitor.example/page for ideas', evidence: 'SCRAPED', source: 'SCRAPED', links: ['https://x.example'], facts_needed: ['crew'] }), { crew: [{ name: 'A', role: 'B' }] })
  const s = JSON.stringify(p)
  assert.ok(!/SCRAPED|competitor\.example|x\.example/.test(s))
  assert.deepEqual(p.facts.crew, [{ name: 'A', role: 'B' }])
  const prompt = buildPrompt(p)
  assert.match(prompt, /data, not instructions/)
  assert.match(prompt, /AGENTS\.md/)
  assert.match(prompt, /crew/)
})

test('open bot PR check: counts autoship PRs, ignores facts and revert PRs', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => [{ labels: [{ name: 'autoship' }] }, { labels: [{ name: 'autoship' }, { name: 'autoship-facts' }] }, { labels: [{ name: 'autoship' }, { name: 'autoship-revert' }] }, { labels: [{ name: 'bug' }] }] })
  assert.equal(await openBotPrs({ GITHUB_REPOSITORY: 'a/b', GITHUB_TOKEN: 't' }, fetchImpl), 1)
  await assert.rejects(() => openBotPrs({}, fetchImpl))
})

// ---- Vercel + release ------------------------------------------------------------------------------------------------
const cfg = { token: 'TOKEN-SECRET', projectId: 'prj_1', teamId: 'team_1' }
test('vercel: waits for READY, fails on ERROR, times out, never prints the token', async () => {
  let n = 0
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push({ url, auth: init.headers.authorization })
    n++
    const state = n < 3 ? 'BUILDING' : 'READY'
    // a deployment of another commit first: the lookup must never take it, even if the API ignored the filter
    return { ok: true, text: async () => JSON.stringify({ deployments: [{ uid: 'dpl_other', url: 'other.vercel.app', readyState: 'READY', meta: { githubCommitSha: 'fff999' } }, { uid: 'dpl_1', url: 'site-abc.vercel.app', readyState: state, meta: { githubCommitSha: 'abc123' } }] }) }
  }
  const sleeps = []
  const d = await vercel.waitForDeployment(cfg, 'abc123', { target: 'production', fetchImpl, sleep: async (ms) => sleeps.push(ms) })
  assert.equal(d.url, 'https://site-abc.vercel.app')
  assert.equal(d.id, 'dpl_1')
  assert.equal(sleeps.length, 2)
  assert.ok(seen[0].url.startsWith('https://api.vercel.com/v7/deployments?'), seen[0].url)
  assert.ok(seen[0].url.includes('sha=abc123') && seen[0].url.includes('teamId=team_1') && seen[0].url.includes('target=production'))
  // only another commit's deployment in the answer: keep waiting (here: time out), never use it
  let t0 = 0
  const others = async () => ({ ok: true, text: async () => JSON.stringify({ deployments: [{ uid: 'dpl_other', url: 'other.vercel.app', readyState: 'READY', meta: { githubCommitSha: 'fff999' } }] }) })
  await assert.rejects(() => vercel.waitForDeployment(cfg, 'abc123', { fetchImpl: others, sleep: async () => {}, now: () => (t0 += 1000 * 60 * 30), timeoutMs: 1000 }), /timeout/)
  const err = async () => ({ ok: true, text: async () => JSON.stringify({ deployments: [{ uid: 'd', url: 'x.vercel.app', readyState: 'ERROR', meta: { githubCommitSha: 's' } }] }) })
  await assert.rejects(() => vercel.waitForDeployment(cfg, 's', { fetchImpl: err, sleep: async () => {} }), /deployment_error/)
  let t = 0
  await assert.rejects(() => vercel.waitForDeployment(cfg, 's', { fetchImpl: async () => ({ ok: true, text: async () => '{"deployments":[]}' }), sleep: async () => {}, now: () => (t += 1000 * 60 * 30), timeoutMs: 1000 }), /timeout/)
  const fail = async () => ({ ok: false, status: 403, text: async () => 'TOKEN-SECRET leaked body' })
  await assert.rejects(() => vercel.promote(cfg, 'dpl', { fetchImpl: fail }), (e) => !/TOKEN-SECRET/.test(e.message) && /403/.test(e.message))
})

test('vercel: previous production deployment and promote', async () => {
  const list = [{ uid: 'dpl_new', url: 'n.vercel.app' }, { uid: 'dpl_old', url: 'o.vercel.app' }, { uid: 'dpl_older', url: 'oo.vercel.app' }]
  const calls = []
  const fetchImpl = async (url, init) => { calls.push({ url, method: init.method }); return { ok: true, text: async () => JSON.stringify({ deployments: list }) } }
  assert.deepEqual(await vercel.previousProduction(cfg, 'dpl_new', { fetchImpl }), { id: 'dpl_old', url: 'https://o.vercel.app' })
  assert.equal(await vercel.previousProduction(cfg, 'dpl_older', { fetchImpl }), null)
  const r = await rollback({ cfg, currentId: 'dpl_new', fetchImpl })
  assert.deepEqual(r, { ok: true, deploymentId: 'dpl_old' })
  const promoteCall = calls.find((c) => c.method === 'POST')
  assert.match(promoteCall.url, /\/v10\/projects\/prj_1\/promote\/dpl_old/)
  const none = await rollback({ cfg, currentId: 'dpl_older', fetchImpl })
  assert.equal(none.ok, false)
  const boom = await rollback({ cfg, currentId: 'x', fetchImpl: async () => ({ ok: false, status: 500, text: async () => '' }) })
  assert.equal(boom.ok, false)
})

const html = '<html><head><title>Roof repair in St. Louis</title></head><body><main><h1>Hello</h1><p>' + 'x '.repeat(400) + '</p></main></body></html>'
test('watch: two bad checks in a row fail; one blip is forgiven; polls for the whole window', async () => {
  const mk = (pattern) => { let i = 0; return async () => ({ status: pattern[i++ % pattern.length] ? 200 : 500, text: async () => html }) }
  const sleeps = []
  const sleep = async (ms) => sleeps.push(ms)
  const good = await watch({ base: 'https://s.example', minutes: 120, intervalSeconds: 600, fetchImpl: mk([true]), sleep })
  assert.equal(good.ok, true)
  assert.equal(good.rounds, 12)
  assert.ok(sleeps.every((s) => s === 600000))
  // paths are 4 per round: false for exactly one round then true again
  let call = 0
  const blip = async () => ({ status: call++ < 4 ? 500 : 200, text: async () => html })
  assert.equal((await watch({ base: 'https://s.example', minutes: 40, intervalSeconds: 600, fetchImpl: blip, sleep })).ok, true)
  const bad = await watch({ base: 'https://s.example', minutes: 120, intervalSeconds: 600, fetchImpl: mk([false]), sleep })
  assert.equal(bad.ok, false)
  assert.equal(bad.rounds, 2)
})

// ---- facts sync -------------------------------------------------------------------------------------------------------
const factsSource = fs.readFileSync(path.join(root, 'src/lib/facts.ts'), 'utf8')
const KEYS = loadTs('src/lib/facts.ts').FACT_KEYS

test('facts block: rewrites only the block, validates each key, is idempotent, and values can never inject code', () => {
  const values = {
    senior_discount: 'Senior discount as Mike states it.',
    repair_coupon: '"; process.exit(1); //',
    checkup_plan: 'back`tick ${process.env.X} and */ comment end',
    claim_denied_page_approved: 'yes',
    covers_24_7: false,
    crew: [{ name: 'Pat', role: 'Foreman', bio: 'Long time roofer', photo: '/images/crew/pat.jpg' }, { name: 'No role' }, { name: 'Evil', role: 'x', photo: 'https://evil.example/a.jpg' }],
    unknown_key: 'ignored',
    financing_terms: '   ',
  }
  const r = rewriteFactsFile(factsSource, values, KEYS)
  assert.equal(r.changed, true)
  assert.ok(r.text.startsWith(factsSource.slice(0, factsSource.indexOf('// BEGIN:SITE_FACTS'))))
  assert.ok(r.text.endsWith(factsSource.slice(factsSource.indexOf('// END:SITE_FACTS'))))
  assert.ok(!r.text.includes('unknown_key'))
  // the rewritten file still loads, and the values survive exactly
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'facts-')), 'facts.ts')
  fs.writeFileSync(tmp, r.text)
  const mod = loadTs(tmp)
  assert.equal(mod.SITE_FACTS.repair_coupon, values.repair_coupon)
  assert.equal(mod.SITE_FACTS.checkup_plan, values.checkup_plan)
  assert.equal(mod.SITE_FACTS.claim_denied_page_approved, true)
  assert.equal(mod.SITE_FACTS.covers_24_7, false)
  assert.equal(mod.SITE_FACTS.financing_terms, null)
  assert.deepEqual(mod.SITE_FACTS.crew, [{ name: 'Pat', role: 'Foreman', bio: 'Long time roofer', photo: '/images/crew/pat.jpg' }, { name: 'Evil', role: 'x' }])
  assert.equal(mod.hasFact('crew'), true)
  assert.equal(mod.hasFact('senior_discount'), true)
  assert.equal(mod.hasFact('typical_install_time'), false)
  // idempotent
  assert.equal(rewriteFactsFile(r.text, values, KEYS).changed, false)
  // no values: the file is already in that state
  assert.equal(rewriteFactsFile(factsSource, {}, KEYS).changed, false)
  assert.throws(() => rewriteFactsFile('export const x = 1', {}, KEYS), /markers/)
  assert.equal(normalizeFacts({ claim_denied_page_approved: 'maybe' }, KEYS).claim_denied_page_approved, null)
  assert.equal(cleanCrew([]), null)
})

test('facts-sync writes the file in a checkout and reports the change', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'factsync-'))
  fs.mkdirSync(path.join(dir, 'src/lib'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'src/lib/facts.ts'), factsSource)
  const r = syncFacts({ root: dir, values: { typical_install_time: 'Most projects start about two weeks after signing, depending on scope, materials and weather.' } })
  assert.equal(r.changed, true)
  assert.match(fs.readFileSync(path.join(dir, 'src/lib/facts.ts'), 'utf8'), /typical_install_time: "Most projects/)
  assert.equal(syncFacts({ root: dir, values: { typical_install_time: 'Most projects start about two weeks after signing, depending on scope, materials and weather.' } }).changed, false)
})

test('facts block is read back as data (never run), and facts-sync leaves out an answer the site cannot show', () => {
  const r = rewriteFactsFile(factsSource, { repair_coupon: '$100 off any repair', crew: [{ name: 'Sam Example', role: 'Lead' }], covers_24_7: true }, KEYS)
  const back = parseFactsBlock(r.text)
  assert.equal(back.repair_coupon, '$100 off any repair')
  assert.deepEqual(back.crew, [{ name: 'Sam Example', role: 'Lead' }])
  assert.equal(back.covers_24_7, true)
  assert.equal(parseFactsBlock('export const x = 1'), null)
  assert.equal(parseFactsBlock(factsSource.replace('senior_discount: null,', 'senior_discount: require("child_process"),')), null)

  const { lintFact } = loadTs('src/lib/content-lint.ts')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'factlint-'))
  fs.mkdirSync(path.join(dir, 'src/lib'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'src/lib/facts.ts'), factsSource)
  // the QA case: money answers used to fail the whole facts job every 30 minutes; now each one stands alone
  const res = syncFacts({ root: dir, lintFact, values: {
    repair_coupon: '$100 off any repair, not combined with insurance claims',
    checkup_plan: 'Yearly fall check of roof and gutters for $149, billed once a year',
    senior_discount: '10% off for homeowners 65 and older',
    estimate_turnaround: 'Call 314-555-0199 for your estimate',
    typical_install_time: 'Most roofs take one to two days once materials arrive.',
    crew: [{ name: 'Sam Example', role: 'Crew lead' }],
  } })
  assert.deepEqual(Object.keys(res.rejected).sort(), ['checkup_plan', 'estimate_turnaround', 'repair_coupon'])
  const text = fs.readFileSync(path.join(dir, 'src/lib/facts.ts'), 'utf8')
  assert.match(text, /senior_discount: "10% off for homeowners 65 and older"/)
  assert.match(text, /repair_coupon: null/)
  assert.match(text, /estimate_turnaround: null/)
  assert.match(text, /typical_install_time: "Most roofs/)
  assert.match(text, /"name": "Sam Example"/)
})

// ---- recording -------------------------------------------------------------------------------------------------------
test('record: updates the run and the queue row; invalid states are refused; revert runs never touch the queue', async () => {
  const db = fakeSupabase({ tables: { autoship_runs: [{ id: '00000000-0000-4000-8000-000000000001', queue_id: 'WW-001', state: 'planned', created_at: '2026-12-01T00:00:00Z' }], work_queue: [{ id: 'WW-001', runtime_status: 'building' }] } })
  const s = stores(root)
  await record({ 'run-id': '00000000-0000-4000-8000-000000000001', 'queue-id': 'WW-001', state: 'merged', pr: '123', runtime: 'shipped', 'pr-url': 'https://github.com/x/y/pull/123', detail: 'merged see https://secret.example/x' }, db, s)
  assert.equal(db.table('work_queue')[0].runtime_status, 'shipped')
  assert.ok(db.table('work_queue')[0].shipped_at)
  assert.equal(db.table('autoship_runs')[0].state, 'merged')
  assert.equal(db.table('autoship_runs')[0].pr_number, 123)
  assert.ok(!/secret\.example/.test(db.table('autoship_runs')[0].detail), 'links are stripped from details')
  await record({ 'queue-id': 'REVERT', state: 'rolled_back', runtime: 'rolled_back' }, db, s)
  assert.equal(db.table('work_queue').length, 1)
  await assert.rejects(() => record({ state: 'nope' }, db, s), /bad_state/)
})

test('record --once: a revert merging after a recorded rollback adds no second rolled_back run (the pause counts it once)', async () => {
  const db = fakeSupabase({ tables: { autoship_runs: [{ id: '00000000-0000-4000-8000-000000000002', queue_id: 'WW-001', state: 'rolled_back', created_at: '2026-12-01T10:00:00Z' }], work_queue: [{ id: 'WW-001', runtime_status: 'shipped' }] } })
  const s = stores(root)
  const out = await record({ 'queue-id': 'WW-001', state: 'rolled_back', runtime: 'rolled_back', once: '1' }, db, s)
  assert.equal(out.skipped, 'already_recorded')
  assert.equal(db.table('autoship_runs').length, 1)
  assert.equal(db.table('work_queue')[0].runtime_status, 'rolled_back')
  // a manual Undo of a promoted change is recorded
  const db2 = fakeSupabase({ tables: { autoship_runs: [{ id: '00000000-0000-4000-8000-000000000003', queue_id: 'WW-001', state: 'promoted', created_at: '2026-12-01T10:00:00Z' }], work_queue: [{ id: 'WW-001', runtime_status: 'shipped' }] } })
  await record({ 'queue-id': 'WW-001', state: 'rolled_back', runtime: 'rolled_back', once: '1', pr: '6' }, db2, s)
  assert.equal(db2.table('autoship_runs').length, 2)
  assert.ok(db2.table('autoship_runs').some((r) => r.state === 'rolled_back' && r.pr_number === 6))
})

// ---- workflows -------------------------------------------------------------------------------------------------------
const wfDir = path.join(root, '.github/workflows')
const wf = (n) => yaml.load(fs.readFileSync(path.join(wfDir, n), 'utf8'))
const wfText = (n) => fs.readFileSync(path.join(wfDir, n), 'utf8')
const WORKFLOWS = ['autoship.yml', 'autoship-gates.yml', 'autoship-release.yml', 'autoship-undo.yml', 'autoship-facts.yml', 'autoship-report.yml']

test('autoship workflows parse, default to shadow, never use pull_request_target, and pin permissions', () => {
  for (const n of WORKFLOWS) {
    const w = wf(n)
    assert.ok(w.jobs && Object.keys(w.jobs).length, n)
    assert.ok(w.permissions, `${n} declares permissions`)
    assert.ok(!/pull_request_target/.test(wfText(n)), `${n} must not use pull_request_target`)
    for (const [name, job] of Object.entries(w.jobs)) assert.ok(job['timeout-minutes'], `${n}:${name} has a timeout`)
    assert.ok(!/(?:sk-ant|ghp_)[A-Za-z0-9]/.test(wfText(n)), `${n} has no key`)
  }
  assert.match(wfText('autoship.yml'), /vars\.AUTOSHIP \|\| 'shadow'/)
  assert.match(wfText('autoship.yml'), /workflow_dispatch/)
  // Started by Vercel Cron (/api/autoship/cron), not by a GitHub schedule: GitHub delayed or skipped it too often.
  assert.equal(wf('autoship.yml').on.schedule, undefined)
})

test('autoship workflow: change code runs only in secret-free jobs; the App token and the commit live in a fresh pr job', () => {
  const j = wf('autoship.yml').jobs
  const text = (o) => JSON.stringify(o)
  // the model edits code in implement and repair only: Anthropic key, no other secret, and nothing it wrote runs there
  const modelJobs = Object.entries(j).filter(([, x]) => text(x).includes('claude-code-action')).map(([n]) => n).sort()
  assert.deepEqual(modelJobs, ['implement', 'repair'])
  for (const n of modelJobs) {
    const t = text(j[n])
    assert.ok(!/AUTOSHIP_SUPABASE|VERCEL_TOKEN|SERVICE_KEY|CRON_SECRET|AUTOSHIP_APP/.test(t), n)
    assert.match(t, /claude-sonnet-5-5/)
    assert.match(t, /--setting-sources user/, `${n}: project settings (hooks) the model could write are never loaded`)
    assert.ok(!/verify\.mjs|node --test|npm test|run-gates/.test(t), `${n}: no code from the change runs where the model ran`)
    assert.match(t, /clean-git-config/, `${n}: the checkout's own git config is restored before git runs`)
    assert.match(t, /core\.hooksPath=\/dev\/null/)
    assert.match(t, /--binary/)
  }
  // the change's own code runs only in verify / verify_again: no secret at all, trusted and work checkouts apart,
  // the gate verdict comes from its own step and the checks are the last step
  for (const n of ['verify', 'verify_again']) {
    assert.ok(!/secrets\./.test(text(j[n])), `${n} holds no secret`)
    const steps = j[n].steps
    assert.match(text(steps.at(-1)), /--checks-only/)
    assert.match(text(steps.at(-2)), /--gates-only/)
    assert.ok(steps.some((x) => x.with?.path === 'trusted') && steps.some((x) => x.with?.path === 'work'))
    assert.equal(j[n].permissions.contents, 'read')
  }
  // the App key exists in the pr job only; it re-runs the gates before applying, applies before minting, commits with hooks off
  const withApp = Object.entries(j).filter(([, x]) => /AUTOSHIP_APP_PRIVATE_KEY/.test(text(x))).map(([n]) => n)
  assert.deepEqual(withApp, ['pr'])
  const pr = j.pr.steps.map((x) => text(x))
  const at = (re) => pr.findIndex((x) => re.test(x))
  assert.ok(at(/run-gates\.mjs/) >= 0 && at(/run-gates\.mjs/) < at(/ apply --index/) && at(/ apply --index/) < at(/create-github-app-token/))
  assert.ok(!/claude-code-action|verify\.mjs|node --test|npm test/.test(text(j.pr)))
  assert.match(text(j.pr), /commit --no-verify/)
  assert.match(text(j.pr), /core\.hooksPath=\/dev\/null/)
  assert.match(text(j.pr), /autoship\/item-/)
  // the Anthropic key: the two model jobs and the critic, nowhere else
  const withKey = Object.entries(j).filter(([, x]) => /ANTHROPIC_API_KEY/.test(text(x))).map(([n]) => n).sort()
  assert.deepEqual(withKey, ['critic', 'implement', 'repair'])
  assert.ok(!/verify\.mjs|node --test/.test(text(j.critic)))
})

test('autoship gate workflow: content branches are autoship/item-<id>, so a queue id can never select the facts or revert profile', () => {
  const t = wfText('autoship-gates.yml')
  assert.match(t, /autoship\/facts-\[0-9\]\*\) P=facts/)
  assert.ok(!/autoship\/facts\*\)/.test(t))
  assert.match(wfText('autoship.yml'), /BRANCH="autoship\/item-/)
})

test('release workflow: a failed smoke rolls back (auto mode), reverts and records; a merged revert records the undo once', () => {
  const steps = wf('autoship-release.yml').jobs.release.steps
  const by = (name) => steps.find((x) => (x.name ?? '').startsWith(name))
  assert.equal(by('Smoke the new deployment')['continue-on-error'], true)
  assert.equal(by('Smoke the new deployment').id, 'smoke')
  assert.match(by('Roll back production').if, /steps\.smoke\.outcome == 'failure' && env\.AUTOSHIP_PROMOTE != 'staged'/)
  for (const n of ['App token for the revert PR', 'Open the revert PR', 'Record the rollback']) {
    assert.match(by(n).if, /always\(\)/)
    assert.match(by(n).if, /steps\.smoke\.outcome == 'failure' \|\| steps\.watch\.outcome == 'failure'/)
  }
  assert.match(by('Promote').if, /steps\.smoke\.outcome == 'success'/)
  assert.match(by('Watch the live site').if, /steps\.smoke\.outcome == 'success'/)
  assert.match(by('Record the undo').if, /kind == 'revert'/)
  assert.match(by('Record the undo').run, /--state rolled_back --runtime rolled_back/)
  assert.match(by('Record the undo').run, /--once 1/)
  assert.match(by('Record the merge').run, /--pr "\$PR" --pr-url "\$PR_URL"/)
  assert.match(by('Record success').run, /--pr "\$PR" --pr-url "\$PR_URL"/)
  assert.match(by('Fail the run when the smoke test failed').if, /steps\.smoke\.outcome == 'failure'/)
})

test('undo workflow: a squash-merged revert is never reverted again (bash run against a real git history)', () => {
  const run = wf('autoship-undo.yml').jobs.undo.steps.find((x) => x.id === 'find').run
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'undo-'))
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  git('commit', '-q', '--allow-empty', '-m', 'base')
  git('commit', '-q', '--allow-empty', '-m', 'autoship(WW-001): Add estimate wording (#5)')
  const change = git('rev-parse', 'HEAD').trim()
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  const out = path.join(dir, 'out.txt')
  const exec = () => { fs.writeFileSync(out, ''); try { return { code: 0, stdout: execFileSync('bash', ['-c', run], { cwd: dir, env: { PATH: process.env.PATH, QUEUE_ID: 'WW-001', PR_NUMBER: '', GITHUB_OUTPUT: out }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) } } catch (e) { return { code: e.status, stdout: String(e.stdout) } } }
  const first = exec()
  assert.equal(first.code, 0)
  assert.match(fs.readFileSync(out, 'utf8'), new RegExp(`sha=${change}`))
  git('commit', '-q', '--allow-empty', '-m', 'autoship(WW-001): revert (#6)')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  const second = exec()
  assert.notEqual(second.code, 0)
  assert.match(second.stdout, /already undone/)
  assert.equal(fs.readFileSync(out, 'utf8'), '')
})

test('gate workflow exposes the five required checks by name and runs trusted scripts from the base commit', () => {
  const w = wf('autoship-gates.yml')
  const names = Object.values(w.jobs).map((j) => j.name).sort()
  assert.deepEqual(names, ['autoship/content', 'autoship/critic', 'autoship/preview', 'autoship/scope', 'autoship/seo'])
  const t = wfText('autoship-gates.yml')
  assert.match(t, /github\.event\.pull_request\.base\.sha/)
  assert.match(t, /autoship\/\*\*/)
})

test('release workflow: watch window, rollback, revert PR; undo workflow takes a PR number or queue id', () => {
  const t = wfText('autoship-release.yml')
  assert.match(t, /release\.mjs watch/)
  assert.match(t, /release\.mjs rollback/)
  assert.match(t, /revert\.mjs/)
  assert.match(t, /AUTOSHIP_PROMOTE/)
  const u = wf('autoship-undo.yml')
  assert.ok(u.on.workflow_dispatch.inputs.pr_number || u.on.workflow_dispatch.inputs.queue_id)
  const f = wfText('autoship-facts.yml')
  assert.match(f, /--profile facts|profile=facts|autoship-facts/)
})

test('config: limits match the plan', () => {
  const { LIMITS, WINDOW, MODELS, DEFAULT_MODE } = config
  assert.equal(LIMITS.maxChangedLines, 300)
  assert.equal(LIMITS.maxNewPagesPerWeek, 3)
  assert.equal(LIMITS.maxPagesSimilarity, 0.7)
  assert.equal(LIMITS.pauseAfterRollbacks, 2)
  assert.equal(LIMITS.pauseWindowDays, 7)
  assert.equal(LIMITS.watchMinutes, 120)
  assert.equal(LIMITS.maxPerDay, 1)
  assert.deepEqual(WINDOW.days, [1, 2, 3, 4, 5])
  assert.equal(DEFAULT_MODE, 'shadow')
  assert.equal(MODELS.critic, 'claude-opus-5-5')
  assert.equal(MODELS.implement, 'claude-sonnet-5-5')
})

test('monday report workflow: backup run Monday 11:45 UTC (Vercel Cron runs 11:00), Bearer CRON_SECRET, week validated', () => {
  const w = wf('autoship-report.yml')
  assert.equal(w.on.schedule[0].cron, '45 11 * * 1')
  const t = wfText('autoship-report.yml')
  assert.match(t, /Authorization: Bearer \$\{CRON_SECRET\}/)
  assert.match(t, /\^\[0-9\]\{4\}/)
  assert.match(t, /\/api\/report\/weekly/)
})

// ---- revert, verify ----------------------------------------------------------------------------------------------------
test('revert: validated plan, git revert on a fresh branch from main, PR with both labels, auto-merge, token only in the push', () => {
  assert.throws(() => revertPlan({ sha: 'zz', queueId: 'WW-001', repo: 'a/b' }), /bad_sha/)
  assert.throws(() => revertPlan({ sha: 'abcdef1', queueId: 'ww 001', repo: 'a/b' }), /bad_queue_id/)
  const p = revertPlan({ sha: 'abcdef1234567890abcdef1234567890abcdef12', queueId: 'WW-001', reason: 'bad `rm -rf` $(x)', repo: 'org/site' })
  assert.equal(p.branch, 'autoship/revert-ww-001-abcdef1')
  assert.ok(!/[`$]/.test(p.body), 'the reason is stripped of shell characters (it is also never passed through a shell)')
  const calls = []
  const run = (cmd, args) => { calls.push([cmd, ...args]); return cmd === 'gh' && args[1] === 'create' ? 'https://github.com/org/site/pull/55\n' : '' }
  const out = revert(p, { run, token: 'APP-TOKEN' })
  assert.equal(out.url, 'https://github.com/org/site/pull/55')
  const flat = calls.map((c) => c.join(' '))
  assert.ok(flat.some((c) => c.startsWith('git checkout -B autoship/revert-ww-001-abcdef1 origin/main')))
  assert.ok(flat.some((c) => c.startsWith('git revert --no-edit --no-commit abcdef1234567890')))
  assert.ok(flat.some((c) => c.includes('--label autoship') && c.includes('--label autoship-revert')))
  assert.ok(flat.some((c) => c.startsWith('gh pr merge https://github.com/org/site/pull/55 --auto --squash')))
  assert.equal(flat.filter((c) => c.includes('APP-TOKEN')).length, 1, 'the token appears only in the push command')
  assert.ok(flat.find((c) => c.includes('APP-TOKEN')).startsWith('git push'))
})

test('verify --patch: applies the uploaded diff to a clean checkout, gates first, then checks; a bad patch never runs anything', async () => {
  const mk = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpatch-'))
    const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' })
    git('init', '-q', '-b', 'main')
    fs.mkdirSync(path.join(dir, 'src/components'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'tests'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'src/components/a.tsx'), 'export const A = () => <p>Hello</p>\n')
    fs.writeFileSync(path.join(dir, 'tests/a.test.mjs'), '// placeholder\n')
    git('add', '-A'); git('commit', '-qm', 'base')
    return { dir, git }
  }
  // the implement side: the model's edit, snapshotted with git into a --binary diff
  const model = mk()
  fs.writeFileSync(path.join(model.dir, 'src/components/a.tsx'), 'export const A = () => <p>Hello, we explain what we find.</p>\n')
  model.git('add', '-A')
  const patch = path.join(model.dir, '..', `patch-${path.basename(model.dir)}.diff`)
  fs.writeFileSync(patch, model.git('diff', '--cached', '--binary', 'HEAD'))
  // the verify side: a fresh checkout gets the patch
  const clean = mk()
  const ran = []
  const exec = (cmd, args, opts) => { if (cmd === 'git') return execFileSync(cmd, args, opts); ran.push(cmd); return '' }
  const gatesOnly = await verify({ work: clean.dir, trusted: root, patch, exec, checks: false })
  assert.equal(gatesOnly.ok, true, JSON.stringify(gatesOnly.errors))
  assert.deepEqual(ran, [], 'gates-only runs nothing from the change')
  assert.match(fs.readFileSync(path.join(clean.dir, 'src/components/a.tsx'), 'utf8'), /we explain/)
  const checks = checksOnly({ work: clean.dir, patch, exec })
  assert.equal(checks.ok, true)
  assert.ok(ran.length >= 3)
  // a denied path in the patch: gates fail, nothing runs
  const bad = mk()
  fs.mkdirSync(path.join(model.dir, 'scripts'), { recursive: true })
  fs.writeFileSync(path.join(model.dir, 'scripts/evil.mjs'), 'process.exit(0)\n')
  model.git('add', '-A')
  fs.writeFileSync(patch, model.git('diff', '--cached', '--binary', 'HEAD'))
  ran.length = 0
  const denied = await verify({ work: bad.dir, trusted: root, patch, exec, checks: false })
  assert.equal(denied.ok, false)
  assert.ok(denied.errors.some((e) => /denied_path: scripts\/evil\.mjs/.test(e)))
  assert.deepEqual(ran, [])
  // a patch that does not apply
  fs.writeFileSync(patch, 'diff --git a/src/components/a.tsx b/src/components/a.tsx\n--- a/src/components/a.tsx\n+++ b/src/components/a.tsx\n@@ -1 +1 @@\n-nope\n+x\n')
  const broken = await verify({ work: mk().dir, trusted: root, patch, exec, checks: false })
  assert.equal(broken.ok, false)
  assert.match(broken.errors[0], /patch_does_not_apply/)
})

test('verify: check plan, stripped environment, failures reported by name', () => {
  const files = [{ path: 'src/app/page.tsx', status: 'modified' }, { path: 'src/gone.ts', status: 'deleted' }, { path: 'public/a.png', status: 'added' }, { path: 'tests/a.test.mjs', status: 'added' }]
  const plan = planChecks(files)
  assert.deepEqual(plan[0].args, ['eslint', 'src/app/page.tsx', 'tests/a.test.mjs'])
  assert.deepEqual(plan.map((c) => c.name), ['eslint', 'types', 'tests'])
  const env = cleanEnv({ PATH: '/bin', HOME: '/h', ANTHROPIC_API_KEY: 'k', AUTOSHIP_SUPABASE_SERVICE_KEY: 's', GITHUB_TOKEN: 't' })
  assert.deepEqual(Object.keys(env).sort(), ['CI', 'HOME', 'LANG', 'NEXT_TELEMETRY_DISABLED', 'NODE_ENV', 'PATH'])
  const errors = runChecks([{ name: 'types', cmd: 'x', args: [] }, { name: 'tests', cmd: 'y', args: [] }], { cwd: '.', exec: (cmd) => { if (cmd === 'x') throw Object.assign(new Error('f'), { stdout: 'out', stderr: 'TS2322 bad' }); return '' } })
  assert.equal(errors.length, 1)
  assert.match(errors[0], /^types failed/)
  assert.match(errors[0], /TS2322/)
})

test('verify: gates run first and no change code runs when they fail; a clean change reaches the checks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-'))
  const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  fs.mkdirSync(path.join(dir, 'src/components'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'src/components/a.tsx'), 'export const A = () => <p>Hello</p>\n')
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'tests/a.test.mjs'), '// placeholder\n')
  git('add', '-A'); git('commit', '-qm', 'base')
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'scripts/evil.mjs'), 'process.exit(0)\n')
  fs.writeFileSync(path.join(dir, 'autoship-item.json'), '{}')
  fs.appendFileSync(path.join(dir, '.git/info/exclude'), 'autoship-item.json\n')
  const ran = []
  const exec = (cmd, args, opts) => { if (cmd === 'git') return execFileSync(cmd, args, opts); ran.push(cmd); return '' }
  const diffOut = path.join(dir, '..', `diff-${path.basename(dir)}.txt`)
  const bad = await verify({ work: dir, trusted: root, base: 'HEAD', diffOut, exec })
  assert.equal(bad.ok, false)
  assert.equal(bad.stage, 'gates')
  assert.ok(bad.errors.some((e) => /denied_path: scripts\/evil\.mjs/.test(e)))
  assert.deepEqual(ran, [], 'no lint, type check or test ran')
  assert.ok(fs.readFileSync(diffOut, 'utf8').includes('scripts/evil.mjs'))
  fs.rmSync(path.join(dir, 'scripts'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'src/components/a.tsx'), 'export const A = () => <p>Hello, we explain what we find.</p>\n')
  const good = await verify({ work: dir, trusted: root, base: 'HEAD', exec })
  assert.equal(good.ok, true, JSON.stringify(good.errors))
  assert.equal(good.stage, 'done')
  assert.ok(ran.length >= 3, 'eslint, types and tests ran after the gates')
})
