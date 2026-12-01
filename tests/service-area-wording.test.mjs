import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

// Mike, Dec 1 2026: each page and form offers the right services for its state. No page has to repeat a disclaimer.
const read = (p) => fs.readFileSync(p, 'utf8')
const code = (t) => t.replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : [])

test('no public copy promises an Illinois roofing date or says roofing is coming soon', () => {
  for (const f of [...walk('src/app'), ...walk('src/components'), ...walk('src/lib')]) {
    if (/roof-estimator|lib\/pricing\.ts|dashboard/.test(f)) continue // the old estimator is on no page
    assert.doesNotMatch(code(read(f)), /roofing (is )?coming soon|IL_COMING_SOON|which we expect soon|january 27/i, f)
  }
})

test('each state offers its own services on the form', async () => {
  const form = read('src/lib/free-inspection.ts') + read('src/lib/business.ts')
  const il = form.match(/IL_LEAD_SERVICES = \[([\s\S]*?)\]/)[1]
  assert.doesNotMatch(il, /roof|leak|storm damage \/ insurance/i)
  for (const s of ['Siding', 'Gutters / Downspouts', 'Soffit & Fascia', 'Trim Wraps']) assert.ok(il.includes(s), s)
  assert.match(form, /MO_ROOFING_SERVICES/)
  const grid = read('src/lib/service-grid.ts')
  assert.doesNotMatch(grid, /ilNote|ilRoofFaq/)
  assert.match(read('src/components/landing-page.tsx'), /defaultState=\{model\.scope === "il-exterior" \? "IL" : roofing \? "MO" : ""\}/)
  // The guard that refuses roofing on Illinois pages is still in place.
  assert.match(read('src/lib/site-pages.ts'), /if \(page\.state === "IL"\) assertIllinoisExteriorOnly/)
})

test('shared pages say the service area once, near the form', () => {
  assert.match(read('src/lib/business.ts'), /"Roofing in Missouri\. Siding, gutters, soffit, fascia, and window wraps in Missouri and Illinois\."/)
  assert.match(read('src/components/project-request.tsx'), /\{!defaultState && <p className=\{t\.hint\}>\{SERVICE_AREA_LINE\}<\/p>\}/)
})

test('edit 1-3 wording: preliminary estimate, one cost-guide title', () => {
  assert.doesNotMatch(read('src/components/cost-fallback.tsx'), /2026 Roof Replacement Cost/)
  assert.match(read('src/components/cost-fallback.tsx'), /How We Estimate Your Roof Replacement Cost/)
  for (const f of ['src/lib/site-pages.ts', 'src/lib/service-grid.ts']) assert.match(read(f), /instant preliminary estimate when you submit/)
})
