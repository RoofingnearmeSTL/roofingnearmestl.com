import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

// Route handlers with the stores mocked: no database, no network, no Anthropic call.
const OWNER = 'owner-password-long-enough'
const STAFF = 'staff-password-long-enough'
const env = { DASHBOARD_PASSWORD: OWNER, DASHBOARD_STAFF_PASSWORD: STAFF }
const basic = (pw) => 'Basic ' + Buffer.from('u:' + pw).toString('base64')
const post = (url, pw, body, headers = {}) => new Request('http://localhost' + url, { method: 'POST', headers: { authorization: basic(pw), 'content-type': 'application/json', 'x-cockpit': '1', ...headers }, body: JSON.stringify(body) })
const get = (url, pw) => new Request('http://localhost' + url, { headers: pw ? { authorization: basic(pw) } : {} })

function load(file, extra = {}, { db = {} } = {}) {
  const cache = new Map()
  const mocks = { '../data-store/server-client': { serverSupabase: () => db }, ...extra }
  return loadTs(file, { mocks, env, cache })
}

test('facts route: staff can answer ordinary facts, not money/legal ones; answers are parsed first', async () => {
  const saved = []
  const route = load('src/app/api/dashboard/facts/route.ts', {
    '@/lib/data-store/queue-store': { answerFact: async (_db, key, value, by) => { saved.push([key, value, by]); return { fact: key, ready: ['AP-001'] } } },
    '@/lib/data-store/facts-store': { FACT_KEY_RE: /^[a-z0-9_]{1,60}$/, listFacts: async () => [] },
  })
  let r = await route.POST(post('/api/dashboard/facts', STAFF, { key: 'typical_install_time', value: ' About two days ' }))
  assert.equal(r.status, 200)
  assert.deepEqual(saved, [['typical_install_time', 'About two days', 'staff']])
  assert.deepEqual((await r.json()).ready, ['AP-001'])
  r = await route.POST(post('/api/dashboard/facts', STAFF, { key: 'financing_terms', value: 'anything' }))
  assert.equal(r.status, 403)
  r = await route.POST(post('/api/dashboard/facts', OWNER, { key: 'financing_terms', value: 'Terms' }))
  assert.equal(r.status, 200)
  r = await route.POST(post('/api/dashboard/facts', OWNER, { key: 'crew', value: 'Only A Name' }))
  assert.equal(r.status, 422)
  r = await route.POST(post('/api/dashboard/facts', OWNER, { key: 'Bad Key!', value: 'x' }))
  assert.equal(r.status, 400)
  assert.equal(saved.length, 2)
})

test('routes need a password and, for changes, the cockpit header', async () => {
  const route = load('src/app/api/dashboard/facts/route.ts', { '@/lib/data-store/queue-store': {}, '@/lib/data-store/facts-store': { FACT_KEY_RE: /./, listFacts: async () => [] } })
  assert.equal((await route.GET(get('/api/dashboard/facts'))).status, 401)
  assert.equal((await route.GET(get('/api/dashboard/facts', STAFF))).status, 200)
  const noHeader = await route.POST(post('/api/dashboard/facts', OWNER, { key: 'crew', value: 'x' }, { 'x-cockpit': '' }))
  assert.equal(noHeader.status, 403)
})

test('queue route: only the owner decides; bad ids and answers are refused', async () => {
  const decided = []
  const route = load('src/app/api/dashboard/queue/route.ts', {
    '@/lib/data-store/queue-store': {
      QUEUE_ID_RE: /^(?:[A-Z]{1,6}-[0-9]{1,5}|[A-Z]{2,8})$/,
      listQueue: async () => [{ id: 'A-1', area: 'ads' }, { id: 'W-1', area: 'website' }],
      decideQueueItem: async (_db, id, decision, by) => { decided.push([id, decision, by]); return id === 'ZZ-9' ? null : { runtime_status: 'ready' } },
    },
  })
  assert.equal((await route.POST(post('/api/dashboard/queue', STAFF, { action: 'decide', id: 'CR-001', decision: 'yes' }))).status, 403)
  assert.equal((await route.POST(post('/api/dashboard/queue', OWNER, { action: 'decide', id: 'cr-001', decision: 'yes' }))).status, 400)
  assert.equal((await route.POST(post('/api/dashboard/queue', OWNER, { action: 'decide', id: 'CR-001', decision: 'maybe' }))).status, 400)
  assert.equal((await route.POST(post('/api/dashboard/queue', OWNER, { action: 'decide', id: 'ZZ-9', decision: 'no' }))).status, 404)
  const ok = await route.POST(post('/api/dashboard/queue', OWNER, { action: 'decide', id: 'CR-001', decision: 'yes' }))
  assert.equal(ok.status, 200)
  assert.deepEqual(decided.at(-1), ['CR-001', 'yes', 'owner'])
  const ads = await (await route.GET(get('/api/dashboard/queue?dept=ads', STAFF))).json()
  assert.deepEqual(ads.items.map((i) => i.id), ['A-1'])
})

test('leads route: owner marks tests; staff cannot; ids are validated', async () => {
  const marked = []
  const route = load('src/app/api/dashboard/leads/route.ts', {
    '@/lib/cockpit/leads': { LEAD_ID_RE: /^\d{1,18}$/, listLeadCards: async () => [], markLeadTest: async (_db, id, flag) => { marked.push([id, flag]); return true } },
  })
  assert.equal((await route.POST(post('/api/dashboard/leads', STAFF, { id: '5', is_test: true }))).status, 403)
  assert.equal((await route.POST(post('/api/dashboard/leads', OWNER, { id: '5; drop', is_test: true }))).status, 400)
  assert.equal((await route.POST(post('/api/dashboard/leads', OWNER, { id: '5', is_test: 'yes' }))).status, 400)
  assert.equal((await route.POST(post('/api/dashboard/leads', OWNER, { id: 5, is_test: true }))).status, 200)
  assert.deepEqual(marked, [['5', true]])
})

test('autoship route: undo is owner-only, needs a live change, and calls GitHub with ids from the database', async () => {
  const dispatched = []
  const notes = []
  let runs = [{ state: 'promoted', pr_number: 42 }]
  const route = load('src/app/api/dashboard/autoship/route.ts', {
    '@/lib/data-store/autoship-store': { listAutoshipRuns: async () => runs },
    '@/lib/data-store/queue-store': { QUEUE_ID_RE: /^(?:[A-Z]{1,6}-[0-9]{1,5}|[A-Z]{2,8})$/, setQueueRuntime: async (_db, id, patch) => { notes.push([id, patch]) } },
    '@/lib/cockpit/dispatch': { RUN_WORKFLOW: 'autoship.yml', UNDO_WORKFLOW: 'autoship-undo.yml', dispatchWorkflow: async (_env, wf, inputs) => { dispatched.push([wf, inputs]); return { ok: true } } },
  })
  assert.equal((await route.POST(post('/api/dashboard/autoship', STAFF, { action: 'undo', queue_id: 'GP-08' }))).status, 403)
  assert.equal((await route.POST(post('/api/dashboard/autoship', OWNER, { action: 'undo', queue_id: 'bad id' }))).status, 400)
  const ok = await route.POST(post('/api/dashboard/autoship', OWNER, { action: 'undo', queue_id: 'GP-08', pr_number: 999 }))
  assert.equal(ok.status, 200)
  assert.deepEqual(dispatched[0], ['autoship-undo.yml', { queue_id: 'GP-08', pr_number: '42' }])
  assert.equal(notes.length, 1)
  runs = [{ state: 'rolled_back', pr_number: 42 }]
  assert.equal((await route.POST(post('/api/dashboard/autoship', OWNER, { action: 'undo', queue_id: 'GP-08' }))).status, 409)
  assert.equal((await route.POST(post('/api/dashboard/autoship', OWNER, { action: 'run_now' }))).status, 200)
  assert.equal(dispatched.at(-1)[0], 'autoship.yml')
})

test('autoship route: missing GitHub token is a clear 503', async () => {
  const route = load('src/app/api/dashboard/autoship/route.ts', {
    '@/lib/data-store/autoship-store': { listAutoshipRuns: async () => [] },
    '@/lib/data-store/queue-store': { QUEUE_ID_RE: /./, setQueueRuntime: async () => {} },
    '@/lib/cockpit/dispatch': { RUN_WORKFLOW: 'a', UNDO_WORKFLOW: 'b', dispatchWorkflow: async () => ({ ok: false, reason: 'not_configured' }) },
  })
  const r = await route.POST(post('/api/dashboard/autoship', OWNER, { action: 'run_now' }))
  assert.equal(r.status, 503)
  assert.equal((await r.json()).error, 'not_configured')
})

test('social route: approve re-lints and schedules; failing text cannot be approved; staff may approve', async () => {
  const updates = []
  let body = 'Free gutter checks in Waterloo this week.'
  const db = { from: () => ({ select: () => ({ eq: () => ({ limit: async () => ({ data: [{ body, status: 'draft' }], error: null }) }) }) }) }
  const id = '11111111-1111-4111-8111-111111111111'
  const route = load('src/app/api/dashboard/social/route.ts', {
    '@/lib/content-lint': { lintContent: (t) => (/\$/.test(t) ? { ok: false, errors: ['dollar amount'] } : { ok: true, errors: [] }) },
    '@/lib/data-store/social-store': { updateSocialPost: async (_db, i, patch) => { updates.push([i, patch.status]); return { id: i } } },
  }, { db })
  assert.equal((await route.POST(post('/api/dashboard/social', STAFF, { id, action: 'approve' }))).status, 200)
  assert.deepEqual(updates.at(-1), [id, 'scheduled'])
  body = 'Roof for $5,000!'
  const bad = await route.POST(post('/api/dashboard/social', STAFF, { id, action: 'approve' }))
  assert.equal(bad.status, 422)
  assert.equal(updates.length, 1)
  assert.equal((await route.POST(post('/api/dashboard/social', STAFF, { id, action: 'reject' }))).status, 200)
  assert.equal((await route.POST(post('/api/dashboard/social', STAFF, { id: 'nope', action: 'approve' }))).status, 400)
})

test('no database key: routes answer 503 not_set_up instead of crashing', async () => {
  const cache = new Map()
  const route = loadTs('src/app/api/dashboard/leads/route.ts', { mocks: { '../data-store/server-client': { serverSupabase: () => null } }, env, cache })
  const r = await route.GET(get('/api/dashboard/leads', OWNER))
  assert.equal(r.status, 503)
  assert.equal((await r.json()).error, 'not_set_up')
})

// ---- chat route ----
function loadChat({ key = 'test-key', script, toolCalls = [], withContext = true } = {}) {
  const created = []
  class FakeAnthropic {
    constructor(opts) { created.push(opts) }
    get beta() {
      return { messages: { stream: () => ({ async *[Symbol.asyncIterator]() { yield { type: 'content_block_delta', delta: { type: 'text_delta', text: script } } }, async finalMessage() { return { content: [{ type: 'text', text: script }], stop_reason: 'end_turn' } } }) } }
    }
  }
  const e = { ...env }
  if (key) e.ANTHROPIC_API_KEY = key
  const cache = new Map()
  const mod = loadTs('src/app/api/dashboard/chat/route.ts', {
    mocks: {
      '@anthropic-ai/sdk': { default: FakeAnthropic },
      '../data-store/server-client': { serverSupabase: () => ({}) },
      '@/lib/data-store/server-client': { serverSupabase: () => ({}) },
      '@/lib/data-store/memory-store': { contextPack: async () => ({ markdown: '# fallback context' }) },
      '@/lib/mcp/server': {
        toolList: () => [{ name: 'queue_list', description: 'd', inputSchema: { type: 'object' } }],
        callTool: async (name) => { toolCalls.push(name); return name === 'context_pack' && withContext ? { content: [{ type: 'text', text: JSON.stringify({ markdown: '# from tool' }) }] } : { __unknownTool: true } },
      },
    },
    env: e,
    cache,
  })
  return { mod, created, toolCalls }
}
const chatReq = (pw, body, headers) => post('/api/dashboard/chat', pw, body, headers)

test('chat route: auth, key, body and rate checks come before any model call', async () => {
  const { mod, created } = loadChat({ script: 'hi' })
  assert.equal((await mod.POST(new Request('http://localhost/api/dashboard/chat', { method: 'POST', body: '{}' }))).status, 401)
  assert.equal((await mod.POST(chatReq(OWNER, { messages: [] }))).status, 400)
  assert.equal((await mod.POST(chatReq(OWNER, { messages: [{ role: 'assistant', content: 'x' }] }))).status, 400)
  assert.equal(created.length, 0)
  const noKey = loadChat({ key: '', script: 'hi' })
  const r = await noKey.mod.POST(chatReq(OWNER, { messages: [{ role: 'user', content: 'hi' }] }))
  assert.equal(r.status, 503)
  assert.equal((await r.json()).error, 'not_configured')
})

test('chat route: streams NDJSON events and loads the context pack through the tool', async () => {
  const toolCalls = []
  const { mod, created } = loadChat({ script: 'Hello Mike', toolCalls })
  const r = await mod.POST(chatReq(OWNER, { messages: [{ role: 'user', content: 'hi' }], department: 'ads' }))
  assert.equal(r.status, 200)
  assert.match(r.headers.get('content-type'), /x-ndjson/)
  const lines = (await r.text()).trim().split('\n').map((l) => JSON.parse(l))
  assert.deepEqual(lines, [{ type: 'text', text: 'Hello Mike' }, { type: 'done' }])
  assert.deepEqual(created, [{ apiKey: 'test-key' }])
  assert.deepEqual(toolCalls, ['context_pack'])
})

test('chat route: falls back to the store when the context_pack tool is not there yet', async () => {
  const { mod } = loadChat({ script: 'ok', withContext: false })
  const r = await mod.POST(chatReq(STAFF, { messages: [{ role: 'user', content: 'hi' }] }))
  assert.equal(r.status, 200)
  await r.text()
})

test('chat route: VERCEL_ANTHROPIC_API_KEY is used when ANTHROPIC_API_KEY is unset', async () => {
  const created = []
  class FakeAnthropic { constructor(o) { created.push(o) } get beta() { return { messages: { stream: () => ({ async *[Symbol.asyncIterator]() {}, async finalMessage() { return { content: [], stop_reason: 'end_turn' } } }) } } } }
  const mod = loadTs('src/app/api/dashboard/chat/route.ts', {
    mocks: { '@anthropic-ai/sdk': { default: FakeAnthropic }, '@/lib/data-store/server-client': { serverSupabase: () => null }, '@/lib/data-store/memory-store': {}, '@/lib/mcp/server': { toolList: () => [], callTool: async () => ({ __unknownTool: true }) } },
    env: { ...env, VERCEL_ANTHROPIC_API_KEY: 'vercel-key' },
  })
  const r = await mod.POST(chatReq(OWNER, { messages: [{ role: 'user', content: 'hi' }] }))
  await r.text()
  assert.deepEqual(created, [{ apiKey: 'vercel-key' }])
})
