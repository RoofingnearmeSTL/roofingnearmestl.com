// "Publish to website": the pure rules for turning a finished job's photos into a public project page (JB-002).
// No imports except the content lint and business wording, so the dashboard form (browser) and the server route share it.
//
// What this protects (AGENTS.md sections 1 and 2):
//  - nothing goes public without the homeowner's written OK (the permission box must be ticked);
//  - Illinois and the St. Louis Metro example are exterior work only: no roofing service can be chosen for them;
//  - no street address, phone number, email, link or GPS position in any text, and every photo has its metadata
//    (EXIF: GPS position, date, camera, thumbnail) removed byte by byte before it is stored;
//  - no town name unless it is added to the project the usual way with the homeowner's OK (this form never names a town);
//  - the same content lint that guards autoship and social posts (prices, offers, claims, competitor names).
import { lintContent } from '../content-lint'

export type PublishState = 'MO' | 'IL' | 'METRO'
export const PUBLISH_STATES: readonly PublishState[] = ['MO', 'IL', 'METRO']
export const STATE_LABEL: Record<PublishState, string> = { MO: 'Missouri', IL: 'Illinois', METRO: 'St. Louis Metro' }
export const STATE_CHOICES: { id: PublishState; label: string; help: string }[] = [
  { id: 'MO', label: 'Missouri', help: 'Roofing, siding, gutters, soffit and fascia.' },
  { id: 'IL', label: 'Illinois', help: 'Siding, gutters, soffit and fascia only. No roofing in Illinois yet.' },
  { id: 'METRO', label: 'St. Louis Metro (either side of the river)', help: 'Exterior work only (no roofing). Shows for both states.' },
]

const EXTERIOR_SERVICES = ['Siding', 'Gutters & downspouts', 'Soffit & fascia', 'Window wraps', 'Siding, gutters & fascia'] as const
const MO_ONLY_SERVICES = ['Roof replacement', 'Roof repair'] as const
export const servicesFor = (state: PublishState): readonly string[] => (state === 'MO' ? [...MO_ONLY_SERVICES, ...EXTERIOR_SERVICES] : EXTERIOR_SERVICES)

export const PHOTO_STAGES = ['Before', 'During', 'After'] as const
export type PhotoStage = (typeof PHOTO_STAGES)[number]
export const MAX_PHOTOS = 24
export const MAX_PHOTO_BYTES = 4_000_000 // the host's request body limit is about 4.5 MB
export const MAX_SUMMARY = 700
export const MAX_TITLE = 90
export const MAX_CAPTION = 160
export const SLUG_RE = /^[a-z0-9-]{1,80}$/
// Photo paths inside the private bucket: <slug>/<number>-<random>.jpg (never the original file name, which can hold an address).
export const PHOTO_PATH_RE = /^[a-z0-9-]{1,80}\/[0-9]{1,2}-[a-f0-9]{8}\.jpg$/

export type PublishPhoto = { path: string; caption: string; stage: string }
export type PublishInput = {
  slug: string
  title: string
  state: string
  service: string
  summary: string
  permission_confirmed: boolean
  permission_note: string
  photos: PublishPhoto[]
}
export type CleanPublish = {
  slug: string
  title: string
  state: PublishState
  service: string
  summary: string
  permission_note: string
  photos: PublishPhoto[]
}

// ---- private data in text ------------------------------------------------------------------------------------------

const STREET = '(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court|blvd|boulevard|way|pl|place|cir|circle|pkwy|parkway|ter|terrace|trl|trail|hwy|highway)'
const PRIVATE_PATTERNS: { re: RegExp; label: string }[] = [
  { re: new RegExp(`\\b\\d{1,6}\\s+(?:[NSEW]\\.?\\s+)?(?:[A-Za-z0-9.'-]+\\s+){0,3}${STREET}\\b\\.?`, 'i'), label: 'a street address' },
  { re: /\bp\.?\s?o\.?\s+box\s+\d+/i, label: 'a PO box' },
  { re: /\b(?:MO|IL|Missouri|Illinois)\s+\d{5}(?:-\d{4})?\b/, label: 'a ZIP code' },
  { re: /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/, label: 'a phone number' },
  { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, label: 'an email address' },
  { re: /\bhttps?:\/\/\S+|\bwww\.\S+/i, label: 'a web link' },
  { re: /-?\b\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}\b/, label: 'GPS coordinates' },
]

/** What in this text should not be on a public page. Empty list = clean. */
export function findPrivateData(text: string): string[] {
  const t = typeof text === 'string' ? text : ''
  return PRIVATE_PATTERNS.filter((p) => p.re.test(t)).map((p) => p.label)
}

/** Town names (from the service-area list) found in the text. The caller passes the names; this module stays import-free. */
export function findTownNames(text: string, towns: readonly string[]): string[] {
  const lower = (typeof text === 'string' ? text : '').toLowerCase()
  const found: string[] = []
  for (const town of towns) {
    const name = town.trim()
    if (name.length < 3 || /^st\.? louis$/i.test(name)) continue
    const re = new RegExp(`(?:^|[^a-z])${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z])`)
    if (re.test(lower)) found.push(name)
  }
  return found
}

// ---- slug ---------------------------------------------------------------------------------------------------------------

export function slugify(text: string): string {
  return (typeof text === 'string' ? text : '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '')
}

/** <title words>-<6 hex>. Built from the title only (never a file name or address). `rand` returns 6 hex characters. */
export function makeSlug(title: string, state: string, rand: () => string): string {
  const base = slugify(title) || slugify(`${STATE_LABEL[state as PublishState] ?? 'project'} project`) || 'project'
  return `${base}-${rand().replace(/[^a-f0-9]/g, '').slice(0, 6).padEnd(6, '0')}`
}

// ---- validation ---------------------------------------------------------------------------------------------------------

export type ValidateOptions = {
  /** Town names to keep out of the text (from the service-area list). */
  towns?: readonly string[]
  /** Slugs that belong to the built-in projects in src/lib/projects.ts (a published project may never reuse one). */
  reservedSlugs?: readonly string[]
}
export type ValidateResult = { ok: true; clean: CleanPublish } | { ok: false; errors: string[] }

export function validatePublish(input: PublishInput, opts: ValidateOptions = {}): ValidateResult {
  const errors: string[] = []
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const state = str(input.state, 10)
  const slug = str(input.slug, 90)
  const title = str(input.title, MAX_TITLE + 40)
  const service = str(input.service, 80)
  const summary = str(input.summary, MAX_SUMMARY + 400)
  const note = str(input.permission_note, 300)

  // The homeowner's written OK. Strictly the boolean true: a string like "true" or a missing field never passes.
  if (input.permission_confirmed !== true) errors.push("Tick the box to confirm the homeowner said yes, in writing, to showing these photos. Nothing is published without it.")

  if (!PUBLISH_STATES.includes(state as PublishState)) errors.push('Choose where the job was: Missouri, Illinois or St. Louis Metro.')
  if (!SLUG_RE.test(slug) || (opts.reservedSlugs ?? []).includes(slug)) errors.push('The page name is not valid. Reload the page and start again.')
  if (!title) errors.push('Give the job a short title, like "Siding and gutters, two-story home".')
  if (title.length > MAX_TITLE) errors.push(`The title is too long (more than ${MAX_TITLE} characters).`)
  if (summary.length > MAX_SUMMARY) errors.push(`The description is too long (more than ${MAX_SUMMARY} characters).`)

  const okState = PUBLISH_STATES.includes(state as PublishState) ? (state as PublishState) : null
  if (okState) {
    if (!servicesFor(okState).includes(service)) {
      errors.push(okState === 'MO' ? 'Choose the kind of work from the list.' : `Choose the kind of work from the list. In ${STATE_LABEL[okState]} only siding, gutters, soffit, fascia and wraps can be shown (no roofing).`)
    }
    if ((okState === 'IL' || okState === 'METRO') && /roof/i.test(service)) errors.push('Roofing jobs can only be shown for Missouri.')
  }

  const photos = Array.isArray(input.photos) ? input.photos : []
  if (photos.length < 1) errors.push('Add at least one photo.')
  if (photos.length > MAX_PHOTOS) errors.push(`Use at most ${MAX_PHOTOS} photos for one job.`)
  const cleanPhotos: PublishPhoto[] = []
  for (const [i, p] of photos.slice(0, MAX_PHOTOS).entries()) {
    const path = str(p?.path, 120)
    const caption = str(p?.caption, MAX_CAPTION + 100)
    const stage = str(p?.stage, 20)
    if (!PHOTO_PATH_RE.test(path) || !path.startsWith(`${slug}/`)) errors.push(`Photo ${i + 1} was not uploaded correctly. Add it again.`)
    if (!PHOTO_STAGES.includes(stage as PhotoStage)) errors.push(`Photo ${i + 1}: choose Before, During or After.`)
    if (caption.length > MAX_CAPTION) errors.push(`Photo ${i + 1}: the caption is too long (more than ${MAX_CAPTION} characters).`)
    cleanPhotos.push({ path, caption, stage })
  }

  // Text rules: one pass over each field the public will read.
  const fields: { name: string; text: string }[] = [
    { name: 'The title', text: title },
    { name: 'The description', text: summary },
    ...cleanPhotos.map((p, i) => ({ name: `Photo ${i + 1} caption`, text: p.caption })),
  ]
  for (const f of fields) {
    if (!f.text) continue
    for (const what of findPrivateData(f.text)) errors.push(`${f.name} has ${what}. Take it out (no addresses, phone numbers, links or names on the public page).`)
    const towns = findTownNames(f.text, opts.towns ?? [])
    if (towns.length) errors.push(`${f.name} names a town (${towns.join(', ')}). Towns are only shown when the homeowner said so; leave it out here.`)
    const lint = lintContent(f.text, { state: okState ?? undefined })
    for (const e of lint.errors) errors.push(`${f.name}: ${humanLint(e)}`)
  }

  if (errors.length || !okState) return { ok: false, errors: [...new Set(errors)] }
  return { ok: true, clean: { slug, title, state: okState, service, summary, permission_note: note, photos: cleanPhotos } }
}

/** Plain-words version of a content-lint error, for the form. */
export function humanLint(e: string): string {
  const rule = e.split(/[\s(:]/)[0]
  const excerpt = /"([^"]+)"/.exec(e)?.[1]
  const said = excerpt ? ` ("${excerpt}")` : ''
  const map: Record<string, string> = {
    illinois_roofing: 'roofing words are not allowed for Illinois or St. Louis Metro jobs',
    illinois_roofing_promise: 'do not mention roofing licenses or "coming soon"',
    dollar_amount: 'prices are not shown on the site',
    per_square_price: 'prices are not shown on the site',
    invented_discount: 'offers and discounts are only used when Mike has set them',
    invented_offer: 'offers and discounts are only used when Mike has set them',
    invented_coupon: 'coupons are only used when Mike has set them',
    invented_free_offer: 'free offers are only used when Mike has set them',
    other_phone_number: 'only the two business phone numbers may appear',
    never_claim: 'this claim is not on the verified list',
    review_count: 'review counts are not shown',
    rating: 'only the verified 5.0 Google rating can be mentioned',
    competitor_name: 'do not name other companies',
    forbidden_markup: 'plain text only',
    outside_link: 'no links to other sites',
  }
  return `${map[rule] ?? 'not allowed on the public site'}${said}`
}

// ---- photos: data URLs and metadata --------------------------------------------------------------------------------------

/** Bytes of a base64 `data:image/jpeg` URL, or null for anything else. */
export function decodeJpegDataUrl(dataUrl: string): Uint8Array | null {
  const m = /^data:image\/jpe?g;base64,([A-Za-z0-9+/]+=*)$/.exec(typeof dataUrl === 'string' ? dataUrl : '')
  if (!m) return null
  const bin = atob(m[1])
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/**
 * Removes every metadata segment from a JPEG: EXIF and XMP (APP1: GPS position, date, camera, thumbnail), IPTC and
 * other app data (APP2..APP13, APP15), and comments (COM). Keeps APP0 (JFIF) and APP14
 * (Adobe colour flag, needed for some files to show the right colours). Image data is copied untouched.
 * Returns null when the bytes are not a readable JPEG.
 */
export function stripJpegMetadata(input: Uint8Array): Uint8Array | null {
  if (!(input instanceof Uint8Array) || input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) return null
  const parts: Uint8Array[] = [input.subarray(0, 2)]
  const dropped = (m: number) => (m >= 0xe1 && m <= 0xed) || m === 0xef || m === 0xfe
  let offset = 2
  while (offset < input.length) {
    if (input[offset] !== 0xff) return null
    const marker = input[offset + 1]
    if (marker === undefined) return null
    if (marker === 0xff) { offset++; continue } // fill byte
    if (marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      parts.push(input.subarray(offset, offset + 2))
      offset += 2
      if (marker === 0xd9) break
      continue
    }
    if (offset + 4 > input.length) return null
    const size = (input[offset + 2] << 8) | input[offset + 3]
    if (size < 2 || offset + 2 + size > input.length) return null
    if (marker === 0xda) {
      // Start of scan: the rest of the file is image data. Copy it as is.
      parts.push(input.subarray(offset))
      offset = input.length
      break
    }
    if (!dropped(marker)) parts.push(input.subarray(offset, offset + 2 + size))
    offset += 2 + size
  }
  const total = parts.reduce((n, c) => n + c.length, 0)
  const result = new Uint8Array(total)
  let at = 0
  for (const c of parts) { result.set(c, at); at += c.length }
  return hasScan(result) ? result : null
}

function hasScan(b: Uint8Array): boolean {
  let o = 2
  while (o + 4 <= b.length) {
    if (b[o] !== 0xff) return false
    const m = b[o + 1]
    if (m === 0xda) return true
    if (m === 0xd9) return false
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { o += 2; continue }
    o += 2 + ((b[o + 2] << 8) | b[o + 3])
  }
  return false
}

/** True when the JPEG still carries EXIF, XMP, IPTC, a comment or any other metadata segment (used by tests and the route's self-check). */
export function hasJpegMetadata(b: Uint8Array): boolean {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return false
  let o = 2
  while (o + 4 <= b.length) {
    if (b[o] !== 0xff) return false
    const m = b[o + 1]
    if (m === 0xda || m === 0xd9) return false
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { o += 2; continue }
    if ((m >= 0xe1 && m <= 0xef && m !== 0xee) || m === 0xfe) return true
    o += 2 + ((b[o + 2] << 8) | b[o + 3])
  }
  return false
}

/** Random path inside the bucket for photo number `n` (1-based). `hex8` returns 8 hex characters. */
export function photoPath(slug: string, n: number, hex8: string): string {
  return `${slug}/${Math.max(1, Math.min(99, Math.trunc(n)))}-${hex8.replace(/[^a-f0-9]/g, '').slice(0, 8).padEnd(8, '0')}.jpg`
}

/** Public address of photo number `index` (0-based) of a published project. */
export const publicPhotoPath = (slug: string, index: number): string => `/projects/${slug}/photo/${index}`
