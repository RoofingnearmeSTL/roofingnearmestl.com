// Ranked (ranked.ai): the connector in the daily market run and the two brain tools. Every network call is a mock and
// every record is made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const cache = new Map()
const ranked = loadTs('src/lib/connectors/ranked.ts', { cache })
const types = loadTs('src/lib/connectors/types.ts', { cache })
const server = loadTs('src/lib/mcp/server.ts', { cache })
const compile = loadTs('src/lib/reports/compile.ts', { cache })

const KEY = 'test-key-not-real'
const env = { RANKED_API_KEY: KEY }
const NOW = () => new Date('2026-12-10T08:00:00Z')
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const OURS = id(1)
const OTHER = id(2)
const AUDIT = id(3)
const DRAFT = id(11)
const LIVE = id(12)

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const ok = (data, pagination) => reply({ success: true, data, meta: { request_id: 'r', ...(pagination ? { pagination } : {}) } })
const kw = (over) => ({ id: id(90), keyword: 'roof repair', location: 'St. Louis, Missouri', device: 'desktop', desktop_position: null, mobile_position: null, maps_position: null, ai_mode_position: null, monthly_search_volume: null, net_change: 0, last_checked: '2026-12-10T00:10:17.701+00:00', ...over })
const article = (over) => ({ id: DRAFT, title: 'How to read a roof estimate', description: null, scheduled_date: '2026-12-14T00:00:00+00:00', status: 'Needs Approval', content_type: 'Blog Post', document_url: 'https://docs.example.com/d/1', updated_at: '2026-12-01T10:00:00Z', ...over })

// A small Ranked account: our project, someone else's project, and one answer per endpoint. `over` replaces an answer.
function account(over = {}) {
  const answers = {
    '/projects': () => ok([
      { id: OTHER, name: 'Other', status: 'active', websiteUrl: 'https://other.example.com' },
      { id: OURS, name: 'Ours', status: 'active', websiteUrl: 'https://www.roofingnearmestl.com/' },
    ], { has_more: false }),
    [`/projects/${OURS}/rankings/keywords`]: () => ok([
      kw({ desktop_position: 12, mobile_position: 2, net_change: 5, monthly_search_volume: 300 }),
      kw({ device: 'mobile', mobile_position: 2, maps_position: 4, net_change: 5 }), // same keyword, second device row
      kw({ keyword: 'gutter repair', desktop_position: 3, mobile_position: 9, net_change: -4 }),
      kw({ keyword: 'metal roofing' }),
    ], { has_more: false }),
    [`/projects/${OURS}/prompts`]: () => ok([
      { prompt: 'Who repairs roofs in St. Louis?', target_location: 'St. Louis', visibility_percentage: 50, average_position: 2, total_citations: 1, latest_responses: { chatgpt: { is_visible: true, position: 2, response_excerpt: 'long text' }, gemini: { is_visible: false, position: null } }, last_checked: '2026-12-09T00:00:00Z' },
      { prompt: 'Best siding company near Waterloo?', target_location: 'Waterloo', visibility_percentage: 0, average_position: 0, total_citations: 0, latest_responses: {}, last_checked: null },
    ], { has_more: false }),
    [`/projects/${OURS}/audits/latest`]: () => ok({ id: AUDIT, pages_crawled: 34, critical_issues: 1, warning_issues: 2, notice_issues: 0, completed_at: '2026-12-08T21:04:36Z' }),
    [`/projects/${OURS}/audits/${AUDIT}/issues`]: () => ok([
      { severity: 'warning', title: 'Long title tag', description: 'Over 60 characters', affected_count: 4 },
      { severity: 'critical', title: 'Broken link', description: null, affected_count: 1 },
    ], { has_more: false }),
    [`/projects/${OURS}/backlinks/summary`]: () => ok({ total_backlinks: 58, total_referring_domains: 54, dofollow_backlinks: 40, nofollow_backlinks: 18, broken_backlinks: 0, last_updated: '2026-12-02' }),
    [`/projects/${OURS}/content`]: () => ok([article({ id: LIVE, title: 'Gutter care', status: 'Published', scheduled_date: '2026-11-01T00:00:00+00:00', updated_at: '2026-11-02T00:00:00Z' }), article()]),
    [`/projects/${OURS}/content/${DRAFT}`]: () => ok(article({ content_body: '<h2>Start here</h2><p>Ask what is included.</p>' })),
    ...over,
  }
  const calls = []
  const f = async (url, init = {}) => {
    const u = new URL(url)
    assert.equal(u.origin, 'https://app.ranked.ai')
    const path = u.pathname.replace('/api/v1', '')
    calls.push({ path, query: Object.fromEntries(u.searchParams), init })
    return answers[path] ? answers[path](u) : reply({ success: false, error: `secret ${KEY}` }, 404)
  }
  f.calls = calls
  return f
}
const run = (f, e = env) => types.runConnector(ranked.rankedConnector, { env: e, fetchImpl: f, now: NOW })
const tool = async (name, args, f, e = env) => JSON.parse((await server.callTool(name, args, { getClient: () => null, env: e, fetchImpl: f })).content[0].text)

test('the daily run saves totals, one snapshot and the waiting drafts', async () => {
  const f = account()
  const r = await run(f)
  assert.equal(r.ok, true, r.error)
  assert.deepEqual(Object.fromEntries(r.metrics.map((m) => [m.metric, m.value])), {
    keywords_tracked: 3, desktop_top3: 1, desktop_top10: 1, mobile_top3: 1, mobile_top10: 2, maps_top3: 0, maps_top10: 1, ai_prompts_tracked: 2, ai_visibility_pct: 25,
    audit_critical: 1, audit_warning: 2, audit_notice: 0, backlinks: 58, referring_domains: 54, articles_need_approval: 1,
  })
  for (const m of r.metrics) assert.deepEqual([m.metric_date, m.source, m.dimension], ['2026-12-10', 'ranked', ''])
  assert.deepEqual(r.files.map((x) => [x.department, x.filename]), [['marketing-data', 'ranked-snapshot.json'], ['marketing-data', 'ranked-articles.json']])
  const snapshot = JSON.parse(r.files[0].content)
  assert.deepEqual(snapshot.keywords[0].positions, { desktop: 12, mobile: 2, maps: 4, ai_mode: null })
  assert.deepEqual(snapshot.articles.map((a) => a.id), [DRAFT, LIVE])
  const drafts = JSON.parse(r.files[1].content)
  assert.deepEqual(drafts.articles.map((a) => a.title), ['How to read a roof estimate'])
  assert.match(drafts.articles[0].html, /Ask what is included/)
})

test('every call only reads, sends the key in the header, and stays inside our own project', async () => {
  const f = account()
  const r = await run(f)
  assert.ok(f.calls.length >= 7)
  for (const c of f.calls) {
    assert.equal(c.init.method ?? 'GET', 'GET')
    assert.equal(c.init.headers.authorization, `Bearer ${KEY}`)
    assert.ok(!c.path.includes(OTHER) && !JSON.stringify(c.query).includes(KEY))
  }
  assert.ok(!JSON.stringify(r).includes(KEY))
})

test('a key without our website stops before reading any project', async () => {
  const f = account({ '/projects': () => ok([{ id: OTHER, name: 'Other', status: 'active', websiteUrl: 'https://other.example.com' }, { id: id(5), name: 'No site', status: 'active', websiteUrl: null }]) })
  assert.deepEqual(await run(f), { ok: false, error: 'ranked: this key has no project for roofingnearmestl.com' })
  assert.deepEqual(f.calls.map((c) => c.path), ['/projects'])
})

test('two projects for our website: the active one is used', async () => {
  const site = 'https://roofingnearmestl.com'
  const f = account({ '/projects': () => ok([{ id: OTHER, status: 'past_due', websiteUrl: site }, { id: OURS, status: 'active', websiteUrl: site }]) })
  assert.equal((await run(f)).ok, true)
  assert.ok(f.calls.every((c) => !c.path.includes(OTHER)))
})

test('a rejected key and a network error give fixed messages without the key', async () => {
  const no = await run(account({ '/projects': () => reply({ success: false, error: `bad key ${KEY}` }, 401) }))
  assert.deepEqual(no, { ok: false, error: 'ranked (key not accepted) request failed (401)' })
  const down = await run(async () => { throw new Error(`connect failed ${KEY}`) })
  assert.deepEqual(down, { ok: false, error: 'ranked did not answer' })
})

test('one part failing keeps the rest, is reported, and never becomes a zero', async () => {
  const r = await run(account({ [`/projects/${OURS}/backlinks/summary`]: () => reply({}, 500) }))
  assert.equal(r.ok, false)
  assert.match(r.error, /backlinks: ranked request failed \(500\)/)
  const names = r.metrics.map((m) => m.metric)
  assert.ok(names.includes('keywords_tracked') && !names.includes('backlinks') && !names.includes('referring_domains'))
  assert.equal(r.files.length, 2)
})

test('no finished audit yet is not an error', async () => {
  const r = await run(account({ [`/projects/${OURS}/audits/latest`]: () => reply({ success: false }, 404) }))
  assert.equal(r.ok, true, r.error)
  assert.ok(!r.metrics.some((m) => m.metric.startsWith('audit_')))
})

test('long lists are read page by page, also when Ranked returns fewer rows than asked for or no paging details', async () => {
  const all = Array.from({ length: 250 }, (_, i) => kw({ keyword: `keyword ${i}`, desktop_position: i + 1 }))
  const capped = (u) => { // hands out at most 100 rows, whatever limit says
    const at = Number(u.searchParams.get('offset'))
    return ok(all.slice(at, at + 100), { has_more: at + 100 < all.length })
  }
  const a = await ranked.readKeywords({ env, fetchImpl: account({ [`/projects/${OURS}/rankings/keywords`]: capped }) }, OURS)
  assert.equal(a.data.length, 250)
  const items = Array.from({ length: 230 }, (_, i) => article({ id: id(1000 + i) }))
  const bare = (u) => ok(items.slice(Number(u.searchParams.get('offset'))).slice(0, Number(u.searchParams.get('limit'))))
  const b = await ranked.readArticles({ env, fetchImpl: account({ [`/projects/${OURS}/content`]: bare }) }, OURS)
  assert.equal(b.data.length, 230)
})

test('ranked totals are never added up over days', async () => {
  const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)
  const row = (date, value) => ({ metric_date: date, source: 'ranked', metric: 'backlinks', dimension: '', value })
  const [week] = compile.summarizeMetrics([row('2026-12-08', 58), row('2026-12-09', 60)], [row('2026-12-01', 50)])
  assert.deepEqual([week.agg, week.this_week, week.prev_week], ['avg', 59, 50])
  const client = fakeSupabase({ tables: { metrics_daily: [row(day(0), 60), row(day(1), 58), { ...row(day(0), 7), source: 'calls', metric: 'calls_answered' }] } })
  const out = JSON.parse((await server.callTool('ad_metrics_summary', {}, { getClient: () => client })).content[0].text)
  assert.deepEqual(out.summary.map((s) => s.source), ['calls'])
})

test('both tools say so when there is no key, and call nothing', async () => {
  const f = account()
  for (const name of ['ranked_results', 'ranked_articles']) {
    const out = await tool(name, {}, f, {})
    assert.equal(out.configured, false, name)
    assert.match(out.hint, /RANKED_API_KEY/)
  }
  assert.equal(f.calls.length, 0)
})

test('ranked_results: best keywords first, critical issues first, and only the section asked for is read', async () => {
  const f = account()
  const all = await tool('ranked_results', { since: '2026-11-01' }, f)
  assert.equal(all.ok, true)
  assert.deepEqual(all.keywords.map((k) => k.keyword), ['roof repair', 'gutter repair', 'metal roofing'])
  assert.deepEqual(all.site_audit.issues.map((i) => i.severity), ['critical', 'warning'])
  assert.deepEqual(all.ai_mentions[0].models, [{ model: 'chatgpt', mentioned: true, position: 2 }, { model: 'gemini', mentioned: false, position: null }])
  assert.equal(f.calls.find((c) => c.path.endsWith('/keywords')).query.date_from, '2026-11-01')
  assert.ok(!f.calls.some((c) => c.path.includes('/content')))

  const g = account()
  const links = await tool('ranked_results', { section: 'backlinks' }, g)
  assert.equal(links.backlinks.backlinks, 58)
  assert.deepEqual(g.calls.map((c) => c.path), ['/projects', `/projects/${OURS}/backlinks/summary`])

  const short = await tool('ranked_results', { section: 'keywords', limit: 1 }, account())
  assert.deepEqual([short.keywords.length, short.totals.keywords_tracked], [1, 3])
  assert.equal((await tool('ranked_results', { since: 'last week' }, account())).ok, false)
})

test('ranked_articles: the calendar, filtered by status', async () => {
  const out = await tool('ranked_articles', {}, account())
  assert.deepEqual(out.articles.map((a) => a.status), ['Needs Approval', 'Published'])
  assert.equal(out.waiting_for_approval, 1)
  const live = await tool('ranked_articles', { status: 'published' }, account())
  assert.deepEqual(live.articles.map((a) => a.id), [LIVE])
})

test('ranked_articles: one article in full, checked against the website rules', async () => {
  const body = [
    '<h2>New roofs</h2><!-- hidden note --><script>track()</script>',
    '<p>Our crew does roof <b>replacement</b> in Belleville, Illinois for $9,500.</p>',
    '<p>We carry workers&#8217; comp. <a href="https://elsewhere.example.com/a">Source</a></p>',
    '<img src="https://www.roofingnearmestl.com/img/3145550100.jpg"><img src="data:image/png;base64,AAAA3145550100">',
  ].join('')
  const out = await tool('ranked_articles', { article_id: DRAFT }, account({ [`/projects/${OURS}/content/${DRAFT}`]: () => ok(article({ content_body: body })) }))
  assert.equal(out.ok, true)
  assert.match(out.article.html, /roof <b>replacement<\/b>/)
  assert.doesNotMatch(out.article.html, /hidden note|track\(\)|base64/)
  const found = out.rule_check.problems.join('\n')
  for (const rule of ['illinois_roofing', 'dollar_amount', "workers' compensation", 'outside_link', 'forbidden_markup']) assert.ok(found.includes(rule), `${rule} in:\n${found}`)
  assert.ok(!found.includes('other_phone_number'), 'digits in an image name are not a phone number')

  const clean = await tool('ranked_articles', { article_id: DRAFT }, account())
  assert.deepEqual(clean.rule_check, { problems_found: 0, problems: [] })
})

test('ranked_articles: a long article says it was cut, an empty one says so, a bad id calls nothing', async () => {
  const long = `<p>${'word '.repeat(20_000)}</p><p>It costs $500.</p>`
  const cut = await tool('ranked_articles', { article_id: DRAFT }, account({ [`/projects/${OURS}/content/${DRAFT}`]: () => ok(article({ content_body: long })) }))
  assert.match(cut.article.cut_off, /Only the first 60000/)
  assert.equal(cut.rule_check.problems_found, 1, 'the check reads past the cut')
  const empty = await tool('ranked_articles', { article_id: DRAFT }, account({ [`/projects/${OURS}/content/${DRAFT}`]: () => ok(article({ content_body: null })) }))
  assert.match(empty.hint, /no text/)
  const f = account()
  assert.equal((await tool('ranked_articles', { article_id: `${DRAFT}/../x` }, f)).ok, false)
  assert.equal(f.calls.length, 0)
  assert.match((await tool('ranked_articles', { article_id: id(77) }, account())).error, /no such article/)
})

test('a Ranked key pasted into a chat is never saved to the brain', async () => {
  const pasted = `rk_${'live'}_${'a1B2'.repeat(6)}`
  const client = fakeSupabase({ tables: { brain_memory: [], departments: [] } })
  const r = await server.callTool('memory_save', { kind: 'fact', title: 'Ranked key', body: pasted }, { getClient: () => client })
  assert.match(r.content[0].text, /looks_like_a_secret/)
})
