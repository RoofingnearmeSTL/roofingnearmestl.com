import { CODE_ITEM_IDS, evidencePackageFromChat, type ChatEvidenceInput, type ChatIceBarrier } from '../proof-package/chat-evidence'
import { CODE_LIBRARY, ST_LOUIS_COUNTY_LIBRARY } from '../proof-package/code-library'
import { buildHomeownerReportHtml, isRoofWork, type HomeownerReport } from '../proof-package/homeowner-report'
import { CLADDING, FRAMING, iceBarrier, numberFrom, type IceBarrierInput } from '../proof-package/ice-barrier'
import { COMPONENTS, REPORT_TYPES, type ComponentId, type ReportType } from '../proof-package/model'
import { buildReportHtml, isIllinois } from '../proof-package/report'
import { ToolInputError, refuseSecrets, type Args, type ToolCtx, type ToolDef } from './tools-shared'

// roof_report_build: builds a roof report as one self-contained HTML document for a chat in another app (the host).
// Two kinds: the homeowner "Roof System Report" (the look of the public sample report) and the insurance "Roof System
// Evidence Package" (the same document the dashboard builder makes).
//
// The owner's rules, enforced here in code:
// - Nothing is stored or logged. No database, storage, memory, file or queue write, and no console output. The names
//   and addresses in the arguments are used to build the document and are returned to the caller only.
// - Illinois is exterior-only. An Illinois address cannot get the evidence package (a roof replacement document), and a
//   homeowner report for Illinois cannot carry test squares, shingle findings, ice barrier math or roof scope rows.
// - Never invent facts. Values come from the arguments; the templates add only fixed explanatory wording.
// - The homeowner report never shows a price and takes no price argument.
// - Photos stay with the host app. This server never receives image bytes: each photo is an opaque attachment id and
//   is written as <img src="/__attachment__/{id}">, which the host swaps for its own image address.

// The public site (SITE_URL in src/lib/site-pages.ts). The logo is read from here and inlined, because the report is
// viewed on another site where a relative /logo.png would not load. The site's own image resizer is asked first: the
// full-size logo is about 390 KB and the report repeats it on every page, the resized one is under 20 KB.
export const REPORT_SITE_ORIGIN = 'https://www.roofingnearmestl.com'
export const LOGO_PATHS: readonly string[] = ['/_next/image?url=%2Flogo.png&w=384&q=75', '/logo.png']
const LOGO_TIMEOUT_MS = 4000
export const LOGO_MAX_BYTES = 200_000

export const ATTACHMENT_REF_RE = /^[A-Za-z0-9_-]{6,64}$/
export const ATTACHMENT_PATH = '/__attachment__/'
export const MAX_PHOTOS = 60
const MAX_ROWS = 40
const STATE_RE = /(^|[\s,])(MO|Mo\.?|Missouri|IL|Ill\.?|Illinois)(\s+\d{5}(-\d{4})?)?\s*$/i
const PRICE_RE = /\$\s?\d|\b\d[\d,.]*\s*(?:dollars|usd)\b|\bper\s+sq(?:uare)?\b/i
const IL_REASON = 'illinois_exterior_only: Illinois is exterior-only (siding, gutters, soffit, fascia). '

const COMPONENT_IDS = COMPONENTS.map((c) => c.id) as readonly ComponentId[]
const REPORT_TYPE_IDS = REPORT_TYPES.map((t) => t.id) as readonly ReportType[]
const FRAMING_IDS = FRAMING.map((f) => f.id).filter((id) => id !== 'other')
const CLADDING_IDS = CLADDING.map((c) => c.id).filter((id) => id !== 'other')

const SHARED_KEYS = ['kind', 'homeowner', 'address', 'city_state_zip', 'home', 'roof', 'inspection_date', 'prepared_for', 'inspected_by', 'photos', 'test_squares', 'code_items', 'ice_barrier'] as const
const HOMEOWNER_KEYS = ['summary', 'other_items', 'weather', 'scope_rows', 'next_step'] as const
const EVIDENCE_KEYS = [
  'report_type', 'claim_number', 'date_of_loss', 'inspection_date_end', 'phone', 'email', 'purpose', 'opinion_findings', 'opinion_conclusion', 'components', 'hail_map',
  'correlation', 'code_jurisdiction', 'code_edition', 'ventilation', 'manufacturer', 'scope_quantities', 'cost_rows', 'total_price', 'cost_note', 'flashing_note',
] as const

// ---- argument readers: a wrong type or an over-long value is refused, never silently cut (a cut value is a wrong fact) ----
const bad = (reason: string) => new ToolInputError(reason)

function text(v: unknown, field: string, max: number, multiline = false): string {
  if (v === undefined || v === null) return ''
  const raw = typeof v === 'number' && Number.isFinite(v) ? String(v) : v
  if (typeof raw !== 'string') throw bad(`bad_${field}: must be text`)
  const clean = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
  const out = multiline ? clean.trim() : clean.replace(/\s+/g, ' ').trim()
  if (out.length > max) throw bad(`too_long: ${field} is limited to ${max} characters`)
  return out
}

function obj(v: unknown, field: string, keys: readonly string[]): Args {
  if (v === undefined || v === null) return {}
  if (typeof v !== 'object' || Array.isArray(v)) throw bad(`bad_${field}: must be an object`)
  const unknown = Object.keys(v as Args).filter((k) => !keys.includes(k))
  if (unknown.length) throw bad(`unknown_field: ${field} does not take ${unknown.slice(0, 5).join(', ')}`)
  return v as Args
}

function arr(v: unknown, field: string, maxItems: number): unknown[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) throw bad(`bad_${field}: must be a list`)
  if (v.length > maxItems) throw bad(`too_many: ${field} is limited to ${maxItems} items`)
  return v
}

const textList = (v: unknown, field: string, maxItems: number, maxLen: number): string[] => arr(v, field, maxItems).map((x) => text(x, field, maxLen)).filter(Boolean)

function oneOf<T extends string>(v: unknown, field: string, allowed: readonly T[], def: T): T {
  if (v === undefined || v === null || v === '') return def
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) throw bad(`bad_${field}: use one of ${allowed.join(', ')}`)
  return v as T
}

function strings(v: unknown, out: string[] = [], depth = 0): string[] {
  if (typeof v === 'string') out.push(v)
  else if (v && typeof v === 'object' && depth < 6) for (const x of Object.values(v as Args)) strings(x, out, depth + 1)
  return out
}

// ---- shared pieces ----
type PhotoArg = { file: string; section: ComponentId; title: string; caption: string; location: string; width: number; height: number }

function readPhotos(v: unknown): PhotoArg[] {
  return arr(v, 'photos', MAX_PHOTOS).map((raw, i) => {
    const p = obj(raw, `photos[${i}]`, ['file', 'section', 'title', 'caption', 'location', 'width', 'height'])
    if (typeof p.file !== 'string' || !ATTACHMENT_REF_RE.test(p.file)) {
      throw bad(`bad_photo_file: photos[${i}].file must be an attachment id from the app (6 to 64 letters, digits, _ or -), not a link, a path or image data`)
    }
    const dim = (x: unknown, def: number) => (typeof x === 'number' && Number.isInteger(x) && x > 0 && x <= 20000 ? x : def)
    return {
      file: p.file,
      section: oneOf(p.section, 'photo_section', COMPONENT_IDS, 'other'),
      title: text(p.title, 'photo_title', 120),
      caption: text(p.caption, 'photo_caption', 400),
      location: text(p.location, 'photo_location', 120),
      width: dim(p.width, 1600),
      height: dim(p.height, 1200),
    }
  })
}

function readSquares(v: unknown): { slope: string; hits: string; notes: string }[] {
  return arr(v, 'test_squares', 12).map((raw, i) => {
    const t = obj(raw, `test_squares[${i}]`, ['slope', 'marks', 'notes'])
    return { slope: text(t.slope, 'test_square_slope', 40), hits: text(t.marks, 'test_square_marks', 20), notes: text(t.notes, 'test_square_notes', 300) }
  })
}

const ICE_KEYS = ['pitch_rise', 'overhang_in', 'wall_thickness_in', 'framing', 'framing_in', 'cladding', 'cladding_in', 'sheathing_in', 'drywall_in', 'roll_width_in', 'lap_in', 'report_date', 'notes'] as const

// The ice barrier inputs. Wall measurements are never assumed: a missing one is asked for. The roll width and lap fall
// back to the standard 36 in roll with a 3.5 in lap, and the report prints the roll width it used.
function readIceBarrier(v: unknown, kind: 'homeowner' | 'evidence', notes: string[]): { chat: ChatIceBarrier; input: IceBarrierInput } | null {
  if (v === undefined || v === null) return null
  const a = obj(v, 'ice_barrier', ICE_KEYS)
  const n = (k: (typeof ICE_KEYS)[number]) => text(a[k], `ice_barrier_${k}`, 12)
  const wall = n('wall_thickness_in')
  const framing = a.framing === undefined || a.framing === null || a.framing === '' ? '' : oneOf(a.framing, 'ice_barrier_framing', FRAMING_IDS, FRAMING_IDS[0])
  const cladding = a.cladding === undefined || a.cladding === null || a.cladding === '' ? '' : oneOf(a.cladding, 'ice_barrier_cladding', CLADDING_IDS, CLADDING_IDS[0])
  const missing: string[] = []
  if (!n('pitch_rise')) missing.push('pitch_rise')
  if (!n('overhang_in')) missing.push('overhang_in')
  if (kind === 'evidence' && wall !== '') throw bad('bad_ice_barrier: the evidence package lists the wall parts; give framing, cladding, sheathing_in and drywall_in instead of wall_thickness_in')
  const wholeWall = kind === 'homeowner' && wall !== ''
  if (!wholeWall) {
    if (!framing && !n('framing_in')) missing.push('framing (or framing_in)')
    if (!cladding && !n('cladding_in')) missing.push('cladding (or cladding_in)')
    if (!n('sheathing_in')) missing.push('sheathing_in')
    if (!n('drywall_in')) missing.push('drywall_in')
  }
  if (missing.length) {
    throw bad(`ice_barrier_incomplete: ask the person for ${missing.join(', ')}${kind === 'homeowner' ? ' (or the whole wall_thickness_in)' : ''}; do not guess these`)
  }
  if (!n('roll_width_in') || !n('lap_in')) notes.push(`ice barrier: used the standard ${n('roll_width_in') || '36'} in roll with a ${n('lap_in') || '3.5'} in lap (not given)`)
  const chat: ChatIceBarrier = {
    pitchRise: n('pitch_rise'), overhangIn: n('overhang_in'),
    framing: framing || 'other', framingIn: framing ? '' : n('framing_in'),
    cladding: cladding && !n('cladding_in') ? cladding : 'other', claddingIn: n('cladding_in'),
    sheathingIn: n('sheathing_in'), drywallIn: n('drywall_in'),
    rollWidthIn: n('roll_width_in') || '36', lapIn: n('lap_in') || '3.5',
    reportDate: text(a.report_date, 'ice_barrier_report_date', 40), notes: text(a.notes, 'ice_barrier_notes', 1000, true),
  }
  const f = (x: string) => numberFrom(x, NaN)
  const input: IceBarrierInput = wholeWall
    ? { pitchRise: f(chat.pitchRise), overhangIn: f(chat.overhangIn), claddingIn: f(wall), sheathingIn: 0, framingIn: 0, drywallIn: 0, rollWidthIn: f(chat.rollWidthIn), lapIn: f(chat.lapIn) }
    : {
        pitchRise: f(chat.pitchRise), overhangIn: f(chat.overhangIn),
        claddingIn: chat.cladding === 'other' ? f(chat.claddingIn) : CLADDING.find((c) => c.id === chat.cladding)?.inches ?? NaN,
        sheathingIn: f(chat.sheathingIn),
        framingIn: chat.framing === 'other' ? f(chat.framingIn) : FRAMING.find((x) => x.id === chat.framing)?.inches ?? NaN,
        drywallIn: f(chat.drywallIn), rollWidthIn: f(chat.rollWidthIn), lapIn: f(chat.lapIn),
      }
  if (!iceBarrier(input)) throw bad('bad_ice_barrier: the measurements must be numbers, with a pitch above 0 and a roll 12 to 72 in wide that is wider than the lap')
  return { chat, input }
}

function slug(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '') || 'property'
}

// The site logo as an inline image. null on any failure, or when the only copy that loads is too big to repeat on
// every page (the report then shows the brand name in text). One time limit covers both tries.
async function fetchLogo(ctx?: ToolCtx): Promise<string | null> {
  const doFetch = ctx?.fetchImpl ?? fetch
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), LOGO_TIMEOUT_MS)
  try {
    for (const path of LOGO_PATHS) {
      try {
        const res = await doFetch(REPORT_SITE_ORIGIN + path, { signal: ac.signal, headers: { Accept: 'image/png' } })
        if (!res.ok) continue
        const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
        if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) continue
        const bytes = Buffer.from(await res.arrayBuffer())
        if (bytes.length === 0 || bytes.length > LOGO_MAX_BYTES) continue
        return `data:${type};base64,${bytes.toString('base64')}`
      } catch {
        if (ac.signal.aborted) return null
      }
    }
    return null
  } finally {
    clearTimeout(timer)
  }
}

// ---- kind = homeowner ----
function homeownerFromArgs(args: Args, base: Base, notes: string[]): HomeownerReport {
  const il = base.illinois
  const squares = readSquares(args.test_squares)
  const ice = readIceBarrier(args.ice_barrier, 'homeowner', notes)
  const summary = textList(args.summary, 'summary', 12, 300)
  const otherItems = arr(args.other_items, 'other_items', MAX_ROWS).map((raw, i) => {
    const o = obj(raw, `other_items[${i}]`, ['map', 'item', 'noted', 'cause'])
    return { map: text(o.map, 'other_item_map', 3), item: text(o.item, 'other_item', 120), noted: text(o.noted, 'other_item_noted', 300), cause: text(o.cause, 'other_item_cause', 200) }
  })
  const w = obj(args.weather, 'weather', ['source', 'storm_date', 'hail_size', 'distance'])
  const scope = arr(args.scope_rows, 'scope_rows', MAX_ROWS).map((raw, i) => {
    const r = obj(raw, `scope_rows[${i}]`, ['work', 'included', 'quantity'])
    return { work: text(r.work, 'scope_work', 120), included: text(r.included, 'scope_included', 400), quantity: text(r.quantity, 'scope_quantity', 80) }
  })
  const codeItems = args.code_items === undefined || args.code_items === null
    ? null
    : textList(args.code_items, 'code_items', 20, 300).map((t) => [...CODE_LIBRARY, ...ST_LOUIS_COUNTY_LIBRARY].find((c) => c.id === t)?.title ?? t)
  const nextStep = text(args.next_step, 'next_step', 300)

  if (il) {
    const refuse = (what: string) => bad(`${IL_REASON}Remove ${what} from this Illinois report.`)
    if (squares.length) throw refuse('the test squares and shingle findings (test_squares)')
    if (ice) throw refuse('the ice barrier math (ice_barrier)')
    if (scope.some((r) => isRoofWork(r.work, r.included, r.quantity))) throw refuse('the roof work rows (scope_rows); gutters, downspouts, siding, soffit, fascia, screens and wraps are fine')
    if (codeItems?.some((c) => isRoofWork(c))) throw refuse('the roof code items (code_items)')
    if (summary.some((s) => isRoofWork(s))) throw refuse('the roof and shingle findings (summary)')
    if (otherItems.some((o) => isRoofWork(o.item, o.noted, o.cause))) throw refuse('the roof and shingle findings (other_items)')
    if (isRoofWork(nextStep)) throw refuse('the roof work wording (next_step)')
  }

  return {
    homeowner: base.homeowner, address: base.address, cityStateZip: base.cityStateZip, home: base.home, roof: base.roof,
    inspectionDate: base.inspectionDate, preparedFor: base.preparedFor, inspectedBy: base.inspectedBy,
    summary,
    photos: base.photos.map((p) => ({ src: ATTACHMENT_PATH + p.file, title: p.title, caption: p.caption, location: p.location })),
    slopes: squares.map((t) => ({ slope: t.slope, marks: t.hits, noted: t.notes })),
    otherItems,
    weather: { source: text(w.source, 'weather_source', 200), stormDate: text(w.storm_date, 'weather_storm_date', 40), hailSize: text(w.hail_size, 'weather_hail_size', 60), distance: text(w.distance, 'weather_distance', 60) },
    codeItems,
    iceBarrier: ice?.input ?? null,
    scope,
    nextStep,
    illinois: il,
  }
}

// ---- kind = evidence ----
function evidenceFromArgs(args: Args, base: Base, notes: string[]): ChatEvidenceInput {
  const long = (k: string, max = 4000) => text(args[k], k, max, true)
  const optional = (k: string, max = 4000) => (typeof args[k] === 'string' && (args[k] as string).trim() ? long(k, max) : undefined)
  const comps = obj(args.components, 'components', COMPONENT_IDS)
  const components: ChatEvidenceInput['components'] = {}
  for (const id of COMPONENT_IDS) {
    if (comps[id] === undefined || comps[id] === null) continue
    const c = obj(comps[id], `components.${id}`, ['findings', 'notes'])
    components[id] = { findings: text(c.findings, `${id}_findings`, 4000, true), notes: text(c.notes, `${id}_notes`, 4000, true) }
  }
  const hm = obj(args.hail_map, 'hail_map', ['report_number', 'verification_code', 'report_date', 'notes', 'rows'])
  const ice = readIceBarrier(args.ice_barrier, 'evidence', notes)
  let ventilation: ChatEvidenceInput['ventilation'] = null
  if (args.ventilation !== undefined && args.ventilation !== null) {
    const v = obj(args.ventilation, 'ventilation', ['attic_sqft', 'intake_nfa', 'exhaust_nfa', 'method', 'notes'])
    const need = (['attic_sqft', 'intake_nfa', 'exhaust_nfa'] as const).filter((k) => text(v[k], `ventilation_${k}`, 12) === '')
    if (need.length) throw bad(`ventilation_incomplete: ask the person for ${need.join(', ')}; do not guess these`)
    const nums = (['attic_sqft', 'intake_nfa', 'exhaust_nfa'] as const).map((k) => numberFrom(text(v[k], `ventilation_${k}`, 12), NaN))
    if (nums.some((x) => !Number.isFinite(x) || x < 0) || !(nums[0] > 0)) throw bad('bad_ventilation: attic_sqft, intake_nfa and exhaust_nfa must be numbers (attic_sqft above 0)')
    if (v.method !== undefined && v.method !== null && v.method !== 150 && v.method !== 300) throw bad('bad_ventilation_method: use 150 or 300')
    ventilation = { atticSqFt: String(nums[0]), intakeNfa: String(nums[1]), exhaustNfa: String(nums[2]), method: v.method === 150 ? 150 : 300, notes: text(v.notes, 'ventilation_notes', 1000, true) }
  }
  let manufacturer: ChatEvidenceInput['manufacturer'] = null
  if (args.manufacturer !== undefined && args.manufacturer !== null) {
    const m = obj(args.manufacturer, 'manufacturer', ['system', 'points', 'notes'])
    const system = text(m.system, 'manufacturer_system', 120)
    if (!system) throw bad('manufacturer_incomplete: ask the person which shingle system (manufacturer.system)')
    manufacturer = { system, points: text(m.points, 'manufacturer_points', 2000, true) || undefined, notes: text(m.notes, 'manufacturer_notes', 1000, true) }
  }
  const sq = obj(args.scope_quantities, 'scope_quantities', ['source', 'tear_off_sq', 'ice_water_sf', 'underlayment_sq', 'drip_edge_lf', 'starter_lf', 'shingle_sq', 'ridge_vent_lf', 'hip_ridge_lf', 'step_flashing_lf', 'pipe_boots', 'extra'])
  const q = (k: string) => text(sq[k], `scope_${k}`, 40)
  const photos = base.photos.map((p) => ({
    src: ATTACHMENT_PATH + p.file,
    section: p.section,
    caption: [p.title && p.caption ? `${p.title}: ${p.caption}` : p.title || p.caption, p.location ? `(${p.location})` : ''].filter(Boolean).join(' '),
    width: p.width,
    height: p.height,
  }))
  return {
    reportType: oneOf(args.report_type, 'report_type', REPORT_TYPE_IDS, 'hail'),
    preparedFor: base.preparedFor, owner: base.homeowner, address: base.address, cityStateZip: base.cityStateZip,
    structureType: base.home, roofSystem: base.roof,
    claimNumber: text(args.claim_number, 'claim_number', 60),
    dateOfLoss: text(args.date_of_loss, 'date_of_loss', 40),
    inspectionDate: base.inspectionDate,
    inspectionDateEnd: text(args.inspection_date_end, 'inspection_date_end', 40),
    preparedBy: base.inspectedBy,
    phone: text(args.phone, 'phone', 30),
    email: text(args.email, 'email', 120),
    purpose: optional('purpose'),
    opinionFindings: long('opinion_findings'),
    opinionConclusion: optional('opinion_conclusion'),
    components,
    testSquares: readSquares(args.test_squares),
    photos,
    hailMap: {
      reportNumber: text(hm.report_number, 'hail_map_report_number', 60), verificationCode: text(hm.verification_code, 'hail_map_verification_code', 60),
      reportDate: text(hm.report_date, 'hail_map_report_date', 40), notes: text(hm.notes, 'hail_map_notes', 2000, true),
      rows: arr(hm.rows, 'hail_map_rows', MAX_ROWS).map((raw, i) => {
        const r = obj(raw, `hail_map.rows[${i}]`, ['date', 'at_location', 'within_1mi', 'within_3mi', 'within_10mi'])
        const c = (k: string) => text(r[k], `hail_map_${k}`, 40)
        return { date: c('date'), atLocation: c('at_location'), within1: c('within_1mi'), within3: c('within_3mi'), within10: c('within_10mi') }
      }),
    },
    correlation: long('correlation'),
    codes: {
      jurisdiction: text(args.code_jurisdiction, 'code_jurisdiction', 200), edition: text(args.code_edition, 'code_edition', 120),
      items: args.code_items === undefined || args.code_items === null ? undefined : textList(args.code_items, 'code_items', 30, 600),
    },
    iceBarrier: ice?.chat ?? null,
    ventilation,
    manufacturer,
    scope: {
      source: q('source'), tearOffSq: q('tear_off_sq'), iwsSf: q('ice_water_sf'), underlaymentSq: q('underlayment_sq'), dripEdgeLf: q('drip_edge_lf'), starterLf: q('starter_lf'),
      shingleSq: q('shingle_sq'), ridgeVentLf: q('ridge_vent_lf'), hipRidgeLf: q('hip_ridge_lf'), stepFlashingLf: q('step_flashing_lf'), pipeBoots: q('pipe_boots'),
      extra: text(sq.extra, 'scope_extra', 2000, true),
    },
    costRows: arr(args.cost_rows, 'cost_rows', MAX_ROWS).map((raw, i) => {
      const r = obj(raw, `cost_rows[${i}]`, ['category', 'description'])
      return { category: text(r.category, 'cost_category', 120), description: text(r.description, 'cost_description', 600) }
    }),
    totalPrice: text(args.total_price, 'total_price', 40),
    costNote: optional('cost_note', 2000),
    flashingsNote: optional('flashing_note', 2000),
  }
}

function evidenceNotes(e: ChatEvidenceInput, notes: string[]): void {
  const empty = (label: string, isEmpty: boolean) => { if (isEmpty) notes.push(`left out: ${label}`) }
  if (e.purpose === undefined) notes.push('purpose: the standard starter text was used')
  if (e.opinionConclusion === undefined) notes.push('construction conclusion: the standard starter text (full roof system replacement) was used; replace it with opinion_conclusion if it does not fit this roof')
  if (e.codes.items === undefined) notes.push('code items: the standard starter list was used; confirm each one with the local building department')
  empty('construction opinion findings (opinion_findings not given)', !e.opinionFindings)
  empty('inspection findings (no components or test squares given)', !Object.values(e.components).some((c) => c && (c.findings || c.notes)) && !e.testSquares.some((t) => t.hits || t.notes) && !e.structureType && !e.roofSystem)
  empty('weather / hail summary (no hail_map given)', !e.hailMap.reportNumber && !e.hailMap.rows.some((r) => r.date))
  empty('ice & water shield calculation (ice_barrier not given)', !e.iceBarrier)
  empty('ventilation (not given)', !e.ventilation)
  empty('manufacturer system (not given)', !e.manufacturer)
  empty('scope of work (no scope_quantities given)', !Object.values(e.scope).some((v) => v && v.trim()))
  empty('cost table and total price (not given)', !e.costRows.length && !e.totalPrice)
  empty('photo report (no photos given)', !e.photos.length)
  notes.push('storm reports: the NOAA storm lookup is not run by this tool')
}

type Base = {
  homeowner: string; address: string; cityStateZip: string; home: string; roof: string
  inspectionDate: string; preparedFor: string; inspectedBy: string; photos: PhotoArg[]; illinois: boolean
}

const photoSchema = {
  type: 'object',
  properties: {
    file: { type: 'string', pattern: '^[A-Za-z0-9_-]{6,64}$', description: 'The attachment id the app lists for an uploaded photo. Copy it exactly. Never a link, a file path or image data.' },
    title: { type: 'string', description: 'Short title, e.g. "Gutter dent" (max 120).' },
    caption: { type: 'string', description: 'What the photo shows, in plain words (max 400).' },
    location: { type: 'string', description: 'Optional: where on the home, e.g. "Front slope, left of the chimney".' },
    section: { type: 'string', enum: [...COMPONENT_IDS], description: 'kind=evidence only: which part of the inspection the photo belongs to. Default other.' },
    width: { type: 'integer', minimum: 1, maximum: 20000, description: 'Optional pixel width, if the app gave it.' },
    height: { type: 'integer', minimum: 1, maximum: 20000, description: 'Optional pixel height, if the app gave it.' },
  },
  required: ['file'],
  additionalProperties: false,
}

const componentSchema = {
  type: 'object',
  properties: { findings: { type: 'string', description: 'One finding per line.' }, notes: { type: 'string' } },
  additionalProperties: false,
}

export const REPORT_TOOLS: ToolDef[] = [
  {
    name: 'roof_report_build',
    description: [
      'Build a roof report for one property as a finished, printable document. The result is a document: the app saves it and shows it to the person. Do not paste or repeat the HTML in chat; tell the person the report is ready and mention anything listed in notes.',
      'kind "homeowner": the plain-words "Roof System Report" a homeowner receives after an inspection (details, summary of findings, numbered photos, findings by slope, weather and code review, recommended scope of work). It never shows a price and takes no price.',
      'kind "evidence": the "Roof System Evidence Package" for an insurance company\'s construction review (purpose, construction opinion, inspection-based damage summary, hail summary, code and manufacturer requirements, scope and cost, photo report).',
      'Photos: for each photo, pass the attachment id the app lists for the uploaded file as "file". Photos print in the order given. Images are never sent to this tool.',
      'Use only facts the person gave you in this conversation or that are in their notes. If a fact is missing (a date, a count, a measurement, a name), ask for it or leave the field out; an empty section is left out of the report. Never guess or fill in typical values.',
      'Illinois is exterior-only (siding, gutters, soffit, fascia): for an Illinois address kind "evidence" is refused, and a homeowner report cannot include test squares, shingle or roof findings, ice barrier math or roof work rows. Gutter, downspout, siding, soffit, fascia, screen and wrap items are fine.',
      'Nothing is saved by this tool.',
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['homeowner', 'evidence'], description: 'homeowner = Roof System Report for the homeowner. evidence = Roof System Evidence Package for the insurer.' },
        homeowner: { type: 'string', description: 'Homeowner name.' },
        address: { type: 'string', description: 'Street address only, e.g. "1234 Green Drive".' },
        city_state_zip: { type: 'string', description: 'City, state and ZIP, e.g. "St. Louis, MO 63129". Must end with the state (MO or IL) and the ZIP if known.' },
        home: { type: 'string', description: 'The structure, e.g. "Single-family, brick and vinyl siding".' },
        roof: { type: 'string', description: 'The roof, e.g. "Hip, asphalt shingle, 5:12 pitch".' },
        inspection_date: { type: 'string', description: 'Date of the inspection, YYYY-MM-DD.' },
        prepared_for: { type: 'string', description: 'homeowner: who the report is for (usually the homeowner). evidence: the insurance company.' },
        inspected_by: { type: 'string', description: 'Name of the person who inspected, e.g. "Mike Williamson".' },
        photos: { type: 'array', maxItems: MAX_PHOTOS, items: photoSchema, description: 'Photos in the order they should print (homeowner: three per page).' },
        test_squares: {
          type: 'array', maxItems: 12,
          description: 'Marks counted in a 10 ft x 10 ft test square on each slope. Slopes named Front, Right, Back or Left also fill the roof diagram. Not allowed for Illinois.',
          items: {
            type: 'object',
            properties: { slope: { type: 'string', description: 'Front, Right, Back, Left or another slope name.' }, marks: { type: 'string', description: 'The count, e.g. "8".' }, notes: { type: 'string', description: 'What was noted, e.g. "Granule loss and bruising".' } },
            required: ['slope'],
            additionalProperties: false,
          },
        },
        code_items: {
          type: 'array', maxItems: 30, items: { type: 'string' },
          description: `Code items, one per entry, in your own words or one of these ids: ${CODE_ITEM_IDS.join(', ')}. Leave out to use the standard list (homeowner: the six general items to check; evidence: the starter IRC items). Pass an empty list to leave code items out.`,
        },
        ice_barrier: {
          type: 'object',
          description: 'Ice barrier (ice & water shield) measurements; the tool does the math. Wall measurements are never assumed: give framing, cladding, sheathing_in and drywall_in (homeowner may give wall_thickness_in instead). Not allowed for Illinois.',
          properties: {
            pitch_rise: { type: 'number', description: 'Roof pitch rise per 12, e.g. 5 for 5:12.' },
            overhang_in: { type: 'number', description: 'Soffit overhang in inches.' },
            wall_thickness_in: { type: 'number', description: 'homeowner only: whole wall thickness in inches, instead of the four wall parts.' },
            framing: { type: 'string', enum: [...FRAMING_IDS] },
            framing_in: { type: 'number', description: 'Framing depth in inches when it is not 2x4, 2x6 or 2x8.' },
            cladding: { type: 'string', enum: [...CLADDING_IDS] },
            cladding_in: { type: 'number', description: 'Cladding thickness in inches when it is not in the list (or to override it).' },
            sheathing_in: { type: 'number', description: 'Wall sheathing thickness in inches, e.g. 0.5.' },
            drywall_in: { type: 'number', description: 'Drywall thickness in inches, e.g. 0.5.' },
            roll_width_in: { type: 'number', description: 'Roll width in inches. Default 36.' },
            lap_in: { type: 'number', description: 'Lap between courses in inches. Default 3.5.' },
            report_date: { type: 'string', description: 'evidence only: date of the calculation, YYYY-MM-DD.' },
            notes: { type: 'string', description: 'evidence only.' },
          },
          required: ['pitch_rise', 'overhang_in'],
          additionalProperties: false,
        },
        summary: { type: 'array', maxItems: 12, items: { type: 'string' }, description: 'homeowner only: summary of findings, one short line each.' },
        other_items: {
          type: 'array', maxItems: MAX_ROWS,
          description: 'homeowner only: findings other than shingles (flashing, gutters, downspouts, screens...).',
          items: {
            type: 'object',
            properties: { map: { type: 'string', description: 'Optional map letter, e.g. "A".' }, item: { type: 'string' }, noted: { type: 'string', description: 'What was noted.' }, cause: { type: 'string', description: 'Likely cause, as the inspector stated it.' } },
            required: ['item'],
            additionalProperties: false,
          },
        },
        weather: {
          type: 'object',
          description: 'homeowner only: the weather record the inspector looked up. Only what the record says.',
          properties: { source: { type: 'string', description: 'Source and report number.' }, storm_date: { type: 'string', description: 'YYYY-MM-DD.' }, hail_size: { type: 'string', description: 'e.g. "1.75 in".' }, distance: { type: 'string', description: 'Distance from the home, e.g. "0.8 miles".' } },
          additionalProperties: false,
        },
        scope_rows: {
          type: 'array', maxItems: MAX_ROWS,
          description: 'homeowner only: recommended scope of work rows. No prices. For Illinois: exterior items only, no roof work.',
          items: {
            type: 'object',
            properties: { work: { type: 'string', description: 'e.g. "Tear-off and deck".' }, included: { type: 'string', description: 'What is included.' }, quantity: { type: 'string', description: 'e.g. "20 SQ", "200 LF", "As needed". From real measurements only.' } },
            required: ['work'],
            additionalProperties: false,
          },
        },
        next_step: { type: 'string', description: 'homeowner only: one optional sentence for the next step, in the person\'s own words.' },
        report_type: { type: 'string', enum: [...REPORT_TYPE_IDS], description: 'evidence only. Default hail.' },
        claim_number: { type: 'string', description: 'evidence only.' },
        date_of_loss: { type: 'string', description: 'evidence only: storm date, YYYY-MM-DD.' },
        inspection_date_end: { type: 'string', description: 'evidence only: last inspection date when there was more than one, YYYY-MM-DD.' },
        phone: { type: 'string', description: 'evidence only: phone to print. Default is the company line.' },
        email: { type: 'string', description: 'evidence only: email to print in the signature.' },
        purpose: { type: 'string', description: 'evidence only: purpose text. Leave out to use the standard purpose text.' },
        opinion_findings: { type: 'string', description: 'evidence only: construction opinion findings about the current roof, one per line.' },
        opinion_conclusion: { type: 'string', description: 'evidence only: the conclusion. Leave out to use the standard conclusion (full roof system replacement); give your own when that does not fit.' },
        components: {
          type: 'object',
          description: 'evidence only: findings and notes for each part of the inspection.',
          properties: Object.fromEntries(COMPONENTS.map((c) => [c.id, { ...componentSchema, description: c.label }])),
          additionalProperties: false,
        },
        hail_map: {
          type: 'object',
          description: 'evidence only: the Interactive Hail Maps report, as printed on it.',
          properties: {
            report_number: { type: 'string' }, verification_code: { type: 'string' }, report_date: { type: 'string' }, notes: { type: 'string' },
            rows: {
              type: 'array', maxItems: MAX_ROWS,
              items: {
                type: 'object',
                properties: { date: { type: 'string', description: 'Map date, YYYY-MM-DD.' }, at_location: { type: 'string' }, within_1mi: { type: 'string' }, within_3mi: { type: 'string' }, within_10mi: { type: 'string' } },
                required: ['date'],
                additionalProperties: false,
              },
            },
          },
          additionalProperties: false,
        },
        correlation: { type: 'string', description: 'evidence only: how the storm record ties to the observed damage, in the inspector\'s words.' },
        code_jurisdiction: { type: 'string', description: 'evidence only: the city or county whose code applies.' },
        code_edition: { type: 'string', description: 'evidence only: the code edition in force, e.g. "2018 IRC".' },
        ventilation: {
          type: 'object',
          description: 'evidence only: measured attic ventilation; the tool compares it with the code minimum.',
          properties: { attic_sqft: { type: 'number' }, intake_nfa: { type: 'number', description: 'Net free area of intake vents, sq in.' }, exhaust_nfa: { type: 'number', description: 'Net free area of exhaust vents, sq in.' }, method: { type: 'integer', enum: [150, 300], description: '1/150 or 1/300 rule. Default 300.' }, notes: { type: 'string' } },
          required: ['attic_sqft', 'intake_nfa', 'exhaust_nfa'],
          additionalProperties: false,
        },
        manufacturer: {
          type: 'object',
          description: 'evidence only: the shingle system to be installed.',
          properties: { system: { type: 'string', description: 'e.g. "Owens Corning Duration".' }, points: { type: 'string', description: 'System points, one per line. Leave out for the standard list.' }, notes: { type: 'string' } },
          required: ['system'],
          additionalProperties: false,
        },
        scope_quantities: {
          type: 'object',
          description: 'evidence only: measured quantities for the scope of work. Give only what was measured.',
          properties: {
            source: { type: 'string', description: 'Where the quantities come from, e.g. "Roofr measurement report".' },
            tear_off_sq: { type: 'string' }, ice_water_sf: { type: 'string' }, underlayment_sq: { type: 'string' }, drip_edge_lf: { type: 'string' }, starter_lf: { type: 'string' }, shingle_sq: { type: 'string' },
            ridge_vent_lf: { type: 'string' }, hip_ridge_lf: { type: 'string' }, step_flashing_lf: { type: 'string' }, pipe_boots: { type: 'string' },
            extra: { type: 'string', description: 'Extra scope lines, one per line.' },
          },
          additionalProperties: false,
        },
        cost_rows: {
          type: 'array', maxItems: MAX_ROWS,
          description: 'evidence only: work categories with a description (no line prices).',
          items: { type: 'object', properties: { category: { type: 'string' }, description: { type: 'string' } }, required: ['category'], additionalProperties: false },
        },
        total_price: { type: 'string', description: 'evidence only: the total contract price from the signed proposal, exactly as the owner gave it. Never estimate it.' },
        cost_note: { type: 'string', description: 'evidence only. Leave out for the standard note.' },
        flashing_note: { type: 'string', description: 'evidence only. Leave out for the standard flashing reuse note.' },
      },
      required: ['kind', 'address', 'city_state_zip'],
      additionalProperties: false,
    },
    needsDb: false,
    write: false,
    async run(_client, args, ctx) {
      if (args.kind !== 'homeowner' && args.kind !== 'evidence') throw bad('bad_kind: use homeowner or evidence')
      const kind = args.kind
      const allowed: readonly string[] = [...SHARED_KEYS, ...(kind === 'homeowner' ? HOMEOWNER_KEYS : EVIDENCE_KEYS)]
      const unknown = Object.keys(args).filter((k) => !allowed.includes(k))
      if (unknown.length) throw bad(`unknown_field: kind=${kind} does not take ${unknown.slice(0, 8).join(', ')}`)
      const all = strings(args)
      refuseSecrets(...all)
      if (kind === 'homeowner' && all.some((t) => PRICE_RE.test(t))) throw bad('no_prices: the homeowner report never shows a price; remove dollar amounts and per-square rates')

      const address = text(args.address, 'address', 160)
      const cityStateZip = text(args.city_state_zip, 'city_state_zip', 120)
      if (!address) throw bad('bad_address: the street address is required; ask the person for it')
      if (!STATE_RE.test(cityStateZip)) throw bad('bad_city_state_zip: write it like "St. Louis, MO 63129" (Missouri or Illinois)')
      const illinois = isIllinois(cityStateZip) || isIllinois(address)
      if (illinois && kind === 'evidence') throw bad(`${IL_REASON}The Roof System Evidence Package is a roof replacement document and is not built for an Illinois property.`)

      const base: Base = {
        homeowner: text(args.homeowner, 'homeowner', 120), address, cityStateZip,
        home: text(args.home, 'home', 200), roof: text(args.roof, 'roof', 200),
        inspectionDate: text(args.inspection_date, 'inspection_date', 40),
        preparedFor: text(args.prepared_for, 'prepared_for', 160), inspectedBy: text(args.inspected_by, 'inspected_by', 120),
        photos: readPhotos(args.photos), illinois,
      }
      const notes: string[] = []
      const fullAddress = `${address}, ${cityStateZip}`

      if (kind === 'homeowner') {
        const report = homeownerFromArgs(args, base, notes)
        const logoSrc = await fetchLogo(ctx)
        if (!logoSrc) notes.push('logo: could not be loaded, so the brand name is shown in text')
        const built = buildHomeownerReportHtml(report, { logoSrc })
        const label = illinois ? 'Exterior Report' : 'Roof System Report'
        const title = `${label} – ${fullAddress}`
        return {
          ok: true, kind, title, photos: base.photos.length, pages_hint: built.pages,
          notes: [...built.omitted.map((o) => `left out: ${o}`), ...notes],
          document: { title, filename: `${slug(`${label} ${fullAddress}`)}.html`, html: built.html },
        }
      }

      const input = evidenceFromArgs(args, base, notes)
      evidenceNotes(input, notes)
      const { pkg, files } = evidencePackageFromChat(input, new Date())
      const logoSrc = await fetchLogo(ctx)
      if (!logoSrc) notes.push('logo: could not be loaded, so the brand name is shown in text')
      const html = buildReportHtml(pkg, { files, logoSrc, generatedAt: new Date() })
      const title = `Roof System Evidence Package – ${fullAddress}`
      const sections = (html.match(/<section/g) ?? []).length
      return {
        ok: true, kind, title, photos: base.photos.length,
        // A rough count: each section starts a page and the photo report prints about two photos to a page.
        pages_hint: sections + Math.max(0, Math.ceil(base.photos.length / 2) - 1),
        notes,
        document: { title, filename: `${slug(`Roof System Evidence Package ${fullAddress}`)}.html`, html },
      }
    },
  },
]
