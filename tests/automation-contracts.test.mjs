// facts.ts (everything null, gated) and connectors/types.ts (never throws, never calls the network when unconfigured).
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

const { SITE_FACTS, FACT_KEYS, hasFact } = loadTs('src/lib/facts.ts')
const c = loadTs('src/lib/connectors/types.ts')
const { keywordIdeas } = loadTs('src/lib/connectors/google/keyword-planner.ts')

test('every site fact starts null and hasFact is false for all of them', () => {
  assert.deepEqual(Object.keys(SITE_FACTS).sort(), [...FACT_KEYS].sort())
  assert.equal(FACT_KEYS.length, 10)
  for (const k of FACT_KEYS) {
    assert.equal(SITE_FACTS[k], null, k)
    assert.equal(hasFact(k), false, k)
  }
})

test('hasFact rules per type', () => {
  const f = { ...SITE_FACTS }
  assert.equal(hasFact('senior_discount', { ...f, senior_discount: 'Wording' }), true)
  assert.equal(hasFact('senior_discount', { ...f, senior_discount: '  ' }), false)
  assert.equal(hasFact('crew', { ...f, crew: [] }), false)
  assert.equal(hasFact('crew', { ...f, crew: [{ name: 'A', role: 'B' }] }), true)
  assert.equal(hasFact('claim_denied_page_approved', { ...f, claim_denied_page_approved: false }), false)
  assert.equal(hasFact('claim_denied_page_approved', { ...f, claim_denied_page_approved: true }), true)
  assert.equal(hasFact('covers_24_7', { ...f, covers_24_7: false }), true)
})

test('connector helpers: not configured skips, errors are fixed strings, no throw', async () => {
  assert.deepEqual(c.notConfigured(), { ok: true, skipped: 'not_configured' })
  assert.equal(c.envPresent({ A: 'x', B: ' ' }, 'A'), true)
  assert.equal(c.envPresent({ A: 'x', B: ' ' }, 'A', 'B'), false)
  let ran = 0
  const conn = { name: 'demo', configured: (env) => c.envPresent(env, 'DEMO_KEY'), async run() { ran++; throw new Error('secret-key-123') } }
  assert.deepEqual(await c.runConnector(conn, { env: {} }), { ok: true, skipped: 'not_configured' })
  assert.equal(ran, 0)
  const failed = await c.runConnector(conn, { env: { DEMO_KEY: 'k' } })
  assert.deepEqual(failed, { ok: false, error: 'demo failed' })
  const okConn = { ...conn, async run(ctx) { return { ok: true, metrics: [{ metric_date: '2026-12-01', source: 'demo', metric: 'm', value: 1 }], files: [] , error: ctx.env.DEMO_KEY ? undefined : 'x' } } }
  assert.equal((await c.runConnector(okConn, { env: { DEMO_KEY: 'k' } })).metrics.length, 1)
})

test('fetchWithTimeout uses the injected fetch and passes an abort signal', async () => {
  let seen
  const res = await c.fetchWithTimeout(async (url, init) => { seen = { url, signal: init.signal, method: init.method }; return { ok: true } }, 'https://example.com/x', { method: 'POST' }, 50)
  assert.equal(res.ok, true)
  assert.equal(seen.url, 'https://example.com/x')
  assert.equal(seen.method, 'POST')
  assert.equal(typeof seen.signal.aborted, 'boolean')
  await assert.rejects(c.fetchWithTimeout((url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))), 'https://example.com', {}, 10))
})

test('keyword planner stub keeps the final signature and reports not_configured without touching the network', async () => {
  let called = 0
  const r = await keywordIdeas({}, { seeds: ['roof repair'], geo: 'US-MO' }, async () => { called++; return {} })
  assert.deepEqual(r, { ok: true, skipped: 'not_configured' })
  assert.equal(called, 0)
  assert.equal(keywordIdeas.length, 3)
})

test('mcp server exports callTool and toolList for the cockpit (same dispatcher as the route)', async () => {
  const s = loadTs('src/lib/mcp/server.ts')
  assert.equal(typeof s.callTool, 'function')
  assert.equal(typeof s.toolList, 'function')
  assert.ok(s.toolList().length > 0)
  assert.deepEqual(await s.callTool('no_such_tool', {}, { getClient: () => null }), { __unknownTool: true })
  const r = await s.callTool(s.toolList()[0].name, {}, { getClient: () => null })
  assert.ok(r && typeof r === 'object')
})
