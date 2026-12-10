import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

// The weekday Vercel cron that starts GitHub's autoship.yml. The dispatch is mocked: no network, no real token.
const SECRET = 'cron-test-secret'
const TOKEN = 'dispatch-test-token'

function load({ env = {}, result = { ok: true } } = {}) {
  const seen = { calls: [], logs: [], errors: [] }
  const mocks = {
    'next/server': { NextResponse: { json: (data, options) => ({ data, status: options?.status ?? 200 }) } },
    '@/lib/cockpit/dispatch': {
      RUN_WORKFLOW: 'autoship.yml',
      dispatchWorkflow: async (e, workflow, inputs) => { seen.calls.push({ workflow, inputs, hasToken: !!e.GITHUB_DISPATCH_TOKEN }); return result },
    },
  }
  const mod = loadTs('src/app/api/autoship/cron/route.ts', { mocks, env: { CRON_SECRET: SECRET, GITHUB_DISPATCH_TOKEN: TOKEN, ...env } })
  const call = async (headers = { authorization: `Bearer ${SECRET}` }) => {
    const origLog = console.log, origErr = console.error
    console.log = (...a) => seen.logs.push(a); console.error = (...a) => seen.errors.push(a)
    try {
      return await mod.GET({ url: 'https://example.invalid/api/autoship/cron', headers: { get: (k) => headers[k.toLowerCase()] ?? null } })
    } finally { console.log = origLog; console.error = origErr }
  }
  return { call, seen, mod }
}

test('autoship cron: 503 without CRON_SECRET, 401 for a missing or wrong bearer, and nothing is started', async () => {
  const off = load({ env: { CRON_SECRET: '' } })
  assert.equal((await off.call()).status, 503)
  assert.equal(off.seen.calls.length, 0)
  const t = load()
  assert.equal((await t.call({ authorization: 'Bearer nope' })).status, 401)
  assert.equal((await t.call({})).status, 401)
  assert.equal(t.seen.calls.length, 0)
})

test('autoship cron: starts autoship.yml with no item id, so pick.mjs keeps the window and the limits', async () => {
  const t = load()
  const r = await t.call()
  assert.equal(r.status, 200)
  assert.deepEqual(r.data, { ok: true, started: 'autoship.yml' })
  assert.deepEqual(t.seen.calls, [{ workflow: 'autoship.yml', inputs: {}, hasToken: true }])
})

test('autoship cron: a missing token is 503, a refusal or no connection is 502, and no log or response holds a secret', async () => {
  const cases = [
    [{ ok: false, reason: 'not_configured' }, 503],
    [{ ok: false, reason: 'rejected', status: 403 }, 502],
    [{ ok: false, reason: 'unreachable' }, 502],
  ]
  for (const [result, status] of cases) {
    const t = load({ result })
    const r = await t.call()
    assert.equal(r.status, status, result.reason)
    assert.deepEqual(r.data, { ok: false, error: result.reason })
    assert.equal(t.seen.errors.length, 1)
    const text = JSON.stringify([r.data, t.seen.logs, t.seen.errors])
    assert.ok(!text.includes(SECRET) && !text.includes(TOKEN), result.reason)
  }
})

test('autoship cron: the route is never cached', () => {
  const { mod } = load()
  assert.equal(mod.dynamic, 'force-dynamic')
  assert.equal(mod.runtime, 'nodejs')
})
