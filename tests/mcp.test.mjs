import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

// Unit tests for the remote MCP endpoint. No real network or Supabase: next/server and the server client are mocked,
// and the Supabase client is a chainable recorder that returns whatever each test sets up.

// A chainable, awaitable Supabase query mock. `resolve(ops)` returns { data, error, count } from the recorded ops.
function mockClient(resolve, seen = []) {
  const make = (table) => {
    const ops = { table, select: null, filters: [], order: null, limit: null, textSearch: null, single: false, head: false, count: null }
    seen.push(ops)
    const builder = {
      select(cols, opt) { ops.select = cols; if (opt) { ops.head = !!opt.head; ops.count = opt.count ?? null }; return builder },
      eq(col, val) { ops.filters.push(['eq', col, val]); return builder },
      neq(col, val) { ops.filters.push(['neq', col, val]); return builder },
      gte(col, val) { ops.filters.push(['gte', col, val]); return builder },
      order(col, o) { ops.order = [col, o]; return builder },
      limit(n) { ops.limit = n; return builder },
      textSearch(col, q, o) { ops.textSearch = [col, q, o]; return builder },
      maybeSingle() { ops.single = true; return Promise.resolve(resolve(ops)) },
      then(res, rej) { return Promise.resolve(resolve(ops)).then(res, rej) },
    }
    return builder
  }
  return { client: { from: (table) => make(table) }, seen }
}

function load({ token = 'secret-token', client = null } = {}) {
  const mocks = {
    'next/server': { NextResponse: { json: (data, options) => ({ data, status: options?.status ?? 200, headers: options?.headers }) } },
    '@/lib/data-store/server-client': { serverSupabase: () => client },
  }
  const origErr = console.error
  const mod = loadTs('src/app/api/mcp/route.ts', { mocks, env: { MCP_AUTH_TOKEN: token } })
  const call = async (req) => {
    console.error = () => {}
    try { return await mod.POST(req) } finally { console.error = origErr }
  }
  return { mod, call }
}

const req = (body, headers = { authorization: 'Bearer secret-token' }) => ({
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => body,
})

test('401 when the bearer token is missing or wrong', async () => {
  const { call } = load()
  assert.equal((await call(req({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, {}))).status, 401)
  assert.equal((await call(req({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: 'Bearer nope' }))).status, 401)
  assert.equal((await call(req({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: 'secret-token' }))).status, 401)
})

test('an unset MCP_AUTH_TOKEN denies every request (never open by default)', async () => {
  for (const token of ['', undefined]) {
    const { call } = load({ token })
    const r = await call(req({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: 'Bearer anything' }))
    assert.equal(r.status, 401)
  }
})

test('the 401 body is a JSON-RPC error and never echoes the token', async () => {
  const { call } = load()
  const r = await call(req({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: 'Bearer wrong' }))
  assert.equal(r.status, 401)
  assert.equal(r.data.error.code, -32001)
  assert.ok(!JSON.stringify(r).includes('secret-token'))
})

test('initialize returns protocol 2024-11-05, serverInfo and tools capability', async () => {
  const { call } = load()
  const r = await call(req({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }))
  assert.equal(r.status, 200)
  assert.equal(r.data.result.protocolVersion, '2024-11-05')
  assert.ok(r.data.result.serverInfo.name)
  assert.deepEqual(r.data.result.capabilities, { tools: {}, prompts: {} })
  assert.match(r.data.result.instructions, /context_pack/)
})

test('tools/list still returns the ten original read-only tools (plus the brain tools) with schemas', async () => {
  const { call } = load()
  const r = await call(req({ jsonrpc: '2.0', id: 2, method: 'tools/list' }))
  assert.equal(r.status, 200)
  const names = r.data.result.tools.map((t) => t.name)
  for (const n of ['ad_metrics_summary', 'brain_note', 'brain_recent', 'brain_search', 'business_snapshot', 'competitor_analyze', 'competitor_intel', 'leads_recent', 'metrics', 'recommendations_list']) {
    assert.ok(names.includes(n), `missing ${n}`)
  }
  assert.ok(names.includes('context_pack') && names.includes('queue_add'))
  for (const t of r.data.result.tools) {
    assert.equal(typeof t.description, 'string')
    assert.equal(t.inputSchema.type, 'object')
  }
})

test('tools/call dispatches brain_search and shapes a text result from the mocked store', async () => {
  const { client, seen } = mockClient((ops) => {
    if (ops.table === 'brain_notes') {
      return { data: [{ path: 'docs/memory/decisions.md', title: 'Decisions', folder: 'docs/memory', body: 'Warranty is 10 years.', changed_at: '2026-11-10T00:00:00Z' }], error: null }
    }
    return { data: [], error: null }
  })
  const { call } = load({ client })
  const r = await call(req({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'brain_search', arguments: { query: 'warranty', limit: 3 } } }))
  assert.equal(r.status, 200)
  const content = r.data.result.content
  assert.equal(content[0].type, 'text')
  const payload = JSON.parse(content[0].text)
  assert.equal(payload.query, 'warranty')
  assert.equal(payload.results[0].path, 'docs/memory/decisions.md')
  assert.equal(payload.results[0].folder, 'docs/memory')
  // Confirms the query actually hit the store via full-text search with the limit applied.
  const notesOp = seen.find((o) => o.table === 'brain_notes')
  assert.equal(notesOp.textSearch[0], 'search')
  assert.equal(notesOp.textSearch[2].type, 'websearch')
  assert.equal(notesOp.limit, 3)
})

test('tools/call shapes leads_recent rows and only selects allow-listed columns', async () => {
  const { client, seen } = mockClient((ops) => {
    if (ops.table === 'leads') {
      return { data: [{ created_at: '2026-11-19T12:00:00Z', status: 'new', name: 'Pat', phone: '3145551212', city: 'Kirkwood', service_type: 'roof replacement', emergency: false }], error: null }
    }
    return { data: [], error: null }
  })
  const { call } = load({ client })
  const r = await call(req({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'leads_recent', arguments: { days: 7, limit: 10 } } }))
  const payload = JSON.parse(r.data.result.content[0].text)
  assert.equal(payload.count, 1)
  assert.equal(payload.leads[0].name, 'Pat')
  assert.equal(payload.leads[0].source, null)
  const leadsOp = seen.find((o) => o.table === 'leads')
  assert.ok(!leadsOp.select.includes('*'))
  assert.ok(!/gclid|fbclid|gbraid|wbraid|landing_page|page_url/.test(leadsOp.select))
  assert.deepEqual(leadsOp.filters.find((f) => f[0] === 'neq'), ['neq', 'status', 'test']) // T-18: test leads left out
})

test('business_snapshot summarises counts and the latest run', async () => {
  const { client, seen } = mockClient((ops) => {
    if (ops.table === 'recommendations') return { data: null, error: null, count: 4 }
    if (ops.table === 'leads') return { data: null, error: null, count: 9 }
    if (ops.table === 'competitor_changes') return { data: [{ scan_date: '2026-11-15' }], error: null }
    if (ops.table === 'sync_runs') return { data: [{ kind: 'brain', started_at: '2026-11-20T11:00:00Z', finished_at: '2026-11-20T11:01:00Z', ok: true, partial: false }], error: null }
    return { data: [], error: null }
  })
  const { call } = load({ client })
  const r = await call(req({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'business_snapshot' } }))
  const payload = JSON.parse(r.data.result.content[0].text)
  assert.equal(payload.open_recommendations, 4)
  assert.equal(payload.leads_last_14_days, 9)
  assert.deepEqual(seen.find((o) => o.table === 'leads').filters.find((f) => f[0] === 'neq'), ['neq', 'status', 'test'])
  assert.equal(payload.latest_competitor_scan, '2026-11-15')
  assert.equal(payload.latest_sync_run.state, 'ok')
})

test('an unknown tool is a JSON-RPC -32602 error', async () => {
  const { client } = mockClient(() => ({ data: [], error: null }))
  const { call } = load({ client })
  const r = await call(req({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'drop_table', arguments: {} } }))
  assert.equal(r.data.error.code, -32602)
})

test('no Supabase client yields a clear "not set up" tool result, not a crash', async () => {
  const { call } = load({ client: null })
  const r = await call(req({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'brain_recent', arguments: {} } }))
  assert.equal(r.status, 200)
  const payload = JSON.parse(r.data.result.content[0].text)
  assert.equal(payload.error, 'not_set_up')
  assert.equal(r.data.result.isError, true)
})

test('a missing table becomes a tool result, not a protocol error', async () => {
  const { client } = mockClient(() => ({ data: null, error: { code: 'PGRST205' } }))
  const { call } = load({ client })
  const r = await call(req({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'competitor_intel', arguments: {} } }))
  const payload = JSON.parse(r.data.result.content[0].text)
  assert.equal(payload.error, 'tables_not_set_up')
  assert.match(payload.hint, /20261109120000_data_store_dashboard_v1\.sql/)
})

test('an unknown method returns -32601', async () => {
  const { call } = load()
  const r = await call(req({ jsonrpc: '2.0', id: 9, method: 'resources/list' }))
  assert.equal(r.data.error.code, -32601)
})

test('a notification (no id) gets 202 and no body', async () => {
  const { call } = load()
  const r = await call(req({ jsonrpc: '2.0', method: 'notifications/initialized' }))
  assert.equal(r.status, 202)
})

test('GET is 405 with an Allow header', async () => {
  const { mod } = load()
  const r = mod.GET()
  assert.equal(r.status, 405)
  assert.equal(r.headers.Allow, 'POST')
})

const callTool = (name, args, id = 50) => req({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
const payloadOf = (r) => JSON.parse(r.data.result.content[0].text)

function withFetch(impl, fn) {
  const orig = globalThis.fetch
  globalThis.fetch = impl
  return Promise.resolve(fn()).finally(() => { globalThis.fetch = orig })
}

const SAMPLE_HTML = `<!doctype html><html><head><title>Acme Roofing &amp; Siding</title>
<meta name="description" content="Free estimates in St. Louis">
<script type="application/ld+json">{"@type":"RoofingContractor"}</script></head>
<body><h1>St. Louis Roofers</h1><h2>Financing available</h2><h2>Our work</h2>
<p>Call 314-555-1234 for a free estimate</p><p>Just a normal paragraph about nothing.</p>
<a href="/about">About</a><a href="https://acme.test/contact">Contact</a><a href="https://other.example/x">Other</a><a href="tel:3145551234">Call</a></body></html>`

function htmlResponse(html, init = {}) {
  return new Response(html, { status: 200, headers: { 'content-type': 'text/html' }, ...init })
}

test('competitor_analyze extracts structure from one page and needs no database', async () => {
  const calls = []
  await withFetch(async (url, opts) => { calls.push([url, opts]); return htmlResponse(SAMPLE_HTML) }, async () => {
    const { call } = load({ client: null })
    const p = payloadOf(await call(callTool('competitor_analyze', { url: 'https://acme.test/' })))
    assert.equal(p.ok, true)
    assert.equal(p.final_url, 'https://acme.test/')
    assert.equal(p.title, 'Acme Roofing & Siding')
    assert.equal(p.meta_description, 'Free estimates in St. Louis')
    assert.deepEqual(p.h1, ['St. Louis Roofers'])
    assert.deepEqual(p.h2, ['Financing available', 'Our work'])
    assert.equal(p.has_schema_jsonld, true)
    assert.deepEqual(p.links, { internal: 2, external: 1 })
    assert.ok(p.offer_lines.some((l) => /314-555-1234/.test(l)))
    assert.ok(p.offer_lines.some((l) => /Financing/i.test(l)))
    assert.ok(!p.offer_lines.some((l) => /normal paragraph/.test(l)))
    assert.ok(p.word_count > 10)
  })
  assert.equal(calls.length, 1)
  assert.match(calls[0][1].headers['user-agent'], /Mozilla\/5\.0/)
  assert.ok(calls[0][1].signal)
})

test('competitor_analyze follows a redirect and reports the final URL', async () => {
  let n = 0
  await withFetch(async () => (n++ === 0 ? new Response(null, { status: 301, headers: { location: 'https://acme.test/home' } }) : htmlResponse(SAMPLE_HTML)), async () => {
    const { call } = load({ client: null })
    const p = payloadOf(await call(callTool('competitor_analyze', { url: 'http://acme.test' })))
    assert.equal(p.ok, true)
    assert.equal(p.final_url, 'https://acme.test/home')
  })
})

test('competitor_analyze rejects non-http, private hosts and bad input without fetching', async () => {
  let fetched = 0
  await withFetch(async () => { fetched++; return htmlResponse('') }, async () => {
    const { call } = load({ client: null })
    for (const url of ['file:///etc/passwd', 'ftp://x.test/', 'http://localhost:3000/', 'http://127.0.0.1/', 'http://169.254.169.254/latest', 'http://192.168.1.5/', 'not a url', '']) {
      const p = payloadOf(await call(callTool('competitor_analyze', { url })))
      assert.equal(p.ok, false, url)
      assert.match(p.error, /invalid_url/)
    }
  })
  assert.equal(fetched, 0)
})

test('competitor_analyze returns {ok:false,error} on fetch failure, HTTP error and blocked redirect', async () => {
  const { call } = load({ client: null })
  await withFetch(async () => { throw new Error('boom') }, async () => {
    const p = payloadOf(await call(callTool('competitor_analyze', { url: 'https://acme.test/' })))
    assert.deepEqual(p, { ok: false, error: 'fetch_failed' })
  })
  await withFetch(async () => new Response('nope', { status: 404 }), async () => {
    const p = payloadOf(await call(callTool('competitor_analyze', { url: 'https://acme.test/' })))
    assert.equal(p.ok, false)
    assert.equal(p.error, 'http_404')
  })
  await withFetch(async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } }), async () => {
    const p = payloadOf(await call(callTool('competitor_analyze', { url: 'https://acme.test/' })))
    assert.deepEqual(p, { ok: false, error: 'redirect_blocked' })
  })
})

test('competitor_analyze caps the response body at 2MB', async () => {
  const big = '<html><head><title>Big</title></head><body>' + 'word '.repeat(600_000) + '</body></html>'
  await withFetch(async () => htmlResponse(big), async () => {
    const { call } = load({ client: null })
    const p = payloadOf(await call(callTool('competitor_analyze', { url: 'https://acme.test/' })))
    assert.equal(p.ok, true)
    assert.equal(p.truncated, true)
    assert.ok(p.word_count < 600_000)
  })
})

test('ad_metrics_summary totals today and the last 7 days per source+metric (read-only, allow-listed columns)', async () => {
  const today = new Date().toISOString().slice(0, 10)
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
  const { client, seen } = mockClient((ops) => {
    if (ops.table === 'metrics_daily') {
      return { error: null, data: [
        { metric_date: today, source: 'google_ads', metric: 'clicks', value: 12 },
        { metric_date: yesterday, source: 'google_ads', metric: 'clicks', value: 30 },
        { metric_date: today, source: 'google_ads', metric: 'cost_usd', value: '40.5' },
        { metric_date: yesterday, source: 'calls', metric: 'calls_answered', value: 3 },
        { metric_date: today, source: 'local_falcon', metric: 'radius_mi', value: 5 }, // a scan setting: adding it up means nothing
      ] }
    }
    return { data: [], error: null }
  })
  const { call } = load({ client })
  const p = payloadOf(await call(callTool('ad_metrics_summary', {})))
  assert.equal(p.today, today)
  assert.deepEqual(p.summary, [
    { source: 'calls', metric: 'calls_answered', today: 0, last_7_days: 3 },
    { source: 'google_ads', metric: 'clicks', today: 12, last_7_days: 42 },
    { source: 'google_ads', metric: 'cost_usd', today: 40.5, last_7_days: 40.5 },
  ])
  const op = seen.find((o) => o.table === 'metrics_daily')
  assert.ok(!op.select.includes('*'))
  assert.equal(op.filters.find((f) => f[0] === 'gte')[1], 'metric_date')
  assert.ok(!op.filters.some((f) => f[0] === 'eq'))
})

test('metrics tools attach the Ahrefs credit when an Ahrefs Domain Rating row is in the answer, and only then', async () => {
  const today = new Date().toISOString().slice(0, 10)
  const withDr = mockClient((ops) => (ops.table === 'metrics_daily' ? { error: null, data: [
    { metric_date: today, source: 'ahrefs', metric: 'domain_rating', dimension: 'example.com', value: 12 },
    { metric_date: today, source: 'ga4', metric: 'sessions', dimension: '', value: 40 },
  ] } : { data: [], error: null }))
  const a = load({ client: withDr.client })
  for (const name of ['metrics', 'ad_metrics_summary']) {
    const p = payloadOf(await a.call(callTool(name, {})))
    assert.equal(p.attribution?.text, 'Domain Rating by Ahrefs', name)
    assert.equal(p.attribution?.url, 'https://ahrefs.com/', name)
  }
  const noDr = mockClient((ops) => (ops.table === 'metrics_daily' ? { error: null, data: [{ metric_date: today, source: 'ga4', metric: 'sessions', dimension: '', value: 40 }] } : { data: [], error: null }))
  const b = load({ client: noDr.client })
  for (const name of ['metrics', 'ad_metrics_summary']) assert.equal(payloadOf(await b.call(callTool(name, {}))).attribution, undefined, name)
})

test('ad_metrics_summary filters by a valid source and ignores an invalid one', async () => {
  const { client, seen } = mockClient(() => ({ data: [], error: null }))
  const { call } = load({ client })
  const p = payloadOf(await call(callTool('ad_metrics_summary', { source: 'meta_ads' })))
  assert.equal(p.source, 'meta_ads')
  assert.deepEqual(seen.at(-1).filters.find((f) => f[0] === 'eq'), ['eq', 'source', 'meta_ads'])
  await call(callTool('ad_metrics_summary', { source: 'x; drop table' }))
  assert.ok(!seen.at(-1).filters.some((f) => f[0] === 'eq'))
})

test('ad_metrics_summary reports a missing table as a tool result', async () => {
  const { client } = mockClient(() => ({ data: null, error: { code: 'PGRST205' } }))
  const { call } = load({ client })
  assert.equal(payloadOf(await call(callTool('ad_metrics_summary', {}))).error, 'tables_not_set_up')
})
