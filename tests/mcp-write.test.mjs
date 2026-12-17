// Brain MCP write tools (memory, skills, folders, files, queue, facts, reports, rankings, keyword ideas), the
// initialize instructions and the skill prompts. In-memory fake Supabase only; nothing real is ever called.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const cache = new Map()
const server = loadTs('src/lib/mcp/server.ts', { cache })

const DEPTS = ['marketing', 'marketing-research', 'website', 'website-repairs', 'ads', 'operations'].map((slug) => ({ slug, name: slug, parent: null, description: null }))
const UUID = '11111111-2222-3333-4444-555555555555'
const qrow = (over = {}) => ({
  id: 'AP-001', title: 'Typical install time', detail: null, evidence: null, source: 'x', area: 'website', lane: 'fact', priority: 3, status: 'needs_fact',
  facts_needed: ['typical_install_time'], decision_question: null, target_files: [], verify: null, metric: null, links: [], wp: 'I',
  decision: null, decided_by: null, decided_at: null, runtime_status: null, pr_url: null, shipped_at: null, note: null, origin: 'brain-data', synced_at: null, updated_at: 'x', ...over,
})

const mk = (tables = {}, opts = {}) => fakeSupabase({ tables: { departments: DEPTS, ...tables }, ...opts })
async function call(client, name, args = {}, ctx = {}) {
  const r = await server.callTool(name, args, { getClient: () => client, ...ctx })
  assert.ok(!('__unknownTool' in r), `unknown tool ${name}`)
  return { isError: r.isError === true, out: JSON.parse(r.content[0].text) }
}

test('tools/list exposes every brain tool, with readOnlyHint false on the writers only', async () => {
  const res = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { getClient: () => null })
  const byName = Object.fromEntries(res.result.tools.map((t) => [t.name, t]))
  const want = ['context_pack', 'memory_save', 'memory_list', 'memory_archive', 'skill_save', 'skill_list', 'skill_get', 'folder_list', 'file_save', 'file_list', 'queue_list', 'queue_add', 'queue_answer_fact', 'queue_decide', 'facts_list', 'report_latest', 'autoship_status', 'rankings_local', 'keyword_ideas']
  for (const n of want) assert.ok(byName[n], `missing ${n}`)
  for (const n of ['memory_save', 'memory_archive', 'skill_save', 'file_save', 'queue_add', 'queue_answer_fact', 'queue_decide']) assert.equal(byName[n].annotations.readOnlyHint, false, n)
  for (const n of ['context_pack', 'memory_list', 'skill_get', 'queue_list', 'brain_search', 'keyword_ideas']) assert.equal(byName[n].annotations.readOnlyHint, true, n)
  // every tool says whether it reaches outside the brain; only the ones that send the caller's words elsewhere do
  for (const t of res.result.tools) assert.equal(typeof t.annotations.openWorldHint, 'boolean', t.name)
  const open = res.result.tools.filter((t) => t.annotations.openWorldHint).map((t) => t.name).filter((n) => !n.startsWith('tesseract_') && !n.startsWith('eden_'))
  assert.deepEqual(open.sort(), ['ad_create_paused', 'ad_go_live', 'ad_pause', 'competitor_analyze', 'fb_ad_form_draft', 'fb_ad_form_switch', 'fb_form_create', 'fb_form_draft', 'fb_form_list', 'keyword_ideas'])
  for (const n of ['context_pack', 'business_snapshot', 'leads_recent', 'ad_metrics_summary', 'queue_list']) assert.equal(byName[n].annotations.openWorldHint, false, n)
  // the cockpit list keeps the plain shape (no annotations) so it can be passed to the Anthropic API unchanged
  for (const t of server.toolList()) assert.deepEqual(Object.keys(t).sort(), ['description', 'inputSchema', 'name'])
  assert.ok(server.toolList().length >= 29)
})

test('initialize carries instructions that start with context_pack and list the hard rules; protocol is negotiated', async () => {
  const ctx = { getClient: () => null }
  const r = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, ctx)
  assert.equal(r.result.protocolVersion, '2025-03-26')
  assert.deepEqual(r.result.capabilities, { tools: {}, prompts: {} })
  const ins = r.result.instructions
  assert.match(ins, /call context_pack first/i)
  assert.match(ins, /Illinois is exterior-only/)
  assert.match(ins, /Never invent facts/)
  const old = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, ctx)
  assert.equal(old.result.protocolVersion, '2024-11-05')
  const none = await server.handleMessage({ jsonrpc: '2.0', id: 3, method: 'initialize', params: {} }, ctx)
  assert.equal(none.result.protocolVersion, '2024-11-05')
})

test('memory_save stores a fact, refuses duplicates and secrets, and context_pack returns it with the rules', async () => {
  const c = mk()
  const a = await call(c, 'memory_save', { kind: 'decision', title: 'Missouri only for the roofing ad', body: 'Decided Dec 1.', department: 'ads', tags: ['meta'] })
  assert.equal(a.out.saved, true)
  const row = c.table('brain_memory')[0]
  assert.equal(row.created_by, 'mcp')
  assert.equal(row.department, 'ads')
  const dup = await call(c, 'memory_save', { kind: 'decision', title: 'missouri only for the roofing ad' })
  assert.equal(dup.out.saved, false)
  assert.ok(dup.out.duplicate_of)
  assert.equal(c.table('brain_memory').length, 1)

  const secret = await call(c, 'memory_save', { kind: 'note', title: 'key', body: 'use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' })
  assert.equal(secret.isError, true)
  assert.equal(secret.out.error, 'invalid_input')
  assert.match(secret.out.reason, /secret/)
  assert.equal(c.table('brain_memory').length, 1)

  const pack = await call(c, 'context_pack')
  assert.match(pack.out.markdown, /Missouri only for the roofing ad/)
  assert.ok(pack.out.rules.some((r) => /Illinois/.test(r)))
})

test('memory_save validates kind, title and department', async () => {
  const c = mk()
  assert.equal((await call(c, 'memory_save', { kind: 'bogus', title: 'x' })).out.error, 'invalid_input')
  assert.equal((await call(c, 'memory_save', { kind: 'note', title: '  ' })).out.error, 'invalid_input')
  const dept = await call(c, 'memory_save', { kind: 'note', title: 'x', department: 'not-a-folder' })
  assert.match(dept.out.reason, /unknown_department/)
  assert.equal(c.table('brain_memory').length, 0)
})

test('memory_list filters and memory_archive retires an entry', async () => {
  const c = mk({ brain_memory: [
    { id: UUID, kind: 'fact', department: 'ads', title: 'Budget', body: 'b', tags: [], created_by: 'mcp', created_at: '2026-12-01', updated_at: '2026-12-01', archived: false },
    { id: '99999999-2222-3333-4444-555555555555', kind: 'note', department: null, title: 'Other', body: '', tags: [], created_by: 'mcp', created_at: '2026-12-01', updated_at: '2026-12-01', archived: false },
  ] })
  const l = await call(c, 'memory_list', { kind: 'fact' })
  assert.equal(l.out.count, 1)
  assert.equal((await call(c, 'memory_archive', { id: 'nope' })).out.error, 'invalid_input')
  assert.equal((await call(c, 'memory_archive', { id: UUID })).out.archived, true)
  assert.equal((await call(c, 'memory_list', {})).out.count, 1)
})

test('skills: save, list, get, replace by name; steps required; secrets refused', async () => {
  const c = mk()
  const s = await call(c, 'skill_save', { name: 'weekly-competitor-check', description: 'Check competitors', when_to_use: 'Mondays', steps: '1. context_pack\n2. competitor_intel', department: 'marketing-research' })
  assert.equal(s.out.saved, true)
  assert.equal((await call(c, 'skill_save', { name: 'Bad Name', steps: 'x' })).out.error, 'invalid_input')
  assert.equal((await call(c, 'skill_save', { name: 'empty', steps: '' })).out.error, 'invalid_input')
  assert.equal((await call(c, 'skill_save', { name: 'leaky', steps: 'password: hunter2hunter2hunter2' })).out.error, 'invalid_input')
  const l = await call(c, 'skill_list', {})
  assert.deepEqual(l.out.skills.map((x) => x.name), ['weekly-competitor-check'])
  const g = await call(c, 'skill_get', { name: 'weekly-competitor-check' })
  assert.match(g.out.skill.steps, /competitor_intel/)
  assert.equal((await call(c, 'skill_get', { name: 'missing' })).out.found, false)
})

test('every saved skill is an MCP prompt; prompts/get returns the steps as a user message', async () => {
  const c = mk()
  await call(c, 'skill_save', { name: 'weekly-competitor-check', description: 'Check competitors', steps: 'Step one.' })
  const ctx = { getClient: () => c }
  const list = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'prompts/list' }, ctx)
  assert.equal(list.result.prompts[0].name, 'weekly-competitor-check')
  assert.equal(list.result.prompts[0].arguments[0].name, 'input')
  const got = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'prompts/get', params: { name: 'weekly-competitor-check', arguments: { input: 'focus on Ballwin' } } }, ctx)
  const text = got.result.messages[0].content.text
  assert.equal(got.result.messages[0].role, 'user')
  assert.match(text, /context_pack/)
  assert.match(text, /Step one\./)
  assert.match(text, /focus on Ballwin/)
  const bad = await server.handleMessage({ jsonrpc: '2.0', id: 3, method: 'prompts/get', params: { name: 'nope' } }, ctx)
  assert.equal(bad.error.code, -32602)
  // without a database the menu is empty, not an error
  const empty = await server.handleMessage({ jsonrpc: '2.0', id: 4, method: 'prompts/list' }, { getClient: () => null })
  assert.deepEqual(empty.result.prompts, [])
})

test('folder_list counts memory, skills and files per department', async () => {
  const c = mk()
  await call(c, 'memory_save', { kind: 'note', title: 'n1', department: 'ads' })
  await call(c, 'skill_save', { name: 's1', steps: 'x', department: 'ads' })
  await call(c, 'file_save', { department: 'ads', title: 'Report', content: '# hi' })
  const f = await call(c, 'folder_list')
  const ads = f.out.folders.find((x) => x.slug === 'ads')
  assert.deepEqual([ads.memory, ads.skills, ads.files], [1, 1, 1])
  assert.equal(f.out.folders.find((x) => x.slug === 'website').files, 0)
})

test('file_save uploads text to the private bucket, indexes it, and file_list can sign links; bad input refused', async () => {
  const c = mk()
  const s = await call(c, 'file_save', { department: 'marketing-research', title: 'Competitor notes', content: 'a,b\n1,2', mime: 'text/csv', filename: 'notes.csv' })
  assert.equal(s.out.saved, true)
  assert.equal(c.storageCalls[0].bucket, 'brain-files')
  assert.match(c.storageCalls[0].path, /^marketing-research\/\d{4}-\d{2}-\d{2}\/.+-notes\.csv$/)
  assert.equal(c.table('brain_files')[0].source, 'mcp')
  const l = await call(c, 'file_list', { with_links: true })
  assert.equal(l.out.count, 1)
  assert.match(l.out.files[0].link, /^https:\/\/signed\.example\.com\//)
  assert.equal((await call(c, 'file_list', {})).out.files[0].link, undefined)
  for (const bad of [
    { department: 'nope', title: 't', content: 'x' },
    { department: 'ads', title: '', content: 'x' },
    { department: 'ads', title: 't', content: '' },
    { department: 'ads', title: 't', content: 'x', mime: 'application/zip' },
    { department: 'ads', title: 't', content: 'x'.repeat(1_000_001) },
    { department: 'ads', title: 't', content: '-----BEGIN PRIVATE KEY-----\nabc' },
  ]) {
    const r = await call(c, 'file_save', bad)
    assert.equal(r.isError, true, JSON.stringify(bad).slice(0, 60))
    assert.equal(r.out.error, 'invalid_input')
  }
  assert.equal(c.table('brain_files').length, 1)
})

test('queue_add creates MCP-n items with the right status per lane and validates input', async () => {
  const c = mk({ work_queue: [qrow({ id: 'MCP-4', lane: 'auto', status: 'queued', facts_needed: [] })] })
  const auto = await call(c, 'queue_add', { title: 'Add review link to footer', area: 'website', lane: 'auto', priority: 2, target_files: ['src/components/footer.tsx'], links: ['https://example.com/x', 'javascript:alert(1)'] })
  assert.equal(auto.out.id, 'MCP-5')
  assert.equal(auto.out.status, 'queued')
  const stored = c.table('work_queue').find((r) => r.id === 'MCP-5')
  assert.equal(stored.origin, 'mcp')
  assert.equal(stored.priority, 2)
  assert.deepEqual(stored.links, ['https://example.com/x'])
  const fact = await call(c, 'queue_add', { title: 'Show senior discount', area: 'website', lane: 'fact', facts_needed: ['senior_discount'] })
  assert.equal(fact.out.status, 'needs_fact')
  const dec = await call(c, 'queue_add', { title: 'Claim denied page', area: 'website', lane: 'decision', decision_question: 'Publish it?' })
  assert.equal(dec.out.status, 'needs_decision')
  for (const bad of [
    { title: '', area: 'website', lane: 'auto' },
    { title: 't', area: 'nowhere', lane: 'auto' },
    { title: 't', area: 'website', lane: 'whenever' },
    { title: 't', area: 'website', lane: 'fact' },
    { title: 't', area: 'website', lane: 'decision' },
    { title: 't', area: 'website', lane: 'auto', target_files: ['../etc/passwd'] },
    { title: 't', area: 'website', lane: 'fact', facts_needed: ['Bad Key'] },
    { title: 't', area: 'website', lane: 'auto', detail: 'Bearer abcdefghijklmnopqrstuvwxyz012345' },
  ]) {
    const r = await call(c, 'queue_add', bad)
    assert.equal(r.isError, true, JSON.stringify(bad))
  }
})

test('queue_add on a fact item whose fact is already set is ready right away', async () => {
  const c = mk({ site_facts: [{ key: 'repair_coupon', value: 'Mike wording', note: null, set_by: 'mcp', set_at: 'x' }] })
  const r = await call(c, 'queue_add', { title: 'Repair coupon block', area: 'website', lane: 'fact', facts_needed: ['repair_coupon'] })
  assert.equal(r.out.status, 'queued')
  assert.equal(r.out.runtime_status, 'ready')
})

test('queue_answer_fact saves the fact and makes waiting items ready; empty and secret values refused', async () => {
  const c = mk({ work_queue: [qrow()] })
  assert.equal((await call(c, 'queue_answer_fact', { key: 'typical_install_time', value: '' })).isError, true)
  assert.equal((await call(c, 'queue_answer_fact', { key: 'Bad Key', value: 'x' })).isError, true)
  assert.equal((await call(c, 'queue_answer_fact', { key: 'typical_install_time', value: 'token: abcdefghijklmnopqrstuvwxyz' })).isError, true)
  // the same content rules the facts job and the site apply: refused now, nothing saved
  const money = await call(c, 'queue_answer_fact', { key: 'repair_coupon', value: '$100 off any repair' })
  assert.equal(money.isError, true)
  assert.match(JSON.stringify(money), /not_publishable/)
  assert.equal(c.table('site_facts').find((x) => x.key === 'repair_coupon'), undefined)
  const r = await call(c, 'queue_answer_fact', { key: 'typical_install_time', value: 'Most roofs take 1 to 2 days, weather permitting', note: 'Mike, Dec 1 call' })
  assert.equal(r.out.saved, true)
  assert.deepEqual(r.out.now_ready, ['AP-001'])
  assert.equal(r.out.in_site_facts_file, true)
  const f = c.table('site_facts').find((x) => x.key === 'typical_install_time')
  assert.equal(f.set_by, 'mcp')
  assert.equal(c.table('work_queue')[0].runtime_status, 'ready')
  const facts = await call(c, 'facts_list')
  const row = facts.out.facts.find((x) => x.key === 'typical_install_time')
  assert.equal(row.set, true)
  assert.equal(facts.out.facts.find((x) => x.key === 'senior_discount').set, false)
})

test('queue_decide records yes/no; no declines; unknown id reports found:false', async () => {
  const c = mk({ work_queue: [
    qrow({ id: 'JB-001', lane: 'decision', status: 'needs_decision', facts_needed: [], decision_question: 'Publish?' }),
    qrow({ id: 'CR-001', lane: 'decision', status: 'needs_decision', facts_needed: [], decision_question: 'Offer?' }),
  ] })
  const yes = await call(c, 'queue_decide', { id: 'JB-001', decision: 'yes' })
  assert.equal(yes.out.decision, 'yes')
  assert.equal(yes.out.runtime_status, 'ready')
  const no = await call(c, 'queue_decide', { id: 'CR-001', decision: 'no' })
  assert.equal(no.out.runtime_status, 'declined')
  assert.equal((await call(c, 'queue_decide', { id: 'ZZ-999', decision: 'yes' })).out.found, false)
  assert.equal((await call(c, 'queue_decide', { id: 'JB-001', decision: 'maybe' })).isError, true)
  assert.equal((await call(c, 'queue_decide', { id: 'not an id', decision: 'yes' })).isError, true)
  assert.equal(c.table('work_queue').find((r) => r.id === 'JB-001').decided_by, 'mcp')
})

test('queue_list hides closed items by default and flags missing facts', async () => {
  const c = mk({ work_queue: [
    qrow({ id: 'AP-001' }),
    qrow({ id: 'GP-08', lane: 'auto', status: 'queued', facts_needed: [] }),
    qrow({ id: 'GP-03', lane: 'auto', status: 'done', facts_needed: [] }),
    qrow({ id: 'GP-07', lane: 'auto', status: 'queued', facts_needed: [], runtime_status: 'shipped' }),
  ] })
  const open = await call(c, 'queue_list', {})
  assert.deepEqual(open.out.items.map((i) => i.id).sort(), ['AP-001', 'GP-08'])
  assert.deepEqual(open.out.items.find((i) => i.id === 'AP-001').facts_missing, ['typical_install_time'])
  assert.equal((await call(c, 'queue_list', { open_only: false })).out.total, 4)
  assert.deepEqual((await call(c, 'queue_list', { lane: 'auto' })).out.items.map((i) => i.id), ['GP-08'])
})

test('autoship_status reports runs, rollbacks and the next item', async () => {
  const now = new Date().toISOString()
  const c = mk({
    work_queue: [qrow({ id: 'GP-08', lane: 'auto', status: 'queued', facts_needed: [], priority: 2 })],
    autoship_runs: [
      { id: 'r1', queue_id: 'GP-01', branch: 'autoship/GP-01', pr_number: 7, state: 'rolled_back', detail: 'smoke failed', created_at: now, updated_at: now },
      { id: 'r2', queue_id: 'GP-02', branch: 'autoship/GP-02', pr_number: 8, state: 'rolled_back', detail: null, created_at: now, updated_at: now },
    ],
  })
  const s = await call(c, 'autoship_status', {})
  assert.equal(s.out.rollbacks_last_7_days, 2)
  assert.equal(s.out.paused_by_rollbacks, true)
  assert.equal(s.out.next_item.id, 'GP-08')
  assert.equal(s.out.runs.length, 2)
})

test('report_latest returns the newest report and omits raw data unless asked', async () => {
  const c = mk({ weekly_reports: [
    { id: 'a', week_start: '2026-11-24', summary_md: 'old', data: {}, emailed_at: null, created_at: '2026-11-24T11:00:00Z' },
    { id: 'b', week_start: '2026-12-01', summary_md: '# Monday report', data: { leads: 3 }, emailed_at: '2026-12-01T11:05:00Z', created_at: '2026-12-01T11:00:00Z' },
  ] })
  const r = await call(c, 'report_latest', {})
  assert.equal(r.out.week_start, '2026-12-01')
  assert.equal(r.out.data, undefined)
  assert.deepEqual((await call(c, 'report_latest', { include_data: true })).out.data, { leads: 3 })
  const none = await call(mk(), 'report_latest', {})
  assert.equal(none.out.found, false)
})

test('rankings_local reads only Local Falcon metrics (API pull and CSV import) and explains an empty result', async () => {
  const today = new Date().toISOString().slice(0, 10)
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
  const c = mk({ metrics_daily: [
    { metric_date: yesterday, source: 'local_falcon_import', metric: 'arp', dimension: 'roofing near me [2026-11-01..2026-11-30]', value: 5.1 },
    { metric_date: today, source: 'local_falcon', metric: 'avg_rank', dimension: 'Kirkwood', value: 4.2 },
    { metric_date: today, source: 'ga4', metric: 'sessions', dimension: '', value: 90 },
  ] })
  const r = await call(c, 'rankings_local', {})
  assert.equal(r.out.count, 2)
  assert.deepEqual(r.out.rankings[0], { date: today, metric: 'avg_rank', area: 'Kirkwood', value: 4.2, source: 'api' })
  assert.equal(r.out.rankings[1].source, 'import')
  const empty = await call(mk(), 'rankings_local', {})
  assert.equal(empty.out.count, 0)
  assert.match(empty.out.hint, /LOCAL_FALCON_API_KEY/)
})

test('rankings_local puts the scan center and radius on each ranking and never lists them as rankings', async () => {
  const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)
  const row = (date, metric, value, source = 'local_falcon') => ({ metric_date: date, source, metric, dimension: 'roof repair (9x9)', value })
  const c = mk({ metrics_daily: [
    row(day(1), 'arp', 4), row(day(1), 'solv', 35.8), row(day(1), 'center_lat', 38.1235), row(day(1), 'center_lng', -90.7654), row(day(1), 'radius_mi', 5),
    row(day(3), 'arp', 6), // saved before settings were kept
    row(day(1), 'arp', 5, 'local_falcon_import'), // a CSV import is not that scan
  ] })
  const settings = { center_lat: 38.1235, center_lng: -90.7654, radius_mi: 5 }
  const all = (await call(c, 'rankings_local', {})).out
  assert.equal(all.count, 4)
  assert.deepEqual([...new Set(all.rankings.map((r) => r.metric))].sort(), ['arp', 'solv'])
  for (const r of all.rankings) assert.deepEqual(r.scan_settings, r.source === 'api' && r.date === day(1) ? settings : undefined)
  assert.match(all.note, /center and radius/)
  // still attached when only one metric is asked for
  const solv = (await call(c, 'rankings_local', { metric: 'solv' })).out
  assert.deepEqual(solv.rankings.map((r) => [r.value, r.scan_settings]), [[35.8, settings]])
  // the limit counts rankings, not setting rows
  assert.equal((await call(c, 'rankings_local', { limit: 2 })).out.count, 2)
})

test('keyword_ideas needs no database, reports not configured, and never calls the network without keys', async () => {
  let fetched = 0
  const fetchImpl = async () => { fetched++; return new Response('{}') }
  const r = await call(null, 'keyword_ideas', { seeds: ['roof repair st louis'] }, { env: {}, fetchImpl })
  assert.equal(r.isError, false)
  assert.equal(r.out.configured, false)
  assert.match(r.out.hint, /GOOGLE_ADS_REFRESH_TOKEN/)
  assert.doesNotMatch(r.out.hint, /DEVELOPER_TOKEN/)
  assert.equal(fetched, 0)
  const bad = await call(null, 'keyword_ideas', { seeds: [] }, { env: {} })
  assert.equal(bad.out.ok, false)
})

test('a missing table or no database is a clear tool result, and unknown tools stay unknown', async () => {
  const none = await server.callTool('memory_list', {}, { getClient: () => null })
  assert.equal(none.isError, true)
  assert.equal(JSON.parse(none.content[0].text).error, 'not_set_up')
  const missing = mk({}, { fail: () => ({ code: 'PGRST205' }) })
  const m = await call(missing, 'queue_list', {})
  assert.equal(m.out.error, 'tables_not_set_up')
  const unk = await server.callTool('nope', {}, { getClient: () => null })
  assert.ok('__unknownTool' in unk)
})

test('tools.ts and tools-*.ts never select * and never log', async () => {
  const fs = await import('node:fs')
  for (const f of ['tools', 'tools-shared', 'tools-memory', 'tools-skills', 'tools-files', 'tools-queue', 'tools-data']) {
    const src = fs.readFileSync(new URL(`../src/lib/mcp/${f}.ts`, import.meta.url), 'utf8')
    assert.ok(!/select\(\s*['"`]\*/.test(src), `${f} selects *`)
    assert.ok(!/console\./.test(src), `${f} logs`)
  }
})
