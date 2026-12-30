import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const SECRET = 'meta-app-secret-test'
const HOOK = 'https://n8n.example.invalid/webhook/lead'
const sign = (raw, secret = SECRET) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex')

const notification = (ids = ['111111111111111'], pageId = '222222222222') => JSON.stringify({
  object: 'page',
  entry: [{ id: pageId, time: 1, changes: ids.map((id) => ({ field: 'leadgen', value: { leadgen_id: id, form_id: '333333', page_id: pageId, ad_id: '444444' } })) }],
})
const graphLead = (fields) => ({ id: '111111111111111', created_time: '2026-12-01T10:00:00+0000', field_data: Object.entries(fields).map(([name, v]) => ({ name, values: [v] })) })
const moFields = { full_name: 'Pat Example', phone_number: '+13145550101', email: 'pat@example.com', zip_code: '63011', city: 'Ballwin', 'which_service_do_you_need?': 'Roof Repair' }

function load({ env = {}, graph = async () => ({ ok: true, json: async () => graphLead(moFields) }), tables = {}, fail = null, mail = 'ok', send = null, hook = async () => ({ ok: true, status: 200 }) } = {}) {
  const db = fakeSupabase({ tables, fail })
  const sent = []
  const sendOptions = []
  const hooks = []
  const logs = []
  const fetches = []
  const mocks = {
    'next/server': { NextResponse: { json: (data, options) => ({ data, status: options?.status ?? 200 }) } },
    '@/lib/data-store/server-client': { serverSupabase: () => db },
    '@/lib/email-domain-check': { checkEmailDomain: async () => mail },
    resend: { Resend: class { emails = { send: async (p, options) => { sent.push(p); sendOptions.push(options); if (send) return send(p); return { data: { id: 'x' }, error: null } } } } },
  }
  const mod = loadTs('src/app/api/meta/leads/route.ts', {
    mocks, env: { META_APP_SECRET: SECRET, META_SYSTEM_USER_TOKEN: 'graph-token', META_WEBHOOK_VERIFY_TOKEN: 'verify-me', RESEND_API_KEY: 'k', LEAD_TO_EMAIL: 'owner@example.invalid', ...env },
  })
  const run = async (fn) => {
    const sf = globalThis.fetch, ol = console.log, oe = console.error
    globalThis.fetch = async (url, opts) => { if (String(url).startsWith(HOOK)) { hooks.push({ url, opts }); return hook() } fetches.push({ url, opts }); return graph(url, opts) }
    console.log = (...a) => logs.push(a); console.error = (...a) => logs.push(a)
    try { return await fn() } finally { globalThis.fetch = sf; console.log = ol; console.error = oe }
  }
  const post = (raw, sig = sign(raw)) => run(() => mod.POST({ text: async () => raw, headers: { get: (k) => (k.toLowerCase() === 'x-hub-signature-256' ? sig : null) } }))
  const get = (qs) => run(() => mod.GET({ url: 'https://example.invalid/api/meta/leads?' + qs }))
  return { db, sent, hooks, sendOptions, logs, fetches, post, get }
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

test('a concurrent insert winning the unique key race prevents a second email and CRM write',async()=>{
  const t=load({env:{LEAD_WEBHOOK_URL:HOOK},fail:c=>{
    if (c.op==='insert') {
      t.db.table('leads').push({...c.payload[0]})
      return {code:'23505'}
    }
  }})
  const r=await t.post(notification())
  assert.equal(r.data.duplicate,1)
  assert.equal(t.hooks.length,0)
  assert.equal(t.sent.length,0)
})
test('unrelated unique violation still reports failure',async()=>{
  const t=load({fail:c=>c.op==='insert'?{code:'23505'}:null})
  assert.equal((await t.post(notification())).status,500)
})

test('transient returned team error retries with same key and does not replay the CRM', async () => {
  let calls = 0
  const t = load({env:{LEAD_WEBHOOK_URL:HOOK, LEAD_DELIVERY_TRACKING:'1'},
    send: async () => ++calls === 1 ? { error:{name:'rate_limit_exceeded'} } : {data:{id:'mail'}} })
  await t.post(notification())
  assert.equal(calls,3)
  assert.equal(t.sendOptions[0].idempotencyKey,t.sendOptions[1].idempotencyKey)
  assert.equal(t.hooks.length,1)
  const row=t.db.table('leads')[0]
  assert.equal(row.team_mail_id,'mail')
  assert.equal(row.crm_state,'accepted')
  assert.equal(JSON.parse(t.hooks[0].opts.body).delivery_ref,row.delivery_ref)
})

test('bad ZIP and missing state are flagged to the owner and never guessed', async () => {
  const t=load({env:{LEAD_WEBHOOK_URL:HOOK,LEAD_DELIVERY_TRACKING:'1'},
    graph:async()=>({ok:true,json:async()=>graphLead({...moFields,city:'',zip_code:'7'})})})
  await t.post(notification())
  assert.match(t.sent[0].text,/Verify ZIP before CRM entry: 7/)
  assert.match(t.sent[0].text,/Verify state: Missing/)
  assert.equal(t.db.table('leads')[0].crm_state,'manual')
  assert.equal(JSON.parse(t.hooks[0].opts.body).zipcode,null)
})

test('CRM timeout after save never creates a second request on redelivery', async () => {
  const t=load({env:{LEAD_WEBHOOK_URL:HOOK,LEAD_DELIVERY_TRACKING:'1'},hook:async()=>{throw new Error('timeout')}})
  await t.post(notification())
  await t.post(notification())
  assert.equal(t.hooks.length,1)
  assert.equal(t.db.table('leads')[0].crm_state,'unknown')
})

test('missing receipt columns fall back to original save without losing ZIP',async()=>{
  const t=load({env:{LEAD_DELIVERY_TRACKING:'1'},fail:c=>c.op==='insert'&&c.payload[0].delivery_ref?{code:'PGRST204'}:null})
  assert.equal((await t.post(notification())).data.saved,1)
  assert.equal(t.db.table('leads')[0].zip,'63011')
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
  assert.equal(t.sent.length, 2) // the team, then the homeowner
  assert.equal(t.sent[0].to, 'owner@example.invalid')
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

// ---- The homeowner's follow-up email ----
const lead = (fields) => async () => ({ ok: true, json: async () => graphLead(fields) })
const homeowner = (t) => t.sent.find((m) => m.to !== 'owner@example.invalid')
const logged = (t, text) => t.logs.some((l) => String(l[0]) === text)
const GOOD_PHONE = '+13145552368'

test('homeowner email: Missouri roofing gets the inspection email, replies go to the owner, sent once per lead', async () => {
  const t = load({ graph: lead({ ...moFields, phone_number: GOOD_PHONE, 'which_service_do_you_need?': 'Roof repair' }) })
  await t.post(notification())
  const mail = homeowner(t)
  assert.equal(mail.to, 'pat@example.com')
  assert.equal(mail.replyTo, 'owner@example.invalid')
  assert.match(mail.text, /Hi Pat,/)
  assert.match(mail.text, /request for Roof Repair in Ballwin/)
  assert.match(mail.text, /call you at 314-555-2368 to set up your free inspection/)
  assert.match(mail.text, /our form on Facebook or Instagram/)
  assert.doesNotMatch(mail.text, /asked for an estimate at roofingnearmestl\.com/)
  assert.equal(t.sendOptions[1].idempotencyKey, 'meta-lead-homeowner/111111111111111')
  await t.post(notification())
  assert.equal(t.sent.length, 2) // the repeat delivery sends nothing
  assert.doesNotMatch(JSON.stringify(t.logs), /Pat|pat@|2368/)
})

test('homeowner email: Illinois roof work in the form\'s own wording is license pending, with no inspection promised', async () => {
  for (const service of ['Roof repair', 'Roof replacement', 'Full roof replacement', 'repair', 'replacement', 'Not sure', 'unsure', 'Roof and gutters']) {
    const t = load({ graph: lead({ ...moFields, phone_number: GOOD_PHONE, zip_code: '62298', city: 'Waterloo', 'which_service_do_you_need?': service }) })
    await t.post(notification())
    assert.equal(t.db.calls.find((c) => c.op === 'insert').payload[0].status, 'il_license_pending', service)
    assert.match(homeowner(t).text, /licensed Illinois roofer/, service)
    assert.doesNotMatch(homeowner(t).text, /inspection|Roof Report/i, service)
  }
  const t = load({ graph: lead({ ...moFields, zip_code: '62298', city: 'Waterloo', 'which_service_do_you_need?': 'Siding repair' }) })
  await t.post(notification())
  assert.match(homeowner(t).text, /free siding, gutter or soffit & fascia estimate/)
  assert.doesNotMatch(homeowner(t).text, /inspection|Roof Report|licensed Illinois roofer/i)
})

test('homeowner email: an unknown location is promised a call only', async () => {
  const t = load({ graph: lead({ full_name: 'Pat Example', phone_number: GOOD_PHONE, email: 'pat@example.com', property_state: 'Somewhere else', service_needed: 'Roof replacement' }) })
  await t.post(notification())
  const { text } = homeowner(t)
  assert.match(text, /to go over where the home is and what you need/)
  assert.match(text, /314-202-7663 in Missouri or 618-612-5192 in Illinois/)
  assert.doesNotMatch(text, /inspection|Roof Report|free .*estimate/i)
})

test('homeowner email: a missing or unusable phone never leaves a blank, and free text is not repeated back', async () => {
  const t = load({ graph: lead({ ...moFields, phone_number: '', 'which_service_do_you_need?': 'my roof leaks over the kitchen, please hurry' }) })
  await t.post(notification())
  const { text } = homeowner(t)
  assert.match(text, /will reply to you by email to set up your free inspection/)
  assert.doesNotMatch(text, /call you at|kitchen|as soon as your request comes in/)
})

test('homeowner email: not sent without an email, to a dead domain, or for a test entry; the team still gets the lead', async () => {
  const cases = [
    [{ graph: lead({ ...moFields, email: '' }) }, null],
    [{ graph: lead({ ...moFields, email: 'not-an-email' }) }, null],
    [{ mail: 'no_mail_server' }, /No mail server found/],
    [{ graph: lead({ ...moFields, full_name: '<test lead: dummy data for full_name>', email: 'test@fb.com' }) }, /Looks like a test entry/],
    [{ graph: lead({ ...moFields, full_name: 'Test' }) }, /Looks like a test entry/],
  ]
  for (const [options, note] of cases) {
    const t = load(options)
    const r = await t.post(notification())
    assert.equal(r.data.saved, 1)
    assert.equal(t.sent.length, 1)
    assert.equal(t.sent[0].to, 'owner@example.invalid')
    if (note) assert.match(t.sent[0].text, note)
    assert.ok(logged(t, 'CUSTOMER CONFIRMATION SKIPPED'))
  }
})

test('homeowner email: a failed or crashing send never fails the saved lead or makes Meta retry', async () => {
  for (const send of [async () => ({ data: null, error: { name: 'validation_error' } }), async () => { throw new Error('pat@example.com') }]) {
    const t = load({ send })
    const r = await t.post(notification())
    assert.equal(r.status, 200)
    assert.equal(r.data.saved, 1)
    assert.ok(logged(t, 'CUSTOMER CONFIRMATION FAILED') || logged(t, 'CUSTOMER CONFIRMATION CRASH'))
    assert.doesNotMatch(JSON.stringify(t.logs), /pat@/)
  }
})

// ---- RoofLink handoff (through the same n8n webhook as website leads) ----
const crm = { LEAD_WEBHOOK_URL: HOOK, LEAD_WEBHOOK_SECRET: 'hook-secret' }
const jobOf = (t) => { const body = JSON.parse(t.hooks[0].opts.body); return { body, job: JSON.parse(body.rooflink_job_json) } }

test('RoofLink: a Missouri lead is sent once with the secret and every field RoofLink requires', async () => {
  const t = load({ env: crm, graph: lead({ ...moFields, phone_number: GOOD_PHONE, 'which_service_do_you_need?': 'Roof repair' }) })
  await t.post(notification())
  await t.post(notification()) // a repeat delivery must not create a second job
  assert.equal(t.hooks.length, 1)
  assert.equal(t.hooks[0].opts.headers['X-Webhook-Secret'], 'hook-secret')
  const { body, job } = jobOf(t)
  assert.equal(job.name, 'Pat Example - Roof Repair')
  assert.equal(job.first_name, 'Pat')
  assert.equal(job.last_name, 'Example')
  assert.equal(job.phone, '314-555-2368')
  assert.equal(job.customer.email, 'pat@example.com')
  assert.equal(job.state, 'MO')
  assert.equal(job.zipcode, '63011')
  assert.equal(job.address, 'Ballwin, MO')
  assert.equal(job.job_type, 'r')
  assert.equal(job.bid_type, 'r')
  assert.match(job.note.message, /No street address given/)
  assert.match(body.utm_source, /meta/) // how n8n picks the Facebook Ads lead source
  assert.equal(body.phone_check, 'ok')
  assert.equal(body.email_check, 'ok')
  assert.equal(body.status, undefined)
  assert.doesNotMatch(JSON.stringify(t.logs), /hook-secret|n8n\.example|Pat|2368/)
})

test('RoofLink: Illinois roof work carries the license warning, even when the form answer says Missouri', async () => {
  const t = load({ env: crm, graph: lead({ ...moFields, property_state: 'Missouri', zip_code: '62298', city: 'Waterloo', 'which_service_do_you_need?': 'Roof replacement' }) })
  await t.post(notification())
  const { body, job } = jobOf(t)
  assert.equal(body.status, 'il_license_pending')
  assert.equal(job.state, 'IL')
  assert.match(job.note.message, /ILLINOIS LICENSE PENDING - do not quote or schedule roofing/)
})

test('RoofLink: missing ZIP, phone and email still reach n8n, flagged, so the owner is alerted', async () => {
  const t = load({ env: crm, graph: lead({ full_name: 'Pat', service_needed: 'unsure' }) })
  await t.post(notification())
  const { body, job } = jobOf(t)
  assert.equal(body.zipcode, null)
  assert.equal(body.phone_check, 'invalid')
  assert.equal(body.email_check, 'none')
  assert.equal('zipcode' in job, false)
  assert.equal(job.address, 'Address not given')
  assert.match(job.note.message, /No ZIP code given/)
})

test('RoofLink: skipped when not set up, not https, or a test entry; a failure never fails the saved lead', async () => {
  for (const options of [{}, { env: { LEAD_WEBHOOK_URL: 'http://example.invalid/x' } }, { env: crm, graph: lead({ ...moFields, email: 'test@fb.com' }) }]) {
    const t = load(options)
    assert.equal((await t.post(notification())).status, 200)
    assert.equal(t.hooks.length, 0)
  }
  for (const hook of [async () => ({ ok: false, status: 500 }), async () => { throw new Error('314-555-2368') }]) {
    const t = load({ env: crm, hook })
    const r = await t.post(notification())
    assert.equal(r.status, 200)
    assert.equal(r.data.saved, 1)
    assert.ok(logged(t, 'LEAD WEBHOOK FAILED') || logged(t, 'LEAD WEBHOOK CRASH'))
    assert.doesNotMatch(JSON.stringify(t.logs), /2368/)
  }
})

test('repeated Meta save failures reuse the same incident email key', async () => {
  const t = load({ fail: c => c.op === 'insert' ? { code: 'XX000' } : null })
  assert.equal((await t.post(notification())).status, 500)
  assert.equal((await t.post(notification())).status, 500)
  assert.deepEqual(t.sendOptions.map(options => options.idempotencyKey), [
    'lead-incident/Meta-save/111111111111111',
    'lead-incident/Meta-save/111111111111111',
  ])
})
