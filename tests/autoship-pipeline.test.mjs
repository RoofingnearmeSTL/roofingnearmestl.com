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
const { inWindow, decide, selectItem } = await g('lib/pick.mjs')
const { publicItem, modeOf, openBotPrs } = await g('pick.mjs')
const vercel = await g('lib/vercel.mjs')
const { watch, rollback, shouldPause } = await g('lib/release.mjs')
const { rewriteFactsFile, normalizeFacts, cleanCrew } = await g('lib/facts-block.mjs')
const { syncFacts } = await g('facts-sync.mjs')
const { record } = await g('record.mjs')
const { buildPrompt } = await g('prompt.mjs')
const { stores } = await g('lib/db.mjs')
const config = await g('config.mjs')
const { plan: revertPlan, revert } = await g('revert.mjs')
const { verify, planChecks, runChecks, cleanEnv } = await g('verify.mjs')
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
    return { ok: true, text: async () => JSON.stringify({ deployments: [{ uid: 'dpl_1', url: 'site-abc.vercel.app', readyState: state }] }) }
  }
  const sleeps = []
  const d = await vercel.waitForDeployment(cfg, 'abc123', { target: 'production', fetchImpl, sleep: async (ms) => sleeps.push(ms) })
  assert.equal(d.url, 'https://site-abc.vercel.app')
  assert.equal(d.id, 'dpl_1')
  assert.equal(sleeps.length, 2)
  assert.ok(seen[0].url.includes('meta-githubCommitSha=abc123') && seen[0].url.includes('teamId=team_1') && seen[0].url.includes('target=production'))
  const err = async () => ({ ok: true, text: async () => JSON.stringify({ deployments: [{ uid: 'd', url: 'x.vercel.app', readyState: 'ERROR' }] }) })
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
})

test('the build job (where the model edits code) holds no Supabase, Vercel or deploy secret', () => {
  const w = wf('autoship.yml')
  const builds = Object.entries(w.jobs).filter(([, j]) => JSON.stringify(j).includes('claude-code-action'))
  assert.equal(builds.length, 1)
  const text = JSON.stringify(builds[0][1])
  assert.ok(!/AUTOSHIP_SUPABASE|VERCEL_TOKEN|SERVICE_KEY|CRON_SECRET/.test(text))
  assert.match(text, /claude-sonnet-5-5/)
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
