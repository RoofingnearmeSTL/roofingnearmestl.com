// Tesseract agent tools (src/lib/mcp/tools-agents.ts): five tools that forward one JSON-RPC tools/call each to a
// Tesseract workspace connector. Faked fetch only; nothing real is called and every value here is made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

const cache = new Map()
const server = loadTs('src/lib/mcp/server.ts', { cache })
const agents = loadTs('src/lib/mcp/tools-agents.ts', { cache })
const { toolsForRole, toolGuard } = loadTs('src/lib/cockpit/chat-tools.ts')
const reg = loadTs('src/lib/connectors/registry.ts')

const URL_ = 'https://tesseract.example.test/connect/acme-roofing/mcp'
const TOKEN = 'made-up-test-token-value'
const ENV = { TESSERACT_CONNECTOR_URL: URL_, TESSERACT_CONNECTOR_TOKEN: TOKEN }
const NAMES = ['tesseract_agent_list', 'tesseract_agent_run', 'tesseract_job_status', 'tesseract_job_result', 'tesseract_schedule_list']

const rpc = (text, extra = {}) => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }], ...extra } }), { status: 200, headers: { 'content-type': 'application/json' } })

// A fetch that records every call and answers with `reply(url, init)`.
function fake(reply) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) })
    return reply(url, init)
  }
  return { calls, fetchImpl }
}

// No database on purpose: these tools must work without Supabase.
async function call(name, args, { env = ENV, fetchImpl } = {}) {
  const r = await server.callTool(name, args, { getClient: () => null, env, fetchImpl })
  assert.ok(!('__unknownTool' in r), `unknown tool ${name}`)
  return r
}

test('the five tools are listed; only tesseract_agent_run is marked as a write', async () => {
  const res = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { getClient: () => null })
  const byName = Object.fromEntries(res.result.tools.map((t) => [t.name, t]))
  for (const n of NAMES) assert.ok(byName[n], `missing ${n}`)
  assert.equal(byName.tesseract_agent_run.annotations.readOnlyHint, false)
  for (const n of NAMES.filter((x) => x !== 'tesseract_agent_run')) assert.equal(byName[n].annotations.readOnlyHint, true, n)
  for (const n of NAMES) assert.equal(byName[n].annotations.destructiveHint, false, n)
  // every forwarder sends what it is given to another server
  for (const n of NAMES) assert.equal(byName[n].annotations.openWorldHint, true, n)
  assert.deepEqual(agents.AGENT_TOOLS.map((t) => t.name), NAMES)
  assert.deepEqual(byName.tesseract_agent_run.inputSchema.required, ['agent'])
  assert.deepEqual(byName.tesseract_job_status.inputSchema.required, ['job_id'])
})

test('the server instructions point long work at tesseract_agent_run and polling tesseract_job_status', async () => {
  const r = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { getClient: () => null })
  assert.match(r.result.instructions, /long research, audits and reports.*tesseract_agent_run/)
  assert.match(r.result.instructions, /poll tesseract_job_status/)
  assert.match(r.result.instructions, /call context_pack first/i)
})

test('with a setting missing every tool says agents are not set up, names the settings and never calls out', async () => {
  for (const env of [{}, { TESSERACT_CONNECTOR_URL: URL_ }, { TESSERACT_CONNECTOR_TOKEN: TOKEN }, { TESSERACT_CONNECTOR_URL: '  ', TESSERACT_CONNECTOR_TOKEN: TOKEN }]) {
    const f = fake(() => rpc('{}'))
    for (const n of NAMES) {
      const r = await call(n, { agent: 'research', request: 'x', job_id: 'job_1' }, { env, fetchImpl: f.fetchImpl })
      const out = JSON.parse(r.content[0].text)
      assert.match(out.message, /Agents are not set up yet/)
      assert.equal(out.configured, false)
      assert.match(out.hint, /TESSERACT_CONNECTOR_URL/)
      assert.match(out.hint, /TESSERACT_CONNECTOR_TOKEN/)
      assert.ok(out.missing.length >= 1 && out.missing.every((k) => /^TESSERACT_CONNECTOR_(URL|TOKEN)$/.test(k)))
      assert.ok(!r.content[0].text.includes(TOKEN) && !r.content[0].text.includes(URL_), 'values must never be returned')
    }
    assert.equal(f.calls.length, 0)
  }
  assert.deepEqual(agents.missingAgentSettings({}), ['TESSERACT_CONNECTOR_URL', 'TESSERACT_CONNECTOR_TOKEN'])
  assert.deepEqual(agents.missingAgentSettings(ENV), [])
})

test('each tool forwards one tools/call to the built-in tool of the same name, with the bearer token', async () => {
  const want = {
    tesseract_agent_list: ['agent_list', {}, {}],
    tesseract_agent_run: ['agent_run', { agent: 'research', request: 'Compare gutter guard options' }, { agent: 'research', request: 'Compare gutter guard options' }],
    tesseract_job_status: ['job_status', { job_id: 'job_42', wait_seconds: 10 }, { job_id: 'job_42', wait_seconds: 10 }],
    tesseract_job_result: ['job_result', { job_id: 'job_42' }, { job_id: 'job_42' }],
    tesseract_schedule_list: ['schedule_list', {}, {}],
  }
  for (const [name, [upstream, args, sent]] of Object.entries(want)) {
    const f = fake(() => rpc('{"ok":true}'))
    const r = await call(name, args, { fetchImpl: f.fetchImpl })
    assert.equal(f.calls.length, 1, name)
    const c = f.calls[0]
    assert.equal(c.url, URL_)
    assert.equal(c.init.method, 'POST')
    assert.equal(c.init.headers.authorization, `Bearer ${TOKEN}`)
    assert.equal(c.init.headers['content-type'], 'application/json')
    assert.equal(c.init.redirect, 'error')
    assert.ok(c.init.signal, 'the request must carry a timeout signal')
    assert.deepEqual(c.body, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: upstream, arguments: sent } })
    assert.deepEqual(r, { content: [{ type: 'text', text: '{"ok":true}' }] })
  }
})

test('the result text comes back unchanged (not wrapped in JSON again), and an upstream tool error stays an error', async () => {
  const text = '{ "job_id": "job_42",\n  "status": "queued", "title": "Research: gutter guards" }'
  const ok = await call('tesseract_agent_run', { agent: 'research', request: 'gutter guards' }, { fetchImpl: fake(() => rpc(text)).fetchImpl })
  assert.equal(ok.content[0].text, text)
  assert.equal(ok.isError, undefined)

  const plain = await call('tesseract_job_result', { job_id: 'job_42' }, { fetchImpl: fake(() => rpc('That job was not found.', { isError: true })).fetchImpl })
  assert.equal(plain.content[0].text, 'That job was not found.')
  assert.equal(plain.isError, true)

  // two text parts are both kept; anything that is not text is dropped
  const multi = new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'one' }, { type: 'image', data: 'x' }, { type: 'text', text: 'two' }] } }), { status: 200 })
  const m = await call('tesseract_agent_list', {}, { fetchImpl: fake(() => multi).fetchImpl })
  assert.deepEqual(m.content.map((c) => c.text), ['one', 'two'])

  // an event-stream answer is read too
  const sse = new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'streamed' }] } })}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  assert.equal((await call('tesseract_agent_list', {}, { fetchImpl: fake(() => sse).fetchImpl })).content[0].text, 'streamed')
})

test('wait_seconds is kept under the function limit and the timeout is below it', async () => {
  assert.ok(agents.FORWARD_TIMEOUT_MS < 30_000)
  assert.ok(agents.MAX_WAIT_SECONDS * 1000 < agents.FORWARD_TIMEOUT_MS)
  const f = fake(() => rpc('{}'))
  await call('tesseract_job_status', { job_id: 'job_42', wait_seconds: 45 }, { fetchImpl: f.fetchImpl })
  await call('tesseract_job_status', { job_id: 'job_42' }, { fetchImpl: f.fetchImpl })
  await call('tesseract_job_status', { job_id: 'job_42', wait_seconds: -5 }, { fetchImpl: f.fetchImpl })
  assert.deepEqual(f.calls.map((c) => c.body.params.arguments.wait_seconds), [agents.MAX_WAIT_SECONDS, 0, 0])
})

test('a rejected token, an error status, a timeout and an unreadable answer are plain messages without the token', async () => {
  const cases = [
    [() => new Response('{"error":"unauthorized"}', { status: 401 }), /Tesseract didn't accept the token\./],
    [() => new Response('busy', { status: 429 }), /too many requests/],
    [() => new Response('boom', { status: 500 }), /HTTP 500/],
    [() => { const e = new Error('aborted'); e.name = 'AbortError'; throw e }, /took too long/],
    [() => { throw new Error(`connect failed for Bearer ${TOKEN}`) }, /Could not reach Tesseract/],
    [() => new Response('<html>not json</html>', { status: 200 }), /could not be read/],
    [() => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [] } }), { status: 200 }), /empty answer/],
    [() => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Unknown tool: agent_list' } }), { status: 200 }), /refused the request/],
  ]
  for (const [reply, re] of cases) {
    const r = await call('tesseract_agent_list', {}, { fetchImpl: fake(reply).fetchImpl })
    assert.equal(r.isError, true)
    const out = JSON.parse(r.content[0].text)
    assert.equal(out.ok, false)
    assert.match(out.error, re)
    assert.ok(!r.content[0].text.includes(TOKEN), 'the token must never appear in an answer')
    assert.ok(!r.content[0].text.includes('tesseract.example.test'), 'the address must not appear in an answer')
  }
})

test('the token is only ever sent to an https address (or a local one)', async () => {
  for (const bad of ['http://tesseract.example.test/connect/acme-roofing/mcp', 'not a url', 'ftp://tesseract.example.test/x', 'https://user:pw@tesseract.example.test/connect/acme-roofing/mcp']) {
    const f = fake(() => rpc('{}'))
    const r = await call('tesseract_agent_list', {}, { env: { ...ENV, TESSERACT_CONNECTOR_URL: bad }, fetchImpl: f.fetchImpl })
    assert.equal(r.isError, true, bad)
    assert.match(JSON.parse(r.content[0].text).error, /TESSERACT_CONNECTOR_URL is not a usable address/)
    assert.equal(f.calls.length, 0, bad)
  }
  const f = fake(() => rpc('{}'))
  await call('tesseract_agent_list', {}, { env: { ...ENV, TESSERACT_CONNECTOR_URL: 'http://localhost:8000/connect/acme-roofing/mcp' }, fetchImpl: f.fetchImpl })
  assert.equal(f.calls.length, 1)
})

test('tesseract_agent_run refuses secrets, bad agent keys and over-long requests before calling out', async () => {
  const f = fake(() => rpc('{}'))
  const bad = [
    { agent: 'research', request: 'use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 to log in' },
    { agent: 'research', request: 'password: correct-horse-battery-staple' },
    { agent: 'not a key!', request: 'x' },
    { request: 'no agent named' },
    { agent: 'research', request: 'x'.repeat(4001) },
  ]
  for (const args of bad) {
    const r = await call('tesseract_agent_run', args, { fetchImpl: f.fetchImpl })
    assert.equal(r.isError, true, JSON.stringify(args).slice(0, 60))
    assert.equal(JSON.parse(r.content[0].text).error, 'invalid_input')
  }
  assert.match(JSON.parse((await call('tesseract_agent_run', bad[0], { fetchImpl: f.fetchImpl })).content[0].text).reason, /secret/)
  for (const n of ['tesseract_job_status', 'tesseract_job_result']) {
    const r = await call(n, { job_id: '../../etc' }, { fetchImpl: f.fetchImpl })
    assert.match(JSON.parse(r.content[0].text).reason, /bad_job_id/)
  }
  assert.equal(f.calls.length, 0)
  // a request is optional: the agent's default task runs
  await call('tesseract_agent_run', { agent: 'research' }, { fetchImpl: f.fetchImpl })
  assert.deepEqual(f.calls[0].body.params.arguments, { agent: 'research', request: '' })
})

test('cockpit chat: staff may list agents and read jobs; starting one is the owner\'s, like queue_decide', () => {
  const all = [...NAMES.map((name) => ({ name })), { name: 'queue_decide' }]
  const forStaff = NAMES.filter((n) => n !== 'tesseract_agent_run')
  assert.deepEqual(toolsForRole('staff', all).map((t) => t.name), forStaff)
  for (const n of forStaff) assert.equal(toolGuard('staff', n, { agent: 'research', request: 'x', job_id: 'job_1' }), null, n)
  // it spends the owner's agent budget and runs with the owner's access in Tesseract
  assert.match(toolGuard('staff', 'tesseract_agent_run', { agent: 'ads_audit' }), /owner/i)
  assert.match(toolGuard('staff', 'queue_decide', { id: 'CR-001' }), /owner/i)
  assert.deepEqual(toolsForRole('owner', all).map((t) => t.name), [...NAMES, 'queue_decide'])
  assert.equal(toolGuard('owner', 'tesseract_agent_run', { agent: 'ads_audit' }), null)
})

test('connections_status lists the Tesseract connection with its two setting names', async () => {
  const off = JSON.parse((await call('connections_status', { only_missing: true }, { env: {} })).content[0].text)
  const entry = off.services.find((s) => s.name === 'tesseract_agents')
  assert.deepEqual(entry.missing, ['TESSERACT_CONNECTOR_URL', 'TESSERACT_CONNECTOR_TOKEN'])
  assert.equal(reg.integrationStatus(ENV).find((s) => s.name === 'tesseract_agents').configured, true)
  assert.ok(!JSON.stringify(reg.integrationStatus(ENV)).includes(TOKEN))
})
