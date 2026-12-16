// Eden ad library tools (src/lib/mcp/tools-eden.ts): two read-only tools that ask Eden's MCP server for real paid-ad
// examples. Faked fetch only; nothing real is called and every value here is made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

const cache = new Map()
const server = loadTs('src/lib/mcp/server.ts', { cache })
const eden = loadTs('src/lib/mcp/tools-eden.ts', { cache })
const { toolsForRole } = loadTs('src/lib/cockpit/chat-tools.ts')
const reg = loadTs('src/lib/connectors/registry.ts')

const KEY = 'made-up-eden-key-value'
const ENV = { EDEN_API_KEY: KEY }
const NAMES = ['eden_search_ads', 'eden_brand_ads']
const SESSION = 'session-123'

const json = (obj, headers = {}) => new Response(JSON.stringify(obj), { status: 200, headers: { 'content-type': 'application/json', ...headers } })

// A fake Eden: answers initialize with a session id, accepts the initialized notice, and answers tools/call with
// `toolReply(body)`. Every request is recorded.
function fakeEden(toolReply = () => json({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: '{"ads":[]}' }] } })) {
  const calls = []
  const fetchImpl = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null
    calls.push({ url, init, body })
    if (init.method === 'DELETE') return new Response(null, { status: 204 })
    if (body.method === 'initialize') return json({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'eden' } } }, { 'mcp-session-id': SESSION })
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 })
    return toolReply(body)
  }
  return { calls, fetchImpl }
}

async function call(name, args, { env = ENV, fetchImpl } = {}) {
  const r = await server.callTool(name, args, { getClient: () => null, env, fetchImpl })
  assert.ok(!('__unknownTool' in r), `unknown tool ${name}`)
  return r
}
const settle = () => new Promise((r) => setTimeout(r, 0))

test('both tools are listed, read-only, reaching outside the brain', async () => {
  const res = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { getClient: () => null })
  const byName = Object.fromEntries(res.result.tools.map((t) => [t.name, t]))
  for (const n of NAMES) {
    assert.ok(byName[n], `missing ${n}`)
    assert.equal(byName[n].annotations.readOnlyHint, true, n)
    assert.equal(byName[n].annotations.destructiveHint, false, n)
    assert.equal(byName[n].annotations.openWorldHint, true, n)
    assert.match(byName[n].description, /never copy/i, n)
  }
  assert.deepEqual(eden.EDEN_TOOLS.map((t) => t.name), NAMES)
  assert.deepEqual(byName.eden_brand_ads.inputSchema.required, ['brand'])
})

test('the server instructions point ad copy examples at Eden and say not to copy them', async () => {
  const r = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { getClient: () => null })
  assert.match(r.result.instructions, /ad copy examples.*eden_search_ads/)
  assert.match(r.result.instructions, /never copy their wording/)
})

test('without the key the tools say Eden is not connected, name the setting and never call out', async () => {
  for (const env of [{}, { EDEN_API_KEY: '   ' }]) {
    const f = fakeEden()
    const r = await call('eden_search_ads', { query: 'roof inspection' }, { env, fetchImpl: f.fetchImpl })
    const out = JSON.parse(r.content[0].text)
    assert.equal(out.configured, false)
    assert.deepEqual(out.missing, ['EDEN_API_KEY'])
    assert.equal(f.calls.length, 0)
  }
})

test('a search opens a session, calls eden_search_ads with mapped arguments and returns the text unchanged', async () => {
  const f = fakeEden(() => json({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'ADS TEXT' }] } }))
  const r = await call(
    'eden_search_ads',
    { query: ' roof inspection ', platform: 'meta', media_type: 'video', min_run_days: 30, sort: 'longest', include_ended: true, limit: 99 },
    { fetchImpl: f.fetchImpl },
  )
  assert.equal(r.content[0].text, 'ADS TEXT')
  assert.ok(!r.isError)
  await settle()
  const posts = f.calls.filter((c) => c.init.method === 'POST')
  assert.deepEqual(posts.map((c) => c.body.method), ['initialize', 'notifications/initialized', 'tools/call'])
  for (const c of f.calls) {
    assert.equal(c.url, 'https://mcp.eden.so/mcp')
    assert.equal(c.init.headers.authorization, `Bearer ${KEY}`)
    assert.equal(c.init.redirect, 'error')
  }
  assert.equal(posts[0].init.headers['mcp-session-id'], undefined)
  assert.equal(posts[2].init.headers['mcp-session-id'], SESSION)
  assert.deepEqual(posts[2].body.params, {
    name: 'eden_search_ads',
    arguments: { limit: 25, query: 'roof inspection', platform: 'meta', mediaType: 'video', minRunDays: 30, sort: 'longest', includeEnded: true },
  })
  // the session is closed afterwards
  assert.ok(f.calls.some((c) => c.init.method === 'DELETE' && c.init.headers['mcp-session-id'] === SESSION))
})

test('unknown filter values are dropped, and brand ads forward the brand and page', async () => {
  const f = fakeEden()
  await call('eden_search_ads', { platform: 'myspace', sort: 'random' }, { fetchImpl: f.fetchImpl })
  assert.deepEqual(f.calls.find((c) => c.body?.method === 'tools/call').body.params.arguments, { limit: 12 })

  const g = fakeEden()
  await call('eden_brand_ads', { brand: 'https://www.facebook.com/example-roofing', page: 2 }, { fetchImpl: g.fetchImpl })
  assert.deepEqual(g.calls.find((c) => c.body?.method === 'tools/call').body.params, {
    name: 'eden_get_brand_ads',
    arguments: { brand: 'https://www.facebook.com/example-roofing', page: 2 },
  })
})

test('an event-stream answer is read, and an upstream tool error stays an error', async () => {
  const sse = new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: 'not found' }], isError: true } })}\n\n`, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })
  const f = fakeEden(() => sse)
  const r = await call('eden_brand_ads', { brand: 'Example Roofing' }, { fetchImpl: f.fetchImpl })
  assert.equal(r.content[0].text, 'not found')
  assert.equal(r.isError, true)
})

test('a rejected key, a missing permission, an error status and a dead server are plain messages without the key', async () => {
  const cases = [
    [401, /didn't accept the key/],
    [403, /isn't allowed to read ads/],
    [429, /too many requests/],
    [500, /HTTP 500/],
  ]
  for (const [status, re] of cases) {
    const r = await call('eden_search_ads', { query: 'roofing' }, { fetchImpl: async () => new Response('{}', { status }) })
    assert.equal(r.isError, true)
    assert.match(r.content[0].text, re)
    assert.ok(!r.content[0].text.includes(KEY))
  }
  const down = await call('eden_search_ads', { query: 'roofing' }, { fetchImpl: async () => { throw new TypeError('fetch failed') } })
  assert.match(down.content[0].text, /Could not reach Eden/)
  const slow = await call('eden_search_ads', { query: 'roofing' }, { fetchImpl: async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e } })
  assert.match(slow.content[0].text, /took too long/)
})

test('a query or brand that looks like a secret is refused before calling out; brand is required', async () => {
  const f = fakeEden()
  const secret = await call('eden_search_ads', { query: 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' }, { fetchImpl: f.fetchImpl })
  assert.match(JSON.stringify(secret), /looks_like_a_secret/)
  const none = await call('eden_brand_ads', { brand: '  ' }, { fetchImpl: f.fetchImpl })
  assert.match(JSON.stringify(none), /missing_brand/)
  assert.equal(f.calls.length, 0)
})

test('cockpit chat: staff may use both (they only read)', () => {
  assert.deepEqual(toolsForRole('staff', NAMES.map((name) => ({ name }))).map((t) => t.name), NAMES)
})

test('connections_status lists the Eden connection with its setting name, never the key', async () => {
  const off = JSON.parse((await call('connections_status', { only_missing: true }, { env: {} })).content[0].text)
  assert.deepEqual(off.services.find((s) => s.name === 'eden_ads').missing, ['EDEN_API_KEY'])
  assert.equal(reg.integrationStatus(ENV).find((s) => s.name === 'eden_ads').configured, true)
  assert.ok(!JSON.stringify(reg.integrationStatus(ENV)).includes(KEY))
})
