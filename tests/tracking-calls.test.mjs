import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

const SEND = { MO: 'AW-111/moLabel_1', IL: 'AW-111/ilLabel_2' }

function load(env = {}) {
  const cache = new Map()
  const store = loadTs('src/lib/phone-store.ts', { cache })
  const call = loadTs('src/lib/call-conversion.ts', { cache, env })
  const conv = loadTs('src/lib/lead-conversion.ts', { cache, env })
  const tracking = loadTs('src/lib/tracking.ts', { cache, env })
  return { store, call, conv, tracking }
}

function tap(m, href, { sendTo = SEND, withGtag = true, modified = false, now = 1000, calls = [] } = {}) {
  const events = []
  const navs = []
  const timers = []
  const w = withGtag ? { gtag: (...a) => events.push(a) } : {}
  const res = m.call.reportPhoneTap({ href, w, modified, navigate: (h) => navs.push(h), sendTo, now, setTimer: (fn, ms) => timers.push({ fn, ms }) })
  return { res, events, navs, timers }
}

test('phoneStateFromHref knows only the two business lines', () => {
  const { store } = load()
  assert.equal(store.phoneStateFromHref('tel:+13142027663'), 'MO')
  assert.equal(store.phoneStateFromHref('tel:+16186125192'), 'IL')
  assert.equal(store.phoneStateFromHref('tel:(314) 202-7663'), 'MO')
  assert.equal(store.phoneStateFromHref('tel:+13145550100'), null)
  assert.equal(store.phoneStateFromHref('mailto:a@example.com'), null)
})

test('callback mode: Missouri tap holds the tap, sends the MO conversion, starts the call from the callback once', () => {
  const m = load()
  const { res, events, navs, timers } = tap(m, 'tel:+13142027663')
  assert.equal(res.prevented, true)
  assert.equal(res.state, 'MO')
  const conversion = events.find((e) => e[1] === 'conversion')
  assert.equal(conversion[2].send_to, SEND.MO)
  assert.equal(navs.length, 0)
  conversion[2].event_callback()
  timers[0].fn() // the fallback timer firing later must not start a second call
  assert.deepEqual(navs, ['tel:+13142027663'])
  assert.equal(timers[0].ms, 1000)
})

test('Illinois taps use the Illinois destination', () => {
  const m = load()
  const { events } = tap(m, 'tel:+16186125192')
  assert.equal(events.find((e) => e[1] === 'conversion')[2].send_to, SEND.IL)
})

test('slow tag: the fallback timer still starts the call', () => {
  const m = load()
  const { timers, navs } = tap(m, 'tel:+13142027663')
  timers[0].fn()
  assert.deepEqual(navs, ['tel:+13142027663'])
})

test('a second tap inside 30 seconds is not counted again, and is not held', () => {
  const m = load()
  const first = tap(m, 'tel:+13142027663', { now: 5000 })
  assert.equal(first.res.prevented, true)
  const second = tap(m, 'tel:+13142027663', { now: 6000 })
  assert.equal(second.res.prevented, false)
  assert.equal(second.events.filter((e) => e[1] === 'conversion').length, 0)
  const later = tap(m, 'tel:+13142027663', { now: 40000 })
  assert.equal(later.res.prevented, true)
})

test('no destination set: only click_to_call, the browser follows the link itself', () => {
  const m = load()
  const { res, events } = tap(m, 'tel:+13142027663', { sendTo: { MO: '', IL: '' } })
  assert.equal(res.prevented, false)
  assert.deepEqual(events, [])
})

test('tag blocked (no gtag) or modified click: never prevents the dialer', () => {
  const m = load()
  assert.equal(tap(m, 'tel:+13142027663', { withGtag: false }).res.prevented, false)
  assert.equal(tap(m, 'tel:+13142027663', { modified: true, now: 99999 }).res.prevented, false)
})

test('a number that is not ours is never reported as a call conversion', () => {
  const m = load()
  const { res, events } = tap(m, 'tel:+13145550100')
  assert.equal(res.prevented, false)
  assert.equal(events.filter((e) => e[1] === 'conversion').length, 0)
})

test('a throwing gtag never breaks the link', () => {
  const m = load()
  const res = m.call.reportPhoneTap({ href: 'tel:+13142027663', w: { gtag: () => { throw new Error('boom') } }, navigate: () => {}, sendTo: SEND })
  assert.equal(res.prevented, false)
})

test('call destinations come from the NEXT_PUBLIC env vars and ignore malformed ones', () => {
  const ok = load({ NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO_MO: 'AW-123/abc_DEF-9', NEXT_PUBLIC_GOOGLE_ADS_CALL_SEND_TO_IL: 'not-a-destination' })
  assert.equal(ok.tracking.ADS_CALL_SEND_TO.MO, 'AW-123/abc_DEF-9')
  assert.equal(ok.tracking.ADS_CALL_SEND_TO.IL, '')
  assert.equal(load().tracking.ADS_CALL_SEND_TO.MO, '')
})

test('enhanced conversions: user_data is normalised and set before the conversion event', () => {
  const { conv } = load()
  const ud = conv.buildUserData({ email: ' Pat.Example@Example.COM ', phone: '(314) 555-0101', name: 'Pat  Q Example', zip: '63011-1234' })
  assert.deepEqual(JSON.parse(JSON.stringify(ud)), {
    email: 'pat.example@example.com', phone_number: '+13145550101',
    address: { country: 'US', first_name: 'pat', last_name: 'q example', postal_code: '63011' },
  })
  assert.equal(conv.buildUserData({ email: 'nope', phone: '123' }), null)
  assert.equal(conv.buildUserData(undefined), null)
  assert.equal(conv.buildUserData({ phone: '1 314 555 0101' }).phone_number, '+13145550101')
})

test('reportLeadConversion sends user_data first for a real lead and nothing for a non-ad lead', () => {
  const { conv } = load()
  const events = []
  const g = globalThis
  const saved = { window: g.window, setInterval: g.setInterval, clearInterval: g.clearInterval }
  g.window = { gtag: (...a) => events.push(a) }
  g.setInterval = () => 1
  g.clearInterval = () => {}
  try {
    conv.reportLeadConversion('lead-1', false, 'Quick request', { email: 'a@example.com', phone: '3145550101', name: 'A B', zip: '63011' })
    assert.deepEqual(events.map((e) => e[0] + ':' + e[1]), ['set:user_data', 'event:conversion'])
    assert.equal(events[1][2].transaction_id, 'lead-1')
    events.length = 0
    conv.reportLeadConversion('lead-2', true, 'Quick request', { email: 'a@example.com' })
    assert.equal(events.some((e) => e[1] === 'user_data' || e[1] === 'conversion'), false)
  } finally { Object.assign(g, saved) }
})

test('google-ads.tsx keeps the plain click_to_call event and holds no conversion destination itself', async () => {
  const fs = await import('node:fs')
  const tags = fs.readFileSync('src/components/google-ads.tsx', 'utf8')
  assert.match(tags, /w\.gtag\?\.\("event", "click_to_call"/)
  assert.doesNotMatch(tags, /"conversion"|send_to/)
  assert.match(tags, /allow_enhanced_conversions: true/)
})
