// Ad creation tools (src/lib/mcp/tools-ads.ts, src/lib/ads-launch/*): draft -> Mike's yes -> create paused -> go live.
// In-memory fake Supabase and a faked fetch only; no real ad account, site or Google is called. All values are made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const cache = new Map()
const server = loadTs('src/lib/mcp/server.ts', { cache })
const { toolsForRole } = loadTs('src/lib/cockpit/chat-tools.ts')

const IMG_URL = 'https://www.roofingnearmestl.com/images/projects/job-1.jpg'
const IMG = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3, 4])
const TOKEN = 'made-up-meta-token-value'
const META_ENV = { ADS_AUTOMATION: 'on', META_SYSTEM_USER_TOKEN: TOKEN, META_AD_ACCOUNT_ID: 'act_1234567', META_PAGE_ID: '7654321' }
const G_ENV = { ADS_AUTOMATION: 'on', GOOGLE_ADS_CLIENT_ID: 'cid', GOOGLE_ADS_CLIENT_SECRET: 'made-up-secret', GOOGLE_ADS_REFRESH_TOKEN: 'made-up-refresh', GOOGLE_ADS_CUSTOMER_ID: '123-456-7890' }

const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
const metaArgs = (over = {}) => ({
  platform: 'meta', state: 'MO', service: 'roofing', name: 'MO roof inspection Dec', daily_budget_usd: 20, end_date: day(10),
  landing_url: 'https://www.roofingnearmestl.com/roof-repair', radius_miles: 30,
  primary_text: 'Is your roof leaking or getting older? We inspect it and show you the photos. Call 314-202-7663.',
  headline: 'Roof Inspection With Photos', cta: 'LEARN_MORE', image_url: IMG_URL, ...over,
})
const googleArgs = (over = {}) => ({
  platform: 'google', state: 'IL', service: 'exterior', name: 'IL gutters Dec', daily_budget_usd: 15, end_date: day(20),
  landing_url: 'https://www.roofingnearmestl.com/gutters', radius_miles: 20,
  headlines: ['Gutter Installation', 'Seamless Gutters Near You', 'Call 618-612-5192'],
  descriptions: ['New gutters, downspouts and gutter guards for Metro East homes.', 'Straight answers. Born and raised in St. Louis.'],
  keywords: ['gutter installation', 'seamless gutters'], ...over,
})

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } })

// One fake for the site image, Meta's Graph API and Google Ads. `onMeta(path, params)` may answer instead of the default.
function fakeNet({ image = IMG, onMeta = null } = {}) {
  const calls = []
  let n = 100
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url)
    const params = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body) : Object.fromEntries(u.searchParams)
    calls.push({ host: u.host, path: u.pathname, method: init.method ?? 'GET', params, init })
    if (u.host === 'www.roofingnearmestl.com') return new Response(image, { status: 200, headers: { 'content-type': 'image/jpeg' } })
    if (u.host === 'graph.facebook.com') {
      const path = u.pathname.replace('/v27.0', '')
      const custom = onMeta?.(path, params)
      if (custom) return custom
      if (path === '/search') return json({ data: [{ key: '3856', name: params.q, country_code: 'US' }] })
      if (path.endsWith('/adimages')) return json({ images: { bytes: { hash: 'imghash1', url: 'x' } } })
      return json({ id: String(++n * 1000), success: true })
    }
    if (u.host === 'oauth2.googleapis.com' || u.pathname.endsWith('/token')) return json({ access_token: 'made-up-google-access', expires_in: 3600 })
    if (u.host === 'googleads.googleapis.com') {
      if (u.pathname.endsWith('googleAds:searchStream')) return json([{ results: [{ geoTargetConstant: { resourceName: 'geoTargetConstants/21166', name: 'Missouri' } }] }])
      if (u.pathname.endsWith('googleAds:mutate')) {
        return json({ mutateOperationResponses: [{ campaignBudgetResult: { resourceName: 'customers/1234567890/campaignBudgets/9' } }, { campaignResult: { resourceName: 'customers/1234567890/campaigns/77' } }, { adGroupResult: { resourceName: 'customers/1234567890/adGroups/5' } }] })
      }
      if (u.pathname.endsWith('campaigns:mutate')) return json({ results: [{ resourceName: 'customers/1234567890/campaigns/77' }] })
    }
    return new Response('not found', { status: 404 })
  }
  return { calls, fetchImpl }
}

const mk = () => fakeSupabase({ tables: { departments: [], work_queue: [] } })
async function call(client, name, args, ctx = {}) {
  const r = await server.callTool(name, args, { getClient: () => client, env: {}, ...ctx })
  assert.ok(!('__unknownTool' in r), `unknown tool ${name}`)
  return { isError: r.isError === true, text: r.content[0].text, out: JSON.parse(r.content[0].text) }
}
const items = (client) => client.calls.filter((x) => x.table === 'work_queue' && x.op === 'insert')

async function approvedMeta(client, net, env = META_ENV, args = metaArgs()) {
  const d = await call(client, 'ad_draft', args, { env, fetchImpl: net.fetchImpl })
  assert.equal(d.out.saved, true, JSON.stringify(d.out))
  const yes = await call(client, 'queue_decide', { id: d.out.id, decision: 'yes' })
  assert.equal(yes.out.decision, 'yes')
  return d.out.id
}

test('the four tools are listed; drafting stays inside the brain, the rest reach the ad platforms; owner-only in the cockpit', async () => {
  const res = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { getClient: () => null })
  const byName = Object.fromEntries(res.result.tools.map((t) => [t.name, t]))
  assert.equal(byName.ad_draft.annotations.readOnlyHint, false)
  assert.equal(byName.ad_draft.annotations.openWorldHint, false)
  for (const n of ['ad_create_paused', 'ad_go_live', 'ad_pause']) {
    assert.equal(byName[n].annotations.readOnlyHint, false, n)
    assert.equal(byName[n].annotations.openWorldHint, true, n)
  }
  const all = server.toolList()
  const staff = toolsForRole('staff', all).map((t) => t.name)
  const owner = toolsForRole('owner', all).map((t) => t.name)
  for (const n of ['ad_create_paused', 'ad_go_live']) { assert.ok(!staff.includes(n), n); assert.ok(owner.includes(n), n) }
  for (const n of ['ad_draft', 'ad_pause']) assert.ok(staff.includes(n), n)
  const init = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { getClient: () => null })
  assert.match(init.result.instructions, /ad_draft.*queue_decide.*ad_create_paused.*ad_go_live only when Mike says go live/)
})

test('ad_draft saves a decision item with the exact draft and its hash, and calls no ad platform', async () => {
  const c = mk()
  const net = fakeNet()
  const r = await call(c, 'ad_draft', metaArgs(), { env: {}, fetchImpl: net.fetchImpl })
  assert.equal(r.out.saved, true, JSON.stringify(r.out))
  assert.match(r.out.id, /^MCP-\d+$/)
  assert.equal(r.out.total_usd_at_most, 20 * 11)
  assert.match(r.out.question_for_mike, /\(paused\) with \$20\/day until .*go live/)
  assert.match(r.out.where, /30 miles around St\. Louis, MO, Illinois excluded/)
  const [ins] = items(c)
  assert.equal(ins.payload.area, 'ads')
  assert.equal(ins.payload.lane, 'decision')
  assert.equal(ins.payload.status, 'needs_decision')
  assert.match(ins.payload.evidence, /^ad_draft_sha256=[a-f0-9]{64}$/)
  assert.match(ins.payload.detail, /\nAD_DRAFT v1\n\{"v":1,"platform":"meta"/)
  assert.ok(net.calls.every((x) => x.host === 'www.roofingnearmestl.com'), 'only the site image is fetched')
  assert.equal(net.calls[0].init.redirect, 'error')
})

test('ad_draft refuses ads that break the site rules and saves nothing', async () => {
  const net = fakeNet()
  const cases = [
    [metaArgs({ state: 'IL', service: 'roofing' }), /illinois_exterior_only/],
    [googleArgs({ landing_url: 'https://www.roofingnearmestl.com/roof-replacement' }), /may not land on a roofing page/],
    [googleArgs({ headlines: ['Roof And Gutters', 'Seamless Gutters', 'Downspouts Too'] }), /illinois_roofing/],
    [metaArgs({ primary_text: 'New roofs from $9,500. Call 314-202-7663.' }), /dollar_amount/],
    [metaArgs({ primary_text: 'Call us at 314-555-0100.' }), /other_phone_number|wrong_phone/],
    [googleArgs({ headlines: ['Gutter Installation', 'Seamless Gutters', 'Call 314-202-7663'] }), /wrong_phone/],
    [metaArgs({ headline: 'GAF Certified Roofers' }), /never_claim/],
    [metaArgs({ daily_budget_usd: 30 }), /daily_budget_usd: a whole number from 5 to 25/],
    [metaArgs({ end_date: day(90) }), /at most 60 days/],
    [metaArgs({ end_date: day(-1) }), /today or later/],
    [metaArgs({ landing_url: 'https://example.com/x' }), /landing_url/],
    [metaArgs({ image_url: 'https://cdn.example.com/stock.jpg' }), /image_url/],
  ]
  for (const [args, re] of cases) {
    const c = mk()
    const r = await call(c, 'ad_draft', args, { env: {}, fetchImpl: net.fetchImpl })
    assert.equal(r.out.saved, false, JSON.stringify(args))
    assert.match(r.out.problems.join(' | '), re, JSON.stringify(args))
    assert.equal(items(c).length, 0)
  }
})

test('the daily cap follows ADS_MAX_DAILY_BUDGET but never goes above $200', async () => {
  const net = fakeNet()
  const ok = await call(mk(), 'ad_draft', metaArgs({ daily_budget_usd: 50 }), { env: { ADS_MAX_DAILY_BUDGET: '60' }, fetchImpl: net.fetchImpl })
  assert.equal(ok.out.saved, true)
  const over = await call(mk(), 'ad_draft', metaArgs({ daily_budget_usd: 300 }), { env: { ADS_MAX_DAILY_BUDGET: '5000' }, fetchImpl: net.fetchImpl })
  assert.match(over.out.problems.join(' '), /from 5 to 200/)
})

test('ad_create_paused needs Mike\'s yes, then ADS_AUTOMATION=on and the keys', async () => {
  const c = mk()
  const net = fakeNet()
  const d = await call(c, 'ad_draft', metaArgs(), { env: META_ENV, fetchImpl: net.fetchImpl })
  const before = net.calls.length
  const no = await call(c, 'ad_create_paused', { id: d.out.id }, { env: META_ENV, fetchImpl: net.fetchImpl })
  assert.equal(no.isError, true)
  assert.match(no.text, /not_approved/)
  await call(c, 'queue_decide', { id: d.out.id, decision: 'yes' })
  const off = await call(c, 'ad_create_paused', { id: d.out.id }, { env: { ...META_ENV, ADS_AUTOMATION: 'off' }, fetchImpl: net.fetchImpl })
  assert.match(off.out.message, /ADS_AUTOMATION/)
  const nokeys = await call(c, 'ad_create_paused', { id: d.out.id }, { env: { ADS_AUTOMATION: 'on' }, fetchImpl: net.fetchImpl })
  assert.match(nokeys.out.message, /Missing: META_SYSTEM_USER_TOKEN, META_AD_ACCOUNT_ID, META_PAGE_ID/)
  assert.equal(net.calls.length, before, 'nothing was called')
})

test('Meta: creates image, campaign, ad set, creative and ad, all paused, exactly as approved, and only once', async () => {
  const c = mk()
  const net = fakeNet()
  const id = await approvedMeta(c, net)
  net.calls.length = 0
  const r = await call(c, 'ad_create_paused', { id }, { env: META_ENV, fetchImpl: net.fetchImpl })
  assert.equal(r.out.created, true, JSON.stringify(r.out))
  assert.equal(r.out.status, 'PAUSED')
  const meta = net.calls.filter((x) => x.host === 'graph.facebook.com')
  assert.deepEqual(meta.map((x) => x.path.replace(/\d+/g, 'N')), ['/vN.N/search', '/vN.N/act_N/adimages', '/vN.N/act_N/campaigns', '/vN.N/act_N/adsets', '/vN.N/act_N/adcreatives', '/vN.N/act_N/ads'])
  assert.equal(meta[0].params.q, 'Illinois')
  for (const m of meta) assert.equal(m.init.headers.authorization, `Bearer ${TOKEN}`)
  const [, img, camp, adset, creative, ad] = meta
  assert.equal(img.params.bytes, Buffer.from(IMG).toString('base64'))
  assert.equal(camp.params.status, 'PAUSED')
  assert.equal(camp.params.special_ad_categories, '[]')
  assert.equal(adset.params.status, 'PAUSED')
  assert.equal(adset.params.daily_budget, '2000')
  assert.match(adset.params.end_time, new RegExp(`^${day(10)}T23:59`))
  const t = JSON.parse(adset.params.targeting)
  assert.deepEqual(t.excluded_geo_locations, { regions: [{ key: '3856' }] })
  assert.equal(t.geo_locations.custom_locations[0].radius, 30)
  const spec = JSON.parse(creative.params.object_story_spec)
  assert.equal(spec.page_id, '7654321')
  assert.equal(spec.link_data.image_hash, 'imghash1')
  assert.equal(spec.link_data.message, metaArgs().primary_text)
  assert.equal(spec.link_data.link, 'https://www.roofingnearmestl.com/roof-repair')
  assert.equal(ad.params.status, 'PAUSED')
  // recorded on the queue item; a second call creates nothing
  const upd = c.calls.filter((x) => x.table === 'work_queue' && x.op === 'update').at(-1)
  assert.equal(upd.payload.runtime_status, 'in_progress')
  assert.match(upd.payload.note, /AD_CREATED \{"platform":"meta","state":"paused"/)
  net.calls.length = 0
  const again = await call(c, 'ad_create_paused', { id }, { env: META_ENV, fetchImpl: net.fetchImpl })
  assert.equal(again.out.created, false)
  assert.equal(again.out.already, 'paused')
  assert.equal(net.calls.length, 0)
  assert.ok(!JSON.stringify(r.out).includes(TOKEN))
})

test('a changed image or an edited draft is refused before anything is created', async () => {
  const c = mk()
  const id = await approvedMeta(c, fakeNet())
  const swapped = fakeNet({ image: new Uint8Array([0xff, 0xd8, 9, 9, 9]) })
  const r = await call(c, 'ad_create_paused', { id }, { env: META_ENV, fetchImpl: swapped.fetchImpl })
  assert.match(r.out.problems[0], /image_changed/)
  assert.equal(swapped.calls.filter((x) => x.host === 'graph.facebook.com').length, 0)

  const c2 = mk()
  const id2 = await approvedMeta(c2, fakeNet())
  const stored = c2.calls.find((x) => x.table === 'work_queue' && x.op === 'insert').payload
  // someone raises the budget in the database after Mike's yes
  const rows = (await c2.from('work_queue').select('*').eq('id', id2)).data
  await c2.from('work_queue').update({ detail: rows[0].detail.replace('"daily_budget_usd":20', '"daily_budget_usd":25') }).eq('id', id2)
  assert.ok(stored.detail.includes('"daily_budget_usd":20'))
  const net = fakeNet()
  const t = await call(c2, 'ad_create_paused', { id: id2 }, { env: META_ENV, fetchImpl: net.fetchImpl })
  assert.equal(t.isError, true)
  assert.match(t.text, /not_an_ad_draft/)
  assert.equal(net.calls.length, 0)
})

test('Meta failing half way records what was made, says so, and never retries into a duplicate', async () => {
  const c = mk()
  const id = await approvedMeta(c, fakeNet())
  const net = fakeNet({ onMeta: (path) => (path.endsWith('/adcreatives') ? json({ error: { message: `token ${TOKEN} bad`, code: 100, error_subcode: 33 } }, 400) : null) })
  const r = await call(c, 'ad_create_paused', { id }, { env: META_ENV, fetchImpl: net.fetchImpl })
  assert.equal(r.out.created, false)
  assert.match(r.out.error, /Meta refused POST \/act_<id>\/adcreatives \(HTTP 400, code 100\/33\)/)
  assert.ok(r.out.left_behind.campaign_id && r.out.left_behind.adset_id)
  assert.ok(!r.text.includes(TOKEN), 'Meta\'s body text is never passed on')
  const upd = c.calls.filter((x) => x.table === 'work_queue' && x.op === 'update').at(-1)
  assert.equal(upd.payload.runtime_status, 'blocked')
  const again = await call(c, 'ad_create_paused', { id }, { env: META_ENV, fetchImpl: fakeNet().fetchImpl })
  assert.equal(again.out.already, 'partial')
})

test('ad_go_live turns on ad, ad set and campaign; ad_pause pauses the campaign', async () => {
  const c = mk()
  const id = await approvedMeta(c, fakeNet())
  const early = await call(c, 'ad_go_live', { id }, { env: META_ENV, fetchImpl: fakeNet().fetchImpl })
  assert.equal(early.out.live, false)
  await call(c, 'ad_create_paused', { id }, { env: META_ENV, fetchImpl: fakeNet().fetchImpl })
  const off = await call(c, 'ad_go_live', { id }, { env: { ...META_ENV, ADS_AUTOMATION: '' }, fetchImpl: fakeNet().fetchImpl })
  assert.equal(off.out.live, false)
  const net = fakeNet()
  const live = await call(c, 'ad_go_live', { id }, { env: META_ENV, fetchImpl: net.fetchImpl })
  assert.equal(live.out.live, true, JSON.stringify(live.out))
  assert.equal(live.out.spends_up_to_usd_per_day, 20)
  assert.deepEqual(net.calls.map((x) => x.params.status), ['ACTIVE', 'ACTIVE', 'ACTIVE'])
  assert.equal(c.calls.filter((x) => x.table === 'work_queue' && x.op === 'update').at(-1).payload.runtime_status, 'shipped')
  const pnet = fakeNet()
  const p = await call(c, 'ad_pause', { id }, { env: { META_SYSTEM_USER_TOKEN: TOKEN, META_AD_ACCOUNT_ID: '1234567', META_PAGE_ID: '7654321' }, fetchImpl: pnet.fetchImpl })
  assert.equal(p.out.paused, true, 'pausing works even with ADS_AUTOMATION off')
  assert.equal(pnet.calls.length, 1)
  assert.equal(pnet.calls[0].params.status, 'PAUSED')
})

test('Google: one atomic paused Search campaign with the approved budget, area, ad and keywords', async () => {
  const c = mk()
  const d = await call(c, 'ad_draft', googleArgs(), { env: G_ENV, fetchImpl: fakeNet().fetchImpl })
  assert.equal(d.out.saved, true, JSON.stringify(d.out))
  assert.match(d.out.where, /20 miles around Waterloo, IL, Missouri excluded/)
  await call(c, 'queue_decide', { id: d.out.id, decision: 'yes' })
  const net = fakeNet()
  const r = await call(c, 'ad_create_paused', { id: d.out.id }, { env: G_ENV, fetchImpl: net.fetchImpl })
  assert.equal(r.out.created, true, JSON.stringify(r.out))
  assert.equal(r.out.ids.campaign, 'customers/1234567890/campaigns/77')
  const q = net.calls.find((x) => x.path.endsWith('googleAds:searchStream'))
  assert.match(q.params.query, /geo_target_constant.name = 'Missouri'/)
  const m = net.calls.find((x) => x.path.endsWith('googleAds:mutate'))
  assert.equal(m.params.partialFailure, false)
  const ops = m.params.mutateOperations
  const camp = ops.find((o) => o.campaignOperation).campaignOperation.create
  assert.equal(camp.status, 'PAUSED')
  assert.equal(camp.advertisingChannelType, 'SEARCH')
  assert.equal(camp.endDateTime, `${day(20)} 23:59:59`)
  assert.equal(ops.find((o) => o.campaignBudgetOperation).campaignBudgetOperation.create.amountMicros, '15000000')
  const crit = ops.filter((o) => o.campaignCriterionOperation).map((o) => o.campaignCriterionOperation.create)
  assert.equal(crit[0].proximity.radius, 20)
  assert.deepEqual({ negative: crit[1].negative, location: crit[1].location }, { negative: true, location: { geoTargetConstant: 'geoTargetConstants/21166' } })
  const rsa = ops.find((o) => o.adGroupAdOperation).adGroupAdOperation.create.ad
  assert.deepEqual(rsa.finalUrls, ['https://www.roofingnearmestl.com/gutters'])
  assert.equal(rsa.responsiveSearchAd.headlines.length, 3)
  assert.deepEqual(ops.filter((o) => o.adGroupCriterionOperation).map((o) => o.adGroupCriterionOperation.create.keyword), [{ text: 'gutter installation', matchType: 'PHRASE' }, { text: 'seamless gutters', matchType: 'PHRASE' }])
  const gnet = fakeNet()
  const live = await call(c, 'ad_go_live', { id: d.out.id }, { env: G_ENV, fetchImpl: gnet.fetchImpl })
  assert.equal(live.out.live, true)
  const upd = gnet.calls.find((x) => x.path.endsWith('campaigns:mutate'))
  assert.deepEqual(upd.params.operations, [{ update: { resourceName: 'customers/1234567890/campaigns/77', status: 'ENABLED' }, updateMask: 'status' }])
})

