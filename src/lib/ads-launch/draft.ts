import { createHash } from 'node:crypto'
import { PHONES, type State } from '../business'
import { ALLOWED_HOSTS, lintContent } from '../content-lint'
import { fetchWithTimeout } from '../connectors/types'

// An ad draft for the brain's ad tools (src/lib/mcp/tools-ads.ts, plan in docs/plans/brain-ad-launch.md). Pure checks
// plus one image fetch from our own site. Nothing here calls Meta or Google.
//
// The same checks run twice: when the draft is saved (ad_draft) and again right before anything is created
// (ad_create_paused), so a draft saved under looser settings, or edited in the database, is refused.

export type AdPlatform = 'meta' | 'google'
export type AdService = 'roofing' | 'exterior'
export const META_CTAS = ['LEARN_MORE', 'GET_QUOTE', 'CONTACT_US', 'BOOK_NOW'] as const
export type MetaCta = (typeof META_CTAS)[number]

export type AdDraft = {
  v: 1
  platform: AdPlatform
  state: State
  service: AdService
  name: string
  daily_budget_usd: number
  end_date: string
  landing_url: string
  radius_miles: number
  meta?: { primary_text: string; headline: string; cta: MetaCta; image_url: string; image_sha256: string }
  google?: { headlines: string[]; descriptions: string[]; keywords: string[] }
}

type Env = Record<string, string | undefined>

// Where the radius is drawn. The other state is always excluded as well, because both circles cross the river.
export const CENTERS: Record<State, { label: string; lat: number; lng: number; exclude: string }> = {
  MO: { label: 'St. Louis, MO', lat: 38.627, lng: -90.1994, exclude: 'Illinois' },
  IL: { label: 'Waterloo, IL', lat: 38.3359, lng: -90.1498, exclude: 'Missouri' },
}

export const DEFAULT_MAX_DAILY_USD = 25
export const HARD_MAX_DAILY_USD = 200
export const MIN_DAILY_USD = 5
export const MAX_DAYS = 60
export const RADIUS = { min: 15, max: 50 } as const
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024
export const IMAGE_TYPES = ['image/jpeg', 'image/png'] as const
export const DRAFT_MARKER = 'AD_DRAFT v1'
export const HASH_PREFIX = 'ad_draft_sha256='

/** The daily budget ceiling: ADS_MAX_DAILY_BUDGET (whole dollars), default $25, never above $200. */
export function maxDailyUsd(env: Env): number {
  const n = Number.parseInt((env.ADS_MAX_DAILY_BUDGET ?? '').trim(), 10)
  if (!Number.isFinite(n) || n < MIN_DAILY_USD) return DEFAULT_MAX_DAILY_USD
  return Math.min(n, HARD_MAX_DAILY_USD)
}

const DAY_MS = 86_400_000
const dateOnly = (d: Date): string => d.toISOString().slice(0, 10)

/** Days the ad can run, today through end_date inclusive (UTC dates); 0 or less once end_date has passed. */
export function runDays(endDate: string, now: Date): number {
  const end = Date.parse(`${endDate}T00:00:00Z`)
  const start = Date.parse(`${dateOnly(now)}T00:00:00Z`)
  if (!Number.isFinite(end)) return 0
  return Math.floor((end - start) / DAY_MS) + 1
}

export const totalUsd = (d: Pick<AdDraft, 'daily_budget_usd' | 'end_date'>, now: Date): number => d.daily_budget_usd * Math.max(0, runDays(d.end_date, now))

const last10 = (s: string): string => s.replace(/\D/g, '').slice(-10)
const PHONE = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g

/** Problems with a draft, as short strings safe to show to the caller. Empty = it may go ahead. */
export function draftProblems(d: AdDraft, env: Env, now: Date): string[] {
  const p: string[] = []
  if (d.v !== 1) p.push('bad_version')
  if (d.platform !== 'meta' && d.platform !== 'google') p.push('platform: meta or google')
  if (d.state !== 'MO' && d.state !== 'IL') p.push('state: MO or IL')
  if (d.service !== 'roofing' && d.service !== 'exterior') p.push('service: roofing or exterior')
  if (d.state === 'IL' && d.service !== 'exterior') p.push('illinois_exterior_only: Illinois ads are for siding, gutters, soffit and fascia only, never roofing')
  if (!d.name || d.name.length > 80) p.push('name: 1-80 characters')

  const cap = maxDailyUsd(env)
  if (!Number.isInteger(d.daily_budget_usd) || d.daily_budget_usd < MIN_DAILY_USD || d.daily_budget_usd > cap) {
    p.push(`daily_budget_usd: a whole number from ${MIN_DAILY_USD} to ${cap} (ADS_MAX_DAILY_BUDGET)`)
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.end_date)) p.push('end_date: YYYY-MM-DD')
  else {
    const days = runDays(d.end_date, now)
    if (days < 1) p.push('end_date: must be today or later')
    else if (days > MAX_DAYS) p.push(`end_date: at most ${MAX_DAYS} days from today`)
  }
  if (!Number.isInteger(d.radius_miles) || d.radius_miles < RADIUS.min || d.radius_miles > RADIUS.max) p.push(`radius_miles: ${RADIUS.min}-${RADIUS.max}`)

  // landing page: our own site only, https; Illinois never lands on a roofing page
  let url: URL | null = null
  try { url = new URL(d.landing_url) } catch { url = null }
  if (!url || url.protocol !== 'https:' || !ALLOWED_HOSTS.includes(url.hostname.toLowerCase()) || url.username || url.password) {
    p.push('landing_url: an https page on roofingnearmestl.com')
  } else if (d.state === 'IL' && /roof/i.test(url.pathname + url.search)) {
    p.push('illinois_exterior_only: an Illinois ad may not land on a roofing page')
  }

  // every word that will show in the ad goes through the site's own content rules for that state
  const texts: string[] = [d.name]
  if (d.platform === 'meta') {
    const m = d.meta
    if (!m) p.push('meta: primary_text, headline, cta and image_url are required')
    else {
      if (!m.primary_text || m.primary_text.length > 600) p.push('primary_text: 1-600 characters')
      if (!m.headline || m.headline.length > 60) p.push('headline: 1-60 characters')
      if (!(META_CTAS as readonly string[]).includes(m.cta)) p.push(`cta: one of ${META_CTAS.join(', ')}`)
      if (!imageUrlOk(m.image_url)) p.push('image_url: an https .jpg or .png on roofingnearmestl.com (our own photos only)')
      if (!/^[a-f0-9]{64}$/.test(m.image_sha256 ?? '')) p.push('image_sha256 missing')
      texts.push(m.primary_text ?? '', m.headline ?? '')
    }
  } else if (d.platform === 'google') {
    const g = d.google
    if (!g) p.push('google: headlines, descriptions and keywords are required')
    else {
      if (g.headlines.length < 3 || g.headlines.length > 15 || g.headlines.some((h) => !h || h.length > 30)) p.push('headlines: 3-15, each 1-30 characters')
      if (new Set(g.headlines.map((h) => h.toLowerCase())).size !== g.headlines.length) p.push('headlines: no repeats')
      if (g.descriptions.length < 2 || g.descriptions.length > 4 || g.descriptions.some((x) => !x || x.length > 90)) p.push('descriptions: 2-4, each 1-90 characters')
      if (g.keywords.length < 1 || g.keywords.length > 20 || g.keywords.some((k) => !k || k.length > 60 || /[^\p{L}\p{N} '&-]/u.test(k))) p.push('keywords: 1-20, each 1-60 letters, digits and spaces')
      texts.push(...g.headlines, ...g.descriptions, ...g.keywords)
    }
  }
  for (const t of texts) {
    const lint = lintContent(t, { state: d.state })
    for (const e of lint.errors) p.push(`copy: ${e}`)
    for (const m of t.matchAll(PHONE)) {
      if (last10(m[0]) !== last10(PHONES[d.state].display)) p.push(`copy: wrong_phone (a ${d.state} ad uses ${PHONES[d.state].display}): "${m[0]}"`)
    }
  }
  return [...new Set(p)]
}

export function imageUrlOk(u: unknown): boolean {
  if (typeof u !== 'string') return false
  try {
    const url = new URL(u)
    return url.protocol === 'https:' && ALLOWED_HOSTS.includes(url.hostname.toLowerCase()) && !url.username && !url.password && /\.(?:jpe?g|png)$/i.test(url.pathname)
  } catch {
    return false
  }
}

export type FetchedImage = { bytes: Uint8Array; sha256: string; contentType: string }

/** Fetch an ad image from our own site. Never follows redirects; refuses anything that isn't a small JPEG or PNG. */
export async function fetchAdImage(url: string, fetchImpl?: typeof fetch, timeoutMs = 10_000): Promise<FetchedImage> {
  if (!imageUrlOk(url)) throw new Error('image_url: an https .jpg or .png on roofingnearmestl.com')
  let res: Response
  try {
    res = await fetchWithTimeout(fetchImpl, url, { redirect: 'error', cache: 'no-store' }, timeoutMs)
  } catch {
    throw new Error('image: could not fetch it from the site')
  }
  if (!res.ok) throw new Error(`image: the site answered HTTP ${res.status}`)
  const contentType = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (!(IMAGE_TYPES as readonly string[]).includes(contentType)) throw new Error('image: must be a JPEG or PNG')
  const declared = Number(res.headers.get('content-length') ?? '0')
  if (declared > IMAGE_MAX_BYTES) throw new Error('image: larger than 5 MB')
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.byteLength === 0 || bytes.byteLength > IMAGE_MAX_BYTES) throw new Error('image: empty or larger than 5 MB')
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex'), contentType }
}

// ---- storing a draft in a queue item ----

export const draftJson = (d: AdDraft): string => JSON.stringify(d)
export const sha256Hex = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex')

/** The queue item's detail: a summary Mike can read, then the exact draft as JSON (what gets created). */
export function draftDetail(d: AdDraft, now: Date): string {
  const c = CENTERS[d.state]
  const lines = [
    `${d.platform === 'meta' ? 'Meta (Facebook/Instagram) image ad' : 'Google Search ad'}: ${d.name}`,
    `Budget: $${d.daily_budget_usd}/day until ${d.end_date} (${runDays(d.end_date, now)} days, about $${totalUsd(d, now)} at most).`,
    `Where: ${d.radius_miles} miles around ${c.label}, ${c.exclude} excluded. Service: ${d.service}.`,
    `Landing page: ${d.landing_url}`,
  ]
  if (d.meta) lines.push(`Headline: ${d.meta.headline}`, `Text: ${d.meta.primary_text}`, `Button: ${d.meta.cta}`, `Image: ${d.meta.image_url}`)
  if (d.google) lines.push(`Headlines: ${d.google.headlines.join(' | ')}`, `Descriptions: ${d.google.descriptions.join(' | ')}`, `Keywords (phrase match): ${d.google.keywords.join(', ')}`)
  lines.push('Created paused. It goes live only when Mike says go live.', '---', DRAFT_MARKER, draftJson(d))
  return lines.join('\n')
}

export function draftQuestion(d: AdDraft, now: Date): string {
  const where = d.platform === 'meta' ? 'Meta' : 'Google'
  return `Create this ${where} ad (paused) with $${d.daily_budget_usd}/day until ${d.end_date}, about $${totalUsd(d, now)} at most? It goes live only when you say go live.`
}

/** The draft stored in a queue item, checked against the hash saved with it. null when missing or changed. */
export function draftFromItem(detail: string | null, evidence: string | null): AdDraft | null {
  if (!detail || !evidence) return null
  const at = detail.indexOf(`\n${DRAFT_MARKER}\n`)
  if (at < 0) return null
  const json = detail.slice(at + DRAFT_MARKER.length + 2).trim()
  const want = evidence.startsWith(HASH_PREFIX) ? evidence.slice(HASH_PREFIX.length).trim() : ''
  if (!/^[a-f0-9]{64}$/.test(want) || sha256Hex(json) !== want) return null
  try {
    const d = JSON.parse(json) as AdDraft
    return d && typeof d === 'object' && d.v === 1 ? d : null
  } catch {
    return null
  }
}
