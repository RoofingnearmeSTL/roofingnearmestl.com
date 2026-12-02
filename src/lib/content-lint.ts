import { PHONES } from './business'

// Content lint for anything written automatically (autoship pages, social posts). Pure: no I/O.
// lintContent(text, { state }) -> { ok, errors }. `ok` is true only when `errors` is empty. Rules come from AGENTS.md:
//  - Illinois (and Metro, the universal example) never get roofing offers, prices, CTAs or "coming soon" roofing wording;
//  - no dollar amounts, per-square rates or "% off" (no written prices, no invented offers; insurance limits "$1M"/"$2M" are verified);
//  - phone numbers other than the two in PHONES;
//  - the "never claim" list, invented review counts and guarantees;
//  - competitor names (COMPETITOR_NAMES below);
//  - <script, <iframe, event-handler attributes and links to other sites.
// Error strings name the rule and a short excerpt; they are safe to show in the cockpit and PR comments.

export type LintState = 'MO' | 'IL' | 'METRO'
export type LintOptions = {
  state?: LintState
  /** Turn off the discount/coupon rules for content that is gated on a Mike-supplied fact (e.g. 'discount', 'coupon'). */
  allow?: ('discount' | 'coupon')[]
}
export type LintResult = { ok: boolean; errors: string[] }

// Companies the market watch tracks (Brain-Data market/companies.json), without us. Add names as the watch list grows.
export const COMPETITOR_NAMES: readonly string[] = [
  'John Beal',
  'Total Roofing STL',
  'H&F Exteriors',
  'Conner Roofing',
  'Bone Dry',
  'Apple Roofing',
  'Tesson',
  'Kirberg',
  'Premier Roofing',
  'Wildwood Roofing',
  'Big Bear Roofing',
  'Allen Roofing',
  'Knipp',
]

export const ALLOWED_HOSTS: readonly string[] = ['roofingnearmestl.com', 'www.roofingnearmestl.com']

const ROOFING_OFFER =
  /\broof(?:ing)?[\s-]+(?:replacement|repair|install\w*|estimate|quote|inspection|service|services|contractor|company|tarp\w*|leak\w*)\b|\b(?:replace|repair|install)\w*\s+(?:your\s+|a\s+|the\s+)?roof\b|\bnew\s+roof\b|\bfree\s+roof\b|\broofers?\b|\bre-?roof\w*\b|\btarp(?:ing)?\b/i
const ROOF_ANY = /\broof(?:s|ing|er|ers)?\b|\bre-?roof/i
const ILLINOIS_SIGNAL = /\bIllinois\b|,\s*IL\b|\bIL\b(?!L)|618-612-5192|\(618\)|\b618[ .-]612[ .-]5192\b/
const COMING_SOON = /roofing\s+(?:is\s+)?coming\s+soon|after\s+(?:the\s+)?(?:IL|Illinois)\s+(?:roofing\s+)?license|(?:IL|Illinois)\s+roofing\s+license/i

const NEVER_CLAIM: { re: RegExp; label: string }[] = [
  { re: /GAF\s+(?:master\s+elite|certified|master)/i, label: 'GAF certification' },
  { re: /Owens\s+Corning\s+(?:preferred|platinum|certified)/i, label: 'Owens Corning status' },
  { re: /\b(?:certified|preferred|master\s+elite|platinum|authorized)\s+(?:installer|contractor|applicator)\b/i, label: 'manufacturer certified/preferred status' },
  { re: /\bBBB\s+A\+?/i, label: 'BBB rating' },
  { re: /\b500\+?\s*roofs\b/i, label: '"500+ roofs"' },
  { re: /workers['’]?\s*comp/i, label: "workers' compensation" },
  { re: /\$\s*2\s*M\s+liability/i, label: 'unverified liability limit' },
  { re: /\b(?:lowest|best|cheapest)\s+price|\bprice[\s-]match|\bbeat\s+any\s+(?:price|quote)/i, label: 'price promise' },
  { re: /\b(?:100\s*%|fully)\s+guarantee\w*|\blifetime\s+(?:warranty|guarantee)/i, label: 'unverified guarantee' },
  { re: /\bno\s+out[\s-]of[\s-]pocket\b|\binsurance\s+will\s+(?:pay|cover)\b|\bwe\s+(?:guarantee|promise)\s+(?:your\s+)?claim/i, label: 'insurance outcome promise' },
]

const PHONE = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g
const URL_RE = /\bhttps?:\/\/[^\s)"'<>\]]+/gi
const WWW_RE = /\bwww\.[a-z0-9.-]+\.[a-z]{2,}[^\s)"'<>\]]*/gi

const last10 = (s: string): string => s.replace(/\D/g, '').slice(-10)
const ALLOWED_PHONES = new Set(Object.values(PHONES).map((p) => last10(p.display)))
const excerpt = (m: string): string => m.replace(/\s+/g, ' ').slice(0, 40)

function hostOf(u: string): string | null {
  try {
    return new URL(/^https?:/i.test(u) ? u : `https://${u}`).hostname.toLowerCase()
  } catch {
    return null
  }
}

export function lintContent(text: string, opts: LintOptions = {}): LintResult {
  const errors: string[] = []
  const t = typeof text === 'string' ? text : ''
  const allow = new Set(opts.allow ?? [])
  const add = (rule: string, m?: string) => errors.push(m ? `${rule}: "${excerpt(m)}"` : rule)
  const stateIsExteriorOnly = opts.state === 'IL' || opts.state === 'METRO'

  // 1. Illinois exterior-only rule. With state IL/METRO any roofing wording fails; with no state or MO it fails when the
  //    text also points at Illinois.
  const roofingOffer = ROOFING_OFFER.exec(t)
  const illinoisSignal = ILLINOIS_SIGNAL.exec(t)
  if (stateIsExteriorOnly) {
    const m = ROOF_ANY.exec(t)
    if (m) add(`illinois_roofing (${opts.state} content may not mention roofing)`, m[0])
  } else if (roofingOffer && illinoisSignal) {
    add('illinois_roofing (roofing wording next to Illinois)', roofingOffer[0])
  }
  const soon = COMING_SOON.exec(t)
  if (soon) add('illinois_roofing_promise (no "coming soon" or license wording)', soon[0])

  // 2. Prices and invented offers. Insurance limits like "$1M" / "$2M" are verified (INSURANCE in business.ts).
  const noLimits = t.replace(/\$\s?[12]\s?M\b/gi, ' ')
  for (const m of noLimits.matchAll(/\$\s?\d[\d,.]*\s?[kKmM]?|\b\d[\d,]*(?:\.\d+)?\s*(?:dollars|bucks)\b/g)) add('dollar_amount (no written prices)', m[0])
  const perSq = /\bper\s+square(?!\s+f)\b|\/\s?SQ\b|\bper\s+sq\b|\bpremium\s+from\b/i.exec(t)
  if (perSq) add('per_square_price', perSq[0])
  const pct = /\b\d{1,3}\s*%\s*off\b|\bsave\s+\d/i.exec(t)
  if (pct && !allow.has('discount')) add('invented_discount', pct[0])
  const disc = /\b(?:senior|veteran|military|first[\s-]responder|neighbor(?:hood)?)\s+(?:discount|special)\b|\bdiscount(?:s|ed)?\b|\bspecial\s+offer\b|\blimited[\s-]time\b/i.exec(t)
  if (disc && !allow.has('discount')) add('invented_offer', disc[0])
  const coupon = /\bcoupon\b|\bpromo\s*code\b/i.exec(t)
  if (coupon && !allow.has('coupon')) add('invented_coupon', coupon[0])
  const free = /\bfree\s+(?:roof|gutter\s+guards?|upgrade|shingles|gift)\b/i.exec(t)
  if (free) add('invented_free_offer', free[0])

  // 3. Phone numbers: only the two business lines.
  for (const m of t.matchAll(PHONE)) {
    if (!ALLOWED_PHONES.has(last10(m[0]))) add('other_phone_number', m[0])
  }

  // 4. Never-claim list, review counts.
  for (const c of NEVER_CLAIM) {
    const m = c.re.exec(t)
    if (m) add(`never_claim (${c.label})`, m[0])
  }
  const reviews = /\b\d{2,}\+?\s+(?:five[\s-]star\s+|5[\s-]star\s+|google\s+)?reviews\b/i.exec(t)
  if (reviews) add('review_count (no invented review counts)', reviews[0])
  const rating = /\b(?:[0-4]\.\d|5\.[1-9]\d*)\s*(?:★|stars?)/i.exec(t)
  if (rating) add('rating (only the verified 5.0 Google rating)', rating[0])

  // 5. Competitors.
  const lower = t.toLowerCase()
  for (const name of COMPETITOR_NAMES) {
    if (lower.includes(name.toLowerCase())) add('competitor_name', name)
  }

  // 6. Markup and outside links.
  const tag = /<\s*(?:script|iframe|object|embed|form)\b/i.exec(t)
  if (tag) add('forbidden_markup', tag[0])
  const handler = /\son[a-z]+\s*=|javascript:/i.exec(t)
  if (handler) add('forbidden_markup (event handler)', handler[0])
  const links = [...(t.match(URL_RE) ?? []), ...(t.match(WWW_RE) ?? [])]
  for (const l of links) {
    const host = hostOf(l)
    if (!host || !ALLOWED_HOSTS.includes(host)) add('outside_link', l)
  }

  return { ok: errors.length === 0, errors }
}
