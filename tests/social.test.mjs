// Automatic social posting (T-16): composing, content lint, channel calls and the cron. Mock fetch and a fake database only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const cache = new Map()
const tips = loadTs('src/lib/social/tips.ts', { cache })
const compose = loadTs('src/lib/social/compose.ts', { cache })
const ch = loadTs('src/lib/social/channels.ts', { cache })
const runner = loadTs('src/lib/social/run.ts', { cache })
const { lintContent } = loadTs('src/lib/content-lint.ts', { cache })

// The fake database numbers rows 'id-1'; the real table uses UUIDs and the store only updates UUID ids.
let seq = 0
function db(tables) {
  const c = fakeSupabase({ tables })
  const from0 = c.from
  c.from = (t) => {
    const b = from0(t)
    if (t === 'social_posts') { const ins = b.insert; b.insert = (p) => ins({ created_at: '2026-12-07T15:00:00Z', id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, ...p }) }
    return b
  }
  return c
}

const NOW = new Date('2026-12-07T15:00:00Z') // a Monday
const proj = (over = {}) => ({ slug: 'siding-ab12cd', title: 'Siding and gutters on a two-story home', state: 'METRO', service: 'Siding, gutters & fascia', summary: 'Old beige siding replaced with dark gray siding.', photos: [{ src: '/projects/siding-ab12cd/photo/0', caption: '', stage: 'Before' }, { src: '/projects/siding-ab12cd/photo/1', caption: '', stage: 'After' }], ...over })
const row = (over = {}) => ({ slug: 'siding-ab12cd', title: 'Siding and gutters on a two-story home', state: 'METRO', service: 'Siding, gutters & fascia', summary: 'Old beige siding replaced with dark gray siding.', photos: [{ path: 'siding-ab12cd/1-aaaaaaaa.jpg', caption: '', stage: 'Before' }, { path: 'siding-ab12cd/2-bbbbbbbb.jpg', caption: '', stage: 'After' }], permission_confirmed: true, permission_note: null, published: true, published_at: '2026-12-06T12:00:00Z', created_at: '2026-12-06T12:00:00Z', ...over })
const ENV = { SOCIAL_POSTING: 'on', META_SYSTEM_USER_TOKEN: 'tok', META_PAGE_ID: 'p1', META_IG_USER_ID: 'ig1', GBP_ACCOUNT_ID: 'a1', GBP_LOCATION_ID: 'l1', GOOGLE_BUSINESS_REFRESH_TOKEN: 'r', GOOGLE_ADS_CLIENT_ID: 'c', GOOGLE_ADS_CLIENT_SECRET: 's' }

function mockFetch({ fail = [] } = {}) {
  const calls = []
  const f = async (url, init = {}) => {
    calls.push({ url, init })
    const bad = fail.find((x) => url.includes(x))
    const reply = (ok, status, body) => ({ ok, status, json: async () => body })
    if (bad) return reply(false, 500, {})
    if (url.includes('fields=access_token')) return reply(true, 200, { access_token: 'page-tok' })
    if (url.includes('/photos') || url.includes('/feed')) return reply(true, 200, { id: 'fb_1', post_id: 'p_fb_1' })
    if (url.includes('/media_publish')) return reply(true, 200, { id: 'ig_pub' })
    if (url.includes('/media')) return reply(true, 200, { id: 'ig_creation' })
    if (url.includes('oauth2.googleapis.com')) return reply(true, 200, { access_token: 'g-tok' })
    if (url.includes('localPosts')) return reply(true, 200, { name: 'accounts/a1/locations/l1/localPosts/9' })
    return reply(false, 404, {})
  }
  return { f, calls }
}

test('every weekly tip is lint-clean for its audience, and rotation is stable', () => {
  assert.ok(tips.TIPS.length >= 8)
  for (const t of tips.TIPS) {
    assert.deepEqual(lintContent(t.text, { state: t.state }).errors, [], t.id)
    if (t.state === 'METRO') assert.ok(!/roof/i.test(t.text), `${t.id} must be exterior only`)
  }
  assert.equal(tips.weekStart(new Date('2026-12-09T10:00:00Z')), '2026-12-07')
  assert.equal(tips.tipForWeek(new Date('2026-12-07T01:00:00Z')).id, tips.tipForWeek(new Date('2026-12-13T23:00:00Z')).id)
  assert.notEqual(tips.tipForWeek(new Date('2026-12-07T01:00:00Z')).id, tips.tipForWeek(new Date('2026-12-14T01:00:00Z')).id)
})

test('project posts are lint-clean, link only to our site, and use the After photo', () => {
  for (const channel of ['facebook', 'instagram', 'gbp']) {
    const c = compose.composeProjectPost(proj(), channel)
    assert.deepEqual(c.lint_errors, [], channel)
    assert.equal(c.source_ref, 'project:siding-ab12cd')
    assert.equal(c.media[0].url, 'https://www.roofingnearmestl.com/projects/siding-ab12cd/photo/1')
  }
  assert.match(compose.composeProjectPost(proj(), 'facebook').body, /projects\/siding-ab12cd/)
  assert.deepEqual(compose.composeProjectPost(proj({ state: 'MO', service: 'Roof replacement', summary: 'Hail damage, full tear-off.' }), 'facebook').lint_errors, [])
})

test('posts that break a rule carry lint errors (Illinois roofing, prices, no image for Instagram)', () => {
  assert.ok(compose.composeProjectPost(proj({ state: 'IL', summary: 'Plus a new roof.' }), 'facebook').lint_errors.some((e) => /illinois_roofing/.test(e)))
  assert.ok(compose.composeProjectPost(proj({ summary: 'Only $9,000.' }), 'facebook').lint_errors.some((e) => /dollar_amount/.test(e)))
  assert.ok(compose.composeProjectPost(proj({ photos: [] }), 'instagram').lint_errors.some((e) => /no_image/.test(e)))
})

test('channel settings gate each channel and nothing throws without them', async () => {
  assert.equal(ch.channelConfigured('facebook', {}), false)
  assert.equal(ch.channelConfigured('facebook', ENV), true)
  const { f, calls } = mockFetch()
  for (const fn of [ch.postToFacebook, ch.postToInstagram, ch.postToGbp]) assert.deepEqual(await fn({}, { body: 'x', media: [{ url: 'u' }] }, f), { ok: false, skipped: 'not_configured' })
  assert.equal(calls.length, 0)
})

test('Facebook posts a photo with the Page token; Instagram makes then publishes; GBP posts with a link', async () => {
  const m = mockFetch()
  const media = [{ url: 'https://www.roofingnearmestl.com/projects/x/photo/1' }]
  assert.deepEqual(await ch.postToFacebook(ENV, { body: 'hello', media }, m.f), { ok: true, external_id: 'p_fb_1' })
  assert.ok(m.calls.some((c) => c.url.endsWith('/p1/photos') && c.init.body.includes('access_token=page-tok') && c.init.body.includes('caption=hello')))
  assert.deepEqual(await ch.postToInstagram(ENV, { body: 'hi', media }, m.f), { ok: true, external_id: 'ig_pub' })
  assert.ok(m.calls.some((c) => c.url.endsWith('/ig1/media_publish') && c.init.body.includes('creation_id=ig_creation')))
  assert.deepEqual(await ch.postToInstagram(ENV, { body: 'hi', media: [] }, m.f), { ok: false, error: 'no_image' })
  const g = await ch.postToGbp(ENV, { body: 'tip', media: [], linkUrl: 'https://www.roofingnearmestl.com/free-inspection' }, m.f)
  assert.equal(g.ok, true)
  const gc = m.calls.find((c) => c.url.includes('localPosts'))
  assert.equal(gc.init.headers.Authorization, 'Bearer g-tok')
  assert.equal(JSON.parse(gc.init.body).callToAction.actionType, 'LEARN_MORE')
})

test('failures return short codes only', async () => {
  const m = mockFetch({ fail: ['/photos'] })
  const r = await ch.postToFacebook(ENV, { body: 'x', media: [{ url: 'u' }] }, m.f)
  assert.deepEqual(r, { ok: false, error: 'http_500' })
  assert.deepEqual(await ch.postToFacebook(ENV, { body: 'x', media: [] }, async () => { throw new Error('secret tok') }), { ok: false, error: 'network' })
})

test('cron: queues a new project and the weekly tip, holds them, then posts them when due; never twice', async () => {
  const c = db({ site_projects: [row()], social_posts: [] })
  const m = mockFetch()
  let res = await runner.runSocialCron({ client: c, env: ENV, fetchImpl: m.f, now: NOW })
  // 3 project posts + 2 tips (no tip on Instagram); the project posts are held an hour, tips are due now
  assert.equal(res.queued, 5)
  assert.equal(res.posted, 2)
  const posts = c.table('social_posts')
  assert.equal(posts.filter((p) => p.source_ref === 'project:siding-ab12cd').every((p) => p.status === 'scheduled'), true)
  assert.equal(posts.filter((p) => p.source_ref?.startsWith('tip:')).every((p) => p.status === 'posted' && p.external_id), true)
  // an hour later the project posts go out; nothing is queued again
  res = await runner.runSocialCron({ client: c, env: ENV, fetchImpl: m.f, now: new Date(NOW.getTime() + 2 * 3_600_000) })
  assert.equal(res.queued, 0)
  assert.equal(res.posted, 3)
  assert.ok(c.table('social_posts').every((p) => p.status === 'posted'))
  const before = m.calls.length
  res = await runner.runSocialCron({ client: c, env: ENV, fetchImpl: m.f, now: new Date(NOW.getTime() + 3 * 3_600_000) })
  assert.deepEqual([res.queued, res.posted], [0, 0])
  assert.equal(m.calls.length, before)
})

test('cron: channels without settings are skipped and queue nothing; no keys at all does nothing', async () => {
  const c = db({ site_projects: [row()], social_posts: [] })
  const m = mockFetch()
  const res = await runner.runSocialCron({ client: c, env: { SOCIAL_POSTING: 'on', META_SYSTEM_USER_TOKEN: 't', META_PAGE_ID: 'p1' }, fetchImpl: m.f, now: NOW })
  assert.deepEqual(res.skipped.sort(), ['gbp:not_configured', 'instagram:not_configured'])
  assert.ok(c.table('social_posts').every((p) => p.channel === 'facebook'))
  const none = db({ site_projects: [row()], social_posts: [] })
  const r2 = await runner.runSocialCron({ client: none, env: {}, fetchImpl: m.f, now: NOW })
  assert.equal(none.table('social_posts').length, 0)
  assert.deepEqual([r2.queued, r2.posted], [0, 0])
})

test('cron: old projects are not posted; unpublishing before posting blocks the post', async () => {
  const old = db({ site_projects: [row({ published_at: '2026-10-01T00:00:00Z' })], social_posts: [] })
  await runner.runSocialCron({ client: old, env: ENV, fetchImpl: mockFetch().f, now: NOW })
  assert.ok(old.table('social_posts').every((p) => p.source_ref.startsWith('tip:')))

  const c = db({ site_projects: [row()], social_posts: [] })
  const m = mockFetch()
  await runner.runSocialCron({ client: c, env: ENV, fetchImpl: m.f, now: NOW })
  c.table('site_projects')[0].published = false
  const res = await runner.runSocialCron({ client: c, env: ENV, fetchImpl: m.f, now: new Date(NOW.getTime() + 2 * 3_600_000) })
  assert.equal(res.posted, 0)
  assert.equal(res.blocked, 3)
  assert.ok(c.table('social_posts').filter((p) => p.source_ref.startsWith('project:')).every((p) => p.status === 'blocked' && p.lint_errors[0] === 'project_unpublished'))
})

test('cron: a lint failure blocks the post and nothing is sent for it; failed sends are marked and retried at most twice', async () => {
  const c = db({ site_projects: [row({ summary: 'Only $9,000 for everything.' })], social_posts: [] })
  const m = mockFetch()
  const res = await runner.runSocialCron({ client: c, env: ENV, fetchImpl: m.f, now: NOW })
  assert.equal(res.blocked, 3)
  assert.ok(!m.calls.some((x) => /9,000|9%2C000/.test(x.init?.body ?? '')))

  const c2 = db({ site_projects: [], social_posts: [] })
  const bad = mockFetch({ fail: ['/feed', 'localPosts'] })
  const r1 = await runner.runSocialCron({ client: c2, env: ENV, fetchImpl: bad.f, now: NOW })
  assert.equal(r1.failed, 2)
  assert.ok(c2.table('social_posts').every((p) => p.status === 'failed' && /^send_failed:http_500$/.test(p.lint_errors[0])))
  await runner.runSocialCron({ client: c2, env: ENV, fetchImpl: bad.f, now: new Date(NOW.getTime() + 3_600_000) }) // second try
  const r3 = await runner.runSocialCron({ client: c2, env: ENV, fetchImpl: bad.f, now: new Date(NOW.getTime() + 7_200_000) })
  assert.deepEqual([r3.queued, r3.failed], [0, 0]) // gives up after two failures
})

test('cron: new projects are spread one per channel per day', async () => {
  const c = db({ site_projects: [row(), row({ slug: 'second-111111', published_at: '2026-12-06T13:00:00Z', photos: [{ path: 'second-111111/1-aaaaaaaa.jpg', caption: '', stage: 'After' }] })], social_posts: [] })
  await runner.runSocialCron({ client: c, env: { SOCIAL_POSTING: 'on', META_SYSTEM_USER_TOKEN: 't', META_PAGE_ID: 'p1' }, fetchImpl: mockFetch().f, now: NOW })
  const at = (ref) => Date.parse(c.table('social_posts').find((p) => p.source_ref === ref).scheduled_for)
  assert.ok(at('project:second-111111') - at('project:siding-ab12cd') >= 86_400_000 - 1)
})

test('posting stays off until SOCIAL_POSTING is exactly "on", even with every key set', async () => {
  for (const v of [undefined, '', 'off', 'true', 'ON']) {
    const env = { ...ENV, SOCIAL_POSTING: v }
    // one post is already waiting, as if posting had been on before
    const waiting = { id: '00000000-0000-4000-8000-999999999999', channel: 'facebook', body: 'Weekly tip: rinse your siding.', media: [], source_ref: 'tip:x', status: 'scheduled', lint_errors: [], scheduled_for: '2026-12-07T14:00:00Z', created_at: '2026-12-07T14:00:00Z' }
    const c = db({ site_projects: [row()], social_posts: [waiting] })
    const m = mockFetch()
    const r = await runner.runSocialCron({ client: c, env, fetchImpl: m.f, now: NOW })
    assert.deepEqual([r.queued, r.posted, r.failed, m.calls.length], [0, 0, 0, 0], String(v))
    assert.deepEqual(c.table('social_posts').map((p) => p.status), ['scheduled'])
    assert.deepEqual(await ch.postTo('facebook', env, { body: 'x', media: [] }, m.f), { ok: false, skipped: 'not_configured' })
  }
})
