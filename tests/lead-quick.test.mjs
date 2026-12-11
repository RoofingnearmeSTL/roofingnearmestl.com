import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

const FETCHES = []
function load({ env = {}, insertErrors = [], bot = { isBot: false } } = {}) {
  const calls = { inserts: [], emails: [], logs: [] }
  const mocks = {
    'next/server': { NextResponse: { json: (data, options) => ({ data, status: options?.status ?? 200 }) } },
    '@supabase/supabase-js': { createClient: () => ({ from: () => ({ insert: async (rows) => {
      calls.inserts.push(rows)
      const e = insertErrors[calls.inserts.length - 1]
      return { data: null, error: e ?? null }
    } }) }) },
    '../../../lib/email-domain-check': { checkEmailDomain: async () => 'ok' },
    'botid/server': { checkBotId: async () => bot },
    resend: { Resend: class { emails = { send: async (payload) => { calls.emails.push(payload); return { data: { id: 'x' }, error: null } } } } },
  }
  const mod = loadTs('src/app/api/lead/route.ts', {
    mocks,
    env: { NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test-key', RESEND_API_KEY: 'test', LEAD_TO_EMAIL: 'owner@example.invalid', ...env },
  })
  const origLog = console.log, origErr = console.error
  const post = async (body, headers = {}) => {
    console.log = (...a) => calls.logs.push(a); console.error = (...a) => calls.logs.push(a)
    try { return await mod.POST({ json: async () => body, headers: { get: (k) => headers[k.toLowerCase()] ?? null } }) } finally { console.log = origLog; console.error = origErr }
  }
  return { calls, post }
}

const quickBody = {
  completion: 'quick', name: 'Pat Example', phone: '(314) 555-0199', zip: '63011', service_type: 'Roof Repair',
  form_ms: 9000, page: 'https://www.roofingnearmestl.com/roof-repair', landing_page: 'https://www.roofingnearmestl.com/roof-repair',
}

test('quick request: needs name, phone, ZIP and service, otherwise 400 and nothing saved', async () => {
  for (const missing of ['zip', 'service_type']) {
    const t = load()
    const body = { ...quickBody, [missing]: '' }
    const r = await t.post(body)
    assert.equal(r.status, 400, missing)
    assert.equal(t.calls.inserts.length, 0)
  }
  const bad = load()
  assert.equal((await bad.post({ ...quickBody, zip: '63' })).status, 400)
  assert.equal((await load().post({ ...quickBody, name: '' })).status, 400)
  assert.equal((await load().post({ ...quickBody, phone: '' })).status, 400)
})

test('quick request is saved with completion=quick, alerts the team like any lead, and returns a ref', async () => {
  const t = load()
  const r = await t.post(quickBody)
  assert.equal(r.status, 200)
  assert.equal(r.data.ok, true)
  assert.equal(r.data.completion, 'quick')
  assert.match(r.data.ref, /^[0-9a-f-]{36}$/)
  assert.equal(t.calls.inserts.length, 1)
  const row = t.calls.inserts[0][0]
  assert.equal(row.completion, 'quick')
  assert.equal(row.zip, '63011')
  assert.equal(row.service_type, 'Roof Repair')
  const owner = t.calls.emails.find((e) => e.to === 'owner@example.invalid')
  assert.match(owner.text, /Request type: QUICK request/)
  assert.match(owner.subject, /New Roofing Lead/)
  assert.equal(t.calls.emails.filter((e) => e.to !== 'owner@example.invalid').length, 0) // no email given, no customer email
})

test('a full request never writes the completion column (table default stays full)', async () => {
  const t = load()
  const r = await t.post({ name: 'Pat Example', phone: '3145550199', service_type: 'Roof Repair', form_ms: 9000 })
  assert.equal(r.status, 200)
  assert.equal('completion' in t.calls.inserts[0][0], false)
  assert.equal('ref' in r.data, false)
})

test('quick request still saves when the completion column does not exist yet (retry without it)', async () => {
  const t = load({ insertErrors: [{ code: 'PGRST204' }] })
  const r = await t.post(quickBody)
  assert.equal(r.status, 200)
  assert.equal(t.calls.inserts.length, 2)
  assert.equal('completion' in t.calls.inserts[1][0], false)
})

test('Illinois roofing via quick request is saved as license pending, with no ad ref reported as converting', async () => {
  const t = load()
  const r = await t.post({ ...quickBody, zip: '62298', service_type: 'Roof Replacement' })
  assert.equal(r.data.area, 'il-pending')
  assert.equal(t.calls.inserts[0][0].status, 'il_license_pending')
})

// ── Meta Conversions API ───────────────────────────────────────────────────────────────────────
async function withFetch(impl, fn) {
  const saved = globalThis.fetch
  globalThis.fetch = async (url, opts) => { FETCHES.push({ url, opts }); return impl(url, opts) }
  FETCHES.length = 0
  try { return await fn() } finally { globalThis.fetch = saved }
}
const capiEnv = { META_CAPI_TOKEN: 'capi-test-token' }
const capiCalls = () => FETCHES.filter((f) => String(f.url).includes('graph.facebook.com'))

test('CAPI: one Lead event per saved lead, event_id = ref, details hashed, token in the body not the URL', async () => {
  await withFetch(async () => ({ ok: true, status: 200 }), async () => {
    const t = load({ env: capiEnv })
    const r = await t.post({ ...quickBody, email: 'Pat@Example.com', fbclid: 'abcdEFGH12345' },
      { cookie: '_fbp=fb.1.1700000000000.1234567890; other=1', 'user-agent': 'UA-test', 'x-forwarded-for': '203.0.113.9, 10.0.0.1' })
    assert.equal(r.status, 200)
    const calls = capiCalls()
    assert.equal(calls.length, 1)
    assert.doesNotMatch(String(calls[0].url), /capi-test-token/)
    const sent = JSON.parse(calls[0].opts.body)
    assert.equal(sent.access_token, 'capi-test-token')
    const ev = sent.data[0]
    assert.equal(ev.event_name, 'Lead')
    assert.equal(ev.event_id, r.data.ref)
    assert.equal(ev.action_source, 'website')
    assert.equal(ev.user_data.client_ip_address, '203.0.113.9')
    assert.equal(ev.user_data.client_user_agent, 'UA-test')
    assert.equal(ev.user_data.fbp, 'fb.1.1700000000000.1234567890')
    assert.match(ev.user_data.fbc, /^fb\.1\.\d+\.abcdEFGH12345$/)
    const body = calls[0].opts.body
    for (const plain of ['Pat@Example.com', 'pat@example.com', '3145550199', 'Pat Example', '63011']) assert.equal(body.includes(plain), false, plain)
    assert.match(ev.user_data.em[0], /^[0-9a-f]{64}$/)
    assert.match(ev.user_data.ph[0], /^[0-9a-f]{64}$/)
    assert.match(ev.user_data.zp[0], /^[0-9a-f]{64}$/)
  })
})

test('CAPI: never for a suspected bot, an Illinois license-pending request, off the live site, or without a token', async () => {
  await withFetch(async () => ({ ok: true, status: 200 }), async () => {
    await load({ env: capiEnv }).post({ ...quickBody, name: 'test' }) // test entry counts as suspected
    await load({ env: capiEnv }).post({ ...quickBody, zip: '62298', service_type: 'Roof Replacement' })
    await load({ env: capiEnv }).post({ ...quickBody, page: 'http://localhost:3000/', landing_page: 'http://localhost:3000/' })
    await load().post(quickBody) // no META_CAPI_TOKEN
    await load({ env: capiEnv, bot: { isBot: true } }).post(quickBody)
    assert.equal(capiCalls().length, 0)
  })
})

test('CAPI: a failing or throwing Meta call never fails the saved lead', async () => {
  for (const impl of [async () => ({ ok: false, status: 500 }), async () => { throw new Error('network down') }]) {
    await withFetch(impl, async () => {
      const t = load({ env: capiEnv })
      const r = await t.post(quickBody)
      assert.equal(r.status, 200)
      assert.equal(r.data.ok, true)
      assert.equal(t.calls.inserts.length, 1)
      assert.ok(t.calls.emails.length >= 1)
      assert.equal(capiCalls().length, 1)
    })
  }
})

// ── QuickRequest (browser form) logic ──────────────────────────────────────────────────────────
const quick = loadTs('src/lib/quick-request.ts')

test('quickState: the ZIP decides the state, the page default is the fallback', () => {
  assert.equal(quick.quickState('62298'), 'IL')
  assert.equal(quick.quickState('63011'), 'MO')
  assert.equal(quick.quickState('90210', 'MO'), 'MO')
  assert.equal(quick.quickState('', ''), '')
})

test('quickServices: Illinois never lists roofing; Missouri does', () => {
  const il = quick.quickServices('IL')
  assert.equal(il.some((s) => /^Roof|Leak|Storm Damage/.test(s)), false)
  assert.ok(il.includes('Siding'))
  assert.ok(quick.quickServices('MO').includes('Roof Repair'))
  assert.ok(quick.quickServices('').includes('Roof Repair'))
})

test('quickErrors checks required fields in display order and validates an email when given', () => {
  const empty = { service: '', name: '', address: '', zip: '', phone: '', email: '' }
  assert.deepEqual(Object.keys(quick.quickErrors(empty)), ['service', 'name', 'address', 'zip', 'phone'])
  const valid = { service: 'Roof Repair', name: 'Pat', address: '123 Example St', zip: '63011', phone: '314-555-0200', email: '' }
  assert.deepEqual(quick.quickErrors(valid), {})
  assert.ok(quick.quickErrors({ ...valid, address: '  ' }).address)
  assert.ok(quick.quickErrors({ ...valid, zip: '6301' }).zip)
  assert.ok(quick.quickErrors({ ...valid, email: 'invalid' }).email)
  assert.deepEqual(quick.quickErrors({ ...valid, email: 'pat@example.invalid' }), {})
})

test('quickNotice warns about Illinois roofing and nothing else', () => {
  assert.match(quick.quickNotice('IL', 'Roof Repair', '62298'), /Illinois/)
  assert.equal(quick.quickNotice('IL', 'Siding', '62298'), null)
  assert.equal(quick.quickNotice('MO', 'Roof Repair', '63011'), null)
})

test('quickPayload carries completion=quick, contact fields and scheduling preferences (and is accepted by the route)', async () => {
  const body = quick.quickPayload({ name: ' Pat Example ', address: ' 123 Example St ', email: ' pat@example.invalid ', phone: '314-555-0199', zip: '63011', service: 'Roof Repair', state: 'MO', bestTime: 'Evening', bestDay: 'Weekend', formMs: 9000, attribution: { gclid: 'g1', page: 'https://www.roofingnearmestl.com/' } })
  assert.equal(body.completion, 'quick')
  assert.equal(body.name, 'Pat Example')
  assert.equal(body.property_state, 'MO')
  assert.equal(body.gclid, 'g1')
  assert.equal(body.address, '123 Example St')
  assert.equal(body.email, 'pat@example.invalid')
  assert.equal(body.best_time, 'Evening')
  assert.equal(body.best_day, 'Weekend')
  const t = load()
  const r = await t.post(body)
  assert.equal(r.status, 200)
  assert.equal(t.calls.inserts[0][0].completion, 'quick')
})

test('QuickRequest includes the spam trap and uses the shared phone link on its confirmation', async () => {
  const fs = await import('node:fs')
  const src = fs.readFileSync('src/components/quick-request.tsx', 'utf8')
  assert.equal(/tel:|\d{3}-\d{3}-\d{4}/.test(src), false)
  assert.match(src, /name="company"/)
  assert.match(src, /<PhoneLink state=\{result\.state\}/)
  assert.match(src, /reportLeadConversion\(/)
  assert.equal(/project-request/.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), false) // imports nothing from the PR #96 file
})

test('quick requests preserve a street address when supplied and flag it only when missing', async () => withFetch(async () => ({ ok: true, status: 200 }), async () => {
  for (const address of ['123 Example St', '']) {
    FETCHES.length = 0
    const { calls, post } = load({ env: { LEAD_WEBHOOK_URL: 'https://hooks.example.invalid/lead' } })
    const r = await post({ ...quickBody, completion: 'quick', zip: '63122', address })
    assert.equal(r.status, 200)
    assert.equal(calls.inserts[0][0].address, address || null)
    const email = calls.emails.find((message) => message.to === 'owner@example.invalid').text
    const job = JSON.parse(JSON.parse(FETCHES.at(-1).opts.body).rooflink_job_json)
    assert.match(email, /Request type: QUICK request: call to discuss the project/)
    assert.match(job.note.message, /Quick request: call to discuss the project/)
    if (address) assert.equal(job.address, address)
    assert.equal(job.note.message.includes('No street address given'), !address)
  }
}))

test('only exact scheduling choices reach the owner email and Rooflink, without entering the database', async () => withFetch(async () => ({ ok: true, status: 200 }), async () => {
  const examples = [
    { time: 'Morning', day: 'Weekday', expectedTime: 'Morning', expectedDay: 'Weekday' },
    { time: 'Afternoon', day: 'Weekend', expectedTime: 'Afternoon', expectedDay: 'Weekend' },
    { time: 'Evening', day: ' Weekday', expectedTime: 'Evening' },
    { time: 'morning', day: 'Weekday', expectedDay: 'Weekday' },
    { time: ['Morning'], day: 1 },
  ]
  for (const { time, day, expectedTime, expectedDay } of examples) {
    FETCHES.length = 0
    const { calls, post } = load({ env: { LEAD_WEBHOOK_URL: 'https://hooks.example.invalid/lead' } })
    const r = await post({ ...quickBody, best_time: time, best_day: day })
    assert.equal(r.status, 200)
    const row = calls.inserts[0][0]
    assert.equal(Object.hasOwn(row, 'best_time'), false)
    assert.equal(Object.hasOwn(row, 'best_day'), false)
    const email = calls.emails.find((message) => message.to === 'owner@example.invalid').text
    assert.equal(email.match(/^Best time: (.+)$/m)?.[1], expectedTime)
    assert.equal(email.match(/^Best day: (.+)$/m)?.[1], expectedDay)
    const job = JSON.parse(JSON.parse(FETCHES.at(-1).opts.body).rooflink_job_json)
    const expectedNote = expectedTime
      ? 'Best time: ' + [expectedTime, expectedDay].filter(Boolean).join(', ')
      : expectedDay ? 'Best day: ' + expectedDay : undefined
    assert.equal(job.note.message.split('\n').find((line) => /^Best (time|day):/.test(line)), expectedNote)
  }
}))
