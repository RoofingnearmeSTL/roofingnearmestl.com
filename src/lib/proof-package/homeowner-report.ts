// The homeowner "Roof System Report": a real customer's report in the look of the public sample report
// (public/documents/roofingnearmestl-sample-roof-report.pdf). Pure: no browser, network or storage access.
//
// Rules this template keeps:
// - It never invents facts. The only fixed text is explanatory wording that is already in the sample report or in
//   report-sections.ts; every customer value comes from the input, and a section with no data is left out.
// - It never shows a price (the pricing line says how pricing works, nothing else).
// - Illinois is exterior-only: for an Illinois property the roof-only blocks (shingle tables, roof diagram, roof code
//   items, ice barrier math, the shingle repair-or-replace questions) are left out and the heading is "Exterior Report".
//   The tool (src/lib/mcp/tools-reports.ts) refuses roof work for Illinois before this runs; this is the second guard.
// - Every value is escaped, images are only data: or same-site paths, and there is no script or outside address.
import { iceBarrier, type IceBarrierInput } from './ice-barrier'
import { escapeHtml, formatDate, safeImgSrc } from './report'
import { contactBlockHtml, PRICING_LINE, repairOrReplaceHtml, roofDiagramHtml, similarMarksHtml, warrantyFinancingHtml } from './report-sections'

const BRAND = 'RoofingnearmeSTL'
const SITE = 'www.roofingnearmestl.com'
export const PHOTOS_PER_PAGE = 3

/** The six code items the sample report lists (titles only; the local building department decides what applies). */
export const DEFAULT_CODE_ITEMS: readonly string[] = [
  'Removal of existing roof covering',
  'Deck condition',
  'Underlayment and ice barrier',
  'Drip edge at eaves and rakes',
  'Flashing at walls and penetrations',
  'Attic ventilation',
]

/** Words that mean roof repair or replacement work. Used to keep roof work out of Illinois reports. */
export const ROOF_WORK_RE = /shingle|tear[\s-]?off|\b(?:re-?)?roof|underlayment|\bridge|ice\s*(?:and|&|\+|n)\s*water|ice\s+barrier|\bdeck/i
export const isRoofWork = (...texts: string[]): boolean => texts.some((t) => ROOF_WORK_RE.test(t))

export type HomeownerPhoto = { src: string; title: string; caption: string; location: string }
export type HomeownerSlope = { slope: string; marks: string; noted: string }
export type HomeownerItem = { map: string; item: string; noted: string; cause: string }
export type HomeownerScopeRow = { work: string; included: string; quantity: string }

export type HomeownerReport = {
  homeowner: string
  address: string
  cityStateZip: string
  home: string
  roof: string
  inspectionDate: string
  preparedFor: string
  inspectedBy: string
  summary: string[]
  photos: HomeownerPhoto[]
  slopes: HomeownerSlope[]
  otherItems: HomeownerItem[]
  weather: { source: string; stormDate: string; hailSize: string; distance: string }
  /** null = use the sample's six items (never for Illinois); [] = leave the list out. */
  codeItems: string[] | null
  iceBarrier: IceBarrierInput | null
  scope: HomeownerScopeRow[]
  nextStep: string
  illinois: boolean
}

export type HomeownerReportOptions = { logoSrc: string | null }
export type HomeownerReportResult = { html: string; pages: number; omitted: string[] }

const CSS = `
@page { size: letter; margin: 0.5in 0.6in; }
* { box-sizing: border-box; }
body { margin: 0; font: 10pt/1.4 "Segoe UI", Arial, Helvetica, sans-serif; color: #111; background: #fff; }
.sheet { display: flex; flex-direction: column; max-width: 7.3in; min-height: 9.8in; margin: 0 auto; break-after: page; }
.sheet:last-child { break-after: auto; }
.head { display: flex; justify-content: space-between; align-items: flex-end; gap: 12pt; padding-bottom: 6pt; border-bottom: 2.5px solid #29a3dc; margin-bottom: 9pt; }
.head h1 { font-size: 23pt; line-height: 1.1; margin: 0; color: #000; font-weight: 700; }
.head img { height: 0.85in; width: auto; flex: none; }
.head .brand { font-size: 15pt; font-weight: 700; color: #0b6e99; }
.lede { font-size: 12pt; margin: 0 0 6pt; }
h3 { font-size: 12pt; margin: 9pt 0 4pt; color: #0b6e99; }
p { margin: 0 0 5pt; }
ul { margin: 0 0 5pt; padding-left: 18pt; }
li { margin: 0 0 1pt; }
table { width: 100%; border-collapse: collapse; margin: 3pt 0 6pt; font-size: 9.5pt; }
th { background: #000; color: #fff; text-align: left; padding: 4pt 7pt; font-size: 9.5pt; }
td { text-align: left; vertical-align: top; padding: 3.5pt 7pt; border-bottom: 1px solid #d9e2e8; overflow-wrap: anywhere; }
tbody tr:nth-child(even) td { background: #eef6fb; }
tr { break-inside: avoid; }
.note { font-size: 9pt; color: #444; }
.diagram svg { display: block; margin: 0 auto; }
.diagram .note { text-align: center; }
.photo { display: grid; grid-template-columns: 3.35in 1fr; gap: 16pt; break-inside: avoid; margin: 0 0 10pt; }
.photo .img { position: relative; }
.photo img { display: block; width: 100%; height: 2.5in; object-fit: cover; border-radius: 6pt; background: #eef6fb; }
.photo .num { position: absolute; top: 7pt; left: 7pt; background: #fff; border-radius: 3pt; padding: 1pt 7pt; font-weight: 700; font-size: 10pt; }
.photo .body { display: flex; flex-direction: column; }
.photo h3 { margin-top: 2pt; }
.photo .meta { margin-top: auto; font-size: 8.5pt; color: #555; }
.contact { margin-top: 10pt; padding: 8pt 10pt; border-left: 4px solid #29a3dc; background: #eef6fb; }
.contact p { margin: 0; }
.foot { margin-top: auto; padding-top: 6pt; border-top: 1px solid #d9e2e8; display: flex; justify-content: space-between; gap: 12pt; font-size: 8.5pt; color: #555; }
@media screen { body { background: #e2e8f0; } .sheet { background: #fff; padding: 0.5in 0.6in; max-width: 8.5in; margin: 16px auto; box-shadow: 0 1px 4px rgba(0,0,0,.15); } }
@media print { a { color: inherit; text-decoration: none; } }
`

const e = escapeHtml
const has = (s: string) => s.trim() !== ''
const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ''))

function table(headers: string[], rows: string[][]): string {
  return `<table><thead><tr>${headers.map((h) => `<th>${e(h)}</th>`).join('')}</tr></thead><tbody>` +
    rows.map((r) => `<tr>${r.map((c) => `<td>${e(c)}</td>`).join('')}</tr>`).join('') + `</tbody></table>`
}

function list(items: string[]): string {
  return `<ul>${items.map((i) => `<li>${e(i)}</li>`).join('')}</ul>`
}

/** The ice barrier steps as the sample shows them, worked out from the inputs. '' when the inputs do not work. */
export function iceBarrierTableHtml(input: IceBarrierInput): string {
  const r = iceBarrier(input)
  if (!r) return ''
  const factor = Math.sqrt(1 + (input.pitchRise / 12) ** 2).toFixed(4)
  return `<h3>Ice barrier math</h3>` + table(['Step', 'This home'], [
    ['Soffit overhang', `${num(input.overhangIn)} in`],
    ['Wall thickness', `${num(r.wallDepthIn)} in`],
    ['Distance past the warm wall line', '24 in'],
    ['Total level distance', `${num(r.horizontalRunIn)} in`],
    [`Along the slope at ${num(input.pitchRise)}:12 (x ${factor})`, `${num(r.slopedRequiredIn)} in`],
    [`Result with ${num(input.rollWidthIn)} in wide rolls`, `${r.courses} course${r.courses === 1 ? '' : 's'} to cover ${num(r.slopedRequiredIn)} in`],
  ]) + `<p>Where an ice barrier is required, this shows how many courses reach the needed distance.</p>`
}

export function buildHomeownerReportHtml(r: HomeownerReport, opts: HomeownerReportOptions): HomeownerReportResult {
  const il = r.illinois
  const docTitle = il ? 'Exterior Report' : 'Roof System Report'
  const fullAddress = [r.address.trim(), r.cityStateZip.trim()].filter(Boolean).join(', ')
  const omitted: string[] = []
  const logoSrc = opts.logoSrc ? safeImgSrc(opts.logoSrc) : null
  const logo = logoSrc ? `<img src="${e(logoSrc)}" alt="${BRAND}">` : `<span class="brand">${BRAND}</span>`
  const sheets: { title: string; body: string }[] = []

  // ---- 1. Cover -----------------------------------------------------------------------------------------------------
  const details: [string, string][] = [
    ['Homeowner', r.homeowner],
    ['Property address', fullAddress],
    ['Home', r.home],
    ['Roof', r.roof],
    ['Inspection date', has(r.inspectionDate) ? formatDate(r.inspectionDate.trim()) : ''],
    ['Prepared for', r.preparedFor],
    ['Inspected by', has(r.inspectedBy) ? `${r.inspectedBy.trim()}, ${BRAND}` : ''],
  ]
  const shown = details.filter(([, v]) => has(v))
  for (const [k, v] of details) if (!has(v)) omitted.push(`cover: ${k.toLowerCase()} (not given)`)
  const summary = r.summary.filter(has)
  if (!summary.length) omitted.push('summary of findings (none given)')
  sheets.push({
    title: docTitle,
    body: `<p class="lede">${il ? 'Exterior inspection and construction report' : 'Roof inspection and construction report'}</p>` +
      table(['Report detail', 'This home'], shown) +
      `<h3>What this report covers</h3>` +
      list(['Everything we see: damage, age and wear, and what looks fine, with photos.', 'Building code and manufacturer items to check before work starts.', 'A clear scope of work, in plain words.']) +
      `<p>This is a construction report. It does not interpret an insurance policy or decide coverage. Those decisions belong to the insurer.</p>` +
      (summary.length ? `<h3>Summary of findings</h3>${list(summary)}` : '') +
      (il ? '' : similarMarksHtml()),
  })

  // ---- 2. Inspection photos, three to a printed page ------------------------------------------------------------------
  const photos = r.photos.map((ph, i) => ({ ...ph, n: i + 1, safe: safeImgSrc(ph.src) })).filter((ph) => ph.safe)
  if (!photos.length) omitted.push('inspection photos (none given)')
  for (let i = 0; i < photos.length; i += PHOTOS_PER_PAGE) {
    sheets.push({
      title: 'Inspection Photos',
      body: photos.slice(i, i + PHOTOS_PER_PAGE).map((ph) => {
        const title = ph.title.trim() || `Photo ${ph.n}`
        const meta = [has(r.homeowner) ? `Project: ${r.homeowner.trim()}` : '', has(r.inspectedBy) ? `Inspector: ${r.inspectedBy.trim()}` : '', has(ph.location) ? `Location: ${ph.location.trim()}` : ''].filter(Boolean)
        return `<div class="photo"><div class="img"><img src="${e(ph.safe!)}" alt="${e(title)}"><span class="num">${ph.n}</span></div>` +
          `<div class="body"><h3>${e(title)}</h3>${has(ph.caption) ? `<p>${e(ph.caption.trim())}</p>` : ''}` +
          `${meta.length ? `<p class="meta">${meta.map(e).join('<br>')}</p>` : ''}</div></div>`
      }).join(''),
    })
  }

  // ---- 3. Inspection findings -----------------------------------------------------------------------------------------
  const slopes = il ? [] : r.slopes.filter((s) => has(s.slope) && (has(s.marks) || has(s.noted)))
  const items = r.otherItems.filter((o) => has(o.item) || has(o.noted))
  if (!slopes.length) omitted.push(il ? 'roof diagram and shingles by slope (Illinois is exterior-only)' : 'roof diagram and shingles by slope (no test squares given)')
  if (!items.length) omitted.push('other items (none given)')
  if (slopes.length || items.length) {
    const diagram = roofDiagramHtml(slopes.map((s) => ({ slope: s.slope, hits: s.marks })))
    if (slopes.length && !diagram) omitted.push('roof diagram (needs a mark count for a slope named front, right, back or left)')
    sheets.push({
      title: 'Inspection Findings',
      body: (diagram ? `<div class="diagram">${diagram}</div>` : '') +
        (slopes.length ? `<h3>Shingles by slope</h3>${table(['Slope', 'Marks', 'What we noted'], slopes.map((s) => [s.slope, s.marks, s.noted]))}` : '') +
        (items.length ? `<h3>Other items</h3>${table(['Map', 'Item', 'What we noted', 'Likely cause'], items.map((o) => [o.map, o.item, o.noted, o.cause]))}` : ''),
    })
  }

  // ---- 4. Weather and code review -------------------------------------------------------------------------------------
  const weatherRows = ([
    ['Source and report number', r.weather.source],
    ['Storm date', has(r.weather.stormDate) ? formatDate(r.weather.stormDate.trim()) : ''],
    ['Reported hail size', r.weather.hailSize],
    ['Distance from the home', r.weather.distance],
  ] as [string, string][]).filter(([, v]) => has(v))
  const codeItems = (r.codeItems ?? (il ? [] : [...DEFAULT_CODE_ITEMS])).filter(has)
  const ice = !il && r.iceBarrier ? iceBarrierTableHtml(r.iceBarrier) : ''
  if (!weatherRows.length) omitted.push('weather records (none given)')
  if (!codeItems.length) omitted.push(il && r.codeItems === null ? 'code items to check (the standard list is about roofs; Illinois is exterior-only)' : 'code items to check (none given)')
  if (!ice) omitted.push(il ? 'ice barrier math (Illinois is exterior-only)' : 'ice barrier math (inputs not given)')
  if (weatherRows.length || codeItems.length || ice) {
    sheets.push({
      title: 'Weather and Code Review',
      body: (weatherRows.length ? `<h3>Weather records</h3><p>We note the weather source, storm date, hail size and distance from the home. A weather report supports the inspection. It does not prove damage by itself.</p>${table(['Item', 'Recorded'], weatherRows)}` : '') +
        (codeItems.length ? `<h3>Code items to check</h3><p>Requirements depend on the city or county and the code edition in force. Confirm them with the local building department.</p>${list(codeItems)}` : '') +
        ice +
        (il ? '' : `<h3>Details that can affect a repair</h3><p><strong>Overlaps:</strong> underlayment and drip edge should lap so water sheds. <strong>Flashing:</strong> can it be tied in without disturbing what is sound?</p>`),
    })
  }

  // ---- 5. Recommended scope of work (always the last page: it carries the contact block) -----------------------------
  const scope = r.scope.filter((s) => has(s.work) || has(s.included))
  if (!scope.length) omitted.push('recommended scope of work table (no rows given)')
  sheets.push({
    title: scope.length ? 'Recommended Scope of Work' : 'Next Step',
    body: (scope.length ? table(['Work', 'What is included', 'Quantity'], scope.map((s) => [s.work, s.included, s.quantity])) : '') +
      (il ? '' : repairOrReplaceHtml()) +
      `<h3>Pricing</h3><p>${e(PRICING_LINE)}</p>` +
      warrantyFinancingHtml() +
      `<h3>Next step</h3><p>${has(r.nextStep) ? `${e(r.nextStep.trim())} ` : ''}Contact details and service areas are below.</p>` +
      (has(r.inspectedBy) ? `<p><strong>${e(r.inspectedBy.trim())}</strong>, ${BRAND}</p>` : '') +
      contactBlockHtml(il),
  })

  const total = sheets.length
  const context = [BRAND, docTitle, fullAddress, SITE].filter(Boolean).map(e).join(' | ')
  const body = sheets.map((s, i) =>
    `<section class="sheet"><div class="head"><h1>${e(s.title)}</h1>${logo}</div>\n${s.body}\n<div class="foot"><span>${context}</span><span>${i + 1} / ${total}</span></div></section>`).join('\n')

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>${e(`${docTitle} – ${fullAddress || 'Property'}`)}</title><style>${CSS}</style></head>
<body>
${body}
</body></html>`
  return { html, pages: total, omitted }
}
