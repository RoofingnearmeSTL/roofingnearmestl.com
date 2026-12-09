// Google connectors (service-account auth, GA4, Search Console, Ads, Keyword Planner, GP-05 apply, metrics sync) against a mock
// fetch. No network, no real keys: the RSA key is generated here for each run.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const cache = new Map()
const L = (f) => loadTs(`src/lib/connectors/google/${f}.ts`, { cache })
const auth = L('auth')
const ga4 = L('ga4')
const gsc = L('search-console')
const ads = L('ads')
const planner = L('keyword-planner')
const plan = L('ads-plan')
const apply = L('ads-apply')
const sync = L('sync')
const remarketing = L('remarketing')
const metricsStore = loadTs('src/lib/data-store/metrics-store.ts', { cache })

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' })
const SA = Buffer.from(JSON.stringify({ client_email: 'sync@example.iam.gserviceaccount.com', private_key: pem })).toString('base64')
const NOW = () => new Date('2026-12-02T12:00:00Z')
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })

const ADS_ENV = {
  GOOGLE_ADS_DEVELOPER_TOKEN: 'dev-token', GOOGLE_ADS_CLIENT_ID: 'cid', GOOGLE_ADS_CLIENT_SECRET: 'csecret', GOOGLE_ADS_REFRESH_TOKEN: 'rtok',
  GOOGLE_ADS_CUSTOMER_ID: '123-456-7890', GOOGLE_ADS_LOGIN_CUSTOMER_ID: '987-654-3210',
}

// Records every call; responds by URL substring.
function mockFetch(routes) {
  const calls = []
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), init, body: init.body && typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : init.body })
    for (const [match, resp] of routes) if (String(url).includes(match)) return typeof resp === 'function' ? resp(url, init) : resp
    return json({}, 404)
  }
  f.calls = calls
  return f
}

test('service account JWT is RS256 signed and exchanged for a token', async () => {
  const f = mockFetch([['oauth2.googleapis.com/token', json({ access_token: 'tok-1' })]])
  const tok = await auth.getServiceAccountToken({ GOOGLE_SERVICE_ACCOUNT_JSON: SA }, auth.SCOPE_GA4, f, NOW)
  assert.equal(tok, 'tok-1')
  const params = new URLSearchParams(f.calls[0].body.toString())
  assert.equal(params.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer')
  const [h, c, s] = params.get('assertion').split('.')
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT' })
  const claims = JSON.parse(Buffer.from(c, 'base64url'))
  assert.equal(claims.iss, 'sync@example.iam.gserviceaccount.com')
  assert.equal(claims.scope, auth.SCOPE_GA4)
  assert.equal(claims.exp - claims.iat, 3600)
  assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s, 'base64url')))
})

test('auth failures are fixed messages and never include the key', async () => {
  await assert.rejects(auth.getServiceAccountToken({ GOOGLE_SERVICE_ACCOUNT_JSON: 'not-json' }, auth.SCOPE_GA4, mockFetch([]), NOW), (e) => e.message === 'google auth failed')
  const f = mockFetch([['token', json({ error: 'invalid_grant', secret: 'LEAK' }, 400)]])
  await assert.rejects(auth.getServiceAccountToken({ GOOGLE_SERVICE_ACCOUNT_JSON: SA }, auth.SCOPE_GA4, f, NOW), (e) => e.message === 'google auth failed')
})

test('connectors report not_configured without keys and never call fetch', async () => {
  const f = mockFetch([])
  for (const c of [ga4.ga4Connector, gsc.searchConsoleConnector, ads.googleAdsConnector]) assert.equal(c.configured({}), false)
  const r = await planner.keywordIdeas({}, { seeds: ['roof'] }, f)
  assert.deepEqual({ ok: r.ok, skipped: r.skipped }, { ok: true, skipped: 'not_configured' })
  assert.equal(f.calls.length, 0)
})

test('GA4: runReport request shape and row mapping (date -> metric_date, no query strings)', async () => {
  const f = mockFetch([
    ['oauth2', json({ access_token: 'tok' })],
    [':runReport', (url, init) => {
      const body = JSON.parse(init.body)
      const dims = body.dimensions.map((d) => d.name)
      const first = dims[1]
      return json({
        metricHeaders: body.metrics.map((m) => ({ name: m.name })),
        rows: [{ dimensionValues: [{ value: '20261201' }, ...(first ? [{ value: first === 'landingPage' ? '/free-inspection?gclid=SECRET' : 'x' }] : [])], metricValues: body.metrics.map((_, i) => ({ value: String(10 + i) })) }],
      })
    }],
  ])
  const env = { GOOGLE_SERVICE_ACCOUNT_JSON: SA, GA4_PROPERTY_ID: 'properties/424242' }
  const r = await ga4.ga4Connector.run({ env, fetchImpl: f, now: NOW, params: { days: 3 } })
  assert.equal(r.ok, true)
  const reports = f.calls.filter((c) => c.url.includes(':runReport'))
  assert.equal(reports.length, ga4.GA4_REPORTS.length)
  assert.ok(reports[0].url.endsWith('/properties/424242:runReport'))
  assert.equal(reports[0].init.headers.authorization, 'Bearer tok')
  assert.deepEqual(reports[0].body.dateRanges, [{ startDate: '2026-11-29', endDate: '2026-12-01' }])
  assert.equal(reports[0].body.dimensions[0].name, 'date')
  const landing = r.metrics.find((m) => m.dimension.startsWith('landing:'))
  assert.equal(landing.dimension, 'landing:/free-inspection')
  assert.equal(landing.metric_date, '2026-12-01')
  assert.equal(landing.source, 'ga4')
  const total = r.metrics.filter((m) => m.dimension === '')
  assert.ok(total.some((m) => m.metric === 'key_events'))
  assert.ok(r.metrics.every((m) => /^[a-z0-9_]{1,60}$/.test(m.metric) && Number.isFinite(m.value)))
  assert.ok(!JSON.stringify(r.metrics).includes('SECRET'))
})

test('GA4: one failing report does not lose the rest; all failing is a failure', async () => {
  let n = 0
  const f = mockFetch([['oauth2', json({ access_token: 't' })], [':runReport', () => (n++ === 1 ? json({}, 500) : json({ metricHeaders: [{ name: 'sessions' }], rows: [{ dimensionValues: [{ value: '20261201' }], metricValues: [{ value: '5' }] }] }))]])
  const env = { GOOGLE_SERVICE_ACCOUNT_JSON: SA, GA4_PROPERTY_ID: '1' }
  const r = await ga4.ga4Connector.run({ env, fetchImpl: f, now: NOW })
  assert.equal(r.ok, true)
  assert.match(r.error, /1 reports failed/)
  const bad = mockFetch([['oauth2', json({ access_token: 't' })], [':runReport', json({}, 403)]])
  const r2 = await ga4.ga4Connector.run({ env, fetchImpl: bad, now: NOW })
  assert.equal(r2.ok, false)
  assert.equal(r2.error, 'ga4 failed')
})

test('GA4: invalid property id is rejected before any call', async () => {
  const f = mockFetch([['oauth2', json({ access_token: 't' })]])
  const r = await ga4.ga4Connector.run({ env: { GOOGLE_SERVICE_ACCOUNT_JSON: SA, GA4_PROPERTY_ID: '../x' }, fetchImpl: f, now: NOW })
  assert.equal(r.ok, false)
  assert.equal(f.calls.filter((c) => c.url.includes('analyticsdata')).length, 0)
})

test('Search Console: url-encoded site, 2-day lag, metrics mapped', async () => {
  const f = mockFetch([
    ['oauth2', json({ access_token: 'tok' })],
    ['searchAnalytics/query', (u, init) => {
      const b = JSON.parse(init.body)
      return json({ rows: [{ keys: b.dimensions.length === 1 ? ['2026-11-30'] : ['2026-11-30', b.dimensions[1] === 'page' ? 'https://www.example.com/roof-repair?x=1' : 'roof repair'], clicks: 3, impressions: 100, ctr: 0.03, position: 8.5 }] })
    }],
  ])
  const r = await gsc.searchConsoleConnector.run({ env: { GOOGLE_SERVICE_ACCOUNT_JSON: SA, GSC_SITE_URL: 'sc-domain:example.com' }, fetchImpl: f, now: NOW })
  assert.equal(r.ok, true)
  const q = f.calls.find((c) => c.url.includes('searchAnalytics'))
  assert.ok(q.url.includes('/sites/sc-domain%3Aexample.com/searchAnalytics/query'))
  assert.deepEqual([q.body.startDate, q.body.endDate], ['2026-11-28', '2026-11-30'])
  assert.ok(r.metrics.some((m) => m.source === 'gsc' && m.metric === 'clicks' && m.dimension === ''))
  assert.ok(r.metrics.some((m) => m.dimension === 'page:/roof-repair'))
  assert.ok(r.metrics.some((m) => m.dimension === 'query:roof repair' && m.metric === 'position'))
})

test('Google Ads: REST headers, GAQL, micros to dollars, per-campaign and total rows', async () => {
  const f = mockFetch([
    ['oauth2', json({ access_token: 'ads-tok' })],
    ['googleAds:searchStream', (u, init) => {
      const q = JSON.parse(init.body).query
      if (q.includes('search_term_view')) return json([{ results: [{ segments: { date: '2026-12-01' }, searchTermView: { searchTerm: 'Roof Repair' }, metrics: { impressions: '4', clicks: '1', costMicros: '2500000', conversions: 0 } }] }])
      return json([{ results: [
        { segments: { date: '2026-12-01' }, campaign: { name: 'Camp A' }, metrics: { impressions: '100', clicks: '10', costMicros: '12340000', conversions: 1 } },
        { segments: { date: '2026-12-01' }, campaign: { name: 'Camp B' }, metrics: { impressions: '50', clicks: '5', costMicros: '1000000', conversions: 0 } },
      ] }])
    }],
  ])
  const r = await ads.googleAdsConnector.run({ env: ADS_ENV, fetchImpl: f, now: NOW })
  assert.equal(r.ok, true)
  const call = f.calls.find((c) => c.url.includes('googleAds:searchStream'))
  assert.ok(call.url.startsWith('https://googleads.googleapis.com/v26/customers/1234567890/'))
  assert.equal(call.init.headers['developer-token'], 'dev-token')
  assert.equal(call.init.headers['login-customer-id'], '9876543210')
  assert.equal(call.init.headers.authorization, 'Bearer ads-tok')
  const get = (dim, metric) => r.metrics.find((m) => m.dimension === dim && m.metric === metric)?.value
  assert.equal(get('campaign:Camp A', 'cost_usd'), 12.34)
  assert.equal(get('', 'cost_usd'), 13.34)
  assert.equal(get('', 'clicks'), 15)
  assert.equal(get('term:roof repair', 'impressions'), 4)
})

test('Keyword Planner: seeds, geo lookup, micros to dollars', async () => {
  const f = mockFetch([
    ['oauth2', json({ access_token: 't' })],
    ['geoTargetConstants:suggest', json({ geoTargetConstantSuggestions: [{ geoTargetConstant: { resourceName: 'geoTargetConstants/1021656' } }] })],
    [':generateKeywordIdeas', json({ results: [
      { text: 'best roofers st louis', keywordIdeaMetrics: { avgMonthlySearches: '500', lowTopOfPageBidMicros: '10860000', highTopOfPageBidMicros: '69760000' } },
      { text: 'no metrics' },
      { keywordIdeaMetrics: {} },
    ] })],
  ])
  const r = await planner.keywordIdeas(ADS_ENV, { seeds: ['roofers st louis'], geo: 'St. Louis, Missouri' }, f)
  assert.equal(r.ok, true)
  assert.deepEqual(r.ideas[0], { keyword: 'best roofers st louis', avg_monthly_searches: 500, low_bid_usd: 10.86, high_bid_usd: 69.76 })
  assert.deepEqual(r.ideas[1], { keyword: 'no metrics', avg_monthly_searches: null, low_bid_usd: null, high_bid_usd: null })
  assert.equal(r.ideas.length, 2)
  const gen = f.calls.find((c) => c.url.includes('generateKeywordIdeas'))
  assert.deepEqual(gen.body.keywordSeed.keywords, ['roofers st louis'])
  assert.deepEqual(gen.body.geoTargetConstants, ['geoTargetConstants/1021656'])
})

test('Keyword Planner: empty seeds and http errors give fixed safe errors', async () => {
  const f = mockFetch([['oauth2', json({ access_token: 't' })], ['geoTargetConstants:suggest', json({}, 500)], [':generateKeywordIdeas', json({ error: { message: 'account 123 secret' } }, 403)]])
  assert.equal((await planner.keywordIdeas(ADS_ENV, { seeds: [] }, f)).ok, false)
  const r = await planner.keywordIdeas(ADS_ENV, { seeds: ['x'] }, f)
  assert.equal(r.ok, false)
  assert.equal(r.error, 'keyword planner http 403')
  assert.equal(f.calls.find((c) => c.url.includes('generateKeywordIdeas')).body.geoTargetConstants[0], 'geoTargetConstants/2840')
})

test('the developer token is optional: a real one is sent, a filler or none is left out', () => {
  const adsClient = L('ads-client')
  const base = { ...ADS_ENV }
  delete base.GOOGLE_ADS_DEVELOPER_TOKEN
  assert.equal(adsClient.adsConfigured(base), true)
  assert.equal('developer-token' in adsClient.adsHeaders(base, 'tok'), false)
  for (const filler of ['unused', ' Unused ', 'none', 'placeholder', 'x', '']) {
    assert.equal('developer-token' in adsClient.adsHeaders({ ...base, GOOGLE_ADS_DEVELOPER_TOKEN: filler }, 'tok'), false, filler)
  }
  assert.equal(adsClient.adsHeaders({ ...base, GOOGLE_ADS_DEVELOPER_TOKEN: ' AbCdEfGhIjKlMnOpQrStUv ' }, 'tok')['developer-token'], 'AbCdEfGhIjKlMnOpQrStUv')
  assert.equal(adsClient.adsConfigured({ ...base, GOOGLE_ADS_REFRESH_TOKEN: '' }), false)
})

test('Ads errors name Google\'s error codes and nothing else from the body', async () => {
  const body = { error: { code: 403, status: 'PERMISSION_DENIED', message: 'account 123-456-7890 jane@example.com', details: [{ requestId: 'abc', errors: [
    { errorCode: { authorizationError: 'USER_PERMISSION_DENIED' }, message: 'User jane@example.com has no access' },
    { errorCode: { authorizationError: 'not a code name' } },
  ] }] } }
  const f = mockFetch([['oauth2', json({ access_token: 't' })], ['geoTargetConstants:suggest', json({}, 500)], [':generateKeywordIdeas', json(body, 403)]])
  const r = await planner.keywordIdeas(ADS_ENV, { seeds: ['x'] }, f)
  assert.equal(r.error, 'keyword planner http 403 (PERMISSION_DENIED, USER_PERMISSION_DENIED)')
  // searchStream wraps the error in an array; a body that is not JSON still gives the plain status.
  const client = L('ads-client')
  assert.equal(await client.adsHttpError('google ads', json([body], 403)), 'google ads http 403 (PERMISSION_DENIED, USER_PERMISSION_DENIED)')
  assert.equal(await client.adsHttpError('google ads', { ok: false, status: 502, json: async () => { throw new Error('html') } }), 'google ads http 502')
})

test('GP-05 plan: exact lists from Growth Plan v4, never-block terms stay open', () => {
  assert.deepEqual(plan.NEGATIVES_PHRASE, ['free roof replacement', 'roof for free', 'roof replaced for free', 'habitat for humanity', '$99 roof', 'window replacement'])
  assert.deepEqual(plan.NEGATIVES_EXACT, ['home improvements', 'home improvement', 'home repairs', 'roofyou com', 'us roofing', 'roofing 101'])
  assert.deepEqual(plan.KEYWORDS_ADD, ['best roofers st louis', 'best roofing companies in st louis', 'best roofing company st louis', 'chesterfield roofing contractor'])
  assert.deepEqual(plan.NEVER_BLOCK, ['free', 'inspection', 'free roof inspection', 'free estimate', 'financing', 'loans', "can't afford"])
  assert.doesNotThrow(() => plan.assertPlanSafe())
  const all = plan.negativeSpecs().map((s) => s.text)
  for (const k of plan.NEVER_BLOCK) assert.ok(!all.includes(k), k)
  assert.equal(plan.keywordSpecs().length, 8)
  const ops = plan.negativeOperations('customers/1/campaigns/2', plan.negativeSpecs())
  assert.equal(ops.length, 12)
  assert.deepEqual(ops[0], { create: { campaign: 'customers/1/campaigns/2', negative: true, keyword: { text: 'free roof replacement', matchType: 'PHRASE' } } })
  assert.equal(ops[6].create.keyword.matchType, 'EXACT')
  assert.equal(plan.presenceOperation('customers/1/campaigns/2').update.geoTargetTypeSetting.positiveGeoTargetType, 'PRESENCE')
})

const ACCOUNT_ROUTES = (state = {}) => [
  ['oauth2', json({ access_token: 't' })],
  ['googleAds:searchStream', (u, init) => {
    const q = JSON.parse(init.body).query
    if (q.includes('FROM campaign_criterion') && q.includes("type = 'KEYWORD'")) return json([{ results: state.existingNegatives ?? [] }])
    if (q.includes('FROM campaign_criterion')) return json([{ results: state.locations ?? [] }])
    if (q.includes('FROM ad_group_criterion')) return json([{ results: [] }])
    if (q.includes('FROM ad_group')) return json([{ results: [{ adGroup: { resourceName: 'customers/1/adGroups/9', name: 'Roofing Key words' } }] }])
    if (q.includes('FROM user_list')) return json([{ results: [] }])
    return json([{ results: [
      { campaign: { resourceName: 'customers/1/campaigns/10', name: 'MO Roofing - Search - Missouri Only' } },
      { campaign: { resourceName: 'customers/1/campaigns/20', name: 'Born & Raised in St. Louis!' } },
    ] }])
  }],
  [':mutate', json({ results: [] })],
]

test('GP-05 apply: dry-run offline prints the plan and calls nothing', async () => {
  const f = mockFetch([])
  const r = await apply.runGoogleApply({ env: {}, fetchImpl: f })
  assert.equal(r.mode, 'dry_run_offline')
  assert.equal(f.calls.length, 0)
  assert.equal(r.steps.filter((s) => s.step === 'negatives').length, 2)
})

test('GP-05 apply: with keys but no ADS_AUTOMATION=on, --apply still never writes', async () => {
  for (const env of [{ ...ADS_ENV }, { ...ADS_ENV, ADS_AUTOMATION: 'off' }]) {
    const f = mockFetch(ACCOUNT_ROUTES())
    const r = await apply.runGoogleApply({ env, fetchImpl: f, apply: true })
    assert.equal(r.mode, 'dry_run_read')
    assert.equal(f.calls.filter((c) => c.url.includes(':mutate')).length, 0)
    assert.ok(r.warnings.some((w) => w.includes('--apply ignored')))
  }
  const f = mockFetch(ACCOUNT_ROUTES())
  const r = await apply.runGoogleApply({ env: { ...ADS_ENV, ADS_AUTOMATION: 'on' }, fetchImpl: f })
  assert.equal(r.mode, 'dry_run_read') // env on but no --apply
  assert.equal(f.calls.filter((c) => c.url.includes(':mutate')).length, 0)
})

test('GP-05 apply: validate mode sends validateOnly mutations', async () => {
  const f = mockFetch(ACCOUNT_ROUTES())
  const r = await apply.runGoogleApply({ env: ADS_ENV, fetchImpl: f, validateOnly: true })
  assert.equal(r.mode, 'validate')
  const muts = f.calls.filter((c) => c.url.includes(':mutate'))
  assert.ok(muts.length >= 4)
  assert.ok(muts.every((m) => m.body.validateOnly === true))
})

test('GP-05 apply: real apply writes only what is missing, to the right resources', async () => {
  const existing = [{ campaignCriterion: { negative: true, keyword: { text: 'Habitat For Humanity', matchType: 'PHRASE' } } }]
  const f = mockFetch(ACCOUNT_ROUTES({ existingNegatives: existing }))
  const r = await apply.runGoogleApply({ env: { ...ADS_ENV, ADS_AUTOMATION: 'on' }, fetchImpl: f, apply: true })
  assert.equal(r.mode, 'apply')
  const muts = f.calls.filter((c) => c.url.includes(':mutate'))
  const byRes = (res) => muts.filter((m) => m.url.includes(`/${res}:mutate`))
  assert.ok(muts.every((m) => m.body.validateOnly === false))
  assert.equal(byRes('campaignCriteria').length, 2)
  assert.ok(byRes('campaignCriteria').every((m) => m.body.operations.length === 11)) // 12 minus the existing one
  assert.equal(byRes('adGroupCriteria')[0].body.operations.length, 8)
  assert.equal(byRes('campaigns')[0].body.operations[0].update.resourceName, 'customers/1/campaigns/10')
  // a second run with everything present changes nothing is covered by the 'exists' detection
  const none = mockFetch(ACCOUNT_ROUTES({ existingNegatives: plan.negativeSpecs().map((s) => ({ campaignCriterion: { negative: true, keyword: { text: s.text, matchType: s.matchType } } })) }))
  const r2 = await apply.runGoogleApply({ env: { ...ADS_ENV, ADS_AUTOMATION: 'on' }, fetchImpl: none, apply: true, steps: ['negatives'] })
  assert.ok(r2.steps.every((s) => s.status === 'skipped_exists'))
  assert.equal(none.calls.filter((c) => c.url.includes(':mutate')).length, 0)
})

test('GP-05 apply: PMax Illinois check is read-only and warns', async () => {
  const f = mockFetch(ACCOUNT_ROUTES({ locations: [{ geoTargetConstant: { canonicalName: 'Dupo,Illinois,United States' } }, { geoTargetConstant: { canonicalName: 'Ballwin,Missouri,United States' } }] }))
  const r = await apply.runGoogleApply({ env: { ...ADS_ENV, ADS_AUTOMATION: 'on' }, fetchImpl: f, apply: true, steps: ['pmax_il_check'] })
  assert.equal(r.steps[0].count, 1)
  assert.equal(r.steps[0].status, 'check')
  assert.ok(r.warnings.some((w) => w.includes('Illinois')))
  assert.equal(f.calls.filter((c) => c.url.includes(':mutate')).length, 0)
})

test('GP-05 apply: errors never include the Google error body', async () => {
  const f = mockFetch([['oauth2', json({ access_token: 't' })], ['googleAds:searchStream', json({ error: 'SECRET-ACCOUNT-DETAIL' }, 403)]])
  await assert.rejects(apply.runGoogleApply({ env: ADS_ENV, fetchImpl: f }), (e) => !String(e.message).includes('SECRET'))
})

test('remarketing lists: rule-based on URLs, no customer data, excluded thank-you page', () => {
  assert.equal(remarketing.REMARKETING_LISTS.length, 2)
  for (const l of remarketing.REMARKETING_LISTS) {
    const op = remarketing.userListOperation(l)
    assert.equal(op.create.membershipLifeSpan, 30)
    assert.ok(op.create.ruleBasedUserList.flexibleRuleUserList.exclusiveOperands.length >= 1)
    assert.ok(!('crmBasedUserList' in op.create))
  }
})

test('metrics sync: runs configured connectors, skips the rest, upserts, records the run', async () => {
  const db = fakeSupabase()
  const f = mockFetch([
    ['oauth2', json({ access_token: 't' })],
    [':runReport', () => json({ metricHeaders: [{ name: 'sessions' }], rows: [{ dimensionValues: [{ value: '20261201' }], metricValues: [{ value: '5' }] }] })],
  ])
  const store = { upsertMetrics: (rows) => metricsStore.upsertMetrics(db, rows), recordSyncRun: (r) => metricsStore.recordSyncRun(db, r) }
  const r = await sync.runMetricsSync({ env: { GOOGLE_SERVICE_ACCOUNT_JSON: SA, GA4_PROPERTY_ID: '1' }, fetchImpl: f, store, now: NOW, trigger: 'manual' })
  assert.equal(r.ok, true)
  assert.deepEqual(r.results.map((x) => [x.connector, x.status]), [['ga4', 'ok'], ['search_console', 'skipped'], ['google_ads', 'skipped']])
  assert.ok(r.upserted > 0)
  assert.ok(db.calls.some((c) => c.table === 'metrics_daily' && c.op === 'upsert'))
  assert.ok(db.calls.some((c) => c.table === 'sync_runs' && c.op === 'insert'))
})

test('metrics sync: nothing configured is ok, writes nothing and logs no run', async () => {
  const db = fakeSupabase()
  const store = { upsertMetrics: (rows) => metricsStore.upsertMetrics(db, rows), recordSyncRun: (r) => metricsStore.recordSyncRun(db, r) }
  const f = mockFetch([])
  const r = await sync.runMetricsSync({ env: {}, fetchImpl: f, store, now: NOW })
  assert.equal(r.ok, true)
  assert.equal(r.configured, 0)
  assert.equal(f.calls.length, 0)
  assert.equal(db.calls.length, 0)
})
