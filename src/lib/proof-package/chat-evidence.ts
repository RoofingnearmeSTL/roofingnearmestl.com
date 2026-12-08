// Maps what a chat can supply onto the ProofPackage model, so the existing insurance "Roof System Evidence Package"
// (buildReportHtml in report.ts) can be built without the browser form. Pure: no network, no storage.
//
// Never invents facts: it starts from the blank package and then clears the blank form's convenience defaults that
// would read as facts in a finished document (today's inspection date, the measurement source, the starter cost rows,
// the storm correlation text, the wall assembly). What stays as starter text is wording only: the purpose, the
// construction conclusion, the flashing reuse note, the manufacturer system points and the cost note, and each of those
// is replaced when the chat supplies its own. The NOAA storm lookup is never run here: storm.reports stays empty.
import { CODE_LIBRARY, ST_LOUIS_COUNTY_LIBRARY } from './code-library'
import { COMPONENTS, emptyPackage, type CodeChoice, type ComponentId, type ProofPackage, type ReportType } from './model'
import type { ReportFile } from './report'
import type { VentMethod } from './ventilation'

export type ChatIceBarrier = {
  pitchRise: string
  overhangIn: string
  /** '2x4' | '2x6' | '2x8', or 'other' with framingIn. */
  framing: string
  framingIn: string
  /** A CLADDING id, or 'other' with claddingIn. */
  cladding: string
  claddingIn: string
  sheathingIn: string
  drywallIn: string
  rollWidthIn: string
  lapIn: string
  reportDate: string
  notes: string
}

export type ChatEvidencePhoto = { src: string; section: ComponentId; caption: string; width: number; height: number }

export type ChatEvidenceInput = {
  reportType: ReportType
  preparedFor: string
  owner: string
  address: string
  cityStateZip: string
  structureType: string
  roofSystem: string
  claimNumber: string
  dateOfLoss: string
  inspectionDate: string
  inspectionDateEnd: string
  preparedBy: string
  phone: string
  email: string
  /** undefined = keep the starter text. */
  purpose?: string
  opinionFindings: string
  opinionConclusion?: string
  components: Partial<Record<ComponentId, { findings: string; notes: string }>>
  testSquares: { slope: string; hits: string; notes: string }[]
  photos: ChatEvidencePhoto[]
  hailMap: { reportNumber: string; verificationCode: string; reportDate: string; notes: string; rows: { date: string; atLocation: string; within1: string; within3: string; within10: string }[] }
  correlation: string
  codes: { jurisdiction: string; edition: string; /** undefined = the starter codes. Library ids or free text. */ items?: string[] }
  iceBarrier: ChatIceBarrier | null
  ventilation: { atticSqFt: string; intakeNfa: string; exhaustNfa: string; method: VentMethod; notes: string } | null
  manufacturer: { system: string; points?: string; notes: string } | null
  scope: Partial<ProofPackage['scope']>
  costRows: { category: string; description: string }[]
  totalPrice: string
  costNote?: string
  flashingsNote?: string
}

const LIBRARY = [...CODE_LIBRARY, ...ST_LOUIS_COUNTY_LIBRARY]
/** Ids a chat may name instead of typing a code item out. */
export const CODE_ITEM_IDS: readonly string[] = LIBRARY.map((c) => c.id)

/** Starter codes when nothing is given; otherwise each entry is a library id or the chat's own wording. */
export function codeChoices(items: string[] | undefined): CodeChoice[] {
  if (items === undefined) return CODE_LIBRARY.map((c) => ({ ...c, include: true }))
  return items.filter((t) => t.trim()).map((t, i) => {
    const lib = LIBRARY.find((c) => c.id === t.trim())
    return lib ? { ...lib, include: true } : { id: `chat-code-${i + 1}`, ref: '', title: '', text: t.trim(), include: true }
  })
}

export function evidencePackageFromChat(input: ChatEvidenceInput, now: Date): { pkg: ProofPackage; files: Record<string, ReportFile> } {
  const base = emptyPackage(now, codeChoices(input.codes.items))
  const files: Record<string, ReportFile> = {}
  const photos = input.photos.map((ph, i) => {
    const fileId = `chat-file-${i + 1}`
    files[fileId] = { src: ph.src, takenAt: null, width: ph.width, height: ph.height }
    return { id: `chat-photo-${i + 1}`, fileId, section: ph.section, caption: ph.caption }
  })
  const components = { ...base.components }
  for (const c of COMPONENTS) {
    const given = input.components[c.id]
    if (given) components[c.id] = { findings: given.findings, notes: given.notes }
  }
  const ice = input.iceBarrier
  const vent = input.ventilation
  const man = input.manufacturer
  const pkg: ProofPackage = {
    ...base,
    reportType: input.reportType,
    preparedFor: input.preparedFor,
    owner: input.owner,
    address: input.address,
    cityStateZip: input.cityStateZip,
    structureType: input.structureType,
    roofSystem: input.roofSystem,
    claimNumber: input.claimNumber,
    dateOfLoss: input.dateOfLoss,
    inspectionDate: input.inspectionDate,
    inspectionDateEnd: input.inspectionDateEnd,
    preparedBy: input.preparedBy,
    phone: input.phone,
    email: input.email,
    purpose: input.purpose ?? base.purpose,
    opinionFindings: input.opinionFindings,
    opinionConclusion: input.opinionConclusion ?? base.opinionConclusion,
    components,
    testSquares: input.testSquares.map((t, i) => ({ id: `chat-square-${i + 1}`, ...t })),
    photos,
    hailMap: { ...input.hailMap, rows: input.hailMap.rows.map((r, i) => ({ id: `chat-hail-${i + 1}`, ...r })) },
    storm: { ...base.storm, lookedUpAt: null, place: null, reports: [], selected: [] },
    correlation: input.correlation,
    codes: { jurisdiction: input.codes.jurisdiction, edition: input.codes.edition, items: base.codes.items },
    iws: ice
      ? {
          include: true, reportDate: ice.reportDate, pitchRise: ice.pitchRise, overhangIn: ice.overhangIn,
          framing: ice.framing, framingOtherIn: ice.framingIn, cladding: ice.cladding, claddingOverrideIn: ice.cladding === 'other' ? ice.claddingIn : '',
          sheathingIn: ice.sheathingIn, drywallIn: ice.drywallIn, rollWidthIn: ice.rollWidthIn, lapIn: ice.lapIn, notes: ice.notes,
        }
      : { ...base.iws, include: false },
    ventilation: vent ? { include: true, ...vent } : { ...base.ventilation, include: false },
    flashingsNote: input.flashingsNote ?? base.flashingsNote,
    manufacturer: man ? { include: true, system: man.system, points: man.points ?? base.manufacturer.points, notes: man.notes } : { ...base.manufacturer, include: false },
    scope: { ...base.scope, source: '', ...input.scope },
    costRows: input.costRows.map((r, i) => ({ id: `chat-cost-${i + 1}`, ...r })),
    totalPrice: input.totalPrice,
    costNote: input.costNote ?? base.costNote,
    documents: [],
  }
  return { pkg, files }
}
