// Plain-words "Source" line for the team email, the CRM note and the webhook (Mike, Nov 18 2026).
// It says how the visitor reached the site: an ad click ID first, then the site that sent them, then "Direct".
// Campaign tags (utm_*) are added in brackets when present. Server-side only; it never changes what is saved.

export type LeadSourceInput = {
  utm_source?: unknown
  utm_medium?: unknown
  utm_campaign?: unknown
  gclid?: unknown
  gbraid?: unknown
  wbraid?: unknown
  fbclid?: unknown
  referrer?: unknown
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** The visitor's referring host without "www." (lower case), or "" when it isn't a web address. */
function referrerHost(referrer: string): string {
  try {
    const url = new URL(referrer)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

const isSite = (host: string, name: string) => host === name || host.endsWith(`.${name}`)

/** Names the site that sent the visitor when there was no ad click ID. */
function fromReferrer(host: string): string {
  // google.com, google.co.uk, maps.google.com ... (search results, Maps and the Google business listing all look alike).
  if (/(^|\.)google\.[a-z.]+$/.test(host)) return 'Google search, Maps or business listing (no ad click ID)'
  if (isSite(host, 'facebook.com') || isSite(host, 'fb.com') || isSite(host, 'messenger.com')) return 'Facebook (no click ID)'
  if (isSite(host, 'instagram.com')) return 'Instagram (no click ID)'
  if (isSite(host, 'bing.com')) return 'Bing search'
  if (isSite(host, 'yahoo.com')) return 'Yahoo search'
  if (isSite(host, 'duckduckgo.com')) return 'DuckDuckGo search'
  if (isSite(host, 'nextdoor.com')) return 'Nextdoor'
  if (isSite(host, 'yelp.com')) return 'Yelp'
  return `Other website: ${host.slice(0, 100)}`
}

export function leadSourceLabel(lead: LeadSourceInput): string {
  const tags = [text(lead.utm_source), text(lead.utm_medium), text(lead.utm_campaign)].filter(Boolean).join(' / ')
  const host = referrerHost(text(lead.referrer))
  const where = text(lead.gclid) || text(lead.gbraid) || text(lead.wbraid)
    ? 'Google Ads click'
    : text(lead.fbclid)
      ? 'Facebook / Instagram click'
      : host
        ? fromReferrer(host)
        : tags
          ? 'Tagged link'
          : 'Direct (typed in, bookmark or app; no click ID)'
  return tags ? `${where} (tags: ${tags})` : where
}

/**
 * The short value for RoofLink's own Source field (Mike, Dec 8 2026). It used to be "Website" for every lead, so no job
 * ever looked like it came from an ad. Only a paid click ID changes it, and there are just three values, so RoofLink
 * needs only two extra lead sources. The full wording stays in the job note.
 */
export function rooflinkSource(lead: LeadSourceInput): 'Google Ads' | 'Facebook Ads' | 'Website' {
  if (text(lead.gclid) || text(lead.gbraid) || text(lead.wbraid)) return 'Google Ads'
  if (text(lead.fbclid)) return 'Facebook Ads'
  return 'Website'
}

// The form and the server both cut the landing page at 500 characters, so a tag at the end of one that long may be cut too.
const LANDING_PAGE_MAX = 500
const CLICK_ID_FIELDS = ['gclid', 'gbraid', 'wbraid', 'fbclid'] as const

function webUrl(value: unknown): URL | undefined {
  try {
    const url = new URL(text(value))
    if (url.protocol === 'http:' || url.protocol === 'https:') return url
  } catch {
    // Older leads and direct requests may have no valid URL.
  }
}

/** Attribution fields for the RoofLink job only. Keep raw click IDs out of its note. */
export function rooflinkAttribution(lead: LeadSourceInput & {
  utm_term?: unknown
  utm_matchtype?: unknown
  gad_campaignid?: unknown
  landing_page?: unknown
  page_url?: unknown
}) {
  const landing = webUrl(lead.landing_page)
  const wholeLanding = text(lead.landing_page).length < LANDING_PAGE_MAX ? landing : undefined
  const campaignId = text(lead.gad_campaignid) || wholeLanding?.searchParams.get('gad_campaignid') || ''
  const campaign = text(lead.utm_campaign) || (/^\d{1,30}$/.test(campaignId) ? 'Google Ads campaign ' + campaignId : '')
  const keyword = text(lead.utm_term)
  const matchtype = (text(lead.utm_matchtype) || wholeLanding?.searchParams.get('utm_matchtype') || '').slice(0, 40)
  const formPage = webUrl(lead.page_url)
  const clickIds = CLICK_ID_FIELDS.filter((key) => text(lead[key]) || landing?.searchParams.get(key) || formPage?.searchParams.get(key))
  for (const key of CLICK_ID_FIELDS) formPage?.searchParams.delete(key)
  return {
    campaignFields: campaign ? { campaign_name: campaign } : {},
    noteLines: [
      keyword && 'Keyword: ' + keyword,
      matchtype && 'Match type: ' + matchtype,
      ...clickIds.map((key) => key + ': present'),
      formPage && 'Form page: ' + formPage.href,
    ],
  }
}
