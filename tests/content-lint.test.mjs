import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'

const { lintContent, lintFact, COMPETITOR_NAMES } = loadTs('src/lib/content-lint.ts')
const bad = (text, opts, re) => {
  const r = lintContent(text, opts)
  assert.equal(r.ok, false, `expected "${text}" to fail`)
  assert.ok(r.errors.some((e) => re.test(e)), `expected ${re} in ${JSON.stringify(r.errors)}`)
}
const good = (text, opts) => { const r = lintContent(text, opts); assert.deepEqual(r.errors, [], text); assert.equal(r.ok, true) }

test('clean, verified wording passes', () => {
  good('We install Owens Corning, CertainTeed, TAMKO and IKO shingles. 10-Year Workmanship Warranty. Call 314-202-7663 for a free inspection.', { state: 'MO' })
  good('Siding and gutters in Waterloo, Illinois. Call (618) 612-5192. Insured: general liability $1M per occurrence / $2M aggregate.', { state: 'IL' })
  good('Born & raised in St. Louis. Local, not storm chasers. Visit https://www.roofingnearmestl.com/free-inspection', { state: 'MO' })
  good('')
})

test('Illinois exterior-only rule', () => {
  bad('Free roof replacement estimate for Belleville', { state: 'IL' }, /illinois_roofing/)
  bad('Any roofing mention at all', { state: 'IL' }, /illinois_roofing/)
  bad('Roof in the metro example', { state: 'METRO' }, /illinois_roofing/)
  bad('Roof replacement quote in Waterloo, IL', {}, /illinois_roofing/)
  bad('Roofing coming soon after IL license', { state: 'MO' }, /illinois_roofing_promise/)
  bad('We will offer roofing once the Illinois roofing license arrives', { state: 'IL' }, /illinois_roofing/)
  good('Gutter cleaning and siding repair in Illinois', {})
  good('Roof repair and tarping in Ballwin, Missouri', {})
})

test('prices, discounts and offers', () => {
  bad('Roofs from $450', { state: 'MO' }, /dollar_amount/)
  bad('Only 5,000 dollars', {}, /dollar_amount/)
  bad('Pricing is $450-$750/SQ', {}, /dollar_amount|per_square/)
  bad('about 450 per square', {}, /per_square_price/)
  bad('Premium from the low end', {}, /per_square_price/)
  bad('Save 10% off this month', {}, /invented_discount/)
  bad('Senior discount available', {}, /invented_offer/)
  bad('Use our coupon', {}, /invented_coupon/)
  bad('Free gutter guards with every job', {}, /invented_free_offer/)
  good('Senior discount available', { allow: ['discount'] })
  good('Repair coupon', { allow: ['coupon'] })
})

test('phone numbers: only the two business lines, any format', () => {
  good('Call 314.202.7663 or +1 618 612 5192 or (314) 202-7663')
  bad('Call 314-555-0123', {}, /other_phone_number/)
  bad('Text 618-555-0199 now', {}, /other_phone_number/)
})

test('never-claim list and invented numbers', () => {
  for (const t of ['We are GAF Certified', 'Owens Corning Preferred contractor', 'Certified installer of everything', 'BBB A+ rated', '500+ roofs installed', "We carry workers' comp", 'workers compensation covered', 'Lowest price in town', 'Lifetime warranty', 'Insurance will pay for it', '120 five-star reviews', '4.9 stars on Google', '$2M liability coverage']) {
    assert.equal(lintContent(t).ok, false, t)
  }
  good('5.0★ on Google')
})

test('competitor names, markup and outside links', () => {
  assert.ok(COMPETITOR_NAMES.includes('John Beal'))
  bad('Better than John Beal Roofing', {}, /competitor_name/)
  bad('Switch from tesson today', {}, /competitor_name/)
  bad('<script>alert(1)</script>', {}, /forbidden_markup/)
  bad('<iframe src="x"></iframe>', {}, /forbidden_markup/)
  bad('<a onclick="x()">hi</a>', {}, /forbidden_markup/)
  bad('See https://example.com/offer', {}, /outside_link/)
  bad('See www.other-roofer.com', {}, /outside_link/)
  bad('Mail me http://roofingnearmestl.com.evil.com/x', {}, /outside_link/)
  good('See https://roofingnearmestl.com/roof-repair and https://www.roofingnearmestl.com/', { state: 'MO' })
})

test('protocol-relative links ("//host") count as outside links in href, src and url()', () => {
  bad('<a href="//evil-roof-deals.example/x">deal</a>', {}, /outside_link: "\/\/evil-roof-deals\.example/)
  bad('<img src="//cdn.evil.example/p.png" />', {}, /outside_link: "\/\/cdn\.evil\.example/)
  bad("background: url(//px.tracker.example.net/p.gif)", {}, /outside_link/)
  bad('s.src = "//cdn.tracker.example.net/t.js"', {}, /outside_link/)
  good('<a href="//www.roofingnearmestl.com/roof-repair">repair</a>', { state: 'MO' })
  good('Most roofs take one to two days. Call 314-202-7663 // or request online', { state: 'MO' })
})

test('owner facts: discount and coupon wording is allowed for those keys; dollar amounts and the usual rules still apply', () => {
  assert.deepEqual(lintFact('senior_discount', '10% off labor for homeowners 65 and older.').errors, [])
  assert.deepEqual(lintFact('repair_coupon', 'Take 10% off a Missouri roof repair. One coupon per household.').errors, [])
  assert.deepEqual(lintFact('checkup_plan', 'A spring and a fall visit: gutters cleared, roof checked, photos sent.').errors, [])
  assert.ok(lintFact('repair_coupon', '$100 off any roof repair').errors.some((e) => /dollar_amount/.test(e)))
  assert.ok(lintFact('checkup_plan', 'Yearly check-up for $149').errors.some((e) => /dollar_amount/.test(e)))
  assert.ok(lintFact('checkup_plan', 'Get 10% off with the plan').errors.some((e) => /invented_discount/.test(e)))
  assert.ok(lintFact('repair_coupon', '10% off, call 314-555-0188').errors.some((e) => /other_phone_number/.test(e)))
  assert.ok(lintFact('repair_coupon', '10% off at https://deals.example').errors.some((e) => /outside_link/.test(e)))
  assert.ok(lintFact('typical_install_time', 'x'.repeat(701)).errors.some((e) => /too_long/.test(e)))
  assert.ok(lintFact('typical_install_time', 'One <b>day</b>').errors.some((e) => /markup/.test(e)))
  assert.ok(lintFact('crew', [{ name: 'Sam', role: 'Lead', bio: 'Former John Beal installer' }]).errors.some((e) => /competitor_name/.test(e)))
  assert.ok(lintFact('crew', [{ name: 'Sam', role: 'r'.repeat(121) }]).errors.some((e) => /too_long/.test(e)))
  assert.deepEqual(lintFact('covers_24_7', true).errors, [])
  assert.deepEqual(lintFact('crew', [{ name: 'Sam Example', role: 'Crew lead' }]).errors, [])
  // the 'amount' allowance exists for when Mike decides money facts may name his own figure (not switched on)
  assert.deepEqual(lintContent('$100 off any repair', { allow: ['amount'] }).errors, [])
  assert.ok(lintContent('$1,500 off', { allow: ['amount'] }).errors.some((e) => /dollar_amount/.test(e)))
})

test('financing terms: a trigger term needs the APR and the term (Reg Z)', () => {
  assert.ok(lintFact('financing_terms', 'Payments as low as 2% per month').errors.some((e) => /full disclosure/.test(e)))
  assert.ok(lintFact('financing_terms', 'Financing with a 5 year term, 0% down').errors.some((e) => /APR/.test(e)))
  assert.deepEqual(lintFact('financing_terms', 'APR 7.99% to 17.99%, terms of 5 to 15 years, no down payment, subject to credit approval.').errors, [])
  assert.deepEqual(lintFact('financing_terms', 'Financing is subject to credit approval.').errors, [])
})

test('errors are short excerpts, never the whole text', () => {
  const long = 'x '.repeat(300) + '$99999 ' + 'y '.repeat(300)
  const r = lintContent(long)
  assert.ok(r.errors.every((e) => e.length < 120))
})
