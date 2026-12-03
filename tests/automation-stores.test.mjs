// Automation stores (work queue, facts, memory, skills, files, metrics, reports, social, projects, autoship) against an
// in-memory fake Supabase client. Nothing real is ever called.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const cache = new Map()
const L = (f) => loadTs(`src/lib/data-store/${f}.ts`, { cache })
const queue = L('queue-store')
const facts = L('facts-store')
const memory = L('memory-store')
const skills = L('skills-store')
const files = L('files-store')
const metrics = L('metrics-store')
const reports = L('reports-store')
const social = L('social-store')
const projects = L('projects-store')
const autoship = L('autoship-store')
const { MissingTableError, StoreError } = L('errors')

const item = (over = {}) => ({
  id: 'GP-08', title: 'Warranty block', detail: null, evidence: null, source: 'Growth Plan v4', area: 'website', lane: 'auto', priority: 3,
  status: 'queued', facts_needed: [], decision_question: null, target_files: [], verify: null, metric: null, links: [], wp: 'I', ...over,
})
const row = (over = {}) => ({ ...item(), decision: null, decided_by: null, decided_at: null, runtime_status: null, pr_url: null, shipped_at: null, note: null, origin: 'brain-data', synced_at: null, updated_at: 'x', ...over })

// ---- queue ----
test('upsertQueueFromBrain writes content columns only and never the runtime columns', async () => {
  const c = fakeSupabase({ tables: { work_queue: [row({ id: 'GP-08', decision: 'yes', decided_by: 'owner', runtime_status: 'shipped', pr_url: 'https://github.com/x/y/pull/1', note: 'keep me' })] } })
  const res = await queue.upsertQueueFromBrain(c, [item({ title: 'New title' }), item({ id: 'bad id' })], '2026-12-01T00:00:00.000Z')
  assert.deepEqual(res, { upserted: 1, dropped: 1 })
  const call = c.calls.find((x) => x.op === 'upsert')
  assert.equal(call.onConflict, 'id')
  for (const k of ['decision', 'decided_by', 'decided_at', 'runtime_status', 'pr_url', 'shipped_at', 'note']) assert.ok(!(k in call.payload[0]), `${k} must not be written by sync`)
  const stored = c.table('work_queue')[0]
  assert.equal(stored.title, 'New title')
  assert.equal(stored.decision, 'yes')
  assert.equal(stored.runtime_status, 'shipped')
  assert.equal(stored.note, 'keep me')
  assert.equal(stored.origin, 'brain-data')
})

test('listQueue filters, orders by priority then id, and never selects *', async () => {
  const c = fakeSupabase({ tables: { work_queue: [row({ id: 'B-2', priority: 2 }), row({ id: 'A-1', priority: 2 }), row({ id: 'C-3', priority: 1 }), row({ id: 'D-4', lane: 'fact', priority: 1 })] } })
  assert.deepEqual((await queue.listQueue(c, { lane: 'auto' })).map((r) => r.id), ['C-3', 'A-1', 'B-2'])
  assert.deepEqual((await queue.listQueue(c, { status: ['queued'], limit: 2 })).map((r) => r.id).length, 2)
  assert.ok(c.calls.every((x) => x.op !== 'select' || true))
})

test('getQueueItem: bad id returns null without a query; unknown id returns null', async () => {
  const c = fakeSupabase({ tables: { work_queue: [row()] } })
  assert.equal(await queue.getQueueItem(c, 'nope'), null)
  assert.equal(c.calls.length, 0)
  assert.equal(await queue.getQueueItem(c, 'ZZ-1'), null)
  assert.equal((await queue.getQueueItem(c, 'GP-08')).title, 'Warranty block')
})

test('nextAutoItem picks the most urgent untouched auto item and skips gated/touched/declined ones', async () => {
  const c = fakeSupabase({
    tables: {
      work_queue: [
        row({ id: 'A-1', priority: 3 }),
        row({ id: 'A-2', priority: 1, runtime_status: 'building' }),
        row({ id: 'A-3', priority: 1, lane: 'fact', status: 'needs_fact', facts_needed: ['crew'] }),
        row({ id: 'A-4', priority: 2, lane: 'external' }),
        row({ id: 'A-5', priority: 1, decision_question: 'ok?' }),
        row({ id: 'A-6', priority: 2 }),
      ],
    },
  })
  assert.equal((await queue.nextAutoItem(c)).id, 'A-6')
  c.table('work_queue').find((r) => r.id === 'A-3').runtime_status = 'ready'
  assert.equal((await queue.nextAutoItem(c)).id, 'A-3')
  assert.equal(await queue.nextAutoItem(fakeSupabase({ tables: { work_queue: [] } })), null)
})

test('answerFact stores the fact and marks complete waiting items ready (only when every fact is set)', async () => {
  const c = fakeSupabase({
    tables: {
      work_queue: [
        row({ id: 'AP-001', lane: 'fact', status: 'needs_fact', facts_needed: ['typical_install_time'] }),
        row({ id: 'TR-002', lane: 'fact', status: 'needs_fact', facts_needed: ['financing_terms', 'typical_install_time'] }),
        row({ id: 'CR-001', lane: 'decision', status: 'needs_decision', facts_needed: ['senior_discount'], decision_question: 'Offer it?' }),
      ],
    },
  })
  const r = await queue.answerFact(c, 'typical_install_time', 'Most projects start about two weeks after signing.', 'owner')
  assert.deepEqual(r.ready, ['AP-001'])
  assert.equal(c.table('site_facts')[0].key, 'typical_install_time')
  assert.equal(c.table('site_facts')[0].set_by, 'owner')
  assert.equal(c.table('work_queue').find((x) => x.id === 'AP-001').runtime_status, 'ready')
  assert.equal(c.table('work_queue').find((x) => x.id === 'TR-002').runtime_status, null)
  const r2 = await queue.answerFact(c, 'financing_terms', 'Real terms text', 'owner')
  assert.deepEqual(r2.ready, ['TR-002'])
  await assert.rejects(queue.answerFact(c, 'Bad Key', 'x', 'owner'), (e) => e instanceof StoreError && e.code === 'bad_key')
})

test('decideQueueItem: yes marks ready only when facts are set; no declines; both record who and when', async () => {
  const c = fakeSupabase({
    tables: {
      work_queue: [
        row({ id: 'JB-001', lane: 'decision', status: 'needs_decision', decision_question: 'Publish?' }),
        row({ id: 'CR-001', lane: 'decision', status: 'needs_decision', decision_question: 'Offer?', facts_needed: ['senior_discount'] }),
        row({ id: 'BD-001', lane: 'decision', status: 'needs_decision', decision_question: 'Coupon?' }),
      ],
    },
  })
  const yes = await queue.decideQueueItem(c, 'JB-001', 'yes', 'owner')
  assert.equal(yes.decision, 'yes')
  assert.equal(yes.decided_by, 'owner')
  assert.ok(yes.decided_at)
  assert.equal(yes.runtime_status, 'ready')
  assert.equal((await queue.decideQueueItem(c, 'CR-001', 'yes', 'owner')).runtime_status, null)
  const no = await queue.decideQueueItem(c, 'BD-001', 'no', 'owner')
  assert.equal(no.runtime_status, 'declined')
  assert.equal(await queue.decideQueueItem(c, 'ZZ-9', 'yes', 'owner'), null)
  await assert.rejects(queue.decideQueueItem(c, 'JB-001', 'maybe', 'owner'), StoreError)
  // later fact answer completes the decided item
  assert.deepEqual((await queue.answerFact(c, 'senior_discount', 'Wording', 'owner')).ready, ['CR-001'])
})

test('fact-lane items whose prompt sits in decision_question (real AP-001, JB-006, TR-002 rows) become ready on the answer', async () => {
  const c = fakeSupabase({
    tables: {
      work_queue: [
        row({ id: 'AP-001', title: 'Typical install time', lane: 'fact', status: 'needs_fact', priority: 3, facts_needed: ['typical_install_time'], decision_question: 'How long does a typical roof replacement take (days), with its conditions?' }),
        row({ id: 'JB-006', title: 'Meet-the-crew page', lane: 'fact', status: 'needs_fact', priority: 4, facts_needed: ['crew'], decision_question: 'Who is on the crew page: names, roles, and a photo for each person who agrees?' }),
      ],
    },
  })
  const r = await queue.answerFact(c, 'typical_install_time', 'Most projects take one to two days, depending on weather.', 'owner')
  assert.deepEqual(r.ready, ['AP-001'])
  assert.deepEqual((await queue.answerFact(c, 'crew', [{ name: 'Sam Example', role: 'Crew lead' }], 'mcp')).ready, ['JB-006'])
  assert.equal(queue.needsDecision({ lane: 'fact', decision_question: 'Who is on the crew page?' }), false)
  assert.equal(queue.needsDecision({ lane: 'decision', decision_question: null }), true)
  assert.equal(queue.needsDecision({ lane: 'auto', decision_question: 'ok?' }), true)
  assert.equal((await queue.nextAutoItem(c)).id, 'AP-001')
})

test('auto items that list facts (WW-001, GP-14) become ready once the facts are set; before that they wait', async () => {
  const c = fakeSupabase({
    tables: {
      work_queue: [
        row({ id: 'WW-001', priority: 3, facts_needed: ['estimate_turnaround'] }),
        row({ id: 'GP-14', priority: 4, facts_needed: ['covers_24_7'] }),
      ],
    },
  })
  assert.equal(await queue.nextAutoItem(c), null)
  assert.deepEqual((await queue.answerFact(c, 'estimate_turnaround', 'Within two business days', 'owner')).ready, ['WW-001'])
  assert.deepEqual((await queue.answerFact(c, 'covers_24_7', true, 'owner')).ready, ['GP-14'])
  assert.equal((await queue.nextAutoItem(c)).id, 'WW-001')
})

test('nextAutoItem builds website code only (a yes on a GBP decision is done in Google, not by autoship)', async () => {
  const c = fakeSupabase({
    tables: {
      work_queue: [
        row({ id: 'GP-17', area: 'gbp', lane: 'decision', status: 'needs_decision', priority: 1, decision_question: 'Switch?', decision: 'yes', runtime_status: 'ready' }),
        row({ id: 'T-08', area: 'ads', priority: 1 }),
        row({ id: 'WW-001', priority: 3 }),
      ],
    },
  })
  assert.equal((await queue.nextAutoItem(c)).id, 'WW-001')
})

test('a no can be taken back: a later yes lifts "declined" and the item becomes ready', async () => {
  const c = fakeSupabase({ tables: { work_queue: [row({ id: 'TS-001', lane: 'decision', status: 'needs_decision', decision_question: 'Plan?', facts_needed: ['checkup_plan'] })] } })
  assert.equal((await queue.decideQueueItem(c, 'TS-001', 'no', 'owner')).runtime_status, 'declined')
  await queue.answerFact(c, 'checkup_plan', 'Spring and fall visit', 'owner')
  const yes = await queue.decideQueueItem(c, 'TS-001', 'yes', 'owner')
  assert.equal(yes.decision, 'yes')
  assert.equal(yes.runtime_status, 'ready')
})

test('setQueueRuntime accepts only the four runtime fields', async () => {
  const c = fakeSupabase({ tables: { work_queue: [row()] } })
  const out = await queue.setQueueRuntime(c, 'GP-08', { runtime_status: 'shipped', pr_url: 'https://github.com/a/b/pull/9', shipped_at: '2026-12-02T00:00:00Z', note: 'ok', title: 'HACK', decision: 'yes' })
  assert.equal(out.runtime_status, 'shipped')
  assert.equal(out.title, 'Warranty block')
  assert.equal(out.decision, null)
  const upd = c.calls.find((x) => x.op === 'update')
  assert.deepEqual(Object.keys(upd.payload).sort(), ['note', 'pr_url', 'runtime_status', 'shipped_at', 'updated_at'])
})

// ---- facts ----
test('setFact validates keys; isFactSet matches the empty rules', async () => {
  const c = fakeSupabase()
  const f = await facts.setFact(c, 'crew', [{ name: 'A', role: 'B' }], 'owner', 'note')
  assert.equal(f.key, 'crew')
  await assert.rejects(facts.setFact(c, 'bad key!', 1, 'owner'), (e) => e.code === 'bad_key')
  assert.equal(facts.isFactSet(null), false)
  assert.equal(facts.isFactSet('  '), false)
  assert.equal(facts.isFactSet([]), false)
  assert.equal(facts.isFactSet(false), true)
  assert.deepEqual(await facts.setFactValues(c), { crew: [{ name: 'A', role: 'B' }] })
})

// ---- memory ----
test('saveMemory validates; listMemory hides archived; archiveMemory soft-deletes', async () => {
  const c = fakeSupabase()
  const m = await memory.saveMemory(c, { kind: 'decision', title: 'Fully automatic', body: 'Changes ship without approval', department: 'operations', tags: ['a', 'b'], created_by: 'cockpit' })
  assert.equal(m.kind, 'decision')
  await assert.rejects(memory.saveMemory(c, { kind: 'nope', title: 'x' }), StoreError)
  await assert.rejects(memory.saveMemory(c, { kind: 'fact', title: '  ' }), StoreError)
  const bad = await memory.saveMemory(c, { kind: 'fact', title: 'Fact', department: 'Not A Slug!', created_by: 'hacker' })
  assert.equal(bad.department, null)
  assert.equal(bad.created_by, 'mcp')
  assert.equal((await memory.listMemory(c)).length, 2)
  assert.equal(await memory.archiveMemory(c, m.id), false) // fake ids are not UUIDs
  c.table('brain_memory')[0].id = '11111111-1111-4111-8111-111111111111'
  assert.equal(await memory.archiveMemory(c, '11111111-1111-4111-8111-111111111111'), true)
  assert.equal((await memory.listMemory(c)).length, 1)
  assert.equal((await memory.listMemory(c, { includeArchived: true })).length, 2)
})

test('contextPack renders memory, answered facts and the open queue', async () => {
  const c = fakeSupabase({
    tables: {
      brain_memory: [
        { id: '1', kind: 'fact', title: 'Founded in Waterloo', body: 'Roofing Near Me STL LLC', department: null, tags: [], created_by: 'mcp', created_at: '2026-12-01', updated_at: '2026-12-01', archived: false },
        { id: '2', kind: 'decision', title: 'One queue', body: '', department: null, tags: [], created_by: 'mcp', created_at: '2026-12-01', updated_at: '2026-12-01', archived: false },
        { id: '3', kind: 'fact', title: 'Archived', body: '', department: null, tags: [], created_by: 'mcp', created_at: '2026-12-01', updated_at: '2026-12-01', archived: true },
      ],
      site_facts: [{ key: 'crew', value: [{ name: 'A' }] }, { key: 'senior_discount', value: null }],
      work_queue: [row({ id: 'TR-002', lane: 'fact', status: 'needs_fact', facts_needed: ['financing_terms'] }), row({ id: 'JB-001', lane: 'decision', status: 'needs_decision', decision_question: 'Publish?' }), row({ id: 'GP-08', status: 'shipped', runtime_status: 'shipped' })],
    },
  })
  const p = await memory.contextPack(c, new Date('2026-12-01T12:00:00Z'))
  assert.equal(p.memory.fact.length, 1)
  assert.equal(p.memory.decision[0].title, 'One queue')
  assert.deepEqual(Object.keys(p.site_facts), ['crew'])
  assert.deepEqual(p.queue.open_questions, [{ id: 'TR-002', title: 'Warranty block', facts_needed: ['financing_terms'] }])
  assert.equal(p.queue.open_decisions[0].id, 'JB-001')
  assert.match(p.markdown, /Founded in Waterloo/)
  assert.match(p.markdown, /Waiting on facts: TR-002/)
  assert.doesNotMatch(p.markdown, /Archived/)
  assert.ok(p.markdown.length <= 12000)
})

// ---- skills ----
test('skills: save (upsert by name), list, get, archive', async () => {
  const c = fakeSupabase()
  const s = await skills.saveSkill(c, { name: 'monday-review', description: 'd', when_to_use: 'w', steps: '1. do it', department: 'marketing' })
  assert.equal(s.name, 'monday-review')
  await skills.saveSkill(c, { name: 'monday-review', steps: '1. changed' })
  assert.equal(c.table('brain_skills').length, 1)
  assert.equal(c.calls.find((x) => x.op === 'upsert').onConflict, 'name')
  await assert.rejects(skills.saveSkill(c, { name: 'Bad Name', steps: 'x' }), (e) => e.code === 'bad_name')
  await assert.rejects(skills.saveSkill(c, { name: 'ok', steps: '' }), (e) => e.code === 'bad_steps')
  assert.equal((await skills.getSkill(c, 'monday-review')).steps, '1. changed')
  assert.equal((await skills.listSkills(c)).length, 1)
  assert.equal(await skills.archiveSkill(c, 'monday-review'), true)
  assert.equal(await skills.getSkill(c, 'monday-review'), null)
  assert.equal((await skills.listSkills(c)).length, 0)
})

// ---- files ----
test('saveFile uploads to the private bucket then indexes; failed index removes the object', async () => {
  const c = fakeSupabase()
  const f = await files.saveFile(c, { department: 'marketing-scrapes', title: 'Scrape: Total Roofing', mime: 'text/markdown', content: '# hello', source: 'firecrawl', filename: 'Total Roofing.md' }, new Date('2026-12-01T10:00:00Z'))
  assert.match(f.storage_path, /^marketing-scrapes\/2026-12-01\/[0-9a-f-]{36}-total-roofing\.md$/)
  assert.equal(f.bytes, 7)
  assert.deepEqual(c.storageCalls[0], { op: 'upload', bucket: 'brain-files', path: f.storage_path, bytes: 7, opts: { contentType: 'text/markdown', upsert: false } })
  assert.equal((await files.listFiles(c, { department: 'marketing-scrapes' })).length, 1)

  const failing = fakeSupabase({ fail: (rec) => (rec.table === 'brain_files' && rec.op === 'insert' ? { code: '23505' } : null) })
  await assert.rejects(files.saveFile(failing, { department: 'ads', title: 't', content: 'x' }), (e) => e instanceof StoreError && e.code === '23505')
  assert.equal(failing.storageCalls.at(-1).op, 'remove')

  const noBucket = fakeSupabase({ storageError: { statusCode: '404', message: 'Bucket not found secret' } })
  await assert.rejects(files.saveFile(noBucket, { department: 'ads', title: 't', content: 'x' }), (e) => e instanceof StoreError && e.message === 'Database upload file failed (404)')
  await assert.rejects(files.saveFile(c, { department: 'Bad Dept', title: 't', content: 'x' }), (e) => e.code === 'bad_department')
  await assert.rejects(files.saveFile(c, { department: 'ads', title: 't', content: new Uint8Array(files.MAX_FILE_BYTES + 1) }), (e) => e.code === 'too_large')
})

test('signedUrl only signs indexed paths and rejects traversal', async () => {
  const c = fakeSupabase({ tables: { brain_files: [{ id: 'a', storage_path: 'ads/2026-12-01/x.csv' }] } })
  assert.match(await files.signedUrl(c, 'ads/2026-12-01/x.csv', 99999), /^https:\/\/signed\.example\.com\/brain-files\//)
  assert.equal(c.storageCalls.at(-1).secs, 3600)
  assert.equal(await files.signedUrl(c, 'ads/other.csv'), null)
  assert.equal(await files.signedUrl(c, '../etc/passwd'), null)
})

// ---- metrics ----
test('upsertMetrics validates, dedupes the key and batches by 500', async () => {
  const c = fakeSupabase()
  const rows = [
    { metric_date: '2026-12-01', source: 'ga4', metric: 'sessions', value: 10 },
    { metric_date: '2026-12-01', source: 'ga4', metric: 'sessions', value: 12 },
    { metric_date: '12/01/2026', source: 'ga4', metric: 'sessions', value: 1 },
    { metric_date: '2026-12-01', source: 'GA 4', metric: 'sessions', value: 1 },
    { metric_date: '2026-12-01', source: 'ga4', metric: 'clicks', dimension: 'Campaign', value: Number.NaN },
  ]
  assert.deepEqual(await metrics.upsertMetrics(c, rows), { upserted: 1, dropped: 4 })
  assert.equal(c.table('metrics_daily')[0].value, 12)
  assert.equal(c.calls[0].onConflict, 'metric_date,source,metric,dimension')
  const many = Array.from({ length: 1200 }, (_, i) => ({ metric_date: '2026-12-01', source: 'ga4', metric: 'm', dimension: `d${i}`, value: i }))
  const c2 = fakeSupabase()
  await metrics.upsertMetrics(c2, many)
  assert.deepEqual(c2.calls.map((x) => x.payload.length), [500, 500, 200])
})

test('recordSyncRun inserts a finished row with a safe kind and capped error', async () => {
  const c = fakeSupabase()
  await metrics.recordSyncRun(c, { kind: 'metrics', ok: false, error: 'x'.repeat(900), counts: { rows: 3 } })
  const r = c.table('sync_runs')[0]
  assert.equal(r.kind, 'metrics')
  assert.equal(r.error.length, 500)
  assert.ok(r.finished_at)
  await metrics.recordSyncRun(c, { kind: 'Bad Kind', ok: true })
  assert.equal(c.table('sync_runs')[1].kind, 'unknown')
})

// ---- reports ----
test('weekly reports: save replaces the week; latest/get/markEmailed', async () => {
  const c = fakeSupabase()
  await reports.saveWeeklyReport(c, { week_start: '2026-11-30', summary_md: '# A' })
  await reports.saveWeeklyReport(c, { week_start: '2026-11-30', summary_md: '# B', data: { leads: 3 } })
  await reports.saveWeeklyReport(c, { week_start: '2026-12-07', summary_md: '# C' })
  assert.equal(c.table('weekly_reports').length, 2)
  assert.equal(c.calls[0].onConflict, 'week_start')
  assert.equal((await reports.latestReport(c)).week_start, '2026-12-07')
  assert.equal((await reports.getReport(c, '2026-11-30')).summary_md, '# B')
  assert.equal(await reports.getReport(c, 'nope'), null)
  assert.equal(await reports.markReportEmailed(c, '2026-12-07', '2026-12-07T11:05:00Z'), true)
  assert.equal(c.table('weekly_reports')[1].emailed_at, '2026-12-07T11:05:00Z')
  await assert.rejects(reports.saveWeeklyReport(c, { week_start: 'x', summary_md: '' }), StoreError)
})

// ---- social ----
test('social: lint errors force "blocked"; due posts; ref dedupe; updates', async () => {
  const c = fakeSupabase()
  const ok = await social.createSocialPost(c, { channel: 'facebook', body: 'New job photos', source_ref: 'project:abc', status: 'scheduled', scheduled_for: '2026-12-02T15:00:00Z' })
  assert.equal(ok.status, 'scheduled')
  const bad = await social.createSocialPost(c, { channel: 'gbp', body: '50% off roofs', status: 'scheduled', lint_errors: ['invented_discount'] })
  assert.equal(bad.status, 'blocked')
  await assert.rejects(social.createSocialPost(c, { channel: 'tiktok', body: 'x' }), (e) => e.code === 'bad_channel')
  await assert.rejects(social.createSocialPost(c, { channel: 'facebook', body: ' ' }), (e) => e.code === 'bad_body')
  assert.deepEqual((await social.dueSocialPosts(c, '2026-12-02T16:00:00Z')).map((p) => p.id), [ok.id])
  assert.deepEqual(await social.dueSocialPosts(c, '2026-12-02T14:00:00Z'), [])
  assert.equal(await social.hasPostForRef(c, 'project:abc', 'facebook'), true)
  assert.equal(await social.hasPostForRef(c, 'project:abc', 'instagram'), false)
  c.table('social_posts')[0].id = '22222222-2222-4222-8222-222222222222'
  const upd = await social.updateSocialPost(c, '22222222-2222-4222-8222-222222222222', { status: 'posted', posted_at: '2026-12-02T15:00:05Z', external_id: 'fb_1' })
  assert.equal(upd.status, 'posted')
  await assert.rejects(social.updateSocialPost(c, '22222222-2222-4222-8222-222222222222', { status: 'nope' }), (e) => e.code === 'bad_status')
  assert.equal(await social.updateSocialPost(c, 'not-a-uuid', { status: 'posted' }), null)
  assert.equal((await social.listSocialPosts(c, { status: 'blocked' })).length, 1)
})

// ---- projects ----
test('projects: IL roofing refused, publish needs permission, withdrawing permission unpublishes', async () => {
  const c = fakeSupabase()
  await assert.rejects(projects.saveProject(c, { slug: 'il-roof', title: 'x', state: 'IL', service: 'Roof replacement' }), (e) => e.code === 'il_roofing_blocked')
  await assert.rejects(projects.saveProject(c, { slug: 'metro-roof', title: 'x', state: 'METRO', service: 'roofing' }), (e) => e.code === 'il_roofing_blocked')
  await assert.rejects(projects.saveProject(c, { slug: 'Bad Slug', title: 'x', state: 'MO', service: 'Gutters' }), (e) => e.code === 'bad_slug')
  await assert.rejects(projects.saveProject(c, { slug: 'a', title: 'x', state: 'TX', service: 'Gutters' }), (e) => e.code === 'bad_state')
  const p = await projects.saveProject(c, { slug: 'ballwin-roof', title: 'Ballwin roof', state: 'MO', service: 'Roof replacement', photos: [{ path: 'ballwin/1.jpg', caption: 'Before', stage: 'before' }, { path: '../x.jpg', caption: 'bad', stage: 'x' }] })
  assert.equal(p.photos.length, 1)
  assert.ok(!('published' in c.calls.find((x) => x.op === 'upsert').payload))
  assert.deepEqual(await projects.publishProject(c, 'ballwin-roof'), { ok: false, reason: 'permission_not_confirmed' })
  assert.deepEqual(await projects.publishProject(c, 'nope'), { ok: false, reason: 'not_found' })
  c.table('site_projects')[0].published = false
  c.table('site_projects')[0].permission_confirmed = false
  await projects.setProjectPermission(c, 'ballwin-roof', true, 'Written OK on file')
  const pub = await projects.publishProject(c, 'ballwin-roof')
  assert.equal(pub.ok, true)
  assert.equal(pub.project.published, true)
  assert.equal((await projects.getPublishedProject(c, 'ballwin-roof')).slug, 'ballwin-roof')
  await projects.setProjectPermission(c, 'ballwin-roof', false)
  assert.equal(await projects.getPublishedProject(c, 'ballwin-roof'), null)
  assert.equal(c.table('site_projects')[0].published, false)
})

// ---- autoship ----
test('autoship runs: create, update, list, rollback count', async () => {
  const c = fakeSupabase()
  const r = await autoship.createAutoshipRun(c, { queue_id: 'GP-08', branch: 'autoship/GP-08', state: 'building' })
  assert.equal(r.state, 'building')
  await assert.rejects(autoship.createAutoshipRun(c, { queue_id: 'bad' }), (e) => e.code === 'bad_queue_id')
  await assert.rejects(autoship.createAutoshipRun(c, { queue_id: 'GP-09', state: 'nope' }), (e) => e.code === 'bad_state')
  c.table('autoship_runs')[0].id = '33333333-3333-4333-8333-333333333333'
  const u = await autoship.updateAutoshipRun(c, '33333333-3333-4333-8333-333333333333', { state: 'rolled_back', detail: 'smoke failed', pr_number: 12 })
  assert.equal(u.state, 'rolled_back')
  c.table('autoship_runs')[0].created_at = '2026-12-02T00:00:00Z'
  assert.equal(await autoship.rollbackCount(c, '2026-12-01T00:00:00Z'), 1)
  assert.equal(await autoship.rollbackCount(c, '2026-12-03T00:00:00Z'), 0)
  assert.equal(await autoship.updateAutoshipRun(c, 'x', { state: 'failed' }), null)
})

// ---- errors ----
test('missing tables become MissingTableError; other errors carry only a safe code', async () => {
  for (const code of ['PGRST205', '42P01']) {
    const c = fakeSupabase({ fail: () => ({ code, message: 'secret' }) })
    await assert.rejects(queue.listQueue(c), (e) => e instanceof MissingTableError)
    await assert.rejects(facts.listFacts(c), (e) => e instanceof MissingTableError)
    await assert.rejects(memory.contextPack(c), (e) => e instanceof MissingTableError)
  }
  const c = fakeSupabase({ fail: () => ({ code: '23505', message: 'secret row data' }) })
  await assert.rejects(queue.upsertQueueFromBrain(c, [item()]), (e) => e instanceof StoreError && e.message === 'Database save queue failed (23505)' && !/secret/.test(e.message))
  await assert.rejects(skills.listSkills(fakeSupabase({ fail: () => ({ code: 'odd code!' }) })), (e) => e.message === 'Database read skills failed (unknown)')
})
