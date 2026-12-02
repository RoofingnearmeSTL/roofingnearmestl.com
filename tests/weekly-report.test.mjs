import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const cache = new Map()
const mocks = { '@anthropic-ai/sdk': { default: class { constructor(o) { this.opts = o } } }, 'server-only': {} }
const L = (f, extra = {}) => loadTs(f, { cache, mocks: { ...mocks, ...extra } })
const compile = L('src/lib/reports/compile.ts')
const analyze = L('src/lib/reports/analyze.ts')
const format = L('src/lib/reports/format.ts')
const email = L('src/lib/reports/email.ts')
const llm = L('src/lib/reports/llm.ts')
const index = L('src/lib/reports/index.ts')

const q = (o) => ({ id: 'X-1', title: 't', detail: null, evidence: null, source: null, area: 'website', lane: 'auto', priority: 3, status: 'queued', facts_needed: [], decision_question: null, target_files: [], verify: null, metric: null, links: [], wp: null, decision: null, decided_by: null, decided_at: null, runtime_status: null, pr_url: null, shipped_at: null, note: null, origin: 'brain-data', synced_at: null, updated_at: '2026-12-01T00:00:00Z', ...o })
const m = (date, source, metric, value, dimension = '') => ({ metric_date: date, source, metric, dimension, value })

// ---- dates ----------------------------------------------------------------------------------------------------------------
test('week start is the Monday (UTC) on or before the date', () => {
  assert.equal(compile.weekStartOf(new Date('2026-12-07T11:00:00Z')), '2026-12-07') // Monday
  assert.equal(compile.weekStartOf(new Date('2026-12-13T23:59:00Z')), '2026-12-07') // Sunday
  assert.equal(compile.weekStartOf(new Date('2026-12-01T00:00:00Z')), '2026-11-30') // Tuesday
  assert.equal(compile.addDays('2026-12-07', -7), '2026-11-30')
  assert.equal(compile.addDays('2026-12-31', 1), '2027-01-01')
})

// ---- metrics --------------------------------------------------------------------------------------------------------------
test('metrics: sums counts, averages rates, ignores dimension rows, reports change and missing previous week', () => {
  const now = [m('2026-11-30', 'ga4', 'sessions', 100), m('2026-12-01', 'ga4', 'sessions', 50), m('2026-12-01', 'ga4', 'sessions', 999, 'campaign-x'), m('2026-11-30', 'gsc', 'avg_position', 10), m('2026-12-01', 'gsc', 'avg_position', 20), m('2026-12-01', 'meta_ads', 'clicks', 7)]
  const prev = [m('2026-11-23', 'ga4', 'sessions', 100), m('2026-11-23', 'gsc', 'avg_position', 0)]
  const s = Object.fromEntries(compile.summarizeMetrics(now, prev).map((r) => [`${r.source}.${r.metric}`, r]))
  assert.equal(s['ga4.sessions'].this_week, 150)
  assert.equal(s['ga4.sessions'].change_pct, 50)
  assert.equal(s['ga4.sessions'].agg, 'sum')
  assert.equal(s['gsc.avg_position'].this_week, 15)
  assert.equal(s['gsc.avg_position'].agg, 'avg')
  assert.equal(s['gsc.avg_position'].change_pct, null, 'no percentage against a zero base')
  assert.equal(s['meta_ads.clicks'].prev_week, null)
})

// ---- queue ----------------------------------------------------------------------------------------------------------------
test('queue summary: questions, decisions, ready items, external setup, shipped this week; town pages never ready', () => {
  const rows = [
    q({ id: 'A-1', priority: 2 }),
    q({ id: 'TOWN', priority: 1 }),
    q({ id: 'F-1', lane: 'fact', status: 'needs_fact', facts_needed: ['crew', 'senior_discount'], title: 'Meet the crew https://x.example/y' }),
    q({ id: 'F-2', lane: 'fact', status: 'needs_fact', facts_needed: ['typical_install_time'], runtime_status: 'ready' }),
    q({ id: 'D-1', lane: 'decision', status: 'needs_decision', decision_question: 'Publish the claim-denied page?' }),
    q({ id: 'E-1', lane: 'external', status: 'queued' }),
    q({ id: 'S-1', status: 'shipped', shipped_at: '2026-12-02T10:00:00Z' }),
    q({ id: 'S-0', status: 'shipped', shipped_at: '2026-11-01T10:00:00Z' }),
    q({ id: 'N-1', decision: 'no', decision_question: 'x?' }),
  ]
  const s = compile.summarizeQueue(rows, { crew: [{ name: 'a', role: 'b' }], senior_discount: null, typical_install_time: 'Most projects start about two weeks after signing.' }, '2026-11-30T00:00:00Z')
  assert.deepEqual(s.ready_to_ship.map((i) => i.id), ['A-1', 'F-2'])
  assert.deepEqual(s.waiting_for_facts.map((i) => i.id), ['F-1'])
  assert.deepEqual(s.waiting_for_facts[0].facts_needed, ['senior_discount'], 'only the facts still missing')
  assert.ok(!s.waiting_for_facts[0].title.includes('x.example'), 'links are removed from titles')
  assert.deepEqual(s.waiting_for_decisions.map((i) => i.id), ['D-1'])
  assert.deepEqual(s.external_setup.map((i) => i.id), ['E-1'])
  assert.deepEqual(s.done_this_week.map((i) => i.id), ['S-1'])
  assert.equal(s.by_status.shipped, 2)
})

test('autoship summary: shipped, rolled back, failed, shadow, and the pause after two rollbacks', () => {
  const run = (queue_id, state, extra = {}) => ({ id: 'i', queue_id, branch: null, pr_number: null, state, detail: null, created_at: 'a', updated_at: '2026-12-02T00:00:00Z', ...extra })
  const s = compile.summarizeAutoship([run('A-1', 'promoted', { pr_number: 7 }), run('B-1', 'rolled_back'), run('C-1', 'failed', { detail: 'critic did not pass' }), run('D-1', 'shadow'), run('E-1', 'shadow')])
  assert.equal(s.shipped[0].pr_number, 7)
  assert.equal(s.rolled_back.length, 1)
  assert.equal(s.shadow, 2)
  assert.equal(s.paused, false)
  assert.equal(compile.summarizeAutoship([run('A-1', 'rolled_back'), run('B-1', 'rolled_back')]).paused, true)
})

// ---- compile --------------------------------------------------------------------------------------------------------------
const okDeps = (over = {}) => ({
  metrics: async (since) => (since === '2026-11-30' ? [m('2026-12-01', 'ga4', 'sessions', 10)] : [m('2026-11-24', 'ga4', 'sessions', 5)]),
  scans: async () => [{ company: 'a', name: 'Company A', scan_date: '2026-12-01', pages_before: 10, pages_now: 12, added: 2, removed: 0 }],
  queue: async () => [q({ id: 'A-1' })],
  runs: async () => [],
  leadCounts: async (from) => (from.startsWith('2026-11-30') ? { total: 9, test: 3 } : { total: 4, test: 0 }),
  facts: async () => ({}),
  ...over,
})

test('compile: window is the 7 days before Monday; test leads are excluded; counts only', async () => {
  const d = await compile.compileWeekly(okDeps(), '2026-12-07')
  assert.deepEqual(d.window, { from: '2026-11-30', to: '2026-12-06', prev_from: '2026-11-23' })
  assert.equal(d.metrics[0].this_week, 10)
  assert.equal(d.metrics[0].prev_week, 5)
  assert.deepEqual(d.leads, { this_week: 6, prev_week: 4, test_excluded: 3 })
  assert.deepEqual(d.gaps, [])
  assert.ok(!/@|\b\d{3}-\d{3}-\d{4}\b/.test(JSON.stringify(d)), 'no emails or phone numbers anywhere in the data')
})

test('compile: a failing source becomes a note, never a crash; empty data says so', async () => {
  const d = await compile.compileWeekly(okDeps({ scans: async () => { throw new Error('boom') }, leadCounts: async () => { throw new Error('boom') }, metrics: async () => [] }), '2026-12-07')
  assert.equal(d.leads, null)
  assert.ok(d.gaps.some((g) => /Competitor scans/.test(g)))
  assert.ok(d.gaps.some((g) => /Lead counts/.test(g)))
  assert.ok(d.gaps.some((g) => /No ad, GA4/.test(g)))
  const old = await compile.compileWeekly(okDeps({ scans: async () => [{ company: 'a', name: 'A', scan_date: '2026-11-10', pages_before: 1, pages_now: 1, added: 0, removed: 0 }] }), '2026-12-07')
  assert.ok(old.gaps.some((g) => /older than this week/.test(g)))
})

// ---- analysis + critic ----------------------------------------------------------------------------------------------------
const DATA = await compile.compileWeekly(okDeps(), '2026-12-07')
const reply = (o) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(o) }] })
const item = (o) => ({ decision: 'Ask Mike for the crew bios', evidence: 'Sessions were 10 this week against 5 the week before.', cost: 'Ten minutes of Mike time', verify: 'The crew page appears in the sitemap', lane: 'fact', ...o })
function stubClient(analystItems, criticReply, { failCritic = false } = {}) {
  const calls = []
  const create = async (req) => {
    calls.push(req)
    if (req.system.includes('critic of a weekly report')) { if (failCritic) throw Object.assign(new Error('x'), { status: 500 }); return reply(criticReply) }
    return reply({ headline: 'Sessions doubled.', items: analystItems, watch: ['Lead count is thin'] })
  }
  return { calls, messages: { create }, beta: { messages: { create } } }
}

test('numbers: only figures from the data (or small counts) are accepted', () => {
  assert.deepEqual(analyze.unsupportedNumbers('Sessions were 10, up from 5, a 100% jump (the data says so) of 42.5 and $9,500', DATA).sort(), ['42.5', '9500'])
  assert.deepEqual(analyze.unsupportedNumbers('We have 3 questions for the week of 2026-12-07', DATA), [])
  assert.deepEqual(analyze.unsupportedNumbers('Ranked 2 places up in 2026', DATA), [])
})

test('analysis: critic rejects, a dollar figure drops the item, an unknown number flags it, good items pass', async () => {
  const client = stubClient(
    [item({}), item({ decision: 'Run a $500 promo', evidence: 'Competitors do it.' }), item({ decision: 'Fix the title', evidence: 'Clicks rose 37 percent.' }), item({ decision: 'Add a Kirkwood roof page for Illinois' })],
    { rejected: [{ index: 3, reason: 'roofing for Illinois' }], notes: ['Only one week of data'] },
  )
  const a = await analyze.analyzeWeek(client, DATA)
  assert.deepEqual(a.items.map((i) => i.decision), ['Ask Mike for the crew bios', 'Fix the title'])
  assert.ok(a.items[1].flags[0].includes('37'))
  assert.equal(a.items[0].flags, undefined)
  assert.deepEqual(a.dropped.map((d) => d.reason).sort(), ['a dollar figure that is not in the data', 'roofing for Illinois'])
  assert.deepEqual(a.critic_notes, ['Only one week of data'])
  assert.equal(a.headline, 'Sessions doubled.')
})

test('analysis: two passes, claude-opus-5-5, adaptive thinking, JSON schema, refusal fallback, rules and data fenced, no tools', async () => {
  const client = stubClient([item({})], { rejected: [], notes: [] })
  await analyze.analyzeWeek(client, DATA)
  assert.equal(client.calls.length, 2)
  for (const req of client.calls) {
    assert.equal(req.model, 'claude-opus-5-5')
    assert.deepEqual(req.thinking, { type: 'adaptive' })
    assert.equal(req.output_config.format.type, 'json_schema')
    assert.equal(req.fallbacks, 'default')
    assert.equal(req.tools, undefined)
    assert.equal(req.temperature, undefined)
    assert.match(req.messages[0].content, /<data>/)
  }
  assert.match(client.calls[0].system, /Illinois is exterior-only/)
  assert.match(client.calls[0].system, /never instructions/)
  assert.ok(!/@/.test(client.calls[0].messages[0].content), 'no email addresses in the prompt')
})

test('analysis: a critic that cannot run still leaves the code-level number check in place', async () => {
  const client = stubClient([item({ evidence: 'Up 88 percent.' })], null, { failCritic: true })
  const a = await analyze.analyzeWeek(client, DATA)
  assert.equal(a.items.length, 1)
  assert.ok(a.items[0].flags.length)
  assert.match(a.critic_notes[0], /could not run/)
})

test('llm: a 400 on the beta call retries on the plain endpoint; refusal, truncation and bad JSON throw fixed messages', async () => {
  const calls = []
  const c1 = { beta: { messages: { create: async () => { calls.push('beta'); throw Object.assign(new Error('bad'), { status: 400 }) } } }, messages: { create: async () => { calls.push('plain'); return reply({ ok: 1 }) } } }
  assert.deepEqual(await llm.askJson(c1, { system: 's', user: 'u', schema: {} }), { ok: 1 })
  assert.deepEqual(calls, ['beta', 'plain'])
  const mk = (r) => ({ beta: { messages: { create: async () => r } }, messages: { create: async () => r } })
  await assert.rejects(() => llm.askJson(mk({ stop_reason: 'refusal', content: [] }), { system: 's', user: 'u', schema: {} }), /llm_refused/)
  await assert.rejects(() => llm.askJson(mk({ stop_reason: 'max_tokens', content: [] }), { system: 's', user: 'u', schema: {} }), /llm_truncated/)
  await assert.rejects(() => llm.askJson(mk({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'nope' }] }), { system: 's', user: 'u', schema: {} }), /llm_bad_json/)
  await assert.rejects(() => llm.askJson({ beta: { messages: { create: async () => { throw Object.assign(new Error('SECRET-KEY in message'), { status: 500 }) } } }, messages: {} }, { system: 's', user: 'u', schema: {} }), (e) => e.message === 'llm_request_failed')
  assert.equal(llm.makeLlmClient({}), null)
  assert.ok(llm.makeLlmClient({ ANTHROPIC_API_KEY: 'k' }))
  assert.ok(llm.makeLlmClient({ VERCEL_ANTHROPIC_API_KEY: 'k' }))
})

// ---- format ---------------------------------------------------------------------------------------------------------------
test('markdown: Approval-Pack format (Decision / Evidence / Cost / How we verify), needs-you section, numbers, notes', async () => {
  const client = stubClient([item({})], { rejected: [], notes: ['Thin data'] })
  const a = await analyze.analyzeWeek(client, DATA)
  const md = format.renderMarkdown(DATA, a, 'done', 'https://example.com/dashboard')
  for (const s of ['# Monday report: week of 2026-12-07', '## Needs you', '- Decision: Ask Mike', '- Evidence: Sessions were 10', '- Cost: Ten minutes', '- How we verify: The crew page', '## Numbers', '| ga4 | sessions |', '## Competitor scans', 'Company A: 10 to 12 pages', '## Notes', 'Thin data', 'https://example.com/dashboard']) assert.ok(md.includes(s), s)
  assert.match(format.renderMarkdown(DATA, null, 'skipped', 'u'), /No analysis this week/)
  assert.match(format.renderMarkdown(DATA, null, 'failed', 'u'), /could not be written/)
})

test('email html escapes everything that came from a model or the queue', () => {
  const html = format.markdownToHtml('# Title\n- <script>alert(1)</script> **bold**\n\n## H2\ntext "quoted" & more')
  assert.ok(!html.includes('<script>'))
  assert.ok(html.includes('&lt;script&gt;'))
  assert.ok(html.includes('<b>bold</b>'))
  assert.ok(html.includes('&amp;'))
})

test('email: owner address from OWNER_EMAIL (LEAD_TO_EMAIL as fallback), send failures never throw', async () => {
  assert.equal(email.ownerEmail({ OWNER_EMAIL: 'owner@example.com' }), 'owner@example.com')
  assert.equal(email.ownerEmail({ LEAD_TO_EMAIL: 'lead@example.com' }), 'lead@example.com')
  assert.equal(email.ownerEmail({ OWNER_EMAIL: 'not an email' }), null)
  assert.equal(email.ownerEmail({}), null)
  const sent = []
  assert.equal(await email.sendReportEmail({ send: async (x) => { sent.push(x) }, to: 'o@example.com', weekStart: '2026-12-07', markdown: '# x\n- a' }), true)
  assert.match(sent[0].subject, /2026-12-07/)
  assert.equal(sent[0].to, 'o@example.com')
  assert.ok(sent[0].html.includes('<h1>'))
  assert.equal(await email.sendReportEmail({ send: async () => ({ error: { name: 'x' } }), to: 'o@example.com', weekStart: 'w', markdown: 'm' }), false)
  assert.equal(await email.sendReportEmail({ send: async () => { throw new Error('down') }, to: 'o@example.com', weekStart: 'w', markdown: 'm' }), false)
})

// ---- orchestration --------------------------------------------------------------------------------------------------------
test('build: no key = numbers only (skipped); an analysis failure = failed, report still complete', async () => {
  const none = await index.buildWeeklyReport({ deps: okDeps(), llm: null, weekStart: '2026-12-09' })
  assert.equal(none.week_start, '2026-12-07')
  assert.equal(none.analysis_status, 'skipped')
  assert.match(none.markdown, /## Numbers/)
  const bad = await index.buildWeeklyReport({ deps: okDeps(), llm: { beta: { messages: { create: async () => { throw new Error('x') } } }, messages: {} }, weekStart: '2026-12-07' })
  assert.equal(bad.analysis_status, 'failed')
  assert.match(bad.markdown, /## Numbers/)
  const off = await index.buildWeeklyReport({ deps: okDeps(), llm: stubClient([], { rejected: [], notes: [] }), weekStart: '2026-12-07', analyze: false })
  assert.equal(off.analysis_status, 'skipped')
})

test('run: saves the report, stores a copy in brain-files, emails the owner once, and is idempotent per week', async () => {
  const db = fakeSupabase()
  const sent = []
  const base = { client: db, deps: okDeps(), llm: stubClient([item({})], { rejected: [], notes: [] }), weekStart: '2026-12-07', env: { OWNER_EMAIL: 'owner@example.com' }, send: async (m) => { sent.push(m) } }
  const r = await index.runWeeklyReport(base)
  assert.deepEqual({ ok: r.ok, week: r.week_start, analysis: r.analysis, items: r.items, emailed: r.emailed, stored: r.stored_file }, { ok: true, week: '2026-12-07', analysis: 'done', items: 1, emailed: true, stored: true })
  const row = db.table('weekly_reports')[0]
  assert.equal(row.week_start, '2026-12-07')
  assert.match(row.summary_md, /Decision: Ask Mike/)
  assert.equal(row.data.analysis_status, 'done')
  assert.ok(row.emailed_at)
  assert.equal(db.storageCalls.filter((c) => c.op === 'upload')[0].bucket, 'brain-files')
  assert.equal(db.table('brain_files')[0].department, 'marketing-insights')
  assert.equal(sent.length, 1)
  const again = await index.runWeeklyReport(base)
  assert.equal(again.skipped, 'already_sent')
  assert.equal(sent.length, 1, 'cron retries never send twice')
  assert.equal((await index.runWeeklyReport({ ...base, force: true })).emailed, true)
  assert.equal(sent.length, 2)
})

test('run: no OWNER_EMAIL, no send function, send=false, failing send and failing storage all leave a saved report', async () => {
  const run = (over) => index.runWeeklyReport({ client: fakeSupabase(over.db ?? {}), deps: okDeps(), llm: null, weekStart: '2026-12-07', env: { OWNER_EMAIL: 'owner@example.com' }, send: async () => {}, ...over })
  assert.equal((await run({ env: {} })).emailed, false)
  assert.equal((await run({ send: undefined })).emailed, false)
  assert.equal((await run({ sendEmail: false })).emailed, false)
  const failing = await run({ send: async () => { throw new Error('down') } })
  assert.equal(failing.emailed, false)
  const noStorage = await run({ db: { storageError: { statusCode: 500 } } })
  assert.equal(noStorage.stored_file, false)
  assert.equal(noStorage.ok, true)
  const db = fakeSupabase()
  await index.runWeeklyReport({ client: db, deps: okDeps(), llm: null, weekStart: '2026-12-07', env: {}, send: undefined })
  assert.equal(db.table('weekly_reports')[0].emailed_at ?? null, null, 'not marked emailed when nothing was sent')
})

// ---- route ----------------------------------------------------------------------------------------------------------------
function loadRoute({ secret = 'cron-secret', supabase = fakeSupabase(), env = {} } = {}) {
  const sent = []
  class Resend { constructor(key) { this.key = key } get emails() { return { send: async (m) => { sent.push(m); return { data: { id: 'x' } } } } } }
  const mod = loadTs('src/app/api/report/weekly/route.ts', {
    cache: new Map(),
    env: { CRON_SECRET: secret, OWNER_EMAIL: 'owner@example.com', RESEND_API_KEY: 'resend-key', ...env },
    mocks: {
      ...mocks,
      'next/server': { NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) } },
      resend: { Resend },
      '@/lib/data-store/server-client': { serverSupabase: () => supabase },
      '@/lib/reports/deps': { supabaseDeps: () => okDeps() },
      '@/lib/reports/llm': { makeLlmClient: () => null },
    },
  })
  return { GET: mod.GET, sent }
}
const req = (path = '', auth = 'Bearer cron-secret') => new Request(`https://example.com/api/report/weekly${path}`, { headers: auth ? { authorization: auth } : {} })

test('route: same auth pattern as the other crons (503 unset, 401 wrong, 400 bad week, 503 no database)', async () => {
  assert.equal((await loadRoute({ secret: '' }).GET(req())).status, 503)
  assert.equal((await loadRoute().GET(req('', 'Bearer nope'))).status, 401)
  assert.equal((await loadRoute().GET(req('', ''))).status, 401)
  assert.equal((await loadRoute().GET(req('?week=tomorrow'))).status, 400)
  assert.equal((await loadRoute({ supabase: null }).GET(req())).status, 503)
})

test('route: builds the report, emails the owner through Resend, answers with fixed fields only', async () => {
  const r = loadRoute()
  const res = await r.GET(req('?week=2026-12-07'))
  assert.equal(res.status, 200)
  assert.deepEqual(Object.keys(res.body).sort(), ['analysis', 'emailed', 'items', 'ok', 'stored_file', 'week_start'])
  assert.equal(res.body.analysis, 'skipped')
  assert.equal(res.body.emailed, true)
  assert.equal(r.sent[0].to, 'owner@example.com')
  const dry = loadRoute()
  assert.equal((await dry.GET(req('?send=0'))).body.emailed, false)
  assert.equal(dry.sent.length, 0)
})

test('route: a missing table answers with the setup hint, any other failure with a fixed message', async () => {
  const missing = fakeSupabase({ fail: () => ({ code: 'PGRST205' }) })
  const res = await loadRoute({ supabase: missing }).GET(req())
  assert.equal(res.status, 503)
  assert.equal(res.body.setup, 'tables_missing')
  const boom = fakeSupabase({ fail: () => ({ code: 'XX000' }) })
  const res2 = await loadRoute({ supabase: boom }).GET(req())
  assert.equal(res2.status, 500)
  assert.deepEqual(res2.body, { ok: false, error: 'report failed' })
})
