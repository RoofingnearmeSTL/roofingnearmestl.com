import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

const { parseFactInput, promptFor } = loadTs('src/lib/cockpit/facts-form.ts')
const { buildInbox } = loadTs('src/lib/cockpit/inbox.ts')
const { DEPARTMENTS, getDepartment, inDepartment } = loadTs('src/lib/cockpit/departments.ts')
const { buildRankings } = loadTs('src/lib/cockpit/rankings.ts')
const { telHref, toLeadCard, LEAD_ID_RE } = loadTs('src/lib/cockpit/leads.ts', { mocks: { '@supabase/supabase-js': {} } })
const { dispatchWorkflow, UNDO_WORKFLOW } = loadTs('src/lib/cockpit/dispatch.ts')
const { cleanHistory } = loadTs('src/lib/cockpit/chat.ts')
const { allow, resetRateLimits } = loadTs('src/lib/cockpit/rate-limit.ts')

test('fact answers: text, yes/no and crew parse; blanks are refused', () => {
  assert.deepEqual(parseFactInput('typical_install_time', '  Most roofs take 2 days (weather permitting)  '), { ok: true, value: 'Most roofs take 2 days (weather permitting)' })
  assert.equal(parseFactInput('typical_install_time', '   ').ok, false)
  assert.equal(parseFactInput('typical_install_time', 5).ok, false)
  assert.deepEqual(parseFactInput('covers_24_7', 'yes'), { ok: true, value: true })
  // an answer the site could never show is refused now, with the reason, instead of silently never appearing
  const money = parseFactInput('repair_coupon', '$100 off any repair')
  assert.equal(money.ok, false)
  assert.match(money.error, /dollar_amount/)
  assert.equal(parseFactInput('repair_coupon', 'Take 10% off a Missouri roof repair.').ok, true)
  assert.match(parseFactInput('typical_install_time', 'Call 314-555-0100 and we start tomorrow').error, /other_phone_number/)
  assert.equal(parseFactInput('crew', 'Sam Example | Crew lead | Former John Beal installer').ok, false)
  assert.deepEqual(parseFactInput('claim_denied_page_approved', false), { ok: true, value: false })
  assert.equal(parseFactInput('covers_24_7', 'maybe').ok, false)
  const crew = parseFactInput('crew', 'Pat Example | Foreman | Ten years\nSam Sample | Estimator')
  assert.deepEqual(crew, { ok: true, value: [{ name: 'Pat Example', role: 'Foreman', bio: 'Ten years' }, { name: 'Sam Sample', role: 'Estimator' }] })
  assert.equal(parseFactInput('crew', 'Pat Example').ok, false)
  assert.equal(parseFactInput('crew', '\n\n').ok, false)
  assert.equal(promptFor('some_new_key').kind, 'longtext')
})

const q = (o) => ({ id: 'X-1', title: 't', detail: null, evidence: null, source: null, area: 'website', lane: 'auto', priority: 3, status: 'queued', facts_needed: [], decision_question: null, target_files: [], verify: null, metric: null, links: [], wp: null, decision: null, decided_by: null, decided_at: null, runtime_status: null, pr_url: null, shipped_at: null, note: null, origin: 'brain-data', synced_at: null, updated_at: '2026-12-01T00:00:00Z', ...o })
const run = (o) => ({ id: 'r', queue_id: 'X-1', branch: null, pr_number: 7, state: 'merged', detail: null, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', ...o })
const all = getDepartment('all')

test('inbox: unanswered facts group into one question each; answered facts drop out', () => {
  const queue = [
    q({ id: 'CR-001', title: 'Senior discount', lane: 'decision', status: 'needs_decision', facts_needed: ['senior_discount'], decision_question: 'Offer it?' }),
    q({ id: 'JB-006', title: 'Crew page', lane: 'fact', status: 'needs_fact', facts_needed: ['crew'] }),
    q({ id: 'AP-001', title: 'Install time', lane: 'fact', status: 'needs_fact', facts_needed: ['typical_install_time', 'crew'] }),
  ]
  const facts = [{ key: 'typical_install_time', value: 'x', note: null, set_by: 'owner', set_at: 'x' }, { key: 'senior_discount', value: null, note: null, set_by: null, set_at: 'x' }]
  const inbox = buildInbox(queue, facts, [], [], all)
  assert.deepEqual(inbox.questions.map((x) => [x.key, x.items.length]), [['crew', 2], ['senior_discount', 1]])
  assert.equal(inbox.questions.find((x) => x.key === 'senior_discount').ownerOnly, true)
  assert.equal(inbox.questions.find((x) => x.key === 'crew').ownerOnly, false)
  assert.deepEqual(inbox.decisions.map((d) => d.id), ['CR-001'])
})

test('inbox: decided, declined and finished items leave the inbox', () => {
  const queue = [
    q({ id: 'CR-001', decision_question: 'Offer it?', decision: 'yes' }),
    q({ id: 'BD-001', decision_question: 'Coupon?', decision: 'no', facts_needed: ['repair_coupon'] }),
    q({ id: 'TS-001', decision_question: 'Plan?', status: 'declined' }),
    q({ id: 'WW-001', decision_question: 'Wording?', status: 'done', facts_needed: ['crew'] }),
  ]
  const inbox = buildInbox(queue, [], [], [], all)
  assert.equal(inbox.decisions.length, 0)
  assert.equal(inbox.questions.length, 0)
})

test('inbox: department filter narrows by area', () => {
  const queue = [q({ id: 'A-1', area: 'ads', facts_needed: ['crew'] }), q({ id: 'W-1', area: 'website', facts_needed: ['covers_24_7'] })]
  const ads = buildInbox(queue, [], [], [], getDepartment('ads'))
  assert.deepEqual(ads.questions.map((x) => x.key), ['crew'])
  assert.equal(inDepartment(getDepartment('nonsense'), 'ads'), true)
  assert.equal(getDepartment('nonsense').slug, 'all')
  assert.ok(DEPARTMENTS.some((d) => d.slug === 'marketing-scrapes'))
})

test('inbox: shipped list keeps the latest run per change, offers undo only when live, counts shadow and pause', () => {
  const queue = [q({ id: 'X-1', title: 'One', pr_url: 'https://github.com/o/r/pull/7' }), q({ id: 'X-2', title: 'Two' })]
  const runs = [
    run({ id: 'a', queue_id: 'X-1', state: 'merged', created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z' }),
    run({ id: 'b', queue_id: 'X-1', state: 'promoted', created_at: '2026-12-01T11:00:00Z', updated_at: '2026-12-01T11:00:00Z' }),
    run({ id: 'c', queue_id: 'X-2', state: 'rolled_back', created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z' }),
    run({ id: 'd', queue_id: 'X-3', state: 'shadow' }),
    run({ id: 'e', queue_id: 'X-4', state: 'failed' }),
  ]
  const inbox = buildInbox(queue, [], runs, [], all, new Date('2026-12-02T00:00:00Z'))
  assert.deepEqual(inbox.shipped.map((s) => [s.queueId, s.canUndo, s.undone]), [['X-1', true, false], ['X-2', false, true]])
  assert.equal(inbox.shadow, 1)
  assert.equal(inbox.paused, false)
  const two = [...runs, run({ id: 'f', queue_id: 'X-5', state: 'rolled_back', created_at: '2026-12-01T12:00:00Z' })]
  assert.equal(buildInbox(queue, [], two, [], all, new Date('2026-12-02T00:00:00Z')).paused, true)
})

test('inbox: only draft social posts need approval', () => {
  const posts = [{ id: '1', channel: 'facebook', body: 'hi', status: 'draft', lint_errors: [], scheduled_for: null }, { id: '2', channel: 'gbp', body: 'x', status: 'posted', lint_errors: [], scheduled_for: null }]
  assert.deepEqual(buildInbox([], [], [], posts, all).social.map((p) => p.id), ['1'])
})

test('rankings: latest vs previous, lower rank is better', () => {
  const rows = [
    { metric_date: '2026-11-24', source: 'local_falcon', metric: 'avg_rank', dimension: 'roof repair ballwin', value: 9 },
    { metric_date: '2026-12-01', source: 'local_falcon', metric: 'avg_rank', dimension: 'roof repair ballwin', value: 6.5 },
    { metric_date: '2026-12-01', source: 'ga4', metric: 'sessions', dimension: '', value: 100 },
  ]
  const out = buildRankings(rows)
  assert.equal(out.length, 1)
  assert.deepEqual([out[0].label, out[0].latest, out[0].previous, out[0].better], ['roof repair ballwin', 6.5, 9, true])
  // A Local Falcon CSV imported in the dashboard counts too (its dimension carries the report period).
  const withImport = buildRankings([...rows, { metric_date: '2026-11-30', source: 'local_falcon_import', metric: 'arp', dimension: 'roofing near me [2026-11-01..2026-11-30]', value: 4.4 }])
  assert.equal(withImport.length, 2)
  // How a scan was set up is saved beside the results, but it is not a ranking.
  const setup = ['center_lat', 'center_lng', 'radius_mi'].map((metric) => ({ metric_date: '2026-12-01', source: 'local_falcon', metric, dimension: 'roof repair ballwin', value: 5 }))
  assert.deepEqual(buildRankings([...rows, ...setup]), out)
})

test('lead cards: tap-to-call only for real US numbers; test flag from either column', () => {
  assert.equal(telHref('(555) 010-0199'), 'tel:+15550100199')
  assert.equal(telHref('1-555-010-0199'), 'tel:+15550100199')
  assert.equal(telHref('12345'), null)
  assert.equal(telHref(undefined), null)
  const card = toLeadCard({ id: 12, created_at: '2026-12-01T00:00:00Z', name: 'Test Person', phone: '555-010-0100', service_type: 'Roof repair', status: 'test', gclid: 'abc' })
  assert.deepEqual([card.id, card.isTest, card.source, card.telHref], ['12', true, 'google ads', 'tel:+15550100100'])
  assert.equal(LEAD_ID_RE.test('12'), true)
  assert.equal(LEAD_ID_RE.test("1;drop table"), false)
})

test('dispatch: needs a token, sends the workflow inputs, never throws', async () => {
  assert.deepEqual(await dispatchWorkflow({}, UNDO_WORKFLOW, {}), { ok: false, reason: 'not_configured' })
  let seen
  const ok = await dispatchWorkflow({ GITHUB_DISPATCH_TOKEN: 'tkn' }, UNDO_WORKFLOW, { queue_id: 'X-1' }, async (url, init) => { seen = { url, init }; return { status: 204, ok: true } })
  assert.deepEqual(ok, { ok: true })
  assert.match(seen.url, /\/actions\/workflows\/autoship-undo\.yml\/dispatches$/)
  assert.deepEqual(JSON.parse(seen.init.body), { ref: 'main', inputs: { queue_id: 'X-1' } })
  assert.equal(seen.init.headers.authorization, 'Bearer tkn')
  assert.deepEqual(await dispatchWorkflow({ GITHUB_DISPATCH_TOKEN: 'tkn' }, 'a.yml', {}, async () => ({ status: 404, ok: false })), { ok: false, reason: 'rejected', status: 404 })
  assert.deepEqual(await dispatchWorkflow({ GITHUB_DISPATCH_TOKEN: 'tkn' }, 'a.yml', {}, async () => { throw new Error('boom tkn') }), { ok: false, reason: 'unreachable' })
})

test('chat history: only user/assistant text, ends on the user, trimmed', () => {
  assert.equal(cleanHistory('x'), null)
  assert.equal(cleanHistory([]), null)
  assert.equal(cleanHistory([{ role: 'assistant', content: 'hi' }]), null)
  assert.equal(cleanHistory([{ role: 'system', content: 'hi' }]), null)
  assert.equal(cleanHistory([{ role: 'user', content: { a: 1 } }]), null)
  assert.deepEqual(cleanHistory([{ role: 'assistant', content: 'stale' }, { role: 'user', content: '  hello  ' }]), [{ role: 'user', content: 'hello' }])
  assert.equal(cleanHistory([{ role: 'user', content: 'x'.repeat(9000) }])[0].content.length, 6000)
})

test('rate limit: allows the limit, blocks the next, frees after the window', () => {
  resetRateLimits()
  assert.equal(allow('k', 2, 1000, 0), true)
  assert.equal(allow('k', 2, 1000, 10), true)
  assert.equal(allow('k', 2, 1000, 20), false)
  assert.equal(allow('k', 2, 1000, 1500), true)
  assert.equal(allow('other', 2, 1000, 20), true)
})
