// Missed Facebook lead alarm (/api/meta/lead-watch). Fake Meta, Supabase and Resend only; every value is made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const ENV = { CRON_SECRET: 'cron', RESEND_API_KEY: 'mail-key', LEAD_TO_EMAIL: 'owner@example.invalid', META_SYSTEM_USER_TOKEN: 'made-up-system-token', META_PAGE_ID: '7654321' }
const HOUR = 3_600_000
const metaTime = (at) => new Date(at).toISOString().replace(/\.\d{3}Z$/, '+0000')
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const refused = (code, sub, status = 400) => reply({ error: { code, error_subcode: sub, message: 'secret details' } }, status)

function load({ leads = [], saved = [], env = {}, on = null, dbError = null, send = null } = {}) {
  const db = fakeSupabase({ tables: { leads: saved.map((id) => ({ landing_page: `meta_lead_ad:${id}` })) }, fail: () => dbError })
  const sent = [], logs = [], urls = []
  const mod = loadTs('src/app/api/meta/lead-watch/route.ts', {
    env: { ...ENV, ...env },
    mocks: {
      'next/server': { NextResponse: { json: (data, options) => ({ data, status: options?.status ?? 200 }) } },
      '@/lib/data-store/server-client': { serverSupabase: () => db },
      resend: { Resend: class { emails = { send: async (mail, options) => { sent.push({ ...mail, key: options.idempotencyKey }); return send ? send() : { data: { id: 'x' }, error: null } } } } },
    },
  })
  const fetchMeta = async (url, init) => {
    const u = new URL(url)
    urls.push(u)
    assert.equal(u.host, 'graph.facebook.com')
    assert.ok(!u.search.includes('made-up'), 'a token must never be in the address')
    assert.match(init.headers.authorization, /^Bearer /)
    const custom = on?.(u)
    if (custom) return custom
    if (u.pathname.endsWith('/7654321')) return reply({ access_token: 'made-up-page-token' })
    if (u.pathname.endsWith('/leadgen_forms')) return reply({ data: [{ id: '500001', name: 'Dec form', status: 'ACTIVE', leads_count: leads.length }, { id: '500002', name: 'Empty', status: 'ACTIVE', leads_count: 0 }] })
    if (u.pathname.endsWith('/500001/leads')) return reply({ data: leads.map((l) => ({ id: l.id, created_time: metaTime(l.at) })) })
    throw new Error('unexpected ' + u.pathname)
  }
  const get = async (auth = 'Bearer cron') => {
    const keep = [globalThis.fetch, console.log, console.error]
    globalThis.fetch = fetchMeta
    console.log = console.error = (...a) => logs.push(a)
    try { return await mod.GET({ headers: { get: (k) => (k === 'authorization' ? auth : null) } }) } finally { [globalThis.fetch, console.log, console.error] = keep }
  }
  return { get, sent, logs, urls, db }
}
const lead = (id, hoursAgo) => ({ id, at: Date.now() - hoursAgo * HOUR })

test('off without CRON_SECRET, and refuses a wrong one', async () => {
  assert.equal((await load({ env: { CRON_SECRET: '' } }).get()).status, 503)
  const t = load()
  assert.equal((await t.get('Bearer nope')).status, 401)
  assert.equal(t.urls.length, 0)
})

test('incomplete form and lead pages fail closed, including a missing expected form', async () => {
  for (const [path,body] of [
    ['/leadgen_forms', {data:[]}], ['/leadgen_forms', {data:[],paging:{next:'more'}}],
    ['/leads',{data:[],paging:{next:'more'}}], ['/leads',{}],
  ]) {
    const t = load({ leads:[lead('100001',2)], on:u=>u.pathname.endsWith(path)?reply(body):null })
    assert.equal((await t.get()).status,500)
    assert.equal(t.sent.length,1)
  }
  assert.equal((await load({env:{META_WATCH_FORM_ID:'999999'}}).get()).status,500)
})

test('duplicate IDs count once and undeliverable alerts fail the health check', async () => {
  const t = load({ leads:[lead('100001',2), lead('100001',2)], send:()=>({error:{name:'failed'}}) })
  const r = await t.get()
  assert.equal(r.data.missed,1)
  assert.equal(r.status,503)
})

test('quiet when every Meta lead is saved, and it never asks Meta for contact details', async () => {
  const t = load({ leads: [lead('100001', 2), lead('100002', 30)], saved: ['100001', '100002'] })
  const r = await t.get()
  assert.deepEqual(r.data, { ok: true, meta: 2, missed: 0 })
  assert.equal(t.sent.length, 0)
  assert.equal(t.urls.find((u) => u.pathname.endsWith('/leads')).searchParams.get('fields'), 'id,created_time')
  assert.ok(!t.urls.some((u) => u.pathname.includes('/500002/')), 'an empty form is not read')
  assert.ok(t.db.calls.every((c) => c.op === 'select'), 'read only')
})

test('Meta has leads we never saved, so Mike gets one email with form and time', async () => {
  const t = load({ leads: [lead('100001', 20), lead('100002', 5), lead('100003', 2)], saved: ['100002'] })
  const r = await t.get()
  assert.equal(r.data.missed, 2)
  assert.equal(r.data.alerted, true)
  assert.equal(t.sent.length, 1)
  assert.equal(t.sent[0].to, 'owner@example.invalid')
  assert.match(t.sent[0].subject, /^CALL NOW: 2 Facebook leads not saved in our system$/)
  assert.equal(t.sent[0].text.match(/\| Dec form/g).length, 2)
  assert.match(t.sent[0].text, /Leads Center/)
  assert.doesNotMatch(t.sent[0].text, /You got no|not sent to RoofLink/, 'it only knows the lead was not saved')
})

test('a lead from the last 15 minutes and one from before the window are left alone', async () => {
  const t = load({ leads: [lead('100001', 0.1), lead('100002', 24 * 9)] })
  assert.equal((await t.get()).data.missed, 0)
  assert.equal(t.sent.length, 0)
})

test('an outage of six days still lists its first lead', async () => {
  const t = load({ leads: [lead('100001', 24 * 6)] })
  assert.equal((await t.get()).data.missed, 1)
})

test('the same gap keeps the same key (one email a day); a new missed lead changes it', async () => {
  const a = lead('100001', 5), b = lead('100002', 2)
  const [one, again, more] = [load({ leads: [a] }), load({ leads: [a] }), load({ leads: [a, b] })]
  await one.get(); await again.get(); await more.get()
  assert.equal(one.sent[0].key, again.sent[0].key)
  assert.notEqual(one.sent[0].key, more.sent[0].key)
  assert.ok(one.sent[0].key.length <= 256)
})

test('Meta refusing access emails Mike with the fix and leaks nothing', async () => {
  const t = load({ on: (u) => (u.pathname.endsWith('/7654321') ? refused(200, 5258005) : null) })
  const r = await t.get()
  assert.equal(r.status, 500)
  assert.equal(r.data.alerted, true)
  assert.match(t.sent[0].subject, /^CHECK FACEBOOK LEADS/)
  assert.match(t.sent[0].text, /code 200\/5258005/)
  assert.match(t.sent[0].text, /API access blocked.*App Dashboard/)
  assert.doesNotMatch(t.sent[0].text, /permission|missing access/)
  assert.match(t.sent[0].text, /by hand every day/)
  assert.doesNotMatch(JSON.stringify([t.sent, t.logs, r.data]), /secret details|made-up|mail-key/)
})

test('only 200/5258005 is called blocked; other refusals keep their own hint', () => {
  const { withHint } = loadTs('src/lib/ads-launch/form.ts')
  assert.match(withHint('Meta refused GET /<id> (HTTP 400, code 200/5258005)'), /API access blocked/)
  for (const m of ['code 200)', 'code 200/52580051)', 'code 200/1234)', 'code 10)']) {
    assert.match(withHint(m), /may be missing access/)
    assert.doesNotMatch(withHint(m), /API access blocked/)
  }
  assert.match(withHint('code 190/460)'), /token is no longer valid/)
})

test('missing settings and a refused lead list also raise the alarm', async () => {
  const unset = load({ env: { META_PAGE_ID: '' } })
  await unset.get()
  assert.match(unset.sent[0].text, /META_PAGE_ID/)
  const noLeads = load({ leads: [lead('100001', 2)], on: (u) => (u.pathname.endsWith('/leads') ? refused(200) : null) })
  await noLeads.get()
  assert.equal(noLeads.sent.length, 1)
})

test('a database problem is never reported as "no missed leads"', async () => {
  const t = load({ leads: [lead('100001', 2)], dbError: { code: 'x' } })
  assert.equal((await t.get()).status, 500)
})

test('alerted is false when the email fails', async () => {
  const t = load({ leads: [lead('100001', 2)], send: () => ({ data: null, error: { name: 'rate_limit_exceeded' } }) })
  assert.equal((await t.get()).data.alerted, false)
})

test('every page of a long lead list is read, and one that never ends is an error', async () => {
  const page = (id, next) => reply({ data: [{ id, created_time: metaTime(Date.now() - 2 * HOUR) }], paging: next ? { next: 'x', cursors: { after: next } } : {} })
  const t = load({ leads: [lead('1', 1)], on: (u) => (u.pathname.endsWith('/leads') ? (u.searchParams.get('after') ? page('100002') : page('100001', 'p2')) : null) })
  assert.equal((await t.get()).data.missed, 2)
  const endless = load({ leads: [lead('1', 1)], on: (u) => (u.pathname.endsWith('/leads') ? page('100001', 'more') : null) })
  assert.equal((await endless.get()).status, 500)
})

test('a short hiccup at Meta is emailed only by the 13:00 UTC run', () => {
  const { emailNow, isHiccup } = loadTs('src/lib/meta-lead-watch.ts')
  const at = (h) => Date.UTC(2026, 11, 27, h, 10)
  for (const m of ['Meta took too long to answer', 'Could not reach Meta', 'Meta refused GET /<id> (HTTP 503)', 'Meta refused GET /<id> (HTTP 400, code 4)']) {
    assert.ok(isHiccup(m), m)
    assert.equal(emailNow(m, at(5)), false)
    assert.equal(emailNow(m, at(13)), true)
  }
  for (const m of ['Meta refused GET /<id> (HTTP 400, code 200/5258005)', 'Meta refused GET /<id> (HTTP 401, code 190/460)', 'Meta refused GET /<id> (HTTP 400, code 10)']) assert.equal(emailNow(m, at(5)), true, m)
})
