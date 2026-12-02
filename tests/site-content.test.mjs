// WP-I: site content blocks, fact gating, titles, redirects. Run: node --test tests/site-content.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadTs } from './helpers/load-ts.mjs'

const cache = new Map()
const blocks = loadTs('src/lib/content-blocks.ts', { cache })
const gated = loadTs('src/lib/gated-pages.ts', { cache })
const pages = loadTs('src/lib/site-pages.ts', { cache })
const grid = loadTs('src/lib/service-grid.ts', { cache })
const { lintContent } = loadTs('src/lib/content-lint.ts', { cache })
const { SITE_FACTS } = loadTs('src/lib/facts.ts', { cache })
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const facts = (over) => ({ ...SITE_FACTS, ...over })
const page = (slug) => pages.sitePages.find((p) => p.slug === slug)
const text = (p) => [p.title, p.description, p.h1, p.intro, ...p.sections.flatMap((s) => [s.heading, s.body, ...(s.bullets ?? [])]), ...p.faqs.flat()].join('\n')

test('every fact is unset today, so nothing gated renders', () => {
  for (const v of Object.values(SITE_FACTS)) assert.equal(v, null)
  for (const slug of ['roof-replacement', 'roof-repair', 'siding', 'gutters-downspouts', 'soffit-fascia']) assert.deepEqual(blocks.factBlocks(slug), [])
  assert.deepEqual(gated.liveGatedPaths(), [])
  assert.equal(gated.crewPage(), null)
  assert.equal(gated.claimDeniedPage(), null)
  assert.equal(gated.checkupPlanPage(), null)
  assert.deepEqual(blocks.factProblems(), {})
})

test('fact blocks appear only on the right pages once a fact is set', () => {
  const f = facts({ senior_discount: 'Seniors 65 and over get 5% off a project.', veteran_discount: 'Veterans get 5% off a project.', repair_coupon: 'Take 10% off a Missouri roof repair. Not combined with insurance claims.', typical_install_time: 'Most roof replacements take one to three days, depending on size, weather and materials.', financing_terms: 'APR 7.99% to 17.99%, terms of 5 to 15 years, no down payment, subject to credit approval.' })
  assert.deepEqual(blocks.factBlocks('roof-replacement', f).map((s) => s.heading), ['Senior and veteran discounts', 'How long a roof replacement takes', 'Financing terms'])
  assert.deepEqual(blocks.factBlocks('roof-repair', f).map((s) => s.heading), ['Senior and veteran discounts', 'Roof repair offer'])
  assert.deepEqual(blocks.factBlocks('siding', f).map((s) => s.heading), ['Financing terms'])
  assert.deepEqual(blocks.factBlocks('storm-damage-insurance', f), [])
})

test('fact wording that breaks the rules is not shown (fail closed) and is reported', () => {
  const bad = (key, value) => { const f = facts({ [key]: value }); assert.equal(blocks.factText(key, f), null, value); assert.ok(blocks.factProblems(f)[key]?.length, value) }
  bad('senior_discount', 'Seniors save $500 on any roof.')
  bad('repair_coupon', 'Repairs from $99 per square')
  bad('typical_install_time', 'Call 314-555-0100 and we start tomorrow')
  bad('typical_install_time', 'See https://example.com/deal')
  bad('senior_discount', 'Illinois roof replacement discount for seniors')
  bad('financing_terms', 'Payments as low as 2% per month')
  bad('financing_terms', 'Financing with a 5 year term, 0% down')
  assert.equal(blocks.factText('financing_terms', facts({ financing_terms: 'Financing is subject to credit approval.' })), 'Financing is subject to credit approval.')
})

test('crew entries are sanitized; photos only from /crew/', () => {
  const f = facts({ crew: [
    { name: 'Alex Example', role: 'Crew lead', bio: 'Born and raised in St. Louis.', photo: '/crew/alex.jpg' },
    { name: 'Sam Example', role: 'Estimator', photo: 'https://evil.example.com/x.jpg' },
    { name: 'Pat Example', role: 'Installer', bio: 'Call 314-555-0111', photo: '/crew/../secret.jpg' },
    { name: '', role: 'x' },
  ] })
  const members = blocks.crewMembers(f)
  assert.equal(members.length, 3)
  assert.equal(members[0].photo, '/crew/alex.jpg')
  assert.equal(members[1].photo, undefined)
  assert.equal(members[2].bio, undefined)
  assert.equal(members[2].photo, undefined)
  assert.deepEqual(gated.liveGatedPaths(f), ['/meet-the-crew'])
  assert.ok(blocks.factProblems(f).crew)
})

test('claim-denied page needs a yes and keeps the no-negotiation stance', () => {
  assert.equal(gated.claimDeniedPage(facts({ claim_denied_page_approved: false })), null)
  const p = gated.claimDeniedPage(facts({ claim_denied_page_approved: true }))
  assert.ok(p)
  assert.deepEqual(lintContent(text(p), { state: 'MO' }).errors, [])
  assert.match(text(p), /not public adjusters/)
  assert.match(text(p), /can't promise a different outcome/)
  assert.deepEqual(gated.liveGatedPaths(facts({ claim_denied_page_approved: true })), ['/insurance-claim-denied'])
})

test('check-up plan page shows only safe wording', () => {
  assert.equal(gated.checkupPlanPage(facts({ checkup_plan: 'One visit a year: we check gutters and flashing and send photos.' })).path, '/check-up-plan')
  assert.equal(gated.checkupPlanPage(facts({ checkup_plan: 'Only $199 a year' })), null)
})

test('gated routes 404 while their fact is unset', () => {
  for (const dir of ['meet-the-crew', 'insurance-claim-denied', 'check-up-plan']) {
    const src = read(`src/app/${dir}/page.tsx`)
    assert.match(src, /if \(!page\) notFound\(\)/, dir)
    assert.match(src, /robots: \{ index: false \}/, dir)
  }
})

test('always-on blocks use verified wording only', () => {
  const all = [blocks.warrantyBlock, blocks.repairOrReplaceBlock, blocks.emergencyRepairBlock(), blocks.repairInsuranceBlock, blocks.insuranceInspectionBlock, blocks.insuranceLimitsBlock, blocks.estimateArrivesBlock('roofing'), blocks.estimateArrivesBlock('exterior')]
  for (const s of all) {
    const r = lintContent([s.heading, s.body, ...(s.bullets ?? [])].join('\n'), { state: 'MO' })
    assert.deepEqual(r.errors, [], s.heading)
  }
  // no invented time in the estimate wording unless Mike sets estimate_turnaround
  assert.doesNotMatch(blocks.estimateArrivesBlock('roofing').body, /within \d|\d+ hours|minutes/i)
  assert.match(blocks.estimateArrivesBlock('roofing', facts({ estimate_turnaround: 'You get it the same day we inspect.' })).body, /same day we inspect/)
})

test('24/7 wording follows covers_24_7', () => {
  assert.equal(blocks.emergencyPhrase(), '24/7 emergency')
  assert.equal(blocks.emergencyPhrase(facts({ covers_24_7: true })), '24/7 emergency')
  assert.equal(blocks.emergencyPhrase(facts({ covers_24_7: false })), 'emergency')
  assert.doesNotMatch(blocks.emergencyRepairBlock(facts({ covers_24_7: false })).body, /24\/7/)
  assert.doesNotMatch(blocks.emergencyAvailable(facts({ covers_24_7: false })), /24\/7/)
})

test('GP-08 warranty block is on /roof-replacement only', () => {
  assert.ok(page('roof-replacement').sections.some((s) => s.heading === 'Our 10-Year Workmanship Warranty'))
  assert.ok(!page('roof-repair').sections.some((s) => s.heading === 'Our 10-Year Workmanship Warranty'))
})

test('GP-09 and GP-14: repair page has the three questions, emergency first, insurance inside', () => {
  const p = page('roof-repair')
  assert.equal(p.sections[0].heading, 'Emergency roof repair and tarping')
  const q = p.sections.find((s) => s.heading.startsWith('Repair or replace?'))
  assert.equal(q.bullets.filter((b) => /^(Does it match|Can you still get it|Can it be repaired)\?/.test(b)).length, 3)
  assert.ok(p.sections.some((s) => /insurance claim/i.test(s.heading)))
  assert.ok(page('storm-damage-insurance').sections.some((s) => /insurance inspection/i.test(s.heading)))
  assert.equal(pages.sitePages.filter((x) => /emergency|insurance-inspection/.test(x.slug)).length, 0, 'no new pages for emergency or insurance inspection')
})

test('GP-10 stays done: the sample report link is on the roofing pages and the insurance question', () => {
  assert.match(read('src/components/site-proof.tsx'), /roofing && <div className="mt-4"><SampleReportLink/)
  assert.match(read('src/app/questions/[slug]/page.tsx'), /will-insurance-pay-for-a-new-roof-in-missouri" && <div className="mt-6"><SampleReportLink/)
})

test('GP-11: repair page owns "repair"; replacement and storm town pages point to each other', () => {
  for (const g of grid.gridPages.filter((x) => x.service.key === 'roof-replacement')) {
    assert.match(text(g), /Roof Repair in/, g.path)
    assert.doesNotMatch(g.intro, /repair/i, g.path)
    assert.doesNotMatch(g.title, /repair/i, g.path)
  }
  for (const g of grid.gridPages.filter((x) => x.service.key === 'storm-damage')) { assert.doesNotMatch(g.title, /repair/i); assert.match(text(g), /Roof Repair in/) }
  for (const g of grid.gridPages.filter((x) => x.service.key === 'roof-repair')) assert.match(text(g), /Roof Replacement page for/)
})

test('GP-12 redirects', () => {
  const cfg = read('next.config.ts')
  assert.match(cfg, /source: "\/gutter-cleaning", destination: "\/gutters-downspouts", permanent: true/)
  assert.match(cfg, /source: "\/about", destination: "\/", permanent: true/)
})

test('GP-13: no page or grid title over 60 characters; descriptions under 160', () => {
  for (const p of pages.sitePages) { assert.ok(p.title.length <= 60, `${p.slug}: ${p.title.length}`); assert.ok(p.description.length <= 160, p.slug) }
  for (const g of grid.gridPages) { assert.ok(g.title.length <= 60, `${g.path}: ${g.title}`); assert.ok(g.description.length <= 160, g.path) }
  assert.equal(new Set(grid.gridPages.map((g) => g.title)).size, grid.gridPages.length, 'grid titles stay unique')
})

test('AL-001: free siding inspection page is exterior-only and works for both states', () => {
  const p = page('free-siding-inspection')
  assert.ok(p)
  assert.equal(p.scope, 'exterior')
  assert.equal(p.defaultService, 'Siding')
  assert.doesNotMatch(text(p).replace(/RoofingnearmeSTL/g, ''), /roof|shingle|tarp/i)
  assert.deepEqual(lintContent(text(p).replace(/RoofingnearmeSTL/g, 'our company'), { state: 'IL' }).errors, [])
  assert.match(text(p), /314-202-7663/)
  assert.match(text(p), /618-612-5192/)
  assert.ok(pages.servicePages.includes(p))
  pages.assertIllinoisExteriorOnly('free-siding-inspection', 'il-exterior', 'Siding', [text(p)])
})

test('WW-001: estimate wording is on the service pages and invents no time', () => {
  for (const slug of ['roof-replacement', 'siding', 'gutters-downspouts', 'soffit-fascia', 'free-siding-inspection']) {
    assert.ok(page(slug).sections.some((s) => s.heading === 'When your estimate arrives'), slug)
  }
})

test('Illinois pages carry none of the roofing blocks', () => {
  for (const p of pages.sitePages.filter((x) => x.state === 'IL')) assert.doesNotMatch(text(p), /emergency roof|tarp/i, p.slug)
  for (const g of grid.gridPages.filter((x) => x.city.state === 'IL')) assert.doesNotMatch(text(g).replace(/RoofingnearmeSTL/g, ''), /\broof(?!line| edge)|tarp|shingle/i, g.path)
})
