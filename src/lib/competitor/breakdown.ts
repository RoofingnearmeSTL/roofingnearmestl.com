import { asArray, asRecord, num, str } from './http'

// Competitor breakdown (T-10). Pure functions over scraped HTML and API data: no I/O, no AI. Output is STRUCTURE and
// COUNTS (section order, photo placement, form field count, video, citations, GBP services, map rank by area), plus a
// short classified label per section. Scraped text is untrusted: it is never executed, headings are cut to 60 characters,
// and nothing here is copied onto the public site (the content lint blocks competitor names there anyway).

export type SectionKind =
  | 'hero' | 'trust' | 'services' | 'process' | 'reviews' | 'gallery' | 'financing' | 'insurance' | 'warranty'
  | 'about' | 'faq' | 'areas' | 'contact' | 'pricing' | 'blog' | 'other'

const KIND_PATTERNS: [SectionKind, RegExp][] = [
  ['reviews', /review|testimonial|what (our )?(customers|clients|homeowners)|rated|stars?\b/i],
  ['gallery', /gallery|our work|projects?|before (and|&) after|portfolio/i],
  ['financing', /financ|payment plan|monthly payment/i],
  ['insurance', /insurance|storm|hail|claim/i],
  ['warranty', /warrant|guarantee/i],
  ['process', /how it works|our process|what to expect|steps?\b|timeline/i],
  ['faq', /faq|frequently asked|questions/i],
  ['areas', /service area|areas we serve|locations?|neighborhoods|cities/i],
  ['about', /about|our story|meet (the|our)|team|crew|family/i],
  ['pricing', /pric|cost|estimate|quote/i],
  ['contact', /contact|get in touch|call us|schedule|book/i],
  ['trust', /licensed|insured|certified|accredited|bbb|award|why (choose|us)|trusted/i],
  ['services', /services?|roof(ing)? (repair|replacement|installation)|siding|gutter|what we do/i],
  ['blog', /blog|news|articles?|resources/i],
]

export function classifyHeading(text: string): SectionKind {
  for (const [kind, rx] of KIND_PATTERNS) if (rx.test(text)) return kind
  return 'other'
}

const stripTags = (s: string): string => s.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

export type SectionInfo = { order: number; level: number; kind: SectionKind; heading: string; photos: number; videos: number }
export type FormInfo = { fields: number; required: number; selects: number; textareas: number; has_phone: boolean; has_email: boolean; has_address: boolean; has_file_upload: boolean }

export type PageBreakdown = {
  url: string
  title: string
  section_order: SectionKind[]
  sections: SectionInfo[]
  photos: { total: number; before_first_heading: number; per_section: number[]; with_alt: number }
  forms: FormInfo[]
  form_field_count: number | null // fields of the smallest form on the page; null when none
  video: { video_tags: number; embeds: { provider: string; count: number }[]; has_video: boolean }
  citations: { external_links: number; external_domains: string[]; review_widgets: string[]; schema_types: string[]; rating_markup: boolean }
  trust_signals: string[]
  phone_links: number
  word_count: number
}

const EMBED_PROVIDERS: [string, RegExp][] = [['youtube', /youtube(-nocookie)?\.com|youtu\.be/i], ['vimeo', /vimeo\.com/i], ['wistia', /wistia\.(com|net)/i], ['loom', /loom\.com/i]]
const REVIEW_WIDGETS: [string, RegExp][] = [['google_reviews', /google.*review|elfsight|reviewsonmywebsite|trustindex|birdeye|podium|grade\.us/i], ['facebook_reviews', /facebook.*review/i], ['bbb', /bbb\.org|accredited business/i], ['angi', /angi\.com|angieslist|homeadvisor/i], ['yelp', /yelp\.com/i], ['houzz', /houzz\.com/i], ['nextdoor', /nextdoor\.com/i]]
const TRUST_SIGNALS: [string, RegExp][] = [['licensed_insured', /licensed\s*(and|&)\s*insured|fully insured/i], ['warranty', /warranty|warranties/i], ['financing', /financing|0%\s*apr|payment plans?/i], ['free_estimate', /free (estimate|inspection|quote)/i], ['family_owned', /family[- ]owned|locally owned/i], ['years_in_business', /\b\d{1,3}\+?\s*years?\b/i], ['manufacturer_certified', /gaf|owens corning|certainteed|master elite|preferred contractor/i], ['emergency', /24\/7|emergency/i]]

function hostOf(href: string, own: string): string | null {
  try {
    const u = new URL(href, `https://${own}/`)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    const h = u.hostname.replace(/^www\./, '').toLowerCase()
    return h === own.replace(/^www\./, '') ? null : h
  } catch {
    return null
  }
}

function analyzeForm(html: string): FormInfo {
  const fields = [...html.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)]
  const info: FormInfo = { fields: 0, required: 0, selects: 0, textareas: 0, has_phone: false, has_email: false, has_address: false, has_file_upload: false }
  for (const [, tag, attrs] of fields) {
    const t = (/\btype\s*=\s*["']?([a-z-]+)/i.exec(attrs)?.[1] ?? 'text').toLowerCase()
    if (tag.toLowerCase() === 'input' && ['hidden', 'submit', 'button', 'image', 'reset', 'checkbox', 'radio'].includes(t)) continue
    const name = (/\b(name|id|placeholder|aria-label)\s*=\s*["']([^"']*)["']/gi.exec(attrs)?.[2] ?? '') + ' ' + attrs
    if (/honeypot|_gotcha|captcha|\bwebsite\b.*hidden/i.test(attrs)) continue
    info.fields++
    if (tag.toLowerCase() === 'select') info.selects++
    if (tag.toLowerCase() === 'textarea') info.textareas++
    if (/\brequired\b|aria-required\s*=\s*["']true/i.test(attrs)) info.required++
    if (t === 'tel' || /phone|mobile/i.test(name)) info.has_phone = true
    if (t === 'email' || /e-?mail/i.test(name)) info.has_email = true
    if (/address|street|zip|postal/i.test(name)) info.has_address = true
    if (t === 'file') info.has_file_upload = true
  }
  return info
}

export function analyzePage(input: { url: string; html: string; title?: string }): PageBreakdown {
  const html = input.html.slice(0, 2_000_000)
  const own = (() => { try { return new URL(input.url).hostname.replace(/^www\./, '').toLowerCase() } catch { return '' } })()
  const body = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')

  // Walk headings and images in document order.
  const tokens = [...body.matchAll(/<(h[1-3])\b[^>]*>([\s\S]*?)<\/\1>|<(img|picture|video|iframe)\b([^>]*)>/gi)]
  const sections: SectionInfo[] = []
  let beforeFirst = 0
  let totalPhotos = 0
  let withAlt = 0
  for (const m of tokens) {
    if (m[1]) {
      const heading = stripTags(m[2]).slice(0, 60)
      if (!heading) continue
      sections.push({ order: sections.length + 1, level: Number(m[1][1]), kind: sections.length === 0 && m[1].toLowerCase() === 'h1' ? 'hero' : classifyHeading(heading), heading, photos: 0, videos: 0 })
    } else {
      const tag = m[3].toLowerCase()
      const attrs = m[4] ?? ''
      if (tag === 'img') {
        if (/\b(icon|logo|sprite|pixel|tracking)\b/i.test(attrs) || /width\s*=\s*["']?(1|16|24|32)["'\s>]/i.test(attrs)) continue
        totalPhotos++
        if (/\balt\s*=\s*["'][^"']+["']/i.test(attrs)) withAlt++
        if (sections.length) sections[sections.length - 1].photos++
        else beforeFirst++
      } else if (tag === 'video' || (tag === 'iframe' && EMBED_PROVIDERS.some(([, rx]) => rx.test(attrs)))) {
        if (sections.length) sections[sections.length - 1].videos++
      }
    }
  }

  const forms = [...body.matchAll(/<form\b[\s\S]*?<\/form>/gi)].map((f) => analyzeForm(f[0])).filter((f) => f.fields > 0)

  const videoTags = (body.match(/<video\b/gi) ?? []).length
  const embeds = EMBED_PROVIDERS.map(([provider, rx]) => ({ provider, count: [...body.matchAll(/<iframe\b([^>]*)>/gi)].filter((m) => rx.test(m[1])).length })).filter((e) => e.count > 0)

  const hrefs = [...body.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1])
  const external = [...new Set(hrefs.map((h) => hostOf(h, own)).filter((h): h is string => !!h))]
  const text = stripTags(body)
  const schemaTypes = [...new Set([...html.matchAll(/"@type"\s*:\s*"([A-Za-z]+)"/g)].map((m) => m[1]))].slice(0, 20)

  return {
    url: input.url.replace(/[?#].*$/, ''),
    title: (input.title ?? stripTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '')).slice(0, 120),
    section_order: sections.map((s) => s.kind),
    sections: sections.slice(0, 40),
    photos: { total: totalPhotos, before_first_heading: beforeFirst, per_section: sections.map((s) => s.photos).slice(0, 40), with_alt: withAlt },
    forms,
    form_field_count: forms.length ? Math.min(...forms.map((f) => f.fields)) : null,
    video: { video_tags: videoTags, embeds, has_video: videoTags > 0 || embeds.length > 0 },
    citations: {
      external_links: external.length,
      external_domains: external.slice(0, 30),
      review_widgets: REVIEW_WIDGETS.filter(([, rx]) => rx.test(html)).map(([n]) => n),
      schema_types: schemaTypes,
      rating_markup: /aggregateRating|"ratingValue"/i.test(html),
    },
    trust_signals: TRUST_SIGNALS.filter(([, rx]) => rx.test(text)).map(([n]) => n),
    phone_links: hrefs.filter((h) => /^tel:/i.test(h)).length,
    word_count: text ? text.split(/\s+/).length : 0,
  }
}

// ---- Google Business Profile services (Apify Google Maps items or PlePer answers) ----

export type GbpSummary = { name: string; primary_category: string; categories: string[]; services: string[]; rating: number | null; review_count: number | null }

export function summarizeGbp(item: unknown): GbpSummary {
  const r = asRecord(item)
  const cats = [...asArray(r.categories), ...asArray(r.additionalCategories)].map((c) => str(c, 60)).filter(Boolean)
  const services = [...asArray(r.services), ...asArray(r.serviceOptions)].map((s) => (typeof s === 'string' ? str(s, 60) : str(asRecord(s).name ?? asRecord(s).title, 60))).filter(Boolean)
  return {
    name: str(r.title ?? r.name, 80),
    primary_category: str(r.categoryName ?? r.primary_category, 60) || cats[0] || '',
    categories: [...new Set(cats)].slice(0, 12),
    services: [...new Set(services)].slice(0, 30),
    rating: num(r.totalScore ?? r.rating),
    review_count: num(r.reviewsCount ?? r.review_count),
  }
}

// ---- Map rank by area (Local Falcon grid points) ----

export type AreaRank = { points: number; found: number; top3: number; avg_rank: number | null; by_area: Record<'north' | 'south' | 'east' | 'west' | 'center', { points: number; top3: number; avg_rank: number | null }> }

/** Groups grid points into compass areas around the grid centre. Rank 20+ or missing = not found. Reads lat/lng/rank defensively. */
export function rankByArea(points: unknown[]): AreaRank {
  const pts = points
    .map((p) => {
      const r = asRecord(p)
      const rankRaw = r.rank ?? r.position ?? r.arp
      const rank = num(rankRaw)
      return { lat: num(r.lat ?? r.latitude), lng: num(r.lng ?? r.lon ?? r.longitude), rank: rank !== null && rank > 0 && rank < 20 ? rank : null }
    })
    .filter((p) => p.lat !== null && p.lng !== null)
  const empty = () => ({ points: 0, top3: 0, ranks: [] as number[] })
  const areas = { north: empty(), south: empty(), east: empty(), west: empty(), center: empty() }
  if (!pts.length) return { points: 0, found: 0, top3: 0, avg_rank: null, by_area: { north: { points: 0, top3: 0, avg_rank: null }, south: { points: 0, top3: 0, avg_rank: null }, east: { points: 0, top3: 0, avg_rank: null }, west: { points: 0, top3: 0, avg_rank: null }, center: { points: 0, top3: 0, avg_rank: null } } }
  const cLat = pts.reduce((a, p) => a + p.lat!, 0) / pts.length
  const cLng = pts.reduce((a, p) => a + p.lng!, 0) / pts.length
  const span = Math.max(...pts.map((p) => Math.max(Math.abs(p.lat! - cLat), Math.abs(p.lng! - cLng)))) || 1
  const avg = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 100) / 100 : null)
  for (const p of pts) {
    const dLat = p.lat! - cLat
    const dLng = p.lng! - cLng
    const area = Math.max(Math.abs(dLat), Math.abs(dLng)) < span * 0.2 ? 'center' : Math.abs(dLat) >= Math.abs(dLng) ? (dLat > 0 ? 'north' : 'south') : dLng > 0 ? 'east' : 'west'
    areas[area].points++
    if (p.rank !== null) {
      areas[area].ranks.push(p.rank)
      if (p.rank <= 3) areas[area].top3++
    }
  }
  const all = pts.map((p) => p.rank).filter((n): n is number => n !== null)
  const out = {} as AreaRank['by_area']
  for (const k of Object.keys(areas) as (keyof typeof areas)[]) out[k] = { points: areas[k].points, top3: areas[k].top3, avg_rank: avg(areas[k].ranks) }
  return { points: pts.length, found: all.length, top3: all.filter((n) => n <= 3).length, avg_rank: avg(all), by_area: out }
}

// ---- Roll-up for the weekly note / report ----

export type CompetitorBreakdown = {
  generated_at: string
  pages: { domain: string; page: PageBreakdown }[]
  gbp: GbpSummary[]
  map_rank: { keyword: string; report_key: string; area: AreaRank }[]
  summary: {
    pages_analyzed: number
    median_form_fields: number | null
    pages_with_video: number
    pages_with_review_widget: number
    most_common_section_order: SectionKind[]
    common_gbp_services: { service: string; businesses: number }[]
  }
}

const median = (a: number[]): number | null => {
  if (!a.length) return null
  const s = [...a].sort((x, y) => x - y)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}

export function buildBreakdown(input: { now: Date; pages: { domain: string; page: PageBreakdown }[]; gbpItems?: unknown[]; grids?: { report_key: string; keyword: string; data_points: unknown[] }[] }): CompetitorBreakdown {
  const gbp = (input.gbpItems ?? []).map(summarizeGbp).filter((g) => g.name)
  const orderCount = new Map<string, number>()
  for (const { page } of input.pages) {
    const key = page.section_order.filter((k, i, a) => a[i - 1] !== k).slice(0, 8).join('>')
    if (key) orderCount.set(key, (orderCount.get(key) ?? 0) + 1)
  }
  const topOrder = [...orderCount].sort((a, b) => b[1] - a[1])[0]?.[0]
  const svc = new Map<string, number>()
  for (const g of gbp) for (const s of new Set(g.services.map((x) => x.toLowerCase()))) svc.set(s, (svc.get(s) ?? 0) + 1)
  return {
    generated_at: input.now.toISOString(),
    pages: input.pages,
    gbp,
    map_rank: (input.grids ?? []).map((g) => ({ keyword: g.keyword, report_key: g.report_key, area: rankByArea(g.data_points) })),
    summary: {
      pages_analyzed: input.pages.length,
      median_form_fields: median(input.pages.map((p) => p.page.form_field_count).filter((n): n is number => n !== null)),
      pages_with_video: input.pages.filter((p) => p.page.video.has_video).length,
      pages_with_review_widget: input.pages.filter((p) => p.page.citations.review_widgets.length > 0 || p.page.citations.rating_markup).length,
      most_common_section_order: topOrder ? (topOrder.split('>') as SectionKind[]) : [],
      common_gbp_services: [...svc].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([service, businesses]) => ({ service, businesses })),
    },
  }
}

/** Aggregate-only markdown for the weekly brain note: no page text, no business names, no URLs. */
export function summaryMarkdown(b: CompetitorBreakdown): string {
  const s = b.summary
  const lines = [
    `Competitor breakdown, generated ${b.generated_at.slice(0, 10)} (aggregates only; details in the marketing-insights file).`,
    `- Pages analysed: ${s.pages_analyzed}. Median form length: ${s.median_form_fields ?? 'n/a'} fields (ours: see the form in the repo).`,
    `- Pages with video: ${s.pages_with_video}. Pages with a review widget or rating markup: ${s.pages_with_review_widget}.`,
    s.most_common_section_order.length ? `- Most common section order: ${s.most_common_section_order.join(' > ')}.` : '',
    s.common_gbp_services.length ? `- GBP services listed by 2+ competitors: ${s.common_gbp_services.map((x) => `${x.service} (${x.businesses})`).join(', ')}.` : '',
    ...b.map_rank.map((m) => `- Map rank "${m.keyword}": found at ${m.area.found}/${m.area.points} grid points, top 3 at ${m.area.top3}, average rank ${m.area.avg_rank ?? 'n/a'}.`),
  ]
  return lines.filter(Boolean).join('\n')
}
