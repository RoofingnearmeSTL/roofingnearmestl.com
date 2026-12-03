// Competitor breakdown (T-10) + robots.txt parser. Synthetic HTML only; nothing is fetched.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

const cache = new Map()
const B = loadTs('src/lib/competitor/breakdown.ts', { cache })
const R = loadTs('src/lib/competitor/robots.ts', { cache })
const H = loadTs('src/lib/competitor/http.ts', { cache })

const HTML = `<html><head><title>Example Roofing Co</title>
<script type="application/ld+json">{"@type":"RoofingContractor","aggregateRating":{"ratingValue":"4.9"}}</script></head><body>
<img src="/hero.jpg" alt="roof"><h1>Free Roof Inspection</h1><img src="/a.jpg" alt="crew"><img src="/b.jpg">
<h2>Our Services</h2><img src="/c.jpg" alt="x">
<h2>Customer Reviews</h2><iframe src="https://www.youtube.com/embed/abc"></iframe>
<h2>Financing available</h2>
<form action="/x"><input type="text" name="name" required><input type="tel" name="phone"><input type="email" name="email">
<select name="service"><option>a</option></select><textarea name="msg"></textarea><input type="hidden" name="x"><input type="submit"></form>
<a href="tel:5550100">call</a><a href="https://www.bbb.org/x">bbb</a><a href="/local">local</a><a href="https://other.example/y?z=1">o</a>
<p>Licensed and insured. 24/7 emergency service. Lifetime warranty. Family owned for 20 years.</p></body></html>`

test('analyzePage: section order, photo placement, form fields, video, citations', () => {
  const p = B.analyzePage({ url: 'https://www.example.com/?utm=1', html: HTML })
  assert.equal(p.url, 'https://www.example.com/')
  assert.deepEqual(p.section_order, ['hero', 'services', 'reviews', 'financing'])
  assert.equal(p.photos.total, 4)
  assert.equal(p.photos.before_first_heading, 1)
  assert.deepEqual(p.photos.per_section, [2, 1, 0, 0])
  assert.equal(p.photos.with_alt, 3)
  assert.equal(p.forms.length, 1)
  assert.equal(p.form_field_count, 5) // hidden and submit are not fields
  assert.equal(p.forms[0].required, 1)
  assert.ok(p.forms[0].has_phone && p.forms[0].has_email)
  assert.equal(p.video.has_video, true)
  assert.deepEqual(p.video.embeds, [{ provider: 'youtube', count: 1 }])
  assert.deepEqual([...p.citations.external_domains].sort(), ['bbb.org', 'other.example'])
  assert.ok(p.citations.review_widgets.includes('bbb'))
  assert.equal(p.citations.rating_markup, true)
  assert.ok(p.citations.schema_types.includes('RoofingContractor'))
  for (const s of ['licensed_insured', 'warranty', 'family_owned', 'emergency', 'years_in_business']) assert.ok(p.trust_signals.includes(s), s)
  assert.equal(p.phone_links, 1)
})

test('analyzePage: headings are cut to 60 chars and scripts are never read as text', () => {
  const long = 'x'.repeat(200)
  const p = B.analyzePage({ url: 'https://a.example/', html: `<h1>${long}</h1><script>var a="<h2>evil</h2>"</script>` })
  assert.equal(p.sections.length, 1)
  assert.equal(p.sections[0].heading.length, 60)
})

test('analyzePage: a page with no form has form_field_count null', () => {
  assert.equal(B.analyzePage({ url: 'https://a.example/', html: '<h1>Hi</h1>' }).form_field_count, null)
})

test('rankByArea groups grid points by compass area and treats rank 20+ as not found', () => {
  const pts = []
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) pts.push({ lat: 38.6 + i * 0.1, lng: -90.4 + j * 0.1, rank: i > 0 ? 1 : 20 })
  const a = B.rankByArea(pts)
  assert.equal(a.points, 25)
  assert.equal(a.found, 10) // only the 10 northern points have a usable rank
  assert.equal(a.top3, 10)
  assert.equal(a.by_area.north.top3, 8) // the corner points belong to east/west
  assert.equal(a.by_area.south.top3, 0)
  assert.equal(a.by_area.south.avg_rank, null)
  assert.equal(B.rankByArea([]).points, 0)
})

test('summarizeGbp reads categories, services, rating', () => {
  const g = B.summarizeGbp({ title: 'A Roofing', categoryName: 'Roofing contractor', categories: ['Roofing contractor', 'Siding contractor'], services: ['Roof repair', { name: 'Gutters' }], totalScore: 4.8, reviewsCount: 120 })
  assert.equal(g.primary_category, 'Roofing contractor')
  assert.deepEqual(g.services, ['Roof repair', 'Gutters'])
  assert.equal(g.rating, 4.8)
})

test('buildBreakdown + summaryMarkdown: aggregates only (no names, no urls)', () => {
  const page = B.analyzePage({ url: 'https://secret-competitor.example/', html: HTML })
  const b = B.buildBreakdown({
    now: new Date('2026-12-01T00:00:00Z'),
    pages: [{ domain: 'secret-competitor.example', page }, { domain: 'two.example', page }],
    gbpItems: [{ title: 'Name One', services: ['Roof repair'] }, { title: 'Name Two', services: ['Roof repair', 'Gutters'] }],
    grids: [{ report_key: 'k', keyword: 'roof repair near me', data_points: [{ lat: 1, lng: 1, rank: 2 }] }],
  })
  assert.equal(b.summary.pages_analyzed, 2)
  assert.equal(b.summary.median_form_fields, 5)
  assert.equal(b.summary.pages_with_video, 2)
  assert.deepEqual(b.summary.common_gbp_services, [{ service: 'roof repair', businesses: 2 }])
  const md = B.summaryMarkdown(b)
  assert.ok(md.includes('Pages analysed: 2'))
  assert.ok(!/secret-competitor|Name One|https?:\/\//.test(md))
})

test('robotsAllows: specific agent group beats *, longest match wins, empty Disallow allows', () => {
  const txt = 'User-agent: *\nDisallow: /private\nAllow: /private/ok\n\nUser-agent: RoofingNearMeMarketBot\nDisallow: /blocked\n'
  assert.equal(R.robotsAllows(txt, '/blocked/x'), false)
  assert.equal(R.robotsAllows(txt, '/private/x'), true) // our own group applies, not *
  assert.equal(R.robotsAllows(txt, '/private/x', 'other'), false)
  assert.equal(R.robotsAllows(txt, '/private/ok/y', 'other'), true)
  assert.equal(R.robotsAllows('User-agent: *\nDisallow:\n', '/anything'), true)
  assert.equal(R.robotsAllows('User-agent: *\nDisallow: /\n', '/x'), false)
  assert.equal(R.robotsAllows('', '/x'), true)
})

test('urlAllowedByRobots: 403 on robots.txt blocks, 404 allows, non-http blocked', async () => {
  const mk = (status, body = '') => async () => new Response(body, { status })
  assert.equal(await R.urlAllowedByRobots('https://a.example/x', mk(403)), false)
  assert.equal(await R.urlAllowedByRobots('https://a.example/x', mk(404)), true)
  assert.equal(await R.urlAllowedByRobots('https://a.example/x', mk(200, 'User-agent: *\nDisallow: /x')), false)
  assert.equal(await R.urlAllowedByRobots('ftp://a.example/x', mk(200)), false)
})

test('cleanDomain accepts public hosts only', () => {
  assert.equal(H.cleanDomain('https://www.Example.com/path'), 'example.com')
  for (const bad of ['localhost', '127.0.0.1', '10.0.0.1', 'a b.com', 'foo', 'x.local']) assert.equal(H.cleanDomain(bad), null, bad)
})
