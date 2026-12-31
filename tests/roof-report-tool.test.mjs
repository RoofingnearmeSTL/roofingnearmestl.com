// roof_report_build (src/lib/mcp/tools-reports.ts): the homeowner Roof System Report and the insurance evidence package
// built for a chat in another app. In-memory fake Supabase and an injected fetch only; nothing real is ever called.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const cache = new Map()
const server = loadTs('src/lib/mcp/server.ts', { cache })
const reports = loadTs('src/lib/mcp/tools-reports.ts', { cache })
const homeownerTpl = loadTs('src/lib/proof-package/homeowner-report.ts', { cache })

// A 1x1 PNG served as the "site logo".
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
function logoFetch(seen = []) {
  return async (url, init) => {
    seen.push({ url: String(url), hasSignal: !!init?.signal, accept: init?.headers?.Accept })
    return { ok: true, status: 200, headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'image/png' : null) }, arrayBuffer: async () => PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength) }
  }
}
const failFetch = async () => { throw new Error('offline') }

async function call(args, { client = null, fetchImpl = logoFetch() } = {}) {
  const r = await server.callTool('roof_report_build', args, { getClient: () => client, fetchImpl, env: {} })
  assert.ok(!('__unknownTool' in r), 'roof_report_build is registered')
  const out = JSON.parse(r.content[0].text)
  return { r, out, isError: r.isError === true, html: r.content[1]?.resource?.text ?? '', resource: r.content[1]?.resource }
}

const photos = (n) => Array.from({ length: n }, (_, i) => ({ file: `att_demo_${String(i + 1).padStart(6, '0')}`, title: `Photo title ${i + 1}`, caption: `Caption ${i + 1}`, ...(i === 0 ? { location: 'Front slope' } : {}) }))

const HOMEOWNER = {
  kind: 'homeowner',
  homeowner: 'John Doe',
  address: '1234 Green Drive',
  city_state_zip: 'St. Louis, MO 63129',
  home: 'Single-family, brick and vinyl siding',
  roof: 'Hip, asphalt shingle, 5:12 pitch',
  inspection_date: '2026-12-01',
  prepared_for: 'John Doe',
  inspected_by: 'Mike Williamson',
  summary: ['Impact marks on shingles in the chalked test squares.', 'Dents on the front gutter and right downspout.'],
  photos: photos(6),
  test_squares: [
    { slope: 'Front', marks: '8', notes: 'Granule loss and bruising' },
    { slope: 'Right', marks: '5', notes: 'Granule loss' },
    { slope: 'Back', marks: '2', notes: 'Isolated marks' },
    { slope: 'Left', marks: '0', notes: 'No marks found' },
  ],
  other_items: [{ map: 'A', item: 'Pipe flashing', noted: 'Rust and open nail holes', cause: 'Age and wear' }, { map: 'B', item: 'Front gutter', noted: 'Dents', cause: 'Impact' }],
  weather: { source: 'Demo weather report 000', storm_date: '2026-11-20', hail_size: '1.75 in', distance: '0.8 miles' },
  ice_barrier: { pitch_rise: 5, overhang_in: 13, wall_thickness_in: 5.75 },
  scope_rows: [{ work: 'Tear-off and deck', included: 'Remove old shingles, inspect deck, replace bad sheathing', quantity: '20 SQ' }, { work: 'Exterior items', included: 'Gutters and downspouts as documented', quantity: 'As needed' }],
}

const EVIDENCE = {
  kind: 'evidence',
  homeowner: 'John Doe',
  address: '1234 Green Drive',
  city_state_zip: 'St. Louis, MO 63129',
  home: 'single-family home',
  roof: 'hip asphalt shingle roof',
  inspection_date: '2026-12-01',
  prepared_for: 'Demo Insurance Company',
  inspected_by: 'Mike Williamson',
  report_type: 'hail',
  claim_number: 'DEMO-0001',
  date_of_loss: '2026-11-20',
  opinion_findings: 'Shows functional hail damage on three slopes.\nHas dented gutters and downspouts.',
  components: { shingles: { findings: 'Bruising inside the test squares.', notes: '' }, gutters: { findings: 'Dents on the front gutter.' } },
  test_squares: HOMEOWNER.test_squares,
  photos: photos(6).map((p, i) => ({ ...p, section: i < 3 ? 'shingles' : 'gutters', width: 1200, height: 900 })),
  hail_map: { report_number: 'DEMO-123', rows: [{ date: '2026-11-20', at_location: '1.75 in', within_1mi: '1.75 in', within_3mi: '2 in', within_10mi: '2 in' }] },
  code_jurisdiction: 'St. Louis County, MO',
  code_edition: '2015 IRC as amended',
  ice_barrier: { pitch_rise: 5, overhang_in: 13, framing: '2x4', cladding: 'vinyl', sheathing_in: 0.5, drywall_in: 0.5, report_date: '2026-12-01' },
  ventilation: { attic_sqft: 1500, intake_nfa: 300, exhaust_nfa: 300, method: 300 },
  manufacturer: { system: 'Demo Shingle System' },
  scope_quantities: { source: 'Demo measurement report', tear_off_sq: '20', shingle_sq: '22', drip_edge_lf: '200' },
  cost_rows: [{ category: 'Shingle System', description: 'New shingles with hip and ridge.' }],
  total_price: '12345',
}

// Everything a browser would load or run from somewhere else.
function assertSelfContained(html) {
  assert.ok(!/<script/i.test(html), 'no script tag')
  assert.ok(!/https?:\/\//i.test(html), 'no http(s) address')
  for (const tag of html.match(/<[a-zA-Z][^>]*>/g) ?? []) assert.ok(!/\son[a-z]+\s*=/i.test(tag.replace(/"[^"]*"/g, '""')), `no inline event handler in ${tag.slice(0, 60)}`)
  assert.ok(!/@import|url\(/i.test(html), 'no css imports or remote fonts')
  for (const m of html.matchAll(/<img[^>]*\ssrc="([^"]*)"/g)) assert.match(m[1], /^(data:image\/png;base64,[A-Za-z0-9+/=]+|\/__attachment__\/[A-Za-z0-9_-]{6,64})$/, `img src ${m[1].slice(0, 40)}`)
  assert.ok(!/<(iframe|object|embed|link|form|base)\b/i.test(html), 'no embeds, links or forms')
}

test('the tool is listed as a read-only, no-database tool with a closed schema', async () => {
  const res = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { getClient: () => null })
  const t = res.result.tools.find((x) => x.name === 'roof_report_build')
  assert.ok(t, 'listed')
  assert.equal(t.annotations.readOnlyHint, true)
  assert.equal(t.inputSchema.additionalProperties, false)
  assert.deepEqual(t.inputSchema.required, ['kind', 'address', 'city_state_zip'])
  assert.deepEqual(t.inputSchema.properties.kind.enum, ['homeowner', 'evidence'])
  assert.equal(t.inputSchema.properties.photos.items.properties.file.pattern, '^[A-Za-z0-9_-]{6,64}$')
  for (const word of ['attachment id', 'Illinois', 'Do not paste', 'ask for it', 'homeowner', 'evidence']) assert.ok(t.description.includes(word), `description mentions ${word}`)
  // no price argument on the homeowner side: the only price field is marked evidence only
  assert.match(t.inputSchema.properties.total_price.description, /^evidence only/)
  assert.ok(!Object.keys(t.inputSchema.properties).some((k) => /price|cost/.test(k) && !/^evidence only/.test(t.inputSchema.properties[k].description)))
  const def = reports.REPORT_TOOLS[0]
  assert.equal(def.needsDb, false)
  assert.equal(def.write, false)
  // the site origin used for the logo is the site's own address
  assert.ok(fs.readFileSync(new URL('../src/lib/site-pages.ts', import.meta.url), 'utf8').includes(`export const SITE_URL = "${reports.REPORT_SITE_ORIGIN}"`))
})

test('homeowner: builds the sample-style report from the arguments and returns text + resource', async () => {
  const seen = []
  const { r, out, html, resource, isError } = await call(HOMEOWNER, { fetchImpl: logoFetch(seen) })
  assert.equal(isError, false)
  assert.equal(r.content.length, 2)
  assert.equal(r.content[0].type, 'text')
  assert.equal(r.content[1].type, 'resource')
  assert.deepEqual(Object.keys(out).sort(), ['kind', 'notes', 'ok', 'pages_hint', 'photos', 'title'])
  assert.equal(out.ok, true)
  assert.equal(out.kind, 'homeowner')
  assert.equal(out.title, 'Roof System Report – 1234 Green Drive, St. Louis, MO 63129')
  assert.equal(out.photos, 6)
  assert.equal(out.pages_hint, 6) // cover, 2 photo pages, findings, weather and code, scope
  assert.ok(!('document' in out) && !r.content[0].text.includes('<html'), 'the HTML is not in the text part')
  assert.deepEqual(Object.keys(resource).sort(), ['mimeType', 'text', 'title', 'uri'])
  assert.equal(resource.uri, 'report://roofingnearmestl/roof-system-report-1234-green-drive-st-louis-mo-63129.html')
  assert.equal(resource.mimeType, 'text/html')
  assert.equal(resource.title, out.title)
  assert.ok(html.startsWith('<!doctype html>'))

  // logo: fetched once from the site's own origin with a timeout signal, then inlined
  assert.deepEqual(seen, [{ url: 'https://www.roofingnearmestl.com/_next/image?url=%2Flogo.png&w=384&q=75', hasSignal: true, accept: 'image/png' }])
  assert.ok(html.includes(`src="data:image/png;base64,${PNG.toString('base64')}"`))
  assert.ok(!html.includes('/logo.png'))

  // photos: host attachment paths, numbered in the order given, three to a page
  const srcs = [...html.matchAll(/<img src="(\/__attachment__\/[^"]+)"/g)].map((m) => m[1])
  assert.deepEqual(srcs, HOMEOWNER.photos.map((p) => `/__attachment__/${p.file}`))
  const sheets = html.split('<section class="sheet">').slice(1)
  assert.equal(sheets.length, 6)
  assert.deepEqual(sheets.map((s) => (s.match(/__attachment__/g) ?? []).length), [0, 3, 3, 0, 0, 0])
  assert.deepEqual(sheets.map((s) => /<h1>([^<]+)<\/h1>/.exec(s)[1]), ['Roof System Report', 'Inspection Photos', 'Inspection Photos', 'Inspection Findings', 'Weather and Code Review', 'Recommended Scope of Work'])
  assert.ok(sheets[1].includes('<span class="num">1</span>') && sheets[2].includes('<span class="num">6</span>'))
  assert.ok(html.includes('Location: Front slope'))
  assert.ok(html.includes('<span>6 / 6</span>'))
  assert.ok(html.includes('RoofingnearmeSTL | Roof System Report | 1234 Green Drive, St. Louis, MO 63129 | www.roofingnearmestl.com'))

  // values from the arguments
  for (const v of ['John Doe', 'Single-family, brick and vinyl siding', 'Hip, asphalt shingle, 5:12 pitch', 'December 1, 2026', 'Mike Williamson, RoofingnearmeSTL', 'Dents on the front gutter and right downspout.', 'Granule loss and bruising', 'Rust and open nail holes', 'Demo weather report 000', 'November 20, 2026', '1.75 in', '0.8 miles', '20 SQ']) {
    assert.ok(html.includes(v), `shows ${v}`)
  }
  // fixed wording from the sample and report-sections.ts
  for (const v of ['What this report covers', 'It does not interpret an insurance policy or decide coverage', 'Telling similar marks apart', 'Roof diagram', 'Shingles by slope', 'Other items', 'Weather records', 'Code items to check', 'Removal of existing roof covering', 'Attic ventilation', 'Repair or replace: three questions', 'Every home gets its own written quote', '10-Year Workmanship Warranty', '<strong>RoofingnearmeSTL</strong><br>Serving the St. Louis Metro', '314-202-7663', '618-612-5192']) {
    assert.ok(html.includes(v), `has ${v}`)
  }
  // ice barrier: the sample's own numbers (5:12, 13 in overhang, 5.75 in wall -> 42.75 in level, 46.31 in sloped, 2 courses)
  for (const v of ['13 in', '5.75 in', '42.75 in', 'Along the slope at 5:12 (x 1.0833)', '46.31 in', 'Result with 36 in wide rolls', '2 courses to cover 46.31 in']) assert.ok(html.includes(v), `ice barrier ${v}`)
  assert.ok(out.notes.some((n) => /standard 36 in roll with a 3\.5 in lap/.test(n)))

  // not a sample, no price
  assert.ok(!/sample/i.test(html), 'no sample wording')
  assert.ok(!/watermark|Photos From Our Work/i.test(html))
  assert.ok(!html.includes('$'), 'no dollar sign anywhere')
  assertSelfContained(html)
})

test('homeowner: empty sections are left out and listed in notes; nothing is filled in', async () => {
  const { out, html } = await call({ kind: 'homeowner', address: '1234 Green Drive', city_state_zip: 'St. Louis, MO 63129' })
  assert.equal(out.photos, 0)
  assert.equal(out.pages_hint, 3) // cover, weather and code (the six standard items), next step
  for (const gone of ['Homeowner', 'Inspection date', 'Inspected by', 'Summary of findings', 'Inspection Photos', 'Inspection Findings', 'Shingles by slope', 'Weather records', 'Ice barrier math', 'Recommended Scope of Work', '<svg']) assert.ok(!html.includes(gone), `no ${gone}`)
  assert.ok(html.includes('<h1>Next Step</h1>'))
  for (const n of ['cover: homeowner', 'cover: inspection date', 'summary of findings', 'inspection photos', 'shingles by slope', 'other items', 'weather records', 'ice barrier math', 'scope of work']) assert.ok(out.notes.some((x) => x.startsWith('left out: ') && x.includes(n)), `notes mention ${n}`)
  // no date, count or name the caller did not give
  assert.ok(!/\b20\d\d\b/.test(html.replace(/<style>[\s\S]*?<\/style>/, '')), 'no year appears')
  // an explicit empty list leaves the code items out too
  const none = await call({ kind: 'homeowner', address: '1234 Green Drive', city_state_zip: 'St. Louis, MO 63129', code_items: [] })
  assert.ok(!none.html.includes('Code items to check'))
  const own = await call({ kind: 'homeowner', address: '1234 Green Drive', city_state_zip: 'St. Louis, MO 63129', code_items: ['drip-edge', 'Gutter apron at the eaves'] })
  assert.ok(own.html.includes('<li>Drip edge at eaves and rakes</li><li>Gutter apron at the eaves</li>'))
  assert.ok(!own.html.includes('Deck condition'))
})

test('homeowner: every value is escaped', async () => {
  const x = '<script>alert(1)</script>"\'&<img src=x onerror=alert(2)>'
  const { html, out, isError } = await call({
    ...HOMEOWNER, homeowner: `Doe ${x}`, home: x, roof: x, prepared_for: x, inspected_by: x, summary: [x],
    photos: [{ file: 'att_demo_000001', title: x, caption: x, location: x }],
    test_squares: [{ slope: 'Front', marks: '8', notes: x }, { slope: '<b>"&', marks: '<b>', notes: 'n' }],
    other_items: [{ map: 'A', item: x, noted: x, cause: x }],
    weather: { source: x, hail_size: '<b>1 in</b>', distance: '<b>', storm_date: '<b>' },
    scope_rows: [{ work: x, included: x, quantity: x }], next_step: x, code_items: [x],
  })
  assert.equal(isError, false, JSON.stringify(out))
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;&amp;&lt;img src=x onerror=alert(2)&gt;'))
  assert.ok(!html.includes('<script>') && !html.includes('<img src=x') && !html.includes('<b>'))
  assertSelfContained(html)
  // an address with markup is escaped in the page and kept out of the file name
  const a = await call({ kind: 'homeowner', address: '12 <b>Elm</b> St', city_state_zip: 'St. Louis, MO 63129' })
  assert.ok(a.html.includes('12 &lt;b&gt;Elm&lt;/b&gt; St') && !a.html.includes('<b>Elm'))
  assert.match(a.resource.uri, /^report:\/\/roofingnearmestl\/[a-z0-9-]+\.html$/)
})

test('photo file references: only host attachment ids, at most 60', async () => {
  for (const file of ['https://example.com/a.jpg', '/etc/passwd', '../x', 'a b c d e f', 'short', 'data:image/png;base64,AAAA', 'x'.repeat(65), 'att"><script>', '', 123456, null]) {
    for (const base of [HOMEOWNER, EVIDENCE]) {
      const { out, isError, r } = await call({ ...base, photos: [{ file }] })
      assert.equal(isError, true, `refused ${String(file).slice(0, 20)}`)
      assert.equal(out.error, 'invalid_input')
      assert.match(out.reason, /^bad_photo_file/)
      assert.equal(r.content.length, 1)
    }
  }
  const ok = await call({ ...HOMEOWNER, photos: [{ file: 'A1b2_C3-d4' }] })
  assert.equal(ok.isError, false)
  assert.ok(ok.html.includes('<img src="/__attachment__/A1b2_C3-d4" alt="Photo 1">'))
  const max = await call({ ...HOMEOWNER, photos: photos(60) })
  assert.equal(max.out.photos, 60)
  assert.equal((max.html.match(/\/__attachment__\//g) ?? []).length, 60)
  const over = await call({ ...HOMEOWNER, photos: photos(61) })
  assert.equal(over.isError, true)
  assert.match(over.out.reason, /^too_many: photos is limited to 60/)
  // image bytes are never accepted in any photo field
  const extra = await call({ ...HOMEOWNER, photos: [{ file: 'att_demo_000001', data: 'AAAA' }] })
  assert.match(extra.out.reason, /^unknown_field/)
})

test('evidence: maps the arguments onto the existing evidence package', async () => {
  const { r, out, html, resource, isError } = await call(EVIDENCE)
  assert.equal(isError, false, JSON.stringify(out))
  assert.equal(r.content.length, 2)
  assert.equal(out.kind, 'evidence')
  assert.equal(out.title, 'Roof System Evidence Package – 1234 Green Drive, St. Louis, MO 63129')
  assert.equal(out.photos, 6)
  assert.ok(Number.isInteger(out.pages_hint) && out.pages_hint >= 6)
  assert.equal(resource.uri, 'report://roofingnearmestl/roof-system-evidence-package-1234-green-drive-st-louis-mo-63129.html')
  assert.equal(resource.mimeType, 'text/html')
  for (const v of [
    'Roof System Evidence Package', 'Construction Report – Hail-Damaged Roof System', 'Demo Insurance Company', 'John Doe', 'DEMO-0001', 'November 20, 2026', 'December 1, 2026',
    'Purpose of This Report', 'Shows functional hail damage on three slopes.', 'A full, code-compliant roof system replacement', 'Bruising inside the test squares.', 'Dents on the front gutter.',
    'Report No. DEMO-123', 'St. Louis County, MO Re-Roofing Requirements', '2015 IRC as amended', 'IRC R908.3', 'Two-Course Requirement', 'Ventilation and Shingle Performance',
    'Demo Shingle System – System Approach', 'approx. 20 squares', 'Quantities from the Demo measurement report.', 'Shingle System', '$12,345.00', 'Inspection Photo Report', 'Photo title 1: Caption 1 (Front slope)', 'CREATED BY Mike Williamson',
  ]) assert.ok(html.includes(v), `shows ${v}`)
  const srcs = [...html.matchAll(/<img src="(\/__attachment__\/[^"]+)"/g)].map((m) => m[1])
  assert.deepEqual(srcs, EVIDENCE.photos.map((p) => `/__attachment__/${p.file}`))
  assert.ok(html.includes(`src="data:image/png;base64,${PNG.toString('base64')}"`))
  // no NOAA lookup, and none of the blank form's convenience defaults
  assert.ok(!html.includes('Storm Reports (NOAA)'))
  assert.ok(!html.includes('Roofr') && !html.includes('Roof Tear-Off &amp; Deck Prep') && !html.includes('Correlation with Observed Damage'))
  assert.ok(out.notes.some((n) => /NOAA storm lookup is not run/.test(n)))
  assert.ok(out.notes.some((n) => /^purpose: the standard starter text/.test(n)))
  assertSelfContained(html)
})

test('evidence: a bare request leaves empty parts out, uses the starter texts and invents nothing', async () => {
  const { out, html, isError } = await call({ kind: 'evidence', address: '1234 Green Drive', city_state_zip: 'St. Louis, MO 63129', opinion_conclusion: 'A repair of the front slope is the reasonable approach.', code_items: [] })
  assert.equal(isError, false)
  assert.ok(html.includes('A repair of the front slope is the reasonable approach.') && !html.includes('A full, code-compliant roof system replacement'))
  for (const gone of ['Inspection-Based Damage Summary', 'Impact Summary', 'Code &amp; Manufacturer Requirements', 'Cost of Roofing System', 'Inspection Photo Report', 'Inspection Dates', 'Roofr']) assert.ok(!html.includes(gone), `no ${gone}`)
  assert.ok(html.includes('Every home gets its own written quote'))
  for (const n of ['inspection findings', 'weather / hail summary', 'ice &amp; water shield'.replace('&amp;', '&'), 'ventilation', 'manufacturer system', 'scope of work', 'cost table and total price', 'photo report']) assert.ok(out.notes.some((x) => x.startsWith('left out: ') && x.includes(n)), `notes mention ${n}`)
  assert.ok(!/\b20\d\d\b/.test(html.replace(/<style>[\s\S]*?<\/style>/, '')), 'no date appears')
  // values are escaped by the existing builder
  const x = await call({ ...EVIDENCE, homeowner: '<script>alert(1)</script>', opinion_findings: '<img src=x onerror=1>', photos: [{ file: 'att_demo_000001', caption: '"><svg onload=1>' }] })
  assert.ok(x.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !x.html.includes('<script>') && !x.html.includes('<svg onload'))
  assertSelfContained(x.html)
})

test('Illinois is exterior-only: roof content is refused, exterior content is built', async () => {
  const IL = { kind: 'homeowner', homeowner: 'Jane Doe', address: '500 Demo Street', city_state_zip: 'Waterloo, IL 62298', inspected_by: 'Mike Williamson' }
  const refused = async (args) => {
    const { out, isError, r } = await call(args)
    assert.equal(isError, true, JSON.stringify(args).slice(0, 120))
    assert.equal(out.error, 'invalid_input')
    assert.match(out.reason, /^illinois_exterior_only: Illinois is exterior-only \(siding, gutters, soffit, fascia\)/)
    assert.equal(r.content.length, 1, 'no document on a refusal')
  }
  await refused({ ...EVIDENCE, city_state_zip: 'Waterloo, IL 62298' })
  await refused({ kind: 'evidence', address: '500 Demo Street', city_state_zip: 'Columbia, Illinois' })
  await refused({ ...IL, test_squares: [{ slope: 'Front', marks: '8' }] })
  await refused({ ...IL, ice_barrier: { pitch_rise: 5, overhang_in: 13, wall_thickness_in: 5.75 } })
  for (const row of [
    { work: 'Shingles', included: 'Architectural' }, { work: 'Tear-off', included: 'Remove old layers' }, { work: 'Replace', included: 'the roof' }, { work: 'Waterproofing', included: 'Underlayment on the rest' },
    { work: 'Ventilation', included: 'Ridge vent' }, { work: 'Waterproofing', included: 'Ice and water shield' }, { work: 'Waterproofing', included: 'Ice & water at eaves' }, { work: 'Sheathing', included: 'Replace bad deck boards' }, { work: 'Reroof', included: 'Full' },
  ]) await refused({ ...IL, scope_rows: [{ work: 'Gutters', included: 'Replace front run' }, row] })
  await refused({ ...IL, summary: ['Impact marks on shingles.'] })
  await refused({ ...IL, other_items: [{ item: 'Shingle blistering', noted: 'Small blisters' }] })
  await refused({ ...IL, code_items: ['Removal of existing roof covering'] })
  await refused({ ...IL, next_step: 'Schedule the roof replacement.' })
  // the state is read from the address line too, and a missing state is not a way around the rule
  await refused({ ...IL, address: '500 Demo Street, Waterloo, IL', city_state_zip: 'Waterloo, IL', test_squares: [{ slope: 'Front', marks: '8' }] })
  const noState = await call({ kind: 'homeowner', address: '500 Demo Street', city_state_zip: 'Waterloo', test_squares: [{ slope: 'Front', marks: '8' }] })
  assert.match(noState.out.reason, /^bad_city_state_zip/)

  const { out, html, isError } = await call({
    ...IL,
    summary: ['Dents on the front gutter and right downspout.', 'Loose soffit panel at the back corner.'],
    photos: photos(2),
    other_items: [{ map: 'A', item: 'Front gutter', noted: 'Dents', cause: 'Impact' }, { item: 'Fascia wrap', noted: 'Bent at the corner', cause: 'Impact' }],
    scope_rows: [
      { work: 'Gutters', included: 'Replace the front run', quantity: '40 LF' }, { work: 'Downspouts', included: 'Replace two', quantity: '2' }, { work: 'Siding', included: 'Replace damaged panels', quantity: 'As needed' },
      { work: 'Soffit and fascia', included: 'Repair the back corner', quantity: 'As needed' }, { work: 'Window screens and wraps', included: 'Replace as documented', quantity: '3' },
    ],
  })
  assert.equal(isError, false, JSON.stringify(out))
  assert.equal(out.title, 'Exterior Report – 500 Demo Street, Waterloo, IL 62298')
  for (const v of ['<h1>Exterior Report</h1>', 'Replace the front run', 'Soffit and fascia', 'Window screens and wraps', '618-612-5192', 'Illinois: siding, gutters, soffit, fascia and wraps.']) assert.ok(html.includes(v), `shows ${v}`)
  // nothing about roofs or shingles anywhere in an Illinois report, and no Missouri roofing line
  const body = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/data:image[^"]+/g, '')
  assert.ok(!/roof|shingle|ice barrier|underlayment/i.test(body.replace(/RoofingnearmeSTL|Roofing Near Me STL LLC|www\.roofingnearmestl\.com/g, '')), 'no roof wording')
  assert.ok(!html.includes('314-202-7663'))
  assert.ok(out.notes.some((n) => /Illinois is exterior-only/.test(n)))
  assertSelfContained(html)

  // Missouri takes the same roof content
  const mo = await call({ ...HOMEOWNER, scope_rows: [{ work: 'Shingles', included: 'Architectural shingles plus hip and ridge caps', quantity: '22 SQ' }] })
  assert.equal(mo.isError, false)
  assert.equal(homeownerTpl.isRoofWork('Gutters', 'Downspouts', 'Siding', 'Soffit', 'Fascia', 'Window screens', 'Wraps', 'Bridge Street', 'Waterproof sealant'), false)
})

// A made-up value, joined at run time so the repository's secret scanner does not read it as a real key.
const FAKE_KEY_LINE = ['api', '_key = ', 'abcdefghijklmnop', '123456'].join('')

test('never a price in the homeowner report; bad, secret and unknown input is refused', async () => {
  const reason = async (args) => { const { out, isError } = await call(args); assert.equal(isError, true, JSON.stringify(out)); return out.reason }
  assert.match(await reason({ ...HOMEOWNER, total_price: '12345' }), /^unknown_field: kind=homeowner does not take total_price/)
  assert.match(await reason({ ...HOMEOWNER, cost_rows: [{ category: 'x' }] }), /^unknown_field/)
  assert.match(await reason({ ...HOMEOWNER, price: '$1' }), /^unknown_field/)
  assert.match(await reason({ ...HOMEOWNER, scope_rows: [{ work: 'Shingles', included: 'New roof for $12,000' }] }), /^no_prices/)
  assert.match(await reason({ ...HOMEOWNER, next_step: 'About 500 per square.' }), /^no_prices/)
  assert.match(await reason({ ...EVIDENCE, summary: ['x'] }), /^unknown_field: kind=evidence does not take summary/)
  assert.match(await reason({ ...HOMEOWNER, kind: 'invoice' }), /^bad_kind/)
  assert.match(await reason({ kind: 'homeowner', city_state_zip: 'St. Louis, MO 63129' }), /^bad_address/)
  assert.match(await reason({ ...HOMEOWNER, summary: [FAKE_KEY_LINE] }), /^looks_like_a_secret/)
  assert.match(await reason({ ...EVIDENCE, opinion_findings: 'Bearer abcdefghijklmnopqrstuvwxyz012345' }), /^looks_like_a_secret/)
  assert.match(await reason({ ...HOMEOWNER, homeowner: 'x'.repeat(121) }), /^too_long: homeowner is limited to 120/)
  assert.match(await reason({ ...HOMEOWNER, summary: Array.from({ length: 13 }, () => 'x') }), /^too_many: summary/)
  assert.match(await reason({ ...HOMEOWNER, summary: 'one line' }), /^bad_summary: must be a list/)
  assert.match(await reason({ ...HOMEOWNER, weather: { source: 'x', radar: 'y' } }), /^unknown_field: weather does not take radar/)
  // measurements are asked for, never assumed
  assert.match(await reason({ ...HOMEOWNER, ice_barrier: { pitch_rise: 5, overhang_in: 13 } }), /^ice_barrier_incomplete: ask the person for framing .*cladding .*sheathing_in, drywall_in/)
  assert.match(await reason({ ...HOMEOWNER, ice_barrier: { overhang_in: 13, wall_thickness_in: 5.75 } }), /^ice_barrier_incomplete: ask the person for pitch_rise/)
  assert.match(await reason({ ...HOMEOWNER, ice_barrier: { pitch_rise: 'steep', overhang_in: 13, wall_thickness_in: 5.75 } }), /^bad_ice_barrier/)
  assert.match(await reason({ ...EVIDENCE, ice_barrier: { pitch_rise: 5, overhang_in: 13, wall_thickness_in: 5.75 } }), /^bad_ice_barrier/)
  assert.match(await reason({ ...EVIDENCE, ventilation: { attic_sqft: 1500 } }), /^ventilation_incomplete: ask the person for intake_nfa, exhaust_nfa/)
  assert.match(await reason({ ...EVIDENCE, report_type: 'flood' }), /^bad_report_type/)
  assert.match(await reason({ ...EVIDENCE, photos: [{ file: 'att_demo_000001', section: 'garage' }] }), /^bad_photo_section/)
})

test('nothing is stored or logged: no database, storage or console use, with or without a client', async () => {
  const client = fakeSupabase({ tables: { departments: [], brain_memory: [], brain_files: [], queue_items: [] } })
  const logged = []
  const real = {}
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) { real[k] = console[k]; console[k] = (...a) => logged.push([k, ...a]) }
  try {
    for (const args of [HOMEOWNER, EVIDENCE, { ...HOMEOWNER, photos: [{ file: 'bad ref' }] }, { ...EVIDENCE, city_state_zip: 'Waterloo, IL 62298' }]) await call(args, { client })
  } finally {
    for (const k of Object.keys(real)) console[k] = real[k]
  }
  assert.deepEqual(logged, [])
  assert.deepEqual(client.calls, [])
  assert.deepEqual(client.storageCalls, [])
  // works with no database at all (needsDb: false)
  const { isError } = await call(HOMEOWNER, { client: null })
  assert.equal(isError, false)
  // the tool source has no store, file system or console access
  const src = fs.readFileSync(new URL('../src/lib/mcp/tools-reports.ts', import.meta.url), 'utf8') + fs.readFileSync(new URL('../src/lib/proof-package/homeowner-report.ts', import.meta.url), 'utf8') + fs.readFileSync(new URL('../src/lib/proof-package/chat-evidence.ts', import.meta.url), 'utf8')
  assert.ok(!/console\.|data-store|node:fs|\.from\(['"`]|\.storage\b|saveFile|memory-store|queue-store/.test(src.replace(/^\s*\/\/.*$/gm, '')))
})

test('logo falls back to the brand name when the fetch fails, is slow to answer or is not an image', async () => {
  const bad = [
    failFetch,
    async () => ({ ok: false, status: 404, headers: { get: () => 'image/png' }, arrayBuffer: async () => PNG.buffer }),
    async () => ({ ok: true, status: 200, headers: { get: () => 'text/html' }, arrayBuffer: async () => PNG.buffer }),
    async () => ({ ok: true, status: 200, headers: { get: () => 'image/png' }, arrayBuffer: async () => new ArrayBuffer(0) }),
    async () => ({ ok: true, status: 200, headers: { get: () => 'image/png' }, arrayBuffer: async () => new ArrayBuffer(reports.LOGO_MAX_BYTES + 1) }),
  ]
  for (const fetchImpl of bad) {
    for (const base of [HOMEOWNER, EVIDENCE]) {
      const { out, html, isError } = await call(base, { fetchImpl })
      assert.equal(isError, false)
      assert.ok(!html.includes('data:image'), 'no inline logo')
      assert.ok(html.includes('RoofingnearmeSTL</span>') || html.includes('<strong style="font-size:18pt">RoofingnearmeSTL</strong>'), 'brand name in text')
      assert.ok(out.notes.some((n) => /^logo: could not be loaded/.test(n)))
      assertSelfContained(html)
    }
  }
})

test('logo: the full-size file is the second try when the resized one does not load', async () => {
  const seen = []
  const good = logoFetch()
  const fetchImpl = async (url, init) => { seen.push(String(url)); if (String(url).includes('/_next/image')) throw new Error('no resizer'); return good(url, init) }
  const { html, out } = await call(HOMEOWNER, { fetchImpl })
  assert.deepEqual(seen, reports.LOGO_PATHS.map((p) => reports.REPORT_SITE_ORIGIN + p))
  assert.ok(html.includes(`src="data:image/png;base64,${PNG.toString('base64')}"`))
  assert.ok(!out.notes.some((n) => /^logo:/.test(n)))
  // the address asked for carries nothing about the customer
  assert.ok(seen.every((u) => !/green|doe|63129/i.test(u)))
})

test('the dispatcher returns text + resource only for a document; other tools are plain text as before', async () => {
  const ctx = { getClient: () => null, env: {} }
  const other = await server.callTool('connections_status', {}, ctx)
  assert.equal(other.content.length, 1)
  assert.deepEqual(Object.keys(other.content[0]).sort(), ['text', 'type'])
  assert.equal(other.content[0].type, 'text')
  assert.equal(typeof JSON.parse(other.content[0].text).total, 'number')
  const needsDb = await server.callTool('folder_list', {}, ctx)
  assert.deepEqual(needsDb, { content: [{ type: 'text', text: JSON.stringify({ error: 'not_set_up', reason: 'supabase', hint: server.callTool && JSON.parse(needsDb.content[0].text).hint }) }], isError: true })
  // through JSON-RPC, exactly the contract shape
  const res = await server.handleMessage({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'roof_report_build', arguments: HOMEOWNER } }, { ...ctx, fetchImpl: logoFetch() })
  const { content, isError } = res.result
  assert.equal(isError, undefined)
  assert.deepEqual(content.map((c) => c.type), ['text', 'resource'])
  const summary = JSON.parse(content[0].text)
  assert.deepEqual(content[1], { type: 'resource', resource: { uri: `report://roofingnearmestl/roof-system-report-1234-green-drive-st-louis-mo-63129.html`, mimeType: 'text/html', title: summary.title, text: content[1].resource.text } })
  // an error from the tool is a single text part marked isError
  const err = await server.handleMessage({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'roof_report_build', arguments: { kind: 'homeowner' } } }, ctx)
  assert.equal(err.result.isError, true)
  assert.equal(err.result.content.length, 1)
})
