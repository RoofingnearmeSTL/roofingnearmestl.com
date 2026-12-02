import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const SECRET = 'meta-app-secret-test'
const sign = (raw, secret = SECRET) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex')

const notification = (ids = ['111111111111111'], pageId = '222222222222') => JSON.stringify({
  object: 'page',
  entry: [{ id: pageId, time: 1, changes: ids.map((id) => ({ field: 'leadgen', value: { leadgen_id: id, form_id: '333333', page_id: pageId, ad_id: '444444' } })) }],
})
const graphLead = (fields) => ({ id: '111111111111111', created_time: '2026-12-01T10:00:00+0000', field_data: Object.entries(fields).map(([name, v]) => ({ name, values: [v] })) })
const moFields = { full_name: 'Pat Example', phone_number: '+13145550101', email: 'pat@example.com', zip_code: '63011', city: 'Ballwin', 'which_service_do_you_need?': 'Roof Repair' }

function load({ env = {}, graph = async () => ({ ok: true, json: async () => graphLead(moFields) }), tables = {}, fail = null } = {}) {
  const db = fakeSupabase({ tables, fail })
  const sent = []
  const logs = []
  const fetches = []
  const mocks = {
    'next/server': { NextResponse: { json: (data, options) => ({ data, status: options?.status ?? 200 }) } },
    '@/lib/data-store/server-client': { serverSupabase: () => db },
    resend: { Resend: class { emails = { send: async (p) => { sent.push(p); return { data: { id: 'x' }, error: null } } } } },
  }
  const mod = loadTs('src/app/api/meta/leads/route.ts', {
    mocks, env: { META_APP_SECRET: SECRET, META_SYSTEM_USER_TOKEN: 'graph-token', META_WEBHOOK_VERIFY_TOKEN: 'verify-me', RESEND_API_KEY: 'k', LEAD_TO_EMAIL: 'owner@example.invalid', ...env },
  })
  const run = async (fn) => {
    const sf = globalThis.fetch, ol = console.log, oe = console.error
    globalThis.fetch = async (url, opts) => { fetches.push({ url, opts }); return graph(url, opts) }
    console.log = (...a) => logs.push(a); console.error = (...a) => logs.push(a)
    try { return await fn() } finally { globalThis.fetch = sf; console.log = ol; console.error = oe }
  }
  const post = (raw, sig = sign(raw)) => run(() => mod.POST({ text: async () => raw, headers: { get: (k) => (k.toLowerCase() === 'x-hub-signature-256' ? sig : null) } }))
  const get = (qs) => run(() => mod.GET({ url: 'https://example.invalid/api/meta/leads?' + qs }))
  return { db, sent, logs, fetches, post, get }
}

test('GET verification: right token echoes the challenge, wrong token is 403, unset is 503', async () => {
  const t = load()
  const ok = await t.get('hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345')
  assert.equal(ok.status, 200)
  assert.equal(await ok.text(), '12345')
  assert.equal((await t.get('hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1')).status, 403)
  assert.equal((await t.get('hub.mode=subscribe&hub.verify_token=verify-me')).status, 403)
  assert.equal((await load({ env: { META_WEBHOOK_VERIFY_TOKEN: '' } }).get('hub.mode=subscribe&hub.verify_token=&hub.challenge=1')).status, 503)
})

test('POST: unset secrets are 503; a bad or missing signature is 401 and nothing is fetched or saved', async () => {
  assert.equal((await load({ env: { META_APP_SECRET: '' } }).post(notification())).status, 503)
  assert.equal((await load({ env: { META_SYSTEM_USER_TOKEN: '' } }).post(notification())).status, 503)
  const t = load()
  const raw = notification()
  assert.equal((await t.post(raw, sign(raw, 'wrong-secret'))).status, 401)
  assert.equal((await t.post(raw, 'sha256=zz')).status, 401)
  assert.equal((await t.post(raw, '')).status, 401)
  assert.equal((await t.post(raw + ' ', sign(raw))).status, 401) // body changed after signing
  assert.equal(t.fetches.length, 0)
  assert.equal(t.db.calls.filter((c) => c.op === 'insert').length, 0)
})

test('POST: a valid delivery fetches the lead with a Bearer header, saves it as meta_lead_ad and emails the team', async () => {
  const t = load()
  const r = await t.post(notification())
  assert.equal(r.status, 200)
  assert.deepEqual(r.data, { ok: true, received: 1, saved: 1, duplicate: 0 })
  assert.match(String(t.fetches[0].url), /graph\.facebook\.com\/v\d+\.\d\/111111111111111\?fields=/)
  assert.doesNotMatch(String(t.fetches[0].url), /graph-token/)
  assert.equal(t.fetches[0].opts.headers.Authorization, 'Bearer graph-token')
  const inserts = t.db.calls.filter((c) => c.table === 'leads' && c.op === 'insert')
  assert.equal(inserts.length, 1)
  const row = inserts[0].payload[0]
  assert.equal(row.utm_source, 'meta_lead_ad')
  assert.equal(row.landing_page, 'meta_lead_ad:111111111111111')
  assert.equal(row.name, 'Pat Example')
  assert.equal(row.zip, '63011')
  assert.equal(row.service_type, 'Roof Repair')
  assert.equal(row.completion, 'quick')
  assert.equal(row.status, undefined) // Missouri roofing: normal new lead
  assert.equal(t.sent.length, 1)
  assert.match(t.sent[0].subject, /New Meta Lead Ad lead/)
})

test('POST: a repeated delivery of the same lead is recognised and not saved twice', async () => {
  const t = load()
  await t.post(notification())
  const again = await t.post(notification())
  assert.deepEqual(again.data, { ok: true, received: 1, saved: 0, duplicate: 1 })
  assert.equal(t.db.calls.filter((c) => c.table === 'leads' && c.op === 'insert').length, 1)
})

test('Illinois rule: roofing, or an unknown service, on an Illinois home is saved as il_license_pending with the warning', async () => {
  for (const fields of [
    { ...moFields, zip_code: '62298', city: 'Waterloo' },
    { full_name: 'Pat Example', phone_number: '+13145550101', zip_code: '62025', state: 'Illinois' },
  ]) {
    const t = load({ graph: async () => ({ ok: true, json: async () => graphLead(fields) }) })
    await t.post(notification())
    const row = t.db.calls.find((c) => c.op === 'insert').payload[0]
    assert.equal(row.status, 'il_license_pending')
    assert.match(t.sent[0].subject, /IL ROOFING - LICENSE PENDING/)
  }
  // Illinois siding is a normal lead.
  const t = load({ graph: async () => ({ ok: true, json: async () => graphLead({ ...moFields, zip_code: '62298', 'which_service_do_you_need?': 'Siding' }) }) })
  await t.post(notification())
  assert.equal(t.db.calls.find((c) => c.op === 'insert').payload[0].status, undefined)
})

test('the form\'s own state answer wins over the ZIP (MO/IL branching form)', async () => {
  const t = load({ graph: async () => ({ ok: true, json: async () => graphLead({ ...moFields, zip_code: '', 'which_state_is_your_home_in?': 'Illinois' }) }) })
  await t.post(notification())
  assert.equal(t.db.calls.find((c) => c.op === 'insert').payload[0].status, 'il_license_pending')
})

test('POST: a Graph failure answers 500 so Meta retries, saves nothing, and logs no customer details or token', async () => {
  const t = load({ graph: async () => ({ ok: false, status: 400 }) })
  const r = await t.post(notification())
  assert.equal(r.status, 500)
  assert.equal(r.data.failed, 1)
  assert.equal(t.db.calls.filter((c) => c.op === 'insert').length, 0)
  const text = JSON.stringify(t.logs)
  assert.equal(/graph-token|Pat|example\.com/.test(text), false)
})

test('POST: a failed team email never un-saves the lead', async () => {
  const t = load({ env: { RESEND_API_KEY: '' } })
  const r = await t.post(notification())
  assert.equal(r.status, 200)
  assert.equal(r.data.saved, 1)
})

test('POST: leads from a different Facebook Page are ignored; non-leadgen changes are ignored', async () => {
  const t = load({ env: { META_PAGE_ID: '999' } })
  const r = await t.post(notification(['111111111111111'], '222222222222'))
  assert.deepEqual(r.data, { ok: true, received: 0, saved: 0 })
  assert.equal(t.fetches.length, 0)
  const other = JSON.stringify({ object: 'page', entry: [{ id: '1', changes: [{ field: 'feed', value: {} }] }] })
  assert.equal((await load().post(other)).data.received, 0)
})

test('POST: the lead is still saved when optional columns are missing (retry without them)', async () => {
  let n = 0
  const t = load({ fail: (rec) => (rec.op === 'insert' && rec.table === 'leads' && n++ === 0 ? { code: 'PGRST204' } : null) })
  const r = await t.post(notification())
  assert.equal(r.status, 200)
  const inserts = t.db.calls.filter((c) => c.op === 'insert')
  assert.equal(inserts.length, 2)
  assert.equal('completion' in inserts[1].payload[0], false)
})
