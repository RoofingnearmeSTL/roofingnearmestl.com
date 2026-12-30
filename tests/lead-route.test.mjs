import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import crypto from 'node:crypto'
import ts from 'typescript'

const guardSource = ts.transpileModule(fs.readFileSync('src/lib/illinois-guard.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const guard = {}
vm.runInNewContext(guardSource, { exports: guard })

const contactCheck = {}
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/contact-check.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: contactCheck })

const business = {}
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/business.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: business })

const customerEmail = {}
vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/customer-email.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: customerEmail })

// /free-inspection estimate modules (pricing.ts is the one price source; the token uses Node's crypto).
const loadTs = (file, imports = {}, extra = {}) => {
  const out = {}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: out, require: (name) => { if (name in imports) return imports[name]; throw new Error(`Unexpected import: ${name}`) }, ...extra })
  return out
}
const pricing = loadTs('src/lib/pricing.ts')
const estimateOffer = loadTs('src/lib/estimate-offer.ts', { './pricing': pricing })
const estimateToken = loadTs('src/lib/estimate-token.ts', { 'node:crypto': crypto }, { Buffer, Date })
const leadSource = loadTs('src/lib/lead-source.ts', {}, { URL })
const visitPreference = loadTs('src/lib/visit-preference.ts')

const source = ts.transpileModule(fs.readFileSync('src/app/api/lead/route.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

function handler({ insertError = null, insertErrors = [], emailError = null, emailErrorsFirst = 0, env = {}, smsStatus = 201, bot = { isBot: false }, botThrows = false,
  emailCheck = 'ok', emailCheckThrows = false, emailCheckDelayMs = 0 } = {}) {
  const calls = { inserts: [], emails: [], logs: [], sms: [], emailChecks: [], insertSawPendingCheck: false }
  let checkSettled = true
  const environment = {
    NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid',
    SUPABASE_SERVICE_ROLE_KEY: 'test-server-key',
    RESEND_API_KEY: 'test-email-key',
    LEAD_TO_EMAIL: 'recipient@example.invalid',
    ...env,
  }
  const exports = {}
  vm.runInNewContext(source, {
    exports, process: { env: environment }, btoa, URLSearchParams, AbortSignal, Date, setTimeout: (fn) => setTimeout(fn, 0),
    fetch: async (url, options) => { calls.sms.push({ url, ...options }); return { ok: smsStatus < 400, status: smsStatus } },
    console: Object.fromEntries(['log', 'error'].map(level => [level, (...args) => calls.logs.push(args)])),
    require(name) {
      if (name === 'next/server') return { NextResponse: { json: (data, options) => ({ data, status: options?.status ?? 200 }) } }
      if (name === '@supabase/supabase-js') return { createClient(url, key, options) {
        calls.client = { url, key, options }
        return { from(table) { calls.table = table; return { insert(rows) {
          calls.inserts.push(rows)
          if (!checkSettled) calls.insertSawPendingCheck = true
          const n = calls.inserts.length - 1
          const result = { data: null, error: n < insertErrors.length ? insertErrors[n] : insertError }
          return Object.assign(Promise.resolve(result), { select: async () => result })
        } } } }
      } }
      if (name.endsWith('illinois-guard')) return guard
      if (name.endsWith('contact-check')) return contactCheck
      if (name.endsWith('/business')) return business
      if (name.endsWith('customer-email')) return customerEmail
      if (name.endsWith('estimate-offer')) return estimateOffer
      if (name.endsWith('estimate-token')) return estimateToken
      if (name.endsWith('lead-delivery')) return loadTs('src/lib/lead-delivery.ts', {}, { process: { env: environment }, console: { error: (...args) => calls.logs.push(args) } })
      if (name.endsWith('lead-source')) return leadSource
      if (name.endsWith('visit-preference')) return visitPreference
      if (name === 'node:crypto') return crypto
      if (name.endsWith('email-domain-check')) return { checkEmailDomain: async (email) => {
        calls.emailChecks.push(email)
        if (emailCheckDelayMs) {
          checkSettled = false
          await new Promise((resolve) => setTimeout(resolve, emailCheckDelayMs))
          checkSettled = true
        }
        if (emailCheckThrows) throw new Error('dns down')
        return emailCheck
      } }
      if (name === 'botid/server') return { checkBotId: async () => { if (botThrows) throw new Error('botid down'); return bot } }
      if (name === 'resend') return { Resend: class {
        constructor(key) { calls.emailKey = key }
        emails = { send: async (payload) => {
          calls.emails.push(payload)
          if (payload.to === 'recipient@example.invalid' && calls.emails.filter((e) => e.to === payload.to).length <= emailErrorsFirst) {
            return { data: null, error: { name: 'rate_limit_exceeded' } }
          }
          return { data: { id: 'test-id' }, error: emailError }
        } }
      } }
      throw new Error(`Unexpected import: ${name}`)
    },
  })
  return { calls, post: body => exports.POST({ json: async () => body }) }
}

function formPayloadSource(leadForm) {
  const attributionStart = leadForm.indexOf('export function attributionFields')
  const attribution = leadForm.slice(attributionStart, leadForm.indexOf('\n}', attributionStart) + 2).replace('export function', 'function')
  const start = leadForm.indexOf('    const payload = {')
  const payload = leadForm.slice(start, leadForm.indexOf('\n    try {', start))
  return attribution + '\n' + payload
}

const noSource = { utm_source: null, utm_medium: null, utm_campaign: null, utm_term: null, utm_content: null, gclid: null, fbclid: null, landing_page: null, page_url: null }

const lead = {
  name: '<Customer>', phone: '3145550100', email: 'customer@example.invalid',
  address: '123 Example St', city: 'St Louis', service_type: 'repair', issue_type: 'leak',
  roof_age: 12, roof_size: 2000, roof_pitch: 'steep', roof_material: 'metal',
  emergency: true, message: 'Roof leak',
}

test('inserts all requested columns with server credentials, then emails configured recipient', async () => {
  const { calls, post } = handler()
  const response = await post(lead)
  assert.equal(response.status, 200)
  assert.deepEqual(JSON.parse(JSON.stringify(calls.inserts)), [[{ ...lead, ...noSource }]])
  assert.equal(calls.table, 'leads')
  assert.equal(calls.client.key, 'test-server-key')
  assert.equal(calls.client.options.auth.persistSession, false)
  assert.equal(calls.emails[0].to, 'recipient@example.invalid')
  assert.equal(calls.emails[0].replyTo, lead.email)
  assert.match(calls.emails[0].html, /&lt;Customer&gt;/)
  assert.match(calls.emails[0].text, /Roof leak/)
  assert.doesNotMatch(JSON.stringify([response, calls.logs]), /test-server-key|test-email-key|customer@example|123 Example/)
})

test('sent and delayed do not prove delivery to the team',async()=>{
  for (const status of ['sent','delivery_delayed']) {
    const r=await checker({leads:[{created_at:now(),status:'new'}],sent:[teamEmail(status)]}).get('Bearer cron-test-secret')
    assert.equal(r.data.delivered,0)
    assert.equal(r.data.missing,1)
  }
})

test('maps existing form fields and preserves explicit false and zero', async () => {
  const { calls, post } = handler()
  await post({ name: 'Test', phone: '3145550100', service: 'replacement', details: 'Details',
    est_size: 1800, est_pitch: 'low', est_material: 'metal', roof_age: 0, emergency: false })
  const row = calls.inserts[0][0]
  assert.equal(row.service_type, 'replacement')
  assert.equal(row.message, 'Details')
  assert.equal(row.roof_size, 1800)
  assert.equal(row.roof_pitch, 'low')
  assert.equal(row.roof_material, 'metal')
  assert.equal(row.roof_age, 0)
  assert.equal(row.emergency, false)
  assert.equal(row.issue_type, null)
})

function onlyRecovery(calls) {
  assert.equal(calls.emails.length, 1)
  assert.equal(calls.emails[0].to, 'recipient@example.invalid')
  assert.match(calls.emails[0].subject, /^NOT SAVED/)
  assert.doesNotMatch(calls.emails[0].text, /\$|estimate/i)
}
test('schema failure returns 500 with only an owner recovery notice', async () => {
  const { calls, post } = handler({ insertError: { code: 'PGRST204', message: 'private schema details' } })
  const response = await post(lead)
  assert.equal(response.status, 500)
  assert.equal(calls.inserts.length, 1)
  onlyRecovery(calls)
  assert.doesNotMatch(JSON.stringify([response, calls.logs]), /private schema details/)
})

test('email failure does not fail a saved lead', async () => {
  const { calls, post } = handler({ emailError: { name: 'validation_error', message: 'private details' } })
  assert.equal((await post(lead)).status, 200)
  assert.equal(calls.inserts.length, 1)
  // Permanent validation errors cannot succeed on an identical retry.
  assert.equal(calls.emails.filter((e) => e.to === 'recipient@example.invalid').length, 1)
})

test('missing recipient never falls back to a hardcoded address', async () => {
  const { calls, post } = handler({ env: { LEAD_TO_EMAIL: '' } })
  assert.equal((await post(lead)).status, 200)
  assert.equal(calls.emails.length, 0)
})

test('missing service role key rejects the request without insert or secret disclosure', async () => {
  const { calls, post } = handler({ env: { SUPABASE_SERVICE_ROLE_KEY: '' } })
  const response = await post(lead)
  assert.equal(response.status, 500)
  assert.equal(calls.inserts.length, 0)
  onlyRecovery(calls)
})

test('requires name and phone before inserting', async () => {
  const { calls, post } = handler()
  assert.equal((await post({ name: 'Test' })).status, 400)
  assert.equal(calls.inserts.length, 0)
})

for (const [material, label] of [['clay', 'Clay Tile'], ['slate', 'Slate'], ['metal', 'Metal']]) {
  test(`${label} estimator selection persists age/emergency and emails every roofing detail`, async () => {
    // The estimator builds these extras; the shared LeadForm merges them into the payload.
    const { estimatorExtras } = await import('../src/lib/pricing.ts')
    const page = fs.readFileSync('src/app/page.tsx', 'utf8')
    const estimator = fs.readFileSync('src/components/roof-estimator.tsx', 'utf8')
    const leadForm = fs.readFileSync('src/components/lead-form.tsx', 'utf8')
    const payloadSource = formPayloadSource(leadForm)
    const compiled = ts.transpileModule(`${payloadSource}\nexports.payload = payload`, {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText
    const form = new Map(Object.entries({ name: 'Tile Customer', phone: '3145550100', email: 'customer@example.invalid',
      address: '123 Example St', city: 'St Louis', service: 'Roof Repair', issue_type: 'Active leak',
      roof_age: '15-20 years', emergency: 'on', details: '<Leak>\nPlease tarp' }))
    const exports = {}
    const extras = estimatorExtras({ squares: 18, shingle: material, pitch: 'medium', place: 'St. Louis, MO', state: 'MO' })
    vm.runInNewContext(compiled, { exports, fd: form, extras, utm: {}, shownAt: { current: 0 }, Date })
    const payload = exports.payload
    assert.equal(payload.roof_material, label)
    assert.equal(payload.roof_age, '15-20 years')
    assert.equal(payload.emergency, true)
    assert.equal(payload.roof_size, '18 SQ (~1,800 sq ft)')
    assert.equal(payload.roof_pitch, 'Medium Pitch (5/12 - 7/12)')
    assert.equal(payload.est_price, null) // custom quote: no price
    assert.equal(payload.est_price_low, null)
    assert.match(estimator, /estimatorExtras\(\{ squares, shingle, pitch, place, state \}\)/)
    // Homepage (since Nov 15 2026): the project request form, with the form-first estimate, plus the "Get My Rough
    // Estimate" prompt where the instant-price estimator used to be.
    assert.match(page, /<ProjectRequest tone="light"[\s\S]*<EstimatePrompt wide \/>/)
    assert.doesNotMatch(page, /HomeEstimat|RoofEstimator|<LeadForm/)
    assert.match(leadForm, /name="roof_age"/)
    assert.match(leadForm, /name="emergency" type="checkbox"/)
    const { calls, post } = handler()
    assert.equal((await post(payload)).status, 200)
    const row = calls.inserts[0][0]
    const leadColumns = ['name', 'phone', 'email', 'address', 'city', 'service_type', 'issue_type', 'roof_age', 'roof_size', 'roof_pitch', 'roof_material', 'emergency', 'message']
    assert.deepEqual(Object.keys(row), [...leadColumns, ...Object.keys(noSource)])
    for (const key of leadColumns) assert.equal(row[key], payload[key])
    const email = calls.emails[0]
    assert.equal(email.subject, 'New Roofing Lead: St Louis - Roof Repair - Active leak')
    for (const line of ['Name: Tile Customer', 'Phone: 3145550100', 'Email: customer@example.invalid',
      'Address: 123 Example St, St Louis', 'Service: Roof Repair', 'Issue: Active leak',
      'Age of Roof: 15-20 years', 'Emergency Tarp Needed: YES - Emergency',
      'Roof Size: 18 SQ (~1,800 sq ft)', 'Pitch: Medium Pitch (5/12 - 7/12)', `Material: ${label}`, 'Message: <Leak>\nPlease tarp']) {
      assert.ok(email.text.includes(line), line)
    }
    assert.match(email.html, /&lt;Leak&gt;<br>Please tarp/)
    for (const value of ['15-20 years', 'YES - Emergency', '18 SQ (~1,800 sq ft)', 'Medium Pitch (5/12 - 7/12)', label]) assert.ok(email.html.includes(value))
  })
}

test('priced estimator selection carries the estimate into the lead', async () => {
  const { estimatorExtras } = await import('../src/lib/pricing.ts')
  const extras = estimatorExtras({ squares: 18, shingle: 'architectural', pitch: 'steep', place: 'St. Charles, MO', state: 'MO' })
  assert.equal(extras.est_price, 13500)
  assert.equal(extras.est_price_low, 8100)
  assert.equal(extras.est_price_high, 13500)
  assert.equal(extras.roof_material, '30-Year Architectural')
  const il = estimatorExtras({ squares: 18, shingle: 'architectural', pitch: 'steep', place: 'Waterloo, IL', state: 'IL' })
  assert.equal(il.est_price, null) // Illinois: no roofing price
})

test('unchecked emergency is No and numeric roofing details remain visible', async () => {
  const { calls, post } = handler()
  await post({ ...lead, emergency: false, roof_age: 0, roof_size: 1800 })
  assert.match(calls.emails[0].text, /Emergency Tarp Needed: No/)
  assert.match(calls.emails[0].text, /Age of Roof: 0/)
  assert.match(calls.emails[0].text, /Roof Size: 1800/)
})

const twilio = { TWILIO_ACCOUNT_SID: 'AC123', TWILIO_AUTH_TOKEN: 'test-token', TWILIO_FROM_NUMBER: '+16185550100', LEAD_ALERT_PHONE: '+16185550199' }

test('no text alert is attempted until Twilio is configured', async () => {
  const { calls, post } = handler()
  assert.equal((await post(lead)).status, 200)
  assert.equal(calls.sms.length, 0)
})

test('configured Twilio sends one text alert with the lead summary', async () => {
  const { calls, post } = handler({ env: twilio })
  assert.equal((await post(lead)).status, 200)
  assert.equal(calls.sms.length, 1)
  const sms = calls.sms[0]
  assert.equal(sms.url, 'https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json')
  assert.equal(sms.headers.Authorization, `Basic ${btoa('AC123:test-token')}`)
  const body = new URLSearchParams(sms.body)
  assert.equal(body.get('From'), '+16185550100')
  assert.equal(body.get('To'), '+16185550199')
  assert.equal(body.get('Body'), 'EMERGENCY - New roofing lead: <Customer> | 3145550100 | St Louis | repair | leak')
  assert.equal(calls.emails.filter((e) => e.to === 'recipient@example.invalid').length, 1)
})

test('a failed text alert does not fail a saved lead', async () => {
  const { calls, post } = handler({ env: twilio, smsStatus: 400 })
  assert.equal((await post(lead)).status, 200)
  assert.equal(calls.inserts.length, 1)
  assert.ok(calls.logs.some(([message]) => message === 'LEAD SMS FAILED'))
})

const hook = { LEAD_WEBHOOK_URL: 'https://hook.us2.make.com/abc123' }

test('no CRM webhook is sent until LEAD_WEBHOOK_URL is set', async () => {
  const { calls, post } = handler()
  assert.equal((await post(lead)).status, 200)
  assert.equal(calls.sms.length, 0)
})

test('configured CRM webhook receives the saved lead as JSON', async () => {
  const { calls, post } = handler({ env: hook })
  const response = await post({ ...lead, name: 'Pat Q Customer', est_location: 'St. Charles, MO', est_price: null, utm_source: 'google', utm_medium: 'cpc' })
  assert.equal(response.status, 200)
  assert.equal(calls.sms.length, 1)
  const call = calls.sms[0]
  assert.equal(call.url, hook.LEAD_WEBHOOK_URL)
  assert.equal(call.method, 'POST')
  assert.equal(call.headers['Content-Type'], 'application/json')
  assert.ok(call.signal)
  const sent = JSON.parse(call.body)
  assert.equal(sent.name, 'Pat Q Customer')
  assert.equal(sent.first_name, 'Pat')
  assert.equal(sent.last_name, 'Q Customer')
  assert.equal(sent.phone, '3145550100')
  assert.equal(sent.email, 'customer@example.invalid')
  assert.equal(sent.state, 'MO')
  assert.equal(sent.estimate_price, null)
  assert.equal(sent.lead_source, 'Tagged link (tags: google / cpc)')
  assert.equal(sent.emergency, true)
  assert.match(sent.submitted_at, /^\d{4}-\d{2}-\d{2}T/)
  // RoofLink "Create a new job" body: first name and address are required.
  const job = JSON.parse(sent.rooflink_job_json)
  assert.equal(job.job_type, 'r')
  assert.equal(job.bid_type, 'r') // service "repair"
  assert.equal(job.address, '123 Example St')
  assert.equal(job.city, 'St Louis')
  assert.equal(job.state, 'MO')
  assert.deepEqual(job.customer, { first_name: 'Pat', last_name: 'Q Customer', phone: '3145550100', email: 'customer@example.invalid' })
  assert.equal(job.platform, 'Website')
  assert.equal(job.source, 'Website') // campaign tags alone are not a paid click
  assert.match(job.note.message, /^Website lead from roofingnearmestl\.com\nEMERGENCY - needs a tarp now\nService: repair\nIssue: leak/)
  assert.match(job.note.message, /Source: Tagged link \(tags: google \/ cpc\)/)
})

test('RoofLink source names the ad network for a paid click, else Website', () => {
  assert.equal(leadSource.rooflinkSource({ gclid: 'abc' }), 'Google Ads')
  assert.equal(leadSource.rooflinkSource({ gbraid: 'abc' }), 'Google Ads')
  assert.equal(leadSource.rooflinkSource({ wbraid: 'abc', fbclid: 'fb1' }), 'Google Ads')
  assert.equal(leadSource.rooflinkSource({ fbclid: 'fb1' }), 'Facebook Ads')
  assert.equal(leadSource.rooflinkSource({ utm_source: 'google', utm_medium: 'cpc', referrer: 'https://www.google.com/' }), 'Website')
  assert.equal(leadSource.rooflinkSource({ gclid: '  ' }), 'Website')
  assert.equal(leadSource.rooflinkSource({}), 'Website')
})

test('RoofLink job source is Google Ads when the lead carries a Google click ID', async () => {
  const { calls, post } = handler({ env: hook })
  await post({ ...lead, gclid: 'abc' })
  const job = JSON.parse(JSON.parse(calls.sms[0].body).rooflink_job_json)
  assert.equal(job.source, 'Google Ads')
  assert.equal(job.platform, 'Website')
  assert.match(job.note.message, /Source: Google Ads click/)
})

test('RoofLink job uses the city when no street address is given', async () => {
  const { calls, post } = handler({ env: hook })
  await post({ ...lead, name: 'Sam', address: '', city: 'Waterloo', est_location: 'Waterloo, IL', service_type: 'Siding', emergency: false, email: '' })
  const job = JSON.parse(JSON.parse(calls.sms[0].body).rooflink_job_json)
  assert.equal(job.address, 'Waterloo, IL')
  assert.equal(job.bid_type, undefined)
  assert.deepEqual(job.customer, { first_name: 'Sam', phone: '3145550100' })
  assert.match(job.note.message, /No street address given - call to confirm/)
})

test('best time and day reach the team email and the RoofLink note, only from the listed choices', async () => {
  const { calls, post } = handler({ env: hook })
  await post({ ...lead, best_time: 'Evening', best_day: 'Weekend' })
  const job = JSON.parse(JSON.parse(calls.sms[0].body).rooflink_job_json)
  assert.match(job.note.message, /Best time to visit: Evening, Weekend/)
  const owner = calls.emails.find((e) => e.to === 'recipient@example.invalid')
  assert.match(owner.text, /Best time to visit: Evening, Weekend/)
  assert.equal('best_time' in calls.inserts[0][0], false) // no database column

  const junk = handler({ env: hook })
  await junk.post({ ...lead, best_time: '<script>', best_day: 'Tuesday' })
  const junkJob = JSON.parse(JSON.parse(junk.calls.sms[0].body).rooflink_job_json)
  assert.doesNotMatch(junkJob.note.message, /Best time/)
  assert.doesNotMatch(junk.calls.emails.find((e) => e.to === 'recipient@example.invalid').text, /Best time/)
})

test('a failed or non-https CRM webhook does not fail a saved lead', async () => {
  const failed = handler({ env: hook, smsStatus: 500 })
  assert.equal((await failed.post(lead)).status, 200)
  assert.equal(failed.calls.inserts.length, 1)
  assert.ok(failed.calls.logs.some(([message]) => message === 'LEAD WEBHOOK FAILED'))
  const insecure = handler({ env: { LEAD_WEBHOOK_URL: 'http://example.invalid/hook' } })
  assert.equal((await insecure.post(lead)).status, 200)
  assert.equal(insecure.calls.sms.length, 0)
  assert.ok(insecure.calls.logs.some(([message]) => message === 'LEAD WEBHOOK URL MUST START WITH https://'))
})

test('spam trap answers ok but saves and sends nothing', async () => {
  const { calls, post } = handler({ env: twilio })
  const response = await post({ ...lead, company: 'Bot LLC' })
  assert.equal(response.status, 200)
  assert.equal(calls.inserts.length, 0)
  assert.equal(calls.emails.length, 0)
  assert.equal(calls.sms.length, 0)
  // ...and the browser is told it is not an ad conversion, in case the bot runs the page's scripts.
  assert.equal(response.data.ok, true)
  assert.equal(response.data.suspected, true)
})

test('rejects phone numbers without 10 digits', async () => {
  const { calls, post } = handler()
  assert.equal((await post({ ...lead, phone: 'test' })).status, 400)
  assert.equal((await post({ ...lead, phone: '555-0100' })).status, 400)
  assert.equal(calls.inserts.length, 0)
})

test('clips long text, drops non-text values and ignores an invalid reply-to email', async () => {
  const { calls, post } = handler()
  await post({ ...lead, message: 'x'.repeat(5000), address: { $ne: 1 }, email: 'not-an-email' })
  const row = calls.inserts[0][0]
  assert.equal(row.message.length, 2000)
  assert.equal(row.address, null)
  assert.equal(row.email, null)
  assert.equal('replyTo' in calls.emails[0], false)
})

test('saves lead source fields and shows the source in the email', async () => {
  const { calls, post } = handler()
  await post({ ...lead, utm_source: 'facebook', utm_medium: 'social', utm_campaign: 'page', fbclid: 'fb123',
    landing_page: 'https://www.roofingnearmestl.com/?utm_source=facebook', page: 'https://www.roofingnearmestl.com/roof-repair' })
  const row = calls.inserts[0][0]
  assert.equal(row.utm_source, 'facebook')
  assert.equal(row.utm_campaign, 'page')
  assert.equal(row.fbclid, 'fb123')
  assert.equal(row.landing_page, 'https://www.roofingnearmestl.com/?utm_source=facebook')
  assert.equal(row.page_url, 'https://www.roofingnearmestl.com/roof-repair')
  assert.ok(calls.emails[0].text.includes('Source: Facebook / Instagram click (tags: facebook / social / page)'))
  assert.ok(calls.emails[0].text.includes('Form Page: https://www.roofingnearmestl.com/roof-repair'))
})

test('an ad click without UTM tags is still labeled in the email', async () => {
  const { calls, post } = handler()
  await post({ ...lead, gclid: 'abc' })
  assert.ok(calls.emails[0].text.includes('Source: Google Ads click'))
  await post({ ...lead })
  assert.ok(calls.emails.filter((e) => e.to === 'recipient@example.invalid')[1].text.includes('Source: Direct (typed in, bookmark or app; no click ID)'))
})

test('Illinois roofing requests are saved, tagged license pending, and flagged to the team', async () => {
  const cases = [
    { city: 'Waterloo', service_type: 'Roof Repair' },
    { city: "O'Fallon, IL", service_type: 'Roof Replacement' },
    { city: 'Columbia', address: '12 Main St, Columbia IL 62236', service_type: 'Storm Damage / Insurance' },
    { city: '', est_location: 'Belleville, IL', service_type: 'Roof Replacement' },
    { city: 'Belleville', service_type: 'Siding', emergency: true },
  ]
  for (const extra of cases) {
    const { calls, post } = handler()
    const response = await post({ ...lead, emergency: false, ...extra })
    assert.equal(response.status, 200, JSON.stringify(extra))
    assert.equal(response.data.area, 'il-pending')
    assert.equal(calls.inserts.length, 1)
    assert.equal(calls.inserts[0][0].status, 'il_license_pending')
    const owner = calls.emails.find((e) => e.to === 'recipient@example.invalid')
    assert.match(owner.subject, /^IL ROOFING - LICENSE PENDING - do not quote or schedule roofing - New Roofing Lead/)
    assert.match(owner.text, /^Illinois License Pending: YES .*Do NOT quote, schedule or do any roof work/)
  }
})

test('an Illinois roofing confirmation is honest about the license, in small print', async () => {
  const { calls, post } = handler()
  await post({ ...lead, city: 'Waterloo', service_type: 'Roof Repair', emergency: false })
  const email = calls.emails.find((e) => e.to === lead.email)
  assert.match(email.text, /point you to a licensed Illinois roofer/)
  assert.match(email.text, /siding, gutters, soffit, fascia and other exterior work/)
  assert.match(email.text, /Roofing in Illinois is pending our Illinois roofing license/)
  assert.match(email.html, /<p style="font-size:12px;color:#666;line-height:1.5">Roofing in Illinois is pending/)
  assert.doesNotMatch(email.text, /Free Photo-Documented Roof Report|24\/7/)
})

test('an Illinois emergency roof request gets a fast call back, never a tarp promise', async () => {
  const { calls, post } = handler()
  const response = await post({ ...lead, city: 'Waterloo', service_type: 'Siding', emergency: true })
  assert.equal(response.data.area, 'il-pending')
  assert.equal(calls.inserts[0][0].emergency, true)
  const owner = calls.emails.find((e) => e.to === 'recipient@example.invalid')
  assert.ok(owner.text.includes('Emergency Tarp Needed: YES - Emergency (Illinois: no roof tarp; call back fast)'))
  const email = calls.emails.find((e) => e.to === lead.email)
  assert.match(email.text, /call us at 618-612-5192 and we'll point you to a licensed Illinois roofer right away/)
  assert.doesNotMatch(email.text, /24\/7|tarp/i)
})

test('the CRM note never promises an Illinois roof tarp', async () => {
  const { calls, post } = handler({ env: hook })
  await post({ ...lead, city: 'Waterloo', service_type: 'Siding', emergency: true })
  await post({ ...lead, city: 'Belleville', service_type: 'Siding Repair', emergency: false, urgent: true })
  const [pending, urgent] = calls.sms.map((call) => JSON.parse(JSON.parse(call.body).rooflink_job_json).note.message)
  assert.match(pending, /EMERGENCY - Illinois: no roof tarp; call back fast/)
  assert.match(urgent, /URGENT - storm damage to siding, gutters or trim \(call back fast\)/)
  for (const note of [pending, urgent]) assert.doesNotMatch(note, /needs a tarp/)
})

test('urgent Illinois siding damage is flagged without counting as a roof request', async () => {
  const { calls, post } = handler()
  const response = await post({ ...lead, city: 'Belleville', service_type: 'Siding Repair', emergency: false, urgent: true })
  assert.equal(response.data.area, 'il')
  const row = calls.inserts[0][0]
  assert.equal(row.emergency, true)
  assert.equal(row.status, undefined) // table default "new"
  const owner = calls.emails.find((e) => e.to === 'recipient@example.invalid')
  assert.ok(owner.text.includes('Urgent: YES - storm damage to siding, gutters or trim (call back fast)'))
  assert.doesNotMatch(owner.subject, /LICENSE PENDING/)
  const email = calls.emails.find((e) => e.to === lead.email)
  assert.match(email.text, /urgent storm damage, so we'll call you back as fast as we can/)
})

test('Illinois exterior work and Missouri roofing still go through', async () => {
  const cases = [
    { city: 'Waterloo', service_type: 'Siding' },
    { city: 'Edwardsville', service_type: 'Gutters / Downspouts' },
    { city: "O'Fallon", service_type: 'Roof Repair' },
    { city: 'Columbia', service_type: 'Roof Replacement' },
    { city: 'St. Charles', address: '1 Main St, St Charles MO 63301', service_type: 'Roof Replacement' },
  ]
  for (const extra of cases) {
    const { calls, post } = handler()
    const response = await post({ ...lead, emergency: false, ...extra })
    assert.equal(response.status, 200, JSON.stringify(extra))
    assert.equal(calls.inserts.length, 1)
    assert.equal(calls.inserts[0][0].status, undefined)
    assert.notEqual(response.data.area, 'il-pending')
  }
})

test('phone taps are no longer sent as Google Ads or Meta conversions', () => {
  const tags = fs.readFileSync('src/components/google-ads.tsx', 'utf8')
  assert.doesNotMatch(tags, /send_to: ADS_CALL_SEND_TO/)
  assert.doesNotMatch(tags, /fbq\?\.\("track", "Contact"/)
  assert.match(tags, /click_to_call/)
})

test('one Meta Pixel, live site only, no Lead on page load', () => {
  const tags = fs.readFileSync('src/components/google-ads.tsx', 'utf8')
  // Exactly one base code (fbevents.js) and one init in the whole app.
  const src = fs.readdirSync('src', { recursive: true }).filter((f) => /\.(tsx?|jsx?)$/.test(f))
    .map((f) => fs.readFileSync(`src/${f}`, 'utf8')).join('\n')
  assert.equal(src.match(/fbevents\.js/g)?.length, 1)
  assert.equal(src.match(/fbq\('init'/g)?.length, 1)
  // The base code only runs on roofingnearmestl.com, so local and test submits never reach Meta.
  assert.match(tags, /LIVE_HOST\.source\)\}\)\.test\(location\.hostname\)/)
  assert.doesNotMatch(tags, /"Lead"|'Lead'/)
  const { LIVE_HOST } = { LIVE_HOST: /(^|\.)roofingnearmestl\.com$/ }
  assert.match(fs.readFileSync('src/lib/tracking.ts', 'utf8'), /LIVE_HOST = \/\(\^\|\\\.\)roofingnearmestl\\\.com\$\//)
  for (const host of ['www.roofingnearmestl.com', 'roofingnearmestl.com']) assert.match(host, LIVE_HOST)
  for (const host of ['localhost', '127.0.0.1', 'roofingnearmestl-abc.vercel.app', 'roofingnearmestl.com.evil.test']) assert.doesNotMatch(host, LIVE_HOST)
})

test('the browser form always sends, shows the Illinois note in small print, and skips ad conversions for pending leads', () => {
  const form = fs.readFileSync('src/components/lead-form.tsx', 'utf8')
  assert.match(form, /isIllinoisRoofingRequest\(/)
  assert.doesNotMatch(form, /res\.status === 422|setSending\(false\);\n\s*return;/)
  assert.match(form, /ilRoofing && <p role="status" className="px-1 text-xs leading-snug text-zinc-500">/)
  assert.match(form, /name="urgent" type="checkbox"/)
})

test('one Google Ads lead conversion: the live form after the save, never a /thank-you copy (Mike, Nov 18 2026)', () => {
  // The old /thank-you copy is gone: a visit there can never count a lead twice.
  assert.equal(fs.existsSync('src/app/thank-you/conversion.tsx'), false)
  assert.doesNotMatch(fs.readFileSync('src/app/thank-you/page.tsx', 'utf8'), /Conversion|gtag|send_to/)
  // The project request form (homepage and every form page) reports it once the server answers ok, on the same page.
  const form = fs.readFileSync('src/components/project-request.tsx', 'utf8')
  assert.match(form, /if \(!res\.ok \|\| !data\.ok\) throw new Error\("not saved"\)/)
  assert.match(form, /reportLeadConversion\(typeof data\.ref === "string" \? data\.ref : crypto\.randomUUID\(\), ilPending \|\| data\.suspected === true, "Project request",\s*\{ email: text\("email"\), phone: text\("phone"\), name: text\("name"\), zip: text\("zip"\) \}\)/)
  assert.doesNotMatch(form, /router\.push|\/thank-you/, 'no redirect: the inline "Request received" message stays')
  assert.match(fs.readFileSync('src/app/page.tsx', 'utf8'), /<ProjectRequest /)
  // Google Ads + Meta are skipped for a pending or suspected lead; the request id is the transaction id (no double count).
  const conversion = fs.readFileSync('src/lib/lead-conversion.ts', 'utf8')
  assert.match(conversion, /if \(notAnAdConversion\) \{\s*pendingTags\.delete\("ads"\);\s*pendingTags\.delete\("meta"\);/)
  assert.match(conversion, /w\.gtag\("event", "conversion", \{ send_to: ADS_LEAD_SEND_TO, transaction_id: leadId \}\)/)
  assert.match(fs.readFileSync('src/lib/tracking.ts', 'utf8'), /"AW-18498850414\/07H2CKnl4qMdEO6c-PRE"/)
})

test("Mike's firing rules for the Google Ads lead conversion (Nov 18 2026)", async () => {
  // What the browser does with the answer: an Ads conversion unless area is "il-pending" or suspected is true.
  const firesAds = (data) => data.ok === true && data.area !== 'il-pending' && data.suspected !== true
  const real = { ...lead, form: 'project-request', name: 'Pat Customer', address: '123 Example St', emergency: false, form_ms: 9000 }
  // Illinois siding with real contact details: FIRE.
  const ilSiding = await handler().post({ ...real, property_state: 'IL', city: 'Waterloo', service_type: 'Siding' })
  assert.equal(ilSiding.data.area, 'il')
  assert.equal(firesAds(ilSiding.data), true)
  // Missouri roofing: FIRE.
  assert.equal(firesAds((await handler().post({ ...real, property_state: 'MO', service_type: 'Roof Replacement' })).data), true)
  // Illinois roofing (license pending): saved, but DO NOT FIRE.
  const ilRoof = handler()
  const ilRoofing = await ilRoof.post({ ...real, property_state: 'IL', city: 'Waterloo', service_type: 'Roof Replacement' })
  assert.equal(ilRoof.calls.inserts.length, 1)
  assert.equal(ilRoofing.data.area, 'il-pending')
  assert.equal(firesAds(ilRoofing.data), false)
  // Name "test", email no@email.com, address "test": saved and flagged for the team, DO NOT FIRE, no customer email.
  const junk = handler()
  const testEntry = await junk.post({ ...real, property_state: 'MO', name: 'test', email: 'no@email.com', address: 'test' })
  assert.equal(testEntry.data.suspected, true)
  assert.equal(firesAds(testEntry.data), false)
  assert.equal(junk.calls.inserts[0][0].status, 'suspected_bot')
  assert.match(junk.calls.emails[0].subject, /^\[POSSIBLE SPAM\]/)
  assert.match(junk.calls.emails[0].text, /^Possible spam: YES - looks like a test entry/)
  assert.equal(junk.calls.emails.filter((e) => e.to === 'no@email.com').length, 0)
  // Either field alone counts; real names and streets that contain the word do not.
  assert.equal((await handler().post({ ...real, name: 'TEST' })).data.suspected, true)
  assert.equal((await handler().post({ ...real, address: 'Testing' })).data.suspected, true)
  for (const fine of [{ name: 'Pat Test' }, { address: '12 Test Ave' }, { name: 'TEST DO NOT CALL' }]) {
    assert.equal((await handler().post({ ...real, ...fine })).data.suspected, undefined, JSON.stringify(fine))
  }
  // Phone taps are a GA4-only click_to_call event, never an Ads conversion.
  const tags = fs.readFileSync('src/components/google-ads.tsx', 'utf8')
  assert.match(tags, /w\.gtag\?\.\("event", "click_to_call"/)
  assert.doesNotMatch(tags, /"conversion"|send_to/)
})

test('the customer gets an instant confirmation email when they give an email', async () => {
  const { calls, post } = handler()
  assert.equal((await post({ ...lead, name: 'Pat Q Customer', city: 'Kirkwood', service_type: 'Roof Replacement', emergency: false })).status, 200)
  const owner = calls.emails.filter((e) => e.to === 'recipient@example.invalid')
  const customer = calls.emails.filter((e) => e.to === lead.email)
  assert.equal(owner.length, 1)
  assert.equal(customer.length, 1)
  const email = customer[0]
  assert.equal(email.from, 'RoofingnearmeSTL <leads@roofingnearmestl.com>')
  assert.equal(email.replyTo, 'recipient@example.invalid') // replies reach the owner
  assert.equal(email.subject, 'We got your request - RoofingnearmeSTL')
  assert.match(email.text, /^Hi Pat,/)
  assert.match(email.text, /request for Roof Replacement in Kirkwood/)
  assert.match(email.text, /call you at 3145550100/)
  assert.match(email.text, /Free Photo-Documented Roof Report/)
  assert.match(email.text, /Need us sooner\? Call 314-202-7663/)
  assert.match(email.text, /421 Janice Dr, Waterloo, IL 62298/)
  assert.doesNotMatch(email.text, /discount|offer|sale|promo/i)
})

test('a Missouri emergency confirmation points to the 24/7 line', async () => {
  const { calls, post } = handler()
  await post({ ...lead, city: 'Arnold', emergency: true })
  const email = calls.emails.find((e) => e.to === lead.email)
  assert.match(email.text, /24\/7 emergency line: 314-202-7663/)
})

test('an Illinois exterior confirmation uses Illinois wording and phone, never roofing', async () => {
  const { calls, post } = handler()
  await post({ ...lead, city: 'Waterloo', service_type: 'Siding', emergency: false })
  const email = calls.emails.find((e) => e.to === lead.email)
  assert.match(email.text, /siding, gutter or soffit & fascia estimate/)
  assert.match(email.text, /Need us sooner\? Call 618-612-5192/)
  assert.match(email.text, /about your project/)
  const body = email.text.split('\n\n').slice(0, -1).join(' ').replace(/RoofingnearmeSTL|Roofing Near Me STL/g, '')
  assert.doesNotMatch(body, /roof/i) // body only, brand name aside
})

test('no customer email address means no confirmation email', async () => {
  const { calls, post } = handler()
  await post({ ...lead, email: '' })
  assert.equal(calls.emails.length, 1)
  assert.equal(calls.emails[0].to, 'recipient@example.invalid')
})

test('a failed team email is retried once and the retry succeeds', async () => {
  const { calls, post } = handler({ emailErrorsFirst: 1 })
  assert.equal((await post({ ...lead, emergency: false })).status, 200)
  assert.equal(calls.emails.filter((e) => e.to === 'recipient@example.invalid').length, 2)
  assert.ok(calls.logs.some((l) => l[0] === 'LEAD EMAIL SENT' && l[1].attempt === 2))
})

test('a BotID bot is saved and flagged, gets no customer email, and is not an ad conversion', async () => {
  const { calls, post } = handler({ bot: { isBot: true, isVerifiedBot: false } })
  const response = await post({ ...lead, emergency: false })
  assert.equal(response.status, 200)
  assert.equal(response.data.suspected, true)
  assert.equal(calls.inserts[0][0].status, 'suspected_bot')
  const owner = calls.emails.filter((e) => e.to === 'recipient@example.invalid')
  assert.equal(owner.length, 1)
  assert.match(owner[0].subject, /^\[POSSIBLE SPAM\] New Roofing Lead/)
  assert.match(owner[0].text, /^Possible spam: YES - looks automated \(BotID\)/)
  assert.equal(calls.emails.filter((e) => e.to === lead.email).length, 0)
})

test('a form sent faster than a person could type is flagged, never dropped', async () => {
  const { calls, post } = handler()
  const response = await post({ ...lead, emergency: false, form_ms: 400 })
  assert.equal(response.data.suspected, true)
  assert.equal(calls.inserts.length, 1)
  assert.match(calls.emails[0].text, /sent too fast/)
})

test('a normal lead (human, normal speed) is not flagged; a BotID outage never flags or blocks', async () => {
  for (const options of [{}, { botThrows: true }]) {
    const { calls, post } = handler(options)
    const response = await post({ ...lead, emergency: false, form_ms: 9000 })
    assert.equal(response.status, 200)
    assert.equal(response.data.suspected, undefined)
    assert.equal(calls.inserts[0][0].status, undefined)
    assert.equal(calls.emails.filter((e) => e.to === lead.email).length, 1)
  }
})

test('the form sends its timing and treats suspected bots like non-conversions; BotID protects /api/lead', () => {
  const form = fs.readFileSync('src/components/lead-form.tsx', 'utf8')
  assert.match(form, /form_ms: shownAt\.current/)
  assert.match(form, /ilPending: ilPending \|\| result\.suspected === true/)
  const client = fs.readFileSync('src/instrumentation-client.ts', 'utf8')
  assert.match(client, /path: "\/api\/lead", method: "POST"/)
  const config = fs.readFileSync('next.config.ts', 'utf8')
  assert.match(config, /export default withBotId\(nextConfig\)/)
})

// ---------- daily lead check (/api/lead-check) ----------
const checkSource = ts.transpileModule(fs.readFileSync('src/app/api/lead-check/route.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

function checker({ leads = [], sent = [], secret = 'cron-test-secret', listKey, listError = null, sendKey = 'r', sendResult = null, listThrows = null } = {}) {
  const calls = { emails: [], logs: [], listKeys: [], sendKeys: [] }
  const environment = { NEXT_PUBLIC_SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'k', LEAD_TO_EMAIL: 'recipient@example.invalid', ...(sendKey ? { RESEND_API_KEY: sendKey } : {}), ...(listKey ? { RESEND_LEAD_CHECK_KEY: listKey } : {}), ...(secret ? { CRON_SECRET: secret } : {}) }
  const exports = {}
  vm.runInNewContext(checkSource, {
    exports, process: { env: environment }, Date, Set,
    console: Object.fromEntries(['log', 'error'].map(level => [level, (...args) => calls.logs.push(args)])),
    require(name) {
      if (name === 'next/server') return { NextResponse: { json: (data, options) => ({ data, status: options?.status ?? 200 }) } }
      if (name === '@supabase/supabase-js') return { createClient: () => ({ from: () => {
        const q = { select: () => q, gte: () => q, neq: () => q, order: async () => ({ data: leads, error: null }) }
        return q
      } }) }
      if (name === 'resend') return { Resend: class {
        constructor(apiKey) {
          this.emails = {
            list: async () => { calls.listKeys.push(apiKey); if (listThrows) throw listThrows; return listError ? { data: null, error: listError } : { data: { data: sent }, error: null } },
            send: async (payload) => { calls.sendKeys.push(apiKey); calls.emails.push(payload); if (sendResult === 'throw') throw new Error('network down'); return sendResult ?? { data: { id: 'a' }, error: null } },
          }
        }
      } }
      throw new Error('Unexpected import: ' + name)
    },
  })
  return { calls, get: (auth) => exports.GET({ headers: { get: (h) => (h === 'authorization' ? auth : null) } }) }
}
const now = () => new Date().toISOString()
const teamEmail = (event = 'delivered') => ({ created_at: now(), to: ['recipient@example.invalid'], subject: 'New Roofing Lead: Kirkwood - Roof Repair - ', last_event: event })

test('lead check is off without CRON_SECRET and refuses a wrong secret', async () => {
  assert.equal((await checker({ secret: '' }).get('Bearer x')).status, 503)
  assert.equal((await checker().get('Bearer wrong')).status, 401)
})

test('lead check stays quiet when every saved lead has a delivered team email', async () => {
  const { calls, get } = checker({ leads: [{ created_at: now(), status: 'new' }, { created_at: now(), status: 'il_license_pending' }], sent: [teamEmail(), teamEmail('opened'), { created_at: now(), to: ['customer@example.invalid'], subject: 'We got your request - RoofingnearmeSTL', last_event: 'delivered' }] })
  const res = await get('Bearer cron-test-secret')
  assert.equal(res.data.ok, true)
  assert.equal(res.data.saved, 2)
  assert.equal(res.data.delivered, 2)
  assert.equal(calls.emails.length, 0)
})

test('lead check counts the Facebook form lead email too', async () => {
  const facebook = { ...teamEmail(), subject: 'New Meta Lead Ad lead: Arnold - Roof Repair' }
  const res = await checker({ leads: [{ created_at: now(), status: 'new' }], sent: [facebook] }).get('Bearer cron-test-secret')
  assert.equal(res.data.ok, true)
  assert.equal(res.data.delivered, 1)
})

test('lead check emails Mike when a saved lead has no delivered team email', async () => {
  const { calls, get } = checker({ leads: [{ created_at: now(), status: 'new', city: 'Arnold', service_type: 'Roof Repair' }, { created_at: now(), status: 'new' }], sent: [teamEmail(), teamEmail('bounced')] })
  const res = await get('Bearer cron-test-secret')
  assert.equal(res.data.ok, false)
  assert.equal(res.data.missing, 1)
  assert.equal(res.data.failed, 1)
  assert.equal(calls.emails.length, 1)
  assert.equal(calls.emails[0].to, 'recipient@example.invalid')
  assert.match(calls.emails[0].subject, /^LEAD CHECK: /)
  assert.match(calls.emails[0].text, /Arnold \| Roof Repair/)
})

test('lead check reads the email list with its own key and sends alerts with the sending key', async () => {
  const { calls, get } = checker({ listKey: 'full-access-test', leads: [{ created_at: now(), status: 'new' }], sent: [] })
  const res = await get('Bearer cron-test-secret')
  assert.equal(res.data.missing, 1)
  assert.deepEqual(calls.listKeys, ['full-access-test'])
  assert.deepEqual(calls.sendKeys, ['r'])
})

test('lead check falls back to the sending key for the list when no separate key is set', async () => {
  const { calls, get } = checker({ leads: [], sent: [] })
  await get('Bearer cron-test-secret')
  assert.deepEqual(calls.listKeys, ['r'])
})

test('lead check emails Mike when it cannot run, with the fix, and never includes a key', async () => {
  const { calls, get } = checker({ sendKey: 'send-secret-value', listError: { name: 'restricted_api_key', message: 'This API key is restricted to only send emails' } })
  const res = await get('Bearer cron-test-secret')
  assert.equal(res.status, 500)
  assert.equal(res.data.alerted, true)
  assert.equal(calls.emails.length, 1)
  assert.match(calls.emails[0].subject, /^LEAD CHECK FAILED/)
  assert.match(calls.emails[0].text, /restricted_api_key/)
  assert.match(calls.emails[0].text, /RESEND_LEAD_CHECK_KEY/)
  assert.match(calls.emails[0].text, /could not confirm/)
  assert.doesNotMatch(JSON.stringify(calls.emails[0]), /send-secret-value|cron-test-secret/)
})

test('lead check failure never throws when the alert email also fails', async () => {
  const { get } = checker({ sendKey: '', listError: { name: 'restricted_api_key' } })
  const res = await get('Bearer cron-test-secret')
  assert.equal(res.status, 500)
  assert.equal(res.data.alerted, false)
})

test('lead check reports alerted false when the alert send returns an error or throws', async () => {
  for (const sendResult of [{ data: null, error: { name: 'rate_limit_exceeded' } }, 'throw']) {
    const { calls, get } = checker({ sendResult, listError: { name: 'restricted_api_key' } })
    const res = await get('Bearer cron-test-secret')
    assert.equal(res.status, 500)
    assert.equal(res.data.alerted, false)
    assert.equal(calls.sendKeys.length, 1)
  }
})

test('lead check never logs or emails a raw error message', async () => {
  const leak = new Error('request failed with key send-secret-value and k and cron-test-secret')
  const { calls, get } = checker({ sendKey: 'send-secret-value', listThrows: leak })
  const res = await get('Bearer cron-test-secret')
  assert.equal(res.status, 500)
  assert.match(calls.emails[0].text, /Unexpected error \(Error\)/)
  assert.doesNotMatch(JSON.stringify([calls.emails, calls.logs]), /send-secret-value|cron-test-secret|request failed/)
})

// --- Phase 1 lead quality: phone check, email check, webhook secret ---

const ownerText = (calls) => calls.emails.find((e) => e.to === 'recipient@example.invalid').text
const hookBody = (calls) => JSON.parse(calls.sms[0].body)

test('a valid phone number is not flagged anywhere', async () => {
  const { calls, post } = handler({ env: hook })
  assert.equal((await post({ ...lead, phone: '314-555-2368' })).status, 200)
  assert.doesNotMatch(ownerText(calls), /Phone check/)
  const sent = hookBody(calls)
  assert.equal(sent.phone_check, 'ok')
  assert.doesNotMatch(JSON.parse(sent.rooflink_job_json).note.message, /Phone check/)
})

test('a phone number that breaks a rule is saved and flagged, never rejected', async () => {
  const cases = [['3145550150', 'fictional'], ['9115552368', 'n11'], ['1115552368', 'area_code'],
    ['3140552368', 'exchange'], ['2222222222', 'repeated'], ['23145552368', 'too_long']]
  for (const [phone, problem] of cases) {
    const { calls, post } = handler({ env: hook })
    const response = await post({ ...lead, phone })
    assert.equal(response.status, 200, problem)
    assert.equal(calls.inserts.length, 1, problem)
    assert.equal(calls.inserts[0][0].phone, phone, problem)
    const reason = contactCheck.PHONE_REASON[problem]
    assert.ok(ownerText(calls).includes(`Phone check: Looks invalid (${reason})`), problem)
    assert.match(calls.emails.find((e) => e.to === 'recipient@example.invalid').subject, /^New Roofing Lead/)
    const sent = hookBody(calls)
    assert.equal(sent.phone_check, 'invalid', problem)
    assert.ok(JSON.parse(sent.rooflink_job_json).note.message.includes(`Phone check: looks invalid (${reason})`), problem)
    assert.ok(!JSON.stringify(calls.logs).includes(phone), problem)
  }
})

test('email domain check result reaches the webhook; ok sends the confirmation', async () => {
  const { calls, post } = handler({ env: hook })
  assert.equal((await post(lead)).status, 200)
  assert.deepEqual(calls.emailChecks, ['customer@example.invalid'])
  assert.doesNotMatch(ownerText(calls), /Email check/)
  assert.equal(calls.emails.filter((e) => e.to === lead.email).length, 1)
  assert.equal(hookBody(calls).email_check, 'ok')
})

test('no mail server: the email is kept, the owner is told, the customer email is skipped', async () => {
  const { calls, post } = handler({ env: hook, emailCheck: 'no_mail_server' })
  assert.equal((await post(lead)).status, 200)
  assert.equal(calls.inserts[0][0].email, lead.email)
  assert.ok(ownerText(calls).includes('Email check: No mail server found for example.invalid'))
  assert.equal(calls.emails.filter((e) => e.to === lead.email).length, 0)
  const sent = hookBody(calls)
  assert.equal(sent.email_check, 'no_mail_server')
  assert.ok(JSON.parse(sent.rooflink_job_json).note.message.includes('Email check: no mail server found for example.invalid'))
  assert.ok(calls.logs.some(([message]) => message === 'CUSTOMER CONFIRMATION SKIPPED'))
  assert.doesNotMatch(JSON.stringify(calls.logs), /customer@example/)
})

test('an unknown or failed email check behaves like ok', async () => {
  for (const options of [{ emailCheck: 'unknown' }, { emailCheckThrows: true }]) {
    const { calls, post } = handler({ env: hook, ...options })
    assert.equal((await post(lead)).status, 200)
    assert.equal(calls.emails.filter((e) => e.to === lead.email).length, 1)
    assert.doesNotMatch(ownerText(calls), /Email check/)
    assert.equal(hookBody(calls).email_check, 'unknown')
  }
})

test('no email or a malformed email means email_check none and no DNS lookup', async () => {
  for (const email of ['', 'not-an-email']) {
    const { calls, post } = handler({ env: hook })
    assert.equal((await post({ ...lead, email })).status, 200)
    assert.equal(calls.emailChecks.length, 0)
    assert.equal(hookBody(calls).email_check, 'none')
  }
})

test('the email check runs alongside the save', async () => {
  const ok = handler({ emailCheckDelayMs: 30 })
  assert.equal((await ok.post(lead)).status, 200)
  assert.equal(ok.calls.insertSawPendingCheck, true)
  const failed = handler({ emailCheckDelayMs: 30, insertError: { code: 'X' } })
  assert.equal((await failed.post(lead)).status, 500)
  onlyRecovery(failed.calls)
})

test('X-Webhook-Secret is sent only when LEAD_WEBHOOK_SECRET is set and is never logged', async () => {
  const withSecret = handler({ env: { ...hook, LEAD_WEBHOOK_SECRET: 'test-hook-secret' } })
  const response = await withSecret.post(lead)
  assert.equal(withSecret.calls.sms[0].headers['X-Webhook-Secret'], 'test-hook-secret')
  assert.equal(withSecret.calls.sms[0].headers['Content-Type'], 'application/json')
  assert.doesNotMatch(JSON.stringify([withSecret.calls.logs, response, withSecret.calls.sms[0].body]), /test-hook-secret/)
  const trimmed = handler({ env: { ...hook, LEAD_WEBHOOK_SECRET: '  test-hook-secret\n' } })
  await trimmed.post(lead)
  assert.equal(trimmed.calls.sms[0].headers['X-Webhook-Secret'], 'test-hook-secret')
  for (const env of [{ ...hook, LEAD_WEBHOOK_SECRET: '' }, hook]) {
    const none = handler({ env })
    await none.post(lead)
    assert.ok(!('X-Webhook-Secret' in none.calls.sms[0].headers))
  }
})

test('the lead route runs on the Node.js runtime and starts the email check before the save', () => {
  const route = fs.readFileSync('src/app/api/lead/route.ts', 'utf8')
  assert.match(route, /export const runtime = 'nodejs'/)
  assert.ok(route.indexOf('checkEmailDomain(') < route.indexOf(".from('leads').insert"))
  assert.ok(route.indexOf(".from('leads').insert") < route.indexOf('await emailCheckPending'))
})

test('the browser form keeps native checks for no-JS and links inline errors', () => {
  const form = fs.readFileSync('src/components/lead-form.tsx', 'utf8')
  for (const piece of ['name="name" required', 'name="phone" required', 'name="email" required type="email"', '(?:\\D*\\d){10,}\\D*', 'noValidate={hydrated}',
    'aria-invalid=', 'aria-describedby=', 'from "@/lib/contact-check"', 'name="company" tabIndex={-1}', 'form_ms: shownAt.current']) {
    assert.ok(form.includes(piece), piece)
  }
})

// --- Owner decisions Nov 9 2026: combined follow-up email (FUP-01), lead-source fields (ATT-01), email required in the browser ---
const VIDEO = 'https://video.example.invalid/hello'
const mo = { name: 'Pat Q', phone: '3145552368', email: 'pat@example.invalid', city: 'Kirkwood', service_type: 'Roof Replacement', issue_type: 'leak' }
const toCustomer = (calls) => calls.emails.filter((e) => e.to === 'pat@example.invalid')
const toOwner = (calls) => calls.emails.filter((e) => e.to === 'recipient@example.invalid')

test('combined follow-up email through the route: all sections, no video, owner email unchanged', async () => {
  const { calls, post } = handler()
  assert.equal((await post(mo)).status, 200)
  const [customer] = toCustomer(calls)
  assert.equal(customer.subject, 'We got your request - RoofingnearmeSTL')
  assert.equal(customer.replyTo, 'recipient@example.invalid')
  for (const piece of [/Hi Pat,/, /during business hours, we call as soon as your request comes in/, /whoever makes decisions about the home/,
    /Free Photo-Documented Roof Report/, /Photos of the problem area/, /gate code, pets/, /Need us sooner\? Call 314-202-7663/]) assert.match(customer.text, piece)
  assert.doesNotMatch(customer.text + customer.html, /video/i)
  const [owner] = toOwner(calls)
  assert.equal(owner.subject, 'New Roofing Lead: Kirkwood - Roof Replacement - leak')
  assert.doesNotMatch(owner.text, /video|gate code|Help us get ready/i)
})

test('INTRO_VIDEO_URL adds a link and button for the customer only', async () => {
  const { calls, post } = handler({ env: { INTRO_VIDEO_URL: VIDEO } })
  await post(mo)
  const [customer] = toCustomer(calls)
  assert.match(customer.text, /https:\/\/video\.example\.invalid\/hello/)
  assert.match(customer.html, /href="https:\/\/video\.example\.invalid\/hello"/)
  assert.doesNotMatch(toOwner(calls)[0].text + toOwner(calls)[0].html, /video/i)
})

for (const bad of ['http://video.example.invalid/hello', 'javascript:alert(1)']) {
  test(`a non-https INTRO_VIDEO_URL (${bad.slice(0, 10)}) is ignored and logged without its value`, async () => {
    const { calls, post } = handler({ env: { INTRO_VIDEO_URL: bad } })
    assert.equal((await post(mo)).status, 200)
    const [customer] = toCustomer(calls)
    assert.doesNotMatch(customer.text + customer.html, /video|alert/i)
    assert.match(JSON.stringify(calls.logs), /INTRO_VIDEO_URL IGNORED: must be an https:\/\/ link/)
    assert.doesNotMatch(JSON.stringify(calls.logs), /video\.example|alert\(1\)/)
  })
}

test('with INTRO_VIDEO_URL set, bots, undeliverable emails and a missing owner inbox still get no customer email', async () => {
  const env = { INTRO_VIDEO_URL: VIDEO }
  const bot = handler({ env, bot: { isBot: true, isVerifiedBot: false } })
  await bot.post(mo)
  assert.equal(toCustomer(bot.calls).length, 0)
  const noMail = handler({ env, emailCheck: 'no_mail_server' })
  await noMail.post(mo)
  assert.equal(toCustomer(noMail.calls).length, 0)
  const noOwner = handler({ env: { ...env, LEAD_TO_EMAIL: '' } })
  await noOwner.post(mo)
  assert.equal(noOwner.calls.emails.length, 0)
})

test('Illinois emails with a video keep the Illinois rules', async () => {
  const env = { INTRO_VIDEO_URL: VIDEO }
  const ext = handler({ env })
  await ext.post({ ...mo, city: 'Waterloo, IL', service_type: 'Siding' })
  const body = toCustomer(ext.calls)[0].text.split('\n\n').slice(0, -1).join('\n\n').replace(/RoofingnearmeSTL|Roofing Near Me STL LLC/g, '')
  assert.doesNotMatch(body, /roof/i)
  assert.match(toCustomer(ext.calls)[0].text, /hello video/)
  const pending = handler({ env })
  await pending.post({ ...mo, city: 'Waterloo, IL', service_type: 'Roof Repair' })
  const text = toCustomer(pending.calls)[0].text
  assert.match(text, /Roofing in Illinois is pending our Illinois roofing license/)
  assert.doesNotMatch(text, /Roof Report|24\/7|tarp/i)
})

test('the customer html escapes the name', async () => {
  const { calls, post } = handler()
  await post({ ...mo, name: '<Customer>' })
  assert.match(toCustomer(calls)[0].html, /Hi &lt;Customer&gt;,/)
})

test('a lead with no email (old cached page or no JavaScript) is still saved', async () => {
  const { calls, post } = handler({ env: hook })
  const noEmail = { ...mo }
  delete noEmail.email
  const response = await post(noEmail)
  assert.equal(response.status, 200)
  assert.equal(calls.inserts.length, 1)
  assert.equal(calls.inserts[0][0].email, null)
  assert.equal(calls.emailChecks.length, 0)
  assert.equal(JSON.parse(calls.sms[0].body).email_check, 'none')
  assert.equal(toOwner(calls).length, 1)
  assert.equal(calls.emails.length, 1)
})

test('gbraid, wbraid and referrer are stored, clipped and labelled', async () => {
  const { calls, post } = handler({ env: hook })
  await post({ ...mo, gbraid: 'g'.repeat(400), wbraid: 'w'.repeat(400), referrer: 'r'.repeat(600) })
  const row = calls.inserts[0][0]
  assert.equal(row.gbraid.length, 300)
  assert.equal(row.wbraid.length, 300)
  assert.equal(row.referrer.length, 500)
  assert.match(toOwner(calls)[0].text, /Source: Google Ads click/)
  assert.equal(JSON.parse(calls.sms[0].body).gbraid.length, 300)
})

test('the new tracking keys are absent from the row when not sent', async () => {
  const { calls, post } = handler()
  await post({ ...mo, gbraid: '', wbraid: '  ' })
  const row = calls.inserts[0][0]
  for (const key of ['gbraid', 'wbraid', 'referrer']) assert.equal(key in row, false)
})

for (const key of ['gbraid', 'wbraid']) {
  test(`only a ${key} counts as a Google Ads click, and UTM tags are added`, async () => {
    const one = handler()
    await one.post({ ...mo, [key]: 'abc' })
    assert.match(toOwner(one.calls)[0].text, /Source: Google Ads click/)
    const tagged = handler()
    await tagged.post({ ...mo, [key]: 'abc', utm_source: 'google', utm_medium: 'cpc' })
    assert.match(toOwner(tagged.calls)[0].text, /Source: Google Ads click \(tags: google \/ cpc\)/)
  })
}

test('PGRST204 with tracking fields retries once without them and still emails everyone', async () => {
  const { calls, post } = handler({ insertErrors: [{ code: 'PGRST204', message: 'private schema details' }] })
  const response = await post({ ...mo, gbraid: 'gb-1', referrer: 'https://www.google.com/' })
  assert.equal(response.status, 200)
  assert.equal(calls.inserts.length, 2)
  const second = calls.inserts[1][0]
  for (const key of ['gbraid', 'wbraid', 'referrer']) assert.equal(key in second, false)
  assert.equal(second.name, 'Pat Q')
  assert.equal(second.phone, '3145552368')
  assert.equal(second.email, 'pat@example.invalid')
  assert.equal(toOwner(calls).length, 1)
  assert.equal(toCustomer(calls).length, 1)
  assert.match(JSON.stringify(calls.logs), /SUPABASE INSERT RETRY WITHOUT gbraid\/wbraid\/referrer/)
  assert.doesNotMatch(JSON.stringify(calls.logs), /private schema details/)
})

test('PGRST204 on both tries returns 500 and sends only recovery', async () => {
  const { calls, post } = handler({ insertError: { code: 'PGRST204', message: 'x' } })
  assert.equal((await post({ ...mo, gbraid: 'gb-1' })).status, 500)
  assert.equal(calls.inserts.length, 2)
  onlyRecovery(calls)
})

test('another insert error is not retried', async () => {
  const { calls, post } = handler({ insertError: { code: '23502', message: 'x' } })
  assert.equal((await post({ ...mo, gbraid: 'gb-1' })).status, 500)
  assert.equal(calls.inserts.length, 1)
  onlyRecovery(calls)
})

test('the form payload carries gbraid, wbraid and referrer', () => {
  const leadForm = fs.readFileSync('src/components/lead-form.tsx', 'utf8')
  const payloadSource = formPayloadSource(leadForm)
  const compiled = ts.transpileModule(`${payloadSource}\nexports.payload = payload`, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const exports = {}
  vm.runInNewContext(compiled, { exports, fd: new Map(Object.entries({ name: 'Pat', phone: '3145552368', email: 'pat@example.invalid' })),
    extras: {}, utm: { gbraid: 'gb-1', wbraid: 'wb-1', referrer: 'https://www.google.com/' }, shownAt: { current: 0 }, Date })
  assert.equal(exports.payload.gbraid, 'gb-1')
  assert.equal(exports.payload.wbraid, 'wb-1')
  assert.equal(exports.payload.referrer, 'https://www.google.com/')
  assert.match(leadForm, /SOURCE_PARAMS = \[[^\]]*"gbraid", "wbraid"/)
  assert.match(leadForm, /slice\(0, 500\)/)
})

test('the email field sits in the main fields, not the closed details panel', () => {
  const leadForm = fs.readFileSync('src/components/lead-form.tsx', 'utf8')
  assert.ok(leadForm.indexOf('name="email"') > 0 && leadForm.indexOf('name="email"') < leadForm.indexOf('<details'))
  assert.doesNotMatch(leadForm, /details\.open = true/)
})

// ---- ZIP code ----
const zipJob = (calls) => JSON.parse(hookBody(calls).rooflink_job_json)

test('a valid ZIP is stored as 5 digits (ZIP+4 is trimmed) and shown in the team email', async () => {
  const { calls, post } = handler()
  assert.equal((await post({ ...mo, zip: ' 63122-1234 ' })).status, 200)
  assert.equal(calls.inserts[0][0].zip, '63122')
  assert.match(toOwner(calls)[0].text, /Address: Kirkwood, 63122/)
  assert.doesNotMatch(toOwner(calls)[0].text, /ZIP check/)
  assert.deepEqual(JSON.parse(JSON.stringify(calls.logs.filter((l) => l[0] === 'LEAD ZIP CHECK'))), [['LEAD ZIP CHECK', { result: 'ok' }]])
})

test('a missing or invalid ZIP never rejects: the lead is saved, flagged, and the value is not logged', async () => {
  for (const zip of [undefined, '', '6310', 'abcde', 12]) {
    const { calls, post } = handler({ env: hook })
    const response = await post({ ...mo, ...(zip === undefined ? {} : { zip }) })
    assert.equal(response.status, 200, String(zip))
    assert.equal(response.data.ok, true)
    assert.equal('zip' in calls.inserts[0][0], false)
    assert.match(toOwner(calls)[0].text, /ZIP check: .*Saved anyway/)
    assert.match(zipJob(calls).note.message, /No ZIP code given - ask for it/)
    assert.equal('zipcode' in zipJob(calls), false)
    assert.equal(hookBody(calls).zipcode, null)
    const zipLogs = calls.logs.filter((l) => l[0] === 'LEAD ZIP CHECK')
    assert.equal(zipLogs.length, 1)
    assert.match(zipLogs[0][1].result, /^(missing|invalid)$/)
    if (zip) assert.doesNotMatch(JSON.stringify(calls.logs), new RegExp(`"${zip}"`))
  }
})

test('PGRST204 retry also drops zip, and the lead is still saved and emailed', async () => {
  const { calls, post } = handler({ insertErrors: [{ code: 'PGRST204', message: 'x' }] })
  assert.equal((await post({ ...mo, zip: '63122' })).status, 200)
  assert.equal(calls.inserts.length, 2)
  assert.equal(calls.inserts[0][0].zip, '63122')
  assert.equal('zip' in calls.inserts[1][0], false)
  assert.equal(toOwner(calls).length, 1)
  assert.match(JSON.stringify(calls.logs), /gbraid\/wbraid\/referrer\/zip/)
})

test('RoofLink job has the top-level fields RoofLink requires', async () => {
  const { calls, post } = handler({ env: hook })
  await post({ ...mo, name: 'Pat Q Customer', zip: '63122', est_location: 'Kirkwood, MO' })
  const job = zipJob(calls)
  assert.equal(job.first_name, 'Pat')
  assert.equal(job.last_name, 'Q Customer')
  assert.equal(job.state, 'MO')
  assert.equal(job.zipcode, '63122')
  assert.equal(job.source, 'Website')
  assert.equal(job.phone, '3145552368')
  assert.equal(job.email, 'pat@example.invalid')
  assert.equal(job.customer.first_name, 'Pat')
  assert.equal(job.platform, 'Website')
  assert.equal(hookBody(calls).zip, '63122')
  assert.equal(hookBody(calls).zipcode, '63122')
  assert.doesNotMatch(job.note.message, /No ZIP code/)
})

test('state comes from the ZIP when the estimator location is empty; first_name falls back to Website', async () => {
  const mo1 = handler({ env: hook })
  await mo1.post({ ...mo, city: '', zip: '63101' })
  assert.equal(zipJob(mo1.calls).state, 'MO')
  const il2 = handler({ env: hook })
  await il2.post({ ...mo, city: '', service_type: 'Siding', zip: '62298' })
  assert.equal(zipJob(il2.calls).state, 'IL')
  const none = handler({ env: hook })
  await none.post({ ...mo, city: '', service_type: 'Siding' })
  assert.equal(zipJob(none.calls).state, '')
})

test('the ZIP beats a typed state: "St. Louis, MO" with an East St. Louis ZIP is sent as IL', async () => {
  const { calls, post } = handler({ env: hook })
  await post({ ...mo, city: 'St. Louis, MO', service_type: 'Siding', zip: '62201' })
  assert.equal(zipJob(calls).state, 'IL')
  assert.equal(zipJob(calls).zipcode, '62201')
  assert.equal(hookBody(calls).state, 'IL')
})

test('a ZIP sent as a number counts as given, not missing', async () => {
  const { calls, post } = handler()
  assert.equal((await post({ ...mo, zip: 123 })).status, 200)
  assert.match(JSON.stringify(calls.logs), /"result":"invalid"/)
})

test('an Illinois roofing request is caught from the ZIP alone', async () => {
  const { calls, post } = handler({ env: hook })
  const response = await post({ ...mo, city: '', service_type: 'Roof Repair', zip: '62298' })
  assert.equal(response.status, 200)
  assert.equal(response.data.area, 'il-pending')
  assert.equal(calls.inserts[0][0].status, 'il_license_pending')
  assert.equal(zipJob(calls).state, 'IL')
  assert.match(toOwner(calls)[0].subject, /IL ROOFING - LICENSE PENDING/)
})

test('a Missouri ZIP does not trip the Illinois guard', async () => {
  const { calls, post } = handler()
  const response = await post({ ...mo, city: '', service_type: 'Roof Repair', zip: '63101' })
  assert.equal(response.data.area, undefined)
  assert.equal('status' in calls.inserts[0][0], false)
})

test('the browser form has a required ZIP field wired like phone and email', () => {
  const form = fs.readFileSync('src/components/lead-form.tsx', 'utf8')
  assert.match(form, /name="zip" required inputMode="numeric" maxLength=\{5\} pattern="\\d\{5\}" autoComplete="postal-code" placeholder="ZIP Code" aria-label="ZIP code"/)
  assert.match(form, /name="city" required /)
  assert.match(form, /name="address" required /)
  assert.match(form, /CONTACT_FIELDS: ContactField\[\] = \["name", "phone", "email", "city", "zip", "address"\]/)
  // Street address sits in the main form, not inside the optional "Add more details" section.
  assert.ok(form.indexOf('name="address"') < form.indexOf('<details'))
  assert.match(form, /zip: fd\.get\("zip"\)/)
})

// ── /free-inspection project requests (Mike's brief, Nov 14 2026) ─────────────────────────────────────────────
const project = {
  form: 'project-request', property_state: 'MO', name: 'Pat Q', phone: '3145552368', email: 'pat@example.invalid',
  address: '123 Example St', city: 'Kirkwood', zip: '63122', service_type: 'Roof Replacement', issue_type: 'Aging roof / replacement',
}
const ask = (size, material = 'architectural', pitch = 'medium') => ({ estimate_request: { size, material, pitch } })
const tokenEnv = { SUPABASE_SERVICE_ROLE_KEY: 'test-server-key' }

test('project request: a Missouri roof replacement is saved once, priced on the server and emailed in one message', async () => {
  const { calls, post } = handler()
  // A browser-sent price must be ignored.
  const response = await post({ ...project, ...ask(20, 'architectural', 'steep'), est_price: 1, est_price_low: 1, est_price_high: 2 })
  assert.equal(response.status, 200)
  assert.equal(calls.inserts.length, 1)
  const expected = pricing.estimate(20, 'architectural', 'steep')
  assert.equal(response.data.estimate.status, 'ready')
  assert.equal(response.data.estimate.estimate.price, expected.price)
  assert.equal(response.data.estimate.estimate.low, expected.low)
  assert.equal(response.data.estimate.estimate.high, expected.high)
  const row = calls.inserts[0][0]
  assert.match(row.roof_size, /^20 SQ/)
  assert.equal(row.roof_material, '30-Year Architectural')
  assert.match(row.roof_pitch, /^Steep Pitch/)
  // One customer email, carrying the same numbers and the notice; "sent" only because Resend accepted it.
  assert.equal(toCustomer(calls).length, 1)
  const customer = toCustomer(calls)[0]
  assert.match(customer.subject, /preliminary roof estimate/)
  assert.ok(customer.text.includes(`$${expected.price.toLocaleString('en-US')}`))
  assert.ok(customer.text.includes(estimateOffer.ROUGH_ESTIMATE_NOTICE))
  assert.ok(customer.text.includes('314-202-7663'))
  assert.equal(response.data.email, 'sent')
  assert.match(toOwner(calls)[0].text, /Preliminary Estimate: \$/)
  // The update token opens only on the server and carries the saved address, never readable in the response.
  const claims = estimateToken.openEstimateToken(response.data.estimate_token, tokenEnv)
  assert.equal(claims.email, 'pat@example.invalid')
  assert.equal(claims.ref, response.data.ref)
  assert.doesNotMatch(JSON.stringify(response.data), /pat@example|123 Example/)
})

test('project request: no roof size gives no number, and nothing is invented for the lead', async () => {
  const { calls, post } = handler()
  const response = await post({ ...project, estimate_request: { size: null, material: null, pitch: null } })
  assert.equal(response.data.estimate.status, 'needs_measurements')
  assert.equal(response.data.estimate_token, undefined)
  const row = calls.inserts[0][0]
  assert.match(row.roof_size, /Not known/)
  assert.equal(row.roof_material, null)
  assert.equal(row.roof_pitch, null)
  assert.doesNotMatch(toCustomer(calls)[0].text, /Preliminary estimate: \$/)
})

test('project request: clay, metal and slate stay custom quotes', async () => {
  const { post } = handler()
  const response = await post({ ...project, estimate_request: { size: 24, material: 'metal', pitch: null } })
  assert.equal(response.data.estimate.status, 'custom_quote')
  assert.equal(response.data.estimate_token, undefined)
})

test('project request: Illinois never gets a roofing estimate (state picked, or an Illinois ZIP or town)', async () => {
  for (const extra of [{ property_state: 'IL' }, { zip: '62298' }, { city: 'Waterloo' }]) {
    const { calls, post } = handler()
    const response = await post({ ...project, ...ask(20), ...extra })
    assert.equal(response.data.area, 'il-pending', JSON.stringify(extra))
    assert.equal(response.data.estimate, undefined)
    assert.equal(calls.inserts[0][0].status, 'il_license_pending')
    assert.doesNotMatch(toCustomer(calls)[0].text, /Preliminary estimate/)
  }
})

test('project request: other services and roofing repairs get no estimate', async () => {
  for (const service_type of ['Roof Repair', 'Siding']) {
    const { post } = handler()
    const response = await post({ ...project, service_type, ...ask(20) })
    assert.equal(response.data.estimate, undefined, service_type)
    assert.equal(typeof response.data.ref, 'string')
  }
})

test('project request: a failed customer email keeps the saved lead and the estimate, and says so', async () => {
  const { calls, post } = handler({ emailError: { name: 'application_error' } })
  const response = await post({ ...project, ...ask(18) })
  assert.equal(response.status, 200)
  assert.equal(calls.inserts.length, 1)
  assert.equal(response.data.estimate.status, 'ready')
  assert.equal(response.data.email, 'failed')
})

test('project request: a suspected bot is saved but gets no email and no update token', async () => {
  const { calls, post } = handler({ bot: { isBot: true, isVerifiedBot: false } })
  const response = await post({ ...project, ...ask(18) })
  assert.equal(response.data.suspected, true)
  assert.equal(response.data.email, 'not_sent')
  assert.equal(response.data.estimate_token, undefined)
  assert.equal(toCustomer(calls).length, 0)
})

test('project request: impossible estimator inputs save the lead without a number', async () => {
  for (const estimate_request of [{ size: 5, material: 'architectural', pitch: 'low' }, { size: 18.5, material: 'architectural', pitch: 'low' },
    { size: 18, material: 'gold', pitch: 'low' }, { size: 18, material: 'architectural' }, 'big']) {
    const { calls, post } = handler()
    const response = await post({ ...project, estimate_request })
    assert.equal(response.status, 200)
    assert.equal(calls.inserts.length, 1)
    assert.equal(response.data.estimate, undefined, JSON.stringify(estimate_request))
  }
})

test('project request: the CRM webhook gets the server price, not the browser one', async () => {
  const { calls, post } = handler({ env: { LEAD_WEBHOOK_URL: 'https://hooks.example.invalid/lead' } })
  await post({ ...project, ...ask(20, '3tab', 'low'), est_price: 1 })
  const hook = calls.sms.find((c) => String(c.url).startsWith('https://hooks.example.invalid'))
  const sent = JSON.parse(hook.body)
  assert.equal(sent.estimate_price, pricing.estimate(20, '3tab', 'low').price)
  assert.equal(sent.state, 'MO')
})

test('the existing site form response is unchanged (no ref, no estimate fields)', async () => {
  const { post } = handler()
  const response = await post({ ...mo, zip: '63122', email: 'pat@example.invalid' })
  assert.deepEqual(Object.keys(response.data).sort(), ['ok'])
})

// Mike, Nov 18 2026: the Source line says in plain words how the visitor arrived, so a test explains itself.
test('the Source line names the click ID, else the site that sent the visitor, else Direct', () => {
  const cases = [
    [{ gclid: 'abc', referrer: 'https://www.google.com/' }, 'Google Ads click'],
    [{ fbclid: 'fb1' }, 'Facebook / Instagram click'],
    [{ fbclid: 'fb1', utm_source: 'facebook', utm_medium: 'paid' }, 'Facebook / Instagram click (tags: facebook / paid)'],
    [{ referrer: 'https://www.google.com/' }, 'Google search, Maps or business listing (no ad click ID)'],
    [{ referrer: 'https://www.google.co.uk/' }, 'Google search, Maps or business listing (no ad click ID)'],
    [{ referrer: 'https://l.facebook.com/' }, 'Facebook (no click ID)'],
    [{ referrer: 'https://lm.facebook.com/l.php' }, 'Facebook (no click ID)'],
    [{ referrer: 'https://l.instagram.com/' }, 'Instagram (no click ID)'],
    [{ referrer: 'https://www.bing.com/search?q=roof' }, 'Bing search'],
    [{ referrer: 'https://duckduckgo.com/' }, 'DuckDuckGo search'],
    [{ referrer: 'https://example.org/roofers' }, 'Other website: example.org'],
    [{ referrer: 'https://notgoogle.example/' }, 'Other website: notgoogle.example'],
    [{ referrer: 'not a url' }, 'Direct (typed in, bookmark or app; no click ID)'],
    [{}, 'Direct (typed in, bookmark or app; no click ID)'],
  ]
  for (const [input, label] of cases) assert.equal(leadSource.leadSourceLabel(input), label, JSON.stringify(input))
})

test('the team email shows the plain Source and where the visitor came from', async () => {
  const { calls, post } = handler({ env: hook })
  await post({ ...mo, referrer: 'https://www.google.com/' })
  const text = toOwner(calls)[0].text
  assert.match(text, /Source: Google search, Maps or business listing \(no ad click ID\)/)
  assert.match(text, /Came From: https:\/\/www\.google\.com\//)
  assert.equal(JSON.parse(calls.sms[0].body).lead_source, 'Google search, Maps or business listing (no ad click ID)')
  const direct = handler()
  await direct.post({ ...mo })
  assert.doesNotMatch(toOwner(direct.calls)[0].text, /Came From:/)
})

for (const scenario of ['full UTMs', 'location click', 'no paid parameters']) {
  test(`RoofLink job attribution: ${scenario}`, async () => {
    const click = crypto.randomUUID()
    const landing = new URL('https://example.invalid/')
    const input = {}
    if (scenario === 'full UTMs') {
      Object.assign(input, {
        utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'Spring exterior', utm_content: 'text',
        utm_term: 'gutter repair', utm_matchtype: 'e', gclid: click, gbraid: click, wbraid: click, fbclid: click,
      })
      landing.searchParams.set('gad_campaignid', '12345')
      for (const [key, value] of Object.entries(input)) landing.searchParams.set(key, value)
      input.page = landing.href
    }
    if (scenario === 'location click') {
      landing.searchParams.set('gad_campaignid', '12345')
      landing.searchParams.set('gclid', click)
      input.gclid = click
    }
    const { calls, post } = handler({ env: hook })
    const preferences = scenario === 'full UTMs' ? { best_time: 'Evening', best_day: 'Weekend' } : {}
    assert.equal((await post({ ...lead, ...input, ...preferences, landing_page: landing.href })).status, 200)
    const job = zipJob(calls)
    const note = job.note.message
    assert.ok(!note.includes(click))
    assert.equal(job.source, scenario === 'no paid parameters' ? 'Website' : 'Google Ads')
    assert.equal(job.campaign_name, { 'full UTMs': 'Spring exterior', 'location click': 'Google Ads campaign 12345' }[scenario])
    if (scenario === 'full UTMs') {
      assert.match(note, /Keyword: gutter repair\nMatch type: e/)
      assert.match(note, /Best time to visit: Evening, Weekend/)
      assert.match(calls.emails.find((email) => email.to === 'recipient@example.invalid').text, /Best time to visit: Evening, Weekend/)
      for (const key of ['gclid', 'gbraid', 'wbraid', 'fbclid']) assert.ok(note.includes(key + ': present'))
      assert.equal(calls.inserts[0][0].utm_term, 'gutter repair')
      assert.ok(!Object.hasOwn(calls.inserts[0][0], 'utm_matchtype'))
    } else {
      assert.doesNotMatch(note, /Keyword:|Match type:/)
      assert.equal(note.includes('gclid: present'), scenario === 'location click')
    }
  })
}

test('RoofLink campaign ID: sent as its own field, never read from a landing page that was cut off', async () => {
  const campaign = async (input) => {
    const { calls, post } = handler({ env: hook })
    assert.equal((await post({ ...lead, ...input })).status, 200)
    assert.equal(calls.inserts.length, 1)
    assert.ok(!Object.hasOwn(calls.inserts[0][0], 'gad_campaignid'))
    return zipJob(calls).campaign_name
  }
  const start = 'https://example.invalid/?pad='
  const tag = '&gad_campaignid=12345678901'
  // Cut in the middle of the ID, the way the form does it at 500 characters.
  const cut = (start + 'x'.repeat(500 - start.length - tag.length + 5) + tag).slice(0, 500)
  assert.match(cut, /gad_campaignid=123456$/)
  assert.equal(await campaign({ landing_page: cut }), undefined)
  assert.equal(await campaign({ landing_page: cut, gad_campaignid: '12345678901' }), 'Google Ads campaign 12345678901')
  assert.equal(await campaign({ landing_page: start + 'x' + tag }), 'Google Ads campaign 12345678901')
  assert.equal(await campaign({ gad_campaignid: 'not a number' }), undefined)
  assert.equal(await campaign({ gad_campaignid: '12345678901', utm_campaign: 'Spring exterior' }), 'Spring exterior')
})
