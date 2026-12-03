import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { loadTs } from './helpers/load-ts.mjs'

const capi = loadTs('src/lib/meta-capi.ts')
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex')
const base = {
  eventId: 'ref-1', sourceUrl: 'https://www.roofingnearmestl.com/roof-repair',
  contact: { email: ' Pat@Example.COM ', phone: '+1 (314) 555-0101', name: 'Pat Q Example', zip: '63011-4455' },
  eventTimeSec: 1_700_000_000,
}

test('hashValue trims, lower-cases and SHA-256 hashes; empty gives null', () => {
  assert.equal(capi.hashValue('  Pat@Example.com '), sha('pat@example.com'))
  assert.equal(capi.hashValue('   '), null)
  assert.equal(capi.hashValue(null), null)
})

test('normalizePhone gives country code + 10 digits or nothing', () => {
  assert.equal(capi.normalizePhone('(314) 555-0101'), '13145550101')
  assert.equal(capi.normalizePhone('1-314-555-0101'), '13145550101')
  assert.equal(capi.normalizePhone('555-0101'), null)
})

test('the event matches Meta format: hashed lists, plain fbp/fbc/ip/ua, event_id and name', () => {
  const ev = capi.buildCapiEvent({
    ...base, fbclid: 'AbCdEfGh1234', cookieHeader: 'a=b; _fbp=fb.1.1700000000000.99887766', clientIp: '203.0.113.7', userAgent: 'UA',
  }, 1_700_000_123_000)
  assert.equal(ev.event_name, 'Lead')
  assert.equal(ev.event_id, 'ref-1')
  assert.equal(ev.event_time, 1_700_000_000)
  assert.equal(ev.action_source, 'website')
  assert.deepEqual(ev.user_data.em, [sha('pat@example.com')])
  assert.deepEqual(ev.user_data.ph, [sha('13145550101')])
  assert.deepEqual(ev.user_data.fn, [sha('pat')])
  assert.deepEqual(ev.user_data.ln, [sha('q example')])
  assert.deepEqual(ev.user_data.zp, [sha('63011')])
  assert.deepEqual(ev.user_data.country, [sha('us')])
  assert.equal(ev.user_data.fbp, 'fb.1.1700000000000.99887766')
  assert.equal(ev.user_data.fbc, 'fb.1.1700000123000.AbCdEfGh1234')
  assert.equal(ev.user_data.client_ip_address, '203.0.113.7')
})

test('a malformed fbp cookie is dropped, a good _fbc cookie wins over the click id', () => {
  const ev = capi.buildCapiEvent({ ...base, cookieHeader: '_fbp=<script>; _fbc=fb.1.1690000000000.cookieCLICK1' , fbclid: 'AbCdEfGh1234' })
  assert.equal('fbp' in ev.user_data, false)
  assert.equal(ev.user_data.fbc, 'fb.1.1690000000000.cookieCLICK1')
})

test('sendLeadToMeta skips quietly without a token, off the live site, or with no contact', async () => {
  const seen = []
  const f = async (...a) => { seen.push(a); return { ok: true, status: 200 } }
  assert.deepEqual(await capi.sendLeadToMeta(base, {}, f), { ok: true, skipped: 'not_configured' })
  assert.deepEqual(await capi.sendLeadToMeta({ ...base, sourceUrl: 'https://localhost:3000/' }, { META_CAPI_TOKEN: 't' }, f), { ok: true, skipped: 'not_live_host' })
  assert.deepEqual(await capi.sendLeadToMeta({ ...base, sourceUrl: 'https://preview-abc.vercel.app/' }, { META_CAPI_TOKEN: 't' }, f), { ok: true, skipped: 'not_live_host' })
  assert.deepEqual(await capi.sendLeadToMeta({ ...base, sourceUrl: null }, { META_CAPI_TOKEN: 't' }, f), { ok: true, skipped: 'not_live_host' })
  assert.deepEqual(await capi.sendLeadToMeta({ ...base, contact: {} }, { META_CAPI_TOKEN: 't' }, f), { ok: true, skipped: 'no_contact' })
  assert.equal(seen.length, 0)
})

test('sendLeadToMeta posts once to the pixel events endpoint, with the optional test code, and reports status', async () => {
  const seen = []
  const f = async (url, opts) => { seen.push({ url, opts }); return { ok: true, status: 200 } }
  const r = await capi.sendLeadToMeta(base, { META_CAPI_TOKEN: 'tok', META_CAPI_TEST_CODE: 'TEST123' }, f)
  assert.deepEqual(r, { ok: true, status: 200 })
  assert.match(seen[0].url, /^https:\/\/graph\.facebook\.com\/v\d+\.\d\/\d+\/events$/)
  assert.equal(seen[0].opts.method, 'POST')
  const body = JSON.parse(seen[0].opts.body)
  assert.equal(body.test_event_code, 'TEST123')
  assert.equal(body.data.length, 1)
})

test('sendLeadToMeta never throws: a rejected fetch and an error status both come back as ok:false', async () => {
  const errors = []
  const orig = console.error
  console.error = (...a) => errors.push(a)
  try {
    assert.deepEqual(await capi.sendLeadToMeta(base, { META_CAPI_TOKEN: 'tok' }, async () => { throw new Error('boom secret') }), { ok: false })
    assert.deepEqual(await capi.sendLeadToMeta(base, { META_CAPI_TOKEN: 'tok' }, async () => ({ ok: false, status: 400 })), { ok: false, status: 400 })
  } finally { console.error = orig }
  assert.equal(JSON.stringify(errors).includes('secret'), false) // fixed words only
  assert.equal(JSON.stringify(errors).includes('tok'), false)
})
