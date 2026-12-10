// Market connectors, weekly market sync and scripts/ads/meta-apply.mjs. Every network call is a mock; nothing real is called.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadTs } from './helpers/load-ts.mjs'

const cache = new Map()
const C = (f) => loadTs(`src/lib/connectors/${f}.ts`, { cache })
const types = C('types')
const meta = C('meta-ads')
const falcon = C('local-falcon')
const ahrefs = C('ahrefs')
const bw = C('builtwith')
const apify = C('apify')
const fc = C('firecrawl')
const pleper = C('pleper')
const px = C('perplexity')
const ranked = C('ranked')
const sync = loadTs('src/lib/competitor/market-sync.ts', { cache })
const lint = loadTs('src/lib/content-lint.ts', { cache })
const business = loadTs('src/lib/business.ts', { cache })

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const recorder = (handler) => {
  const calls = []
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), init })
    return handler(String(url), init)
  }
  f.calls = calls
  return f
}
const NOW = () => new Date('2026-12-01T12:00:00Z')

// ---- not configured: never throws, never calls the network ----
test('every connector is skipped without keys and makes no request', async () => {
  const f = recorder(() => json({}))
  for (const c of [meta.metaAdsConnector, falcon.localFalconConnector, ahrefs.ahrefsConnector, bw.builtwithConnector, apify.apifyConnector, fc.firecrawlConnector, pleper.pleperConnector, px.perplexityConnector, ranked.rankedConnector]) {
    assert.equal(c.configured({}), false, c.name)
    const r = await types.runConnector(c, { env: {}, fetchImpl: f })
    assert.deepEqual({ ok: r.ok, skipped: r.skipped }, { ok: true, skipped: 'not_configured' }, c.name)
  }
  assert.equal(f.calls.length, 0)
})

test('a throwing network call becomes a fixed error string', async () => {
  const f = async () => { throw new Error('secret-token-123 leaked') }
  const r = await types.runConnector(meta.metaAdsConnector, { env: { META_SYSTEM_USER_TOKEN: 'secret-token-123', META_AD_ACCOUNT_ID: '12345678' }, fetchImpl: f })
  assert.deepEqual(r, { ok: false, error: 'meta_ads failed' })
})

// ---- Meta ads insights ----
test('meta ads: header auth, region breakdown, lead de-duplication, no token in URL', async () => {
  const f = recorder(() => json({ data: [{ date_start: '2026-11-28', region: 'Illinois', spend: '12.50', impressions: '1000', clicks: '20', actions: [{ action_type: 'lead', value: '2' }, { action_type: 'onsite_conversion.lead_grouped', value: '2' }] }, { date_start: 'bad', spend: '1' }] }))
  const r = await meta.metaAdsConnector.run({ env: { META_SYSTEM_USER_TOKEN: 'tok', META_AD_ACCOUNT_ID: 'act_12345678' }, fetchImpl: f, now: NOW })
  assert.equal(r.ok, true)
  const call = f.calls[0]
  assert.ok(call.url.startsWith('https://graph.facebook.com/v27.0/act_12345678/insights?'))
  assert.ok(!call.url.includes('tok'))
  assert.equal(call.init.headers.authorization, 'Bearer tok')
  assert.ok(call.url.includes('breakdowns=region'))
  const m = Object.fromEntries(r.metrics.map((x) => [x.metric, x]))
  assert.equal(m.spend_usd.value, 12.5)
  assert.equal(m.spend_usd.dimension, 'Illinois')
  assert.equal(m.leads.value, 2) // same lead under two action types counts once
  assert.equal(r.metrics.length, 4) // the row with a bad date is dropped
})

test('meta ads: does not follow a pagination link to another host; HTTP error hides the body', async () => {
  const f = recorder(() => json({ data: [], paging: { next: 'https://evil.example/steal' } }))
  await meta.metaAdsConnector.run({ env: { META_SYSTEM_USER_TOKEN: 'tok', META_AD_ACCOUNT_ID: '12345678' }, fetchImpl: f, now: NOW })
  assert.equal(f.calls.length, 1)
  const bad = await meta.metaAdsConnector.run({ env: { META_SYSTEM_USER_TOKEN: 'tok', META_AD_ACCOUNT_ID: '12345678' }, fetchImpl: async () => json({ error: { message: 'Invalid OAuth access token tok' } }, 400), now: NOW })
  assert.deepEqual(bad, { ok: false, error: 'meta_ads request failed (400)' })
  const badAcct = await meta.metaAdsConnector.run({ env: { META_SYSTEM_USER_TOKEN: 'tok', META_AD_ACCOUNT_ID: '../x' }, fetchImpl: f, now: NOW })
  assert.equal(badAcct.ok, false)
})

// ---- Local Falcon ----
test('local falcon: lists reports, reads arp/atrp/solv, fetches grid detail, converts US dates', async () => {
  const f = recorder((url) => {
    if (url.endsWith('/v1/reports/')) return json({ data: { reports: [{ report_key: 'abc', keyword: 'roofing company near me', date: '11/28/2026', grid_size: 7, arp: 3.7, atrp: 3.1, solv: 7.41 }] } })
    return json({ data: { data_points: [{ lat: 1, lng: 2, rank: 4 }] } })
  })
  const r = await falcon.localFalconConnector.run({ env: { LOCAL_FALCON_API_KEY: 'k' }, fetchImpl: f, now: NOW })
  assert.equal(r.ok, true)
  assert.equal(f.calls[0].init.method, 'POST')
  assert.equal(f.calls[0].init.headers.authorization, 'Bearer k')
  assert.ok(f.calls[1].url.endsWith('/v1/reports/abc/'))
  const solv = r.metrics.find((x) => x.metric === 'solv')
  assert.deepEqual({ d: solv.metric_date, v: solv.value, dim: solv.dimension }, { d: '2026-11-28', v: 7.41, dim: 'roofing company near me (7x7)' })
  assert.deepEqual(r.files.map((x) => x.filename), ['local-falcon-reports.json', 'local-falcon-grids.json'])
  assert.equal(falcon.toIsoDate('2026-11-28T00:00:00Z'), '2026-11-28')
  assert.equal(falcon.toIsoDate('nope'), null)
})

const falconRows = async (reports) => {
  const f = async (url) => (url.endsWith('/v1/reports/') ? json({ data: { reports } }) : json({ data: {} }))
  const r = await falcon.localFalconConnector.run({ env: { LOCAL_FALCON_API_KEY: 'k' }, fetchImpl: f, now: NOW })
  return r.metrics.map((m) => [m.dimension, m.metric, m.value])
}
// Field names and string values as in Local Falcon's own API example; the place is made up.
const SCAN = { report_key: 'a', keyword: 'roof repair', date: '12/6/2026 11:03 AM', timestamp: '1796000000', platform: 'google', lat: '38.1234567', lng: '-90.7654321', grid_size: '9', radius: '5.0', measurement: 'mi', arp: '3.98', atrp: '11.96', solv: '35.80' }

test('local falcon: saves the map center and radius of each scan next to its results', async () => {
  assert.deepEqual(await falconRows([SCAN]), [
    ['roof repair (9x9)', 'arp', 3.98], ['roof repair (9x9)', 'atrp', 11.96], ['roof repair (9x9)', 'solv', 35.8],
    ['roof repair (9x9)', 'center_lat', 38.1235], ['roof repair (9x9)', 'center_lng', -90.7654], ['roof repair (9x9)', 'radius_mi', 5],
  ])
})

test('local falcon: km is converted, and a setting that is missing or unreadable is left out, never guessed', async () => {
  const settings = async (over) => (await falconRows([{ ...SCAN, ...over }])).filter(([, m]) => !['arp', 'atrp', 'solv'].includes(m)).map(([, m, v]) => [m, v])
  const center = [['center_lat', 38.1235], ['center_lng', -90.7654]]
  assert.deepEqual(await settings({ radius: '8', measurement: 'km' }), [...center, ['radius_mi', 4.97]])
  assert.deepEqual(await settings({ measurement: undefined }), center)
  assert.deepEqual(await settings({ radius: '0' }), center)
  assert.deepEqual(await settings({ lng: '' }), [['radius_mi', 5]])
  assert.deepEqual(await settings({ lat: '138' }), [['radius_mi', 5]])
})

test('local falcon: a scan of another platform gets its own label, and two scans in a day keep the newest one whole', async () => {
  const apple = await falconRows([SCAN, { ...SCAN, report_key: 'b', platform: 'apple', arp: '21.00' }])
  assert.deepEqual(apple.filter(([, m]) => m === 'arp'), [['roof repair (9x9)', 'arp', 3.98], ['roof repair (9x9, apple)', 'arp', 21]])
  // newest first in the list, and the newer one has no readable radius: the older scan's radius must not fill the gap
  const rerun = await falconRows([{ ...SCAN, report_key: 'new', timestamp: '1796009999', arp: '4.10', radius: '' }, SCAN])
  assert.equal(rerun.find(([, m]) => m === 'arp')[2], 4.1)
  assert.equal(rerun.filter(([, m]) => m === 'arp').length, 1)
  assert.ok(!rerun.some(([, m]) => m === 'radius_mi'))
})

// ---- Ahrefs ----
test('ahrefs: one free batch call for every domain; DR rows per domain, attribution saved, no paid endpoint', async () => {
  const ok = recorder((url, init) => {
    const targets = JSON.parse(init.body).targets
    return json({ domain_rating: { license: 'https://ahrefs.com/legal/domain-rating-license', targets: [
      ...targets.map((t, i) => ({ target: t, domain_rating: [21, 0][i] ?? 5 })),
      { target: 'not-asked.example.org', domain_rating: 90 }, // not one of ours: ignored
      { target: 'example.com', domain_rating: 50 }, // repeat: first answer wins
    ] } })
  })
  const r = await ahrefs.ahrefsConnector.run({ env: { AHREFS_API_KEY: ' k ' }, fetchImpl: ok, params: { domains: ['https://www.example.com/x', 'localhost', 'rival.example.net', 'example.com'] }, now: NOW })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(ok.calls.length, 1)
  const call = ok.calls[0]
  assert.equal(call.url, 'https://api.ahrefs.com/v3/public/domain-rating-free')
  assert.equal(call.init.method, 'POST')
  assert.equal(call.init.headers.authorization, 'Bearer k')
  assert.deepEqual(JSON.parse(call.init.body), { targets: ['example.com', 'rival.example.net'] }) // cleaned, de-duplicated, localhost dropped
  assert.ok(!ok.calls.some((c) => c.url.includes('site-explorer')), 'paid endpoints are never called')
  assert.deepEqual(r.metrics.map((m) => [m.source, m.metric, m.dimension, m.value]), [['ahrefs', 'domain_rating', 'example.com', 21], ['ahrefs', 'domain_rating', 'rival.example.net', 0]])
  assert.equal(r.files.length, 1)
  const file = JSON.parse(r.files[0].content)
  assert.equal(file.attribution.text, 'Domain Rating by Ahrefs')
  assert.equal(file.attribution.url, 'https://ahrefs.com/')
  assert.deepEqual(file.ratings, [{ domain: 'example.com', domain_rating: 21 }, { domain: 'rival.example.net', domain_rating: 0 }])
})

test('ahrefs: a refused key or an empty answer is a fixed error without the body; no domains means no call', async () => {
  for (const status of [401, 403]) {
    const r = await ahrefs.ahrefsConnector.run({ env: { AHREFS_API_KEY: 'k' }, fetchImpl: async () => json(['Error', 'Unauthorized secret detail'], status), params: { domains: ['example.com'] }, now: NOW })
    assert.equal(r.ok, false)
    assert.equal(r.error, `ahrefs (key not accepted) request failed (${status})`)
  }
  const down = await ahrefs.ahrefsConnector.run({ env: { AHREFS_API_KEY: 'k' }, fetchImpl: async () => json({ error: 'boom detail' }, 500), params: { domains: ['example.com'] }, now: NOW })
  assert.equal(down.error, 'ahrefs request failed (500)')
  const empty = await ahrefs.ahrefsConnector.run({ env: { AHREFS_API_KEY: 'k' }, fetchImpl: async () => json({ domain_rating: { targets: [{ target: 'example.com', domain_rating: 'n/a' }] } }), params: { domains: ['example.com'] }, now: NOW })
  assert.equal(empty.ok, false)
  assert.equal(empty.error, 'ahrefs: no domain rating in the answer')
  const f = recorder(() => json({}))
  const none = await ahrefs.ahrefsConnector.run({ env: { AHREFS_API_KEY: 'k' }, fetchImpl: f, params: { domains: ['localhost'] }, now: NOW })
  assert.deepEqual([none.ok, none.metrics.length, f.calls.length], [true, 0, 0])
})

// ---- BuiltWith ----
test('builtwith: parses technologies and never returns the URL (it carries the key)', async () => {
  const body = { Results: [{ Result: { Paths: [{ Technologies: [{ Name: 'WordPress', Tag: 'cms' }, { Name: 'Google Analytics', Tag: 'analytics' }] }, { Technologies: [{ Name: 'WordPress', Tag: 'cms' }] }] } }] }
  const f = recorder(() => json(body))
  const r = await bw.builtwithConnector.run({ env: { BUILTWITH_API_KEY: 'bwkey' }, fetchImpl: f, params: { domains: ['example.com'] }, now: NOW })
  assert.ok(f.calls[0].url.startsWith('https://api.builtwith.com/v26/api.json?'))
  assert.equal(r.metrics[0].value, 2)
  assert.ok(!JSON.stringify(r).includes('bwkey'))
  const bad = await bw.builtwithConnector.run({ env: { BUILTWITH_API_KEY: 'bwkey' }, fetchImpl: async () => json({}, 401), params: { domains: ['example.com'] }, now: NOW })
  assert.ok(!JSON.stringify(bad).includes('bwkey'))
})

// ---- Apify ----
test('apify: sync dataset call with bearer token, summarises ratings', async () => {
  const f = recorder(() => json([{ title: 'A', totalScore: 4.5 }, { title: 'B', totalScore: 5 }], 201))
  const r = await apify.apifyConnector.run({ env: { APIFY_TOKEN: 'tk' }, fetchImpl: f, now: NOW })
  assert.ok(f.calls[0].url.startsWith('https://api.apify.com/v2/actors/compass~google-maps-extractor/run-sync-get-dataset-items?'))
  assert.equal(f.calls[0].init.headers.authorization, 'Bearer tk')
  assert.deepEqual(r.metrics.map((m) => [m.metric, m.value]), [['places_found', 2], ['avg_rating', 4.75]])
  assert.equal((await apify.apifyConnector.run({ env: { APIFY_TOKEN: 'tk' }, fetchImpl: f, params: { actor: '../../evil' } })).ok, false)
  assert.equal((await apify.apifyConnector.run({ env: { APIFY_TOKEN: 'tk' }, fetchImpl: async () => json({}, 408) })).ok, false)
})

// ---- Firecrawl + robots ----
test('firecrawl: checks robots.txt first and skips disallowed pages', async () => {
  const f = recorder((url) => {
    if (url.endsWith('/robots.txt')) return new Response(url.includes('blocked') ? 'User-agent: *\nDisallow: /' : '', { status: url.includes('blocked') ? 200 : 404 })
    return json({ success: true, data: { markdown: '# Hi', html: '<h1>Hi</h1>', metadata: { title: 'T', statusCode: 200 } } })
  })
  const env = { FIRECRAWL_API_KEY: 'fk' }
  const ok = await fc.scrapePage(env, 'https://open.example.com/', f)
  assert.equal(ok.title, 'T')
  const scrape = f.calls.find((c) => c.url === 'https://api.firecrawl.dev/v2/scrape')
  assert.equal(scrape.init.headers.authorization, 'Bearer fk')
  // basic proxy only: Firecrawl's default ("auto") would retry a blocked page through anti-bot proxies
  assert.equal(JSON.parse(scrape.init.body).proxy, 'basic')
  const n = f.calls.length
  assert.equal(await fc.scrapePage(env, 'https://blocked.example.com/', f), null)
  assert.equal(f.calls.length, n + 1) // only the robots.txt fetch, no scrape
  assert.equal(await fc.scrapePage(env, 'http://127.0.0.1/', f), null)
  assert.equal(await fc.scrapePage(env, 'file:///etc/passwd', f), null)
})

test('firecrawl: a page that answers 403 or shows a bot check is skipped as blocked', async () => {
  const env = { FIRECRAWL_API_KEY: 'fk' }
  const answer = (data) => recorder((url) => (url.endsWith('/robots.txt') ? new Response('', { status: 404 }) : json({ success: true, data })))
  assert.equal(await fc.scrapePage(env, 'https://walled.example.com/', answer({ markdown: 'Forbidden', html: '<p>Forbidden</p>', metadata: { title: 'x', statusCode: 403 } })), null)
  assert.equal(await fc.scrapePage(env, 'https://walled.example.com/', answer({ markdown: 'Just a moment... Checking your browser', html: '<p>Just a moment</p>', metadata: { title: 'Just a moment...', statusCode: 200 } })), null)
  assert.equal(await fc.scrapePage(env, 'https://walled.example.com/', answer({ markdown: 'Verify you are human', html: '<p>x</p>', metadata: { statusCode: 200 } })), null)
  assert.ok(await fc.scrapePage(env, 'https://open.example.com/', answer({ markdown: '# Roofing in town\nReal page text', html: '<h1>Roofing</h1>', metadata: { title: 'Roofing', statusCode: 200 } })))
  assert.equal(fc.looksBlocked(429, '', 'ok'), true)
})

// ---- PlePer ----
test('pleper: needs a key AND a pleper.com https base url; nothing is guessed', async () => {
  assert.equal(pleper.pleperConnector.configured({ PLEPER_API_KEY: 'k' }), false)
  assert.equal(pleper.pleperConnector.configured({ PLEPER_API_KEY: 'k', PLEPER_API_BASE: 'https://evil.example/api' }), false)
  assert.equal(pleper.pleperConnector.configured({ PLEPER_API_KEY: 'k', PLEPER_API_BASE: 'http://pleper.com/api' }), false)
  const env = { PLEPER_API_KEY: 'k', PLEPER_API_BASE: 'https://pleper.com/api/scrape' }
  assert.equal(pleper.pleperConnector.configured(env), true)
  const f = recorder(() => json({ services: ['Roof repair'], categories: ['Roofing contractor'] }))
  const r = await pleper.pleperConnector.run({ env, fetchImpl: f, params: { cids: ['1234567890', 'not-a-cid'] }, now: NOW })
  assert.equal(f.calls.length, 1)
  assert.equal(r.metrics[1].value, 2)
})

// ---- Perplexity ----
test('perplexity: uses the Agent API (not the retired Sonar endpoint) and keeps citations', async () => {
  const f = recorder(() => json({ output: [{ type: 'search_results', results: [{ url: 'https://a.example/1', title: 'One' }] }, { type: 'message', content: [{ type: 'output_text', text: 'Answer.', annotations: [{ type: 'url_citation', url: 'https://b.example/2', title: 'Two' }] }] }] }))
  const r = await px.perplexityConnector.run({ env: { PERPLEXITY_API_KEY: 'pk' }, fetchImpl: f, params: { questions: ['q1'] }, now: NOW })
  assert.equal(f.calls[0].url, 'https://api.perplexity.ai/v1/agent')
  const body = JSON.parse(f.calls[0].init.body)
  assert.equal(body.tools[0].type, 'web_search')
  const saved = JSON.parse(r.files[0].content)
  assert.equal(saved[0].text, 'Answer.')
  assert.deepEqual(saved[0].sources.map((s) => s.url).sort(), ['https://a.example/1', 'https://b.example/2'])
})

// ---- weekly market sync ----
function deps() {
  const saved = { files: [], metrics: [], memory: [], archived: 0 }
  return {
    saved,
    deps: {
      saveFile: async (f) => { saved.files.push(f) },
      upsertMetrics: async (rows) => { saved.metrics.push(...rows); return { upserted: rows.length, dropped: 0 } },
      saveMemory: async (m) => { saved.memory.push(m) },
      archiveOldNotes: async () => { saved.archived++; return 0 },
    },
  }
}

test('market sync with no keys: everything skipped, nothing saved, no network', async () => {
  const { saved, deps: d } = deps()
  const f = recorder(() => json({}))
  const r = await sync.runMarketSync({ env: {}, fetchImpl: f, deps: d, now: NOW })
  assert.equal(r.ok, true)
  assert.ok(Object.values(r.connectors).every((s) => s === 'skipped'))
  assert.equal(f.calls.length, 0)
  assert.equal(saved.files.length + saved.metrics.length + saved.memory.length, 0)
})

test('market sync with keys: raw files to marketing departments, aggregate-only memory note', async () => {
  const { saved, deps: d } = deps()
  const page = '<html><head><title>Rival Roofing</title></head><body><h1>Free Roof Inspection</h1><form><input name="n"><input type="tel" name="p"><input type="email"></form><h2>Reviews</h2></body></html>'
  const f = recorder((url) => {
    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 })
    if (url.includes('firecrawl')) return json({ data: { html: page, markdown: 'x', metadata: { title: 'Rival Roofing' } } })
    if (url.includes('localfalcon') && url.endsWith('/v1/reports/')) return json({ data: { reports: [{ report_key: 'r1', keyword: 'roof repair', date: '11/28/2026', arp: 2, atrp: 2, solv: 5 }] } })
    if (url.includes('localfalcon')) return json({ data: { data_points: [{ lat: 1, lng: 1, rank: 2 }] } })
    if (url.includes('apify')) return json([{ title: 'Rival Roofing LLC', services: ['Roof repair'] }], 201)
    return json({})
  })
  const env = { LOCAL_FALCON_API_KEY: 'a', FIRECRAWL_API_KEY: 'b', APIFY_TOKEN: 'c', MARKET_COMPETITOR_DOMAINS: 'rival.example.com, localhost, roofingnearmestl.com' }
  const r = await sync.runMarketSync({ env, fetchImpl: f, deps: d, now: NOW })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.connectors.local_falcon, 'ok')
  assert.equal(r.connectors.firecrawl, 'ok')
  assert.equal(r.connectors.meta_ads, 'skipped')
  assert.equal(r.counts.pages, 2) // own domain + one valid competitor; localhost and the duplicate own domain dropped
  const depts = new Set(saved.files.map((x) => x.department))
  for (const dpt of ['marketing-scrapes', 'marketing-data', 'marketing-insights']) assert.ok(depts.has(dpt), dpt)
  assert.ok(saved.files.some((x) => x.filename === 'competitor-breakdown.json'))
  assert.equal(saved.memory.length, 1)
  assert.equal(saved.memory[0].created_by, 'sync')
  assert.ok(saved.memory[0].tags.includes('market-sync'))
  assert.ok(!/Rival|rival\.example|https?:\/\//.test(saved.memory[0].body), 'memory note holds aggregates only')
  assert.equal(saved.archived, 1)
  assert.ok(saved.metrics.some((m) => m.source === 'local_falcon' && m.metric === 'solv'))
})

test('market sync: a failing connector and a failing save are reported with fixed strings, run continues', async () => {
  const { saved, deps: d } = deps()
  d.saveFile = async () => { throw new Error('storage exploded with secret') }
  const f = recorder(() => json({}, 500))
  const r = await sync.runMarketSync({ env: { AHREFS_API_KEY: 'k', PERPLEXITY_API_KEY: 'p' }, fetchImpl: f, deps: d, now: NOW })
  assert.equal(r.ok, false)
  assert.equal(r.connectors.perplexity, 'error')
  assert.ok(!JSON.stringify(r).includes('secret'))
  assert.equal(saved.files.length, 0)
})

test('market sync: only= limits which connectors run', async () => {
  const { deps: d } = deps()
  const f = recorder(() => json({ data: { reports: [] } }))
  const r = await sync.runMarketSync({ env: { LOCAL_FALCON_API_KEY: 'a', PERPLEXITY_API_KEY: 'b' }, fetchImpl: f, deps: d, now: NOW, only: ['local_falcon'] })
  assert.deepEqual(Object.keys(r.connectors), ['local_falcon'])
})

test('market sync: up to 15 competitor domains reach Ahrefs and BuiltWith; duplicates removed, extras counted', async () => {
  const { deps: d } = deps()
  const f = recorder(() => json({}))
  const rivals = Array.from({ length: 17 }, (_, i) => `rival${i + 1}.example.com`)
  const env = { AHREFS_API_KEY: 'k', BUILTWITH_API_KEY: 'b', MARKET_COMPETITOR_DOMAINS: [...rivals, 'rival1.example.com', 'roofingnearmestl.com'].join(',') }
  const r = await sync.runMarketSync({ env, fetchImpl: f, deps: d, now: NOW, only: ['ahrefs', 'builtwith'] })
  assert.equal(sync.MAX_COMPETITOR_DOMAINS, 15)
  assert.equal(r.counts.competitors, 15)
  assert.equal(r.counts.competitors_dropped, 2)
  const ahrefsCalls = f.calls.filter((c) => c.url.includes('ahrefs'))
  assert.equal(ahrefsCalls.length, 1) // one free batch call
  const ahrefsTargets = new Set(JSON.parse(ahrefsCalls[0].init.body).targets)
  assert.equal(ahrefsTargets.size, 16) // own site + 15 competitors, none cut by the connector itself
  assert.ok(ahrefsTargets.has('roofingnearmestl.com') && ahrefsTargets.has('rival15.example.com') && !ahrefsTargets.has('rival16.example.com'))
  assert.equal(f.calls.filter((c) => c.url.includes('builtwith')).length, 16)
})

test('market sync: Firecrawl scrapes at most 4 pages at a time and keeps domain order', async () => {
  const { saved, deps: d } = deps()
  let inFlight = 0
  let peak = 0
  const rivals = Array.from({ length: 9 }, (_, i) => `rival${i + 1}.example.com`)
  const f = recorder(async (url, init) => {
    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 })
    if (url.includes('firecrawl')) {
      const target = JSON.parse(init.body).url
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((done) => setTimeout(done, target.includes('rival1.') ? 30 : 5)) // the first rival answers last
      inFlight--
      return json({ data: { html: `<html><head><title>${target}</title></head><body><h1>Roofing</h1></body></html>`, markdown: 'x', metadata: { title: target } } })
    }
    return json({})
  })
  const env = { FIRECRAWL_API_KEY: 'b', MARKET_COMPETITOR_DOMAINS: rivals.join(',') }
  const r = await sync.runMarketSync({ env, fetchImpl: f, deps: d, now: NOW, only: ['firecrawl'] })
  assert.equal(r.counts.pages, 10)
  assert.ok(peak > 1 && peak <= 4, `peak ${peak}`)
  const raw = JSON.parse(saved.files.find((x) => x.source === 'firecrawl' && x.department === 'marketing-scrapes').content)
  assert.deepEqual(raw.map((p) => new URL(p.url).hostname), ['roofingnearmestl.com', ...rivals])
})

// ---- meta-apply script ----
const M = await import('../scripts/ads/meta-apply.mjs')
const KEYS = { META_SYSTEM_USER_TOKEN: 'tok', META_AD_ACCOUNT_ID: '123456789', META_PAGE_ID: '555555555', NEXT_PUBLIC_META_PIXEL_ID: '777777777' }
const metaApi = () => recorder((url, init) => {
  const method = init.method ?? 'GET'
  if (url.includes('/search?')) return json({ data: [{ key: '3859', name: 'Illinois', country_code: 'US' }] })
  if (method === 'GET' && url.includes('/222222222?')) return json({ targeting: { geo_locations: { custom_locations: [{ latitude: 38.6, longitude: -90.2, radius: 80, distance_unit: 'mile' }] }, targeting_automation: { advantage_audience: 0 } } })
  if (method === 'GET' && url.includes('/333333333?')) return json({ name: 'ad', creative: { id: '1', object_story_spec: { page_id: '555555555', video_data: { message: 'old', title: 'old', video_id: 'v1', call_to_action: { type: 'LEARN_MORE', value: { lead_gen_form_id: '999' } } } } } })
  if (url.endsWith('/adcreatives')) return json({ id: '444444444' })
  return json({ id: '888888888' })
})
const quiet = () => {}

test('meta-apply: dry-run (default) never sends a write, even with keys and ADS_AUTOMATION=on', async () => {
  const f = metaApi()
  const rep = await M.run(['plan', '--adset-id', '222222222', '--ad-id', '333333333'], { ...KEYS, ADS_AUTOMATION: 'on' }, f, quiet)
  assert.equal(rep.mode, 'DRY-RUN')
  assert.ok(f.calls.every((c) => (c.init.method ?? 'GET') === 'GET'), 'only GETs')
  assert.ok(rep.steps.some((s) => s.includes('add Illinois')))
})

test('meta-apply: --apply without ADS_AUTOMATION=on or without keys stays a dry-run', async () => {
  for (const env of [{ ...KEYS }, { ADS_AUTOMATION: 'on' }, { ...KEYS, ADS_AUTOMATION: 'off' }]) {
    const f = metaApi()
    const rep = await M.run(['plan', '--apply', '--adset-id', '222222222'], env, f, quiet)
    assert.equal(rep.mode, 'DRY-RUN')
    assert.ok(f.calls.every((c) => (c.init.method ?? 'GET') === 'GET'))
  }
})

test('meta-apply: no keys prints the plan and makes no request at all', async () => {
  const f = metaApi()
  const rep = await M.run(['plan'], {}, f, quiet)
  assert.equal(f.calls.length, 0)
  assert.ok(rep.manual.length > 0)
})

test('meta-apply: apply writes targeting, new creative + ad swap, form and audience', async () => {
  const f = metaApi()
  const env = { ...KEYS, ADS_AUTOMATION: 'on' }
  const rep = await M.run(['plan', '--apply', '--adset-id', '222222222', '--ad-id', '333333333'], env, f, quiet)
  assert.equal(rep.mode, 'APPLY')
  const posts = f.calls.filter((c) => c.init.method === 'POST')
  assert.ok(posts.every((c) => c.init.headers.authorization === 'Bearer tok' && !c.url.includes('tok')))
  const targeting = posts.find((c) => c.url.endsWith('/222222222'))
  const t = JSON.parse(new URLSearchParams(targeting.init.body.toString()).get('targeting'))
  assert.deepEqual(t.excluded_geo_locations.regions, [{ key: '3859' }])
  assert.ok(t.geo_locations.custom_locations, 'existing targeting is kept')
  const creative = posts.find((c) => c.url.endsWith('/act_123456789/adcreatives'))
  const cp = new URLSearchParams(creative.init.body.toString())
  const dof = JSON.parse(cp.get('degrees_of_freedom_spec'))
  assert.equal(dof.creative_features_spec.description_automation.enroll_status, 'OPT_OUT')
  const spec = JSON.parse(cp.get('object_story_spec'))
  assert.equal(spec.video_data.title, 'Free Roof Inspection With Photos')
  assert.equal(spec.video_data.call_to_action.type, 'GET_QUOTE')
  assert.equal(spec.video_data.call_to_action.value.lead_gen_form_id, '999') // the existing form is kept
  assert.equal(spec.video_data.video_id, 'v1') // media is untouched
  const swap = posts.find((c) => c.url.endsWith('/333333333'))
  assert.deepEqual(JSON.parse(new URLSearchParams(swap.init.body.toString()).get('creative')), { creative_id: '444444444' })
  const form = posts.find((c) => c.url.endsWith('/555555555/leadgen_forms'))
  assert.ok(form)
  const aud = posts.find((c) => c.url.endsWith('/act_123456789/customaudiences'))
  const rule = JSON.parse(new URLSearchParams(aud.init.body.toString()).get('rule'))
  assert.equal(rule.inclusions.rules[0].retention_seconds, 30 * 86400)
  assert.equal(rule.inclusions.rules[0].event_sources[0].type, 'pixel')
  assert.ok(!posts.some((c) => /customer|upload|users/i.test(c.url)), 'no customer-list upload')
})

test('meta-apply: Illinois already excluded is a no-op; a failed call hides the response body', async () => {
  const f = recorder((url) => {
    if (url.includes('/search?')) return json({ data: [{ key: '3859', name: 'Illinois', country_code: 'US' }] })
    return json({ targeting: { excluded_geo_locations: { regions: [{ key: '3859' }] } } })
  })
  const rep = await M.run(['targeting', '--apply', '--adset-id', '222222222'], { ...KEYS, ADS_AUTOMATION: 'on' }, f, quiet)
  assert.ok(rep.steps.some((s) => s.includes('already excluded')))
  assert.ok(!f.calls.some((c) => c.init.method === 'POST'))
  await assert.rejects(() => M.run(['targeting', '--adset-id', '222222222'], KEYS, async () => json({ error: { message: 'secret tok' } }, 400), quiet), (e) => !e.message.includes('secret') && e.message.includes('400'))
})

test('meta-apply: the schedule sentence is opt-in (AP-001 is an unconfirmed fact)', () => {
  assert.ok(!M.primaryText().includes('two weeks'))
  assert.ok(M.primaryText({ scheduleLine: true }).includes('about two weeks after signing'))
})

test('meta-apply: copy passes the site content lint, phones match business.ts, form never uses a price', () => {
  assert.equal(M.PHONES.MO, business.PHONES.MO.display)
  assert.equal(M.PHONES.IL, business.PHONES.IL.display)
  assert.equal(M.E164_MO, business.PHONES.MO.e164.replace(/-/g, ''))
  const text = M.primaryText({ scheduleLine: true })
  assert.deepEqual(lint.lintContent(text, { state: 'MO' }).errors, [])
  const spec = M.leadFormSpec()
  assert.ok(!/\$\d/.test(JSON.stringify(spec)))
  assert.equal(spec.privacy_policy.url, 'https://roofingnearmestl.com/privacy')
  // the form text for Illinois must not promise roofing, mention a license, or fail the content lint for Illinois
  const ending = M.MANUAL_FORM_STEPS.find((s) => s.startsWith('Illinois ending text'))
  assert.ok(ending && ending.includes(business.PHONES.IL.display))
  assert.doesNotMatch(ending, /roof|license|coming soon/i)
  assert.deepEqual(lint.lintContent(ending.slice(ending.indexOf('"') + 1, -1), { state: 'IL' }).errors, [])
})

test('meta-apply: the created form is flat and the script says it must not be attached before branching is added', async () => {
  const rep = await M.run(['form'], {}, metaApi(), quiet)
  assert.ok(rep.manual.some((s) => s.includes('Illinois ends the form')))
  const src = fs.readFileSync(new URL('../scripts/ads/meta-apply.mjs', import.meta.url), 'utf8')
  assert.ok(src.includes('NOT attached to any ad'))
})
