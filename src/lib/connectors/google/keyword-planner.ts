import { fetchWithTimeout, notConfigured, runConnector, type Connector, type ConnectorResult } from '../types'
import { ADS_BASE, adsConfigured, adsHeaders, adsHttpError, customerId, openAdsSession } from './ads-client'

// Google Ads Keyword Planner ideas (generateKeywordIdeas). Signature fixed by WP-A; this is the real body.
// Env: GOOGLE_ADS_DEVELOPER_TOKEN, GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET, GOOGLE_ADS_REFRESH_TOKEN,
// GOOGLE_ADS_CUSTOMER_ID (+ GOOGLE_ADS_LOGIN_CUSTOMER_ID). Not configured => { ok: true, skipped: 'not_configured' }.

export type KeywordIdea = { keyword: string; avg_monthly_searches: number | null; low_bid_usd: number | null; high_bid_usd: number | null }

const DEFAULT_GEO = 'St. Louis, Missouri'
const US_GEO = 'geoTargetConstants/2840'
const ENGLISH = 'languageConstants/1000'

const micros = (v: unknown): number | null => {
  const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN
  return Number.isFinite(n) ? Math.round(n / 10000) / 100 : null
}

type Idea = { text?: string; keywordIdeaMetrics?: { avgMonthlySearches?: string | number; lowTopOfPageBidMicros?: string | number; highTopOfPageBidMicros?: string | number } }

export function ideasFromResponse(results: Idea[]): KeywordIdea[] {
  return results
    .filter((r) => typeof r.text === 'string' && r.text)
    .map((r) => {
      const m = r.keywordIdeaMetrics
      const searches = m?.avgMonthlySearches === undefined ? NaN : Number(m.avgMonthlySearches)
      return {
        keyword: r.text as string,
        avg_monthly_searches: Number.isFinite(searches) ? searches : null,
        low_bid_usd: micros(m?.lowTopOfPageBidMicros),
        high_bid_usd: micros(m?.highTopOfPageBidMicros),
      }
    })
}

// A geo given as digits or "geoTargetConstants/123" is used as is; a place name is looked up with geoTargetConstants:suggest.
async function resolveGeo(env: Record<string, string | undefined>, token: string, geo: string, fetchImpl?: typeof fetch): Promise<string> {
  if (/^\d+$/.test(geo)) return `geoTargetConstants/${geo}`
  if (/^geoTargetConstants\/\d+$/.test(geo)) return geo
  try {
    const res = await fetchWithTimeout(fetchImpl, `${ADS_BASE}/geoTargetConstants:suggest`, {
      method: 'POST',
      headers: adsHeaders(env, token),
      body: JSON.stringify({ locale: 'en', countryCode: 'US', locationNames: { names: [geo] } }),
    })
    if (!res.ok) return US_GEO
    const j = (await res.json()) as { geoTargetConstantSuggestions?: { geoTargetConstant?: { resourceName?: string } }[] }
    const rn = j.geoTargetConstantSuggestions?.[0]?.geoTargetConstant?.resourceName
    return rn && /^geoTargetConstants\/\d+$/.test(rn) ? rn : US_GEO
  } catch {
    return US_GEO
  }
}

const connector: Connector = {
  name: 'keyword_planner',
  configured: adsConfigured,
  async run(ctx) {
    const seeds = ((ctx.params?.seeds as string[] | undefined) ?? []).map((s) => String(s).trim()).filter(Boolean).slice(0, 20)
    if (seeds.length === 0) return { ok: false, error: 'keyword planner needs at least one seed' }
    const s = await openAdsSession(ctx.env, ctx.fetchImpl)
    const geo = await resolveGeo(ctx.env, s.token, String(ctx.params?.geo || DEFAULT_GEO), ctx.fetchImpl)
    const res = await fetchWithTimeout(ctx.fetchImpl, `${ADS_BASE}/customers/${customerId(ctx.env)}:generateKeywordIdeas`, {
      method: 'POST',
      headers: adsHeaders(ctx.env, s.token),
      body: JSON.stringify({ keywordSeed: { keywords: seeds }, geoTargetConstants: [geo], language: ENGLISH, keywordPlanNetwork: 'GOOGLE_SEARCH', pageSize: 100 }),
    }, 30000)
    if (!res.ok) return { ok: false, error: await adsHttpError('keyword planner', res) }
    const j = (await res.json()) as { results?: Idea[] }
    const ideas = ideasFromResponse(j.results ?? [])
    return { ok: true, ideas } as ConnectorResult & { ideas: KeywordIdea[] }
  },
}

export async function keywordIdeas(
  env: Record<string, string | undefined>,
  input: { seeds: string[]; geo?: string },
  fetchImpl?: typeof fetch,
): Promise<ConnectorResult & { ideas?: KeywordIdea[] }> {
  if (!connector.configured(env)) return notConfigured()
  return (await runConnector(connector, { env, fetchImpl, params: { seeds: input.seeds, geo: input.geo } })) as ConnectorResult & { ideas?: KeywordIdea[] }
}
