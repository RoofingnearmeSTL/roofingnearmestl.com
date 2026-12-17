import { fetchWithTimeout } from '../connectors/types'
import { CENTERS, type AdDraft } from './draft'

// Meta Marketing API calls for the brain's ad tools. Everything is created PAUSED; ad_go_live turns it on.
// Errors carry the HTTP status and Meta's numeric error code only, never the body text (it can echo account details).
// API notes (read Dec 11 2026, https://developers.facebook.com/docs/marketing-api): special_ad_categories is required on
// a campaign; is_adset_budget_sharing_enabled=false keeps each ad set on its own budget; POST /act_<id>/adimages takes
// `bytes` (base64) and answers images.<name>.hash.

export const GRAPH = 'https://graph.facebook.com/v27.0'
export const META_REQUIRED_ENV = ['META_SYSTEM_USER_TOKEN', 'META_AD_ACCOUNT_ID', 'META_PAGE_ID'] as const
export const ID_RE = /^\d{5,25}$/

type Env = Record<string, string | undefined>

export type MetaIds = { image_hash?: string; campaign_id?: string; adset_id?: string; creative_id?: string; ad_id?: string }

export class AdPlatformError extends Error {
  created: Record<string, string>
  constructor(message: string, created: Record<string, string> = {}) {
    super(message)
    this.name = 'AdPlatformError'
    this.created = created
  }
}

export function metaMissing(env: Env): string[] {
  return META_REQUIRED_ENV.filter((k) => !(env[k] ?? '').trim())
}

function metaConfig(env: Env): { token: string; acct: string; page: string } {
  const token = (env.META_SYSTEM_USER_TOKEN ?? '').trim()
  const acct = (env.META_AD_ACCOUNT_ID ?? '').trim().replace(/^act_/, '')
  const page = (env.META_PAGE_ID ?? '').trim()
  if (!token || !ID_RE.test(acct) || !ID_RE.test(page)) throw new AdPlatformError('Meta settings are missing or not numeric (META_SYSTEM_USER_TOKEN, META_AD_ACCOUNT_ID, META_PAGE_ID)')
  return { token, acct, page }
}

export type Deadline = { at: number }
const left = (d: Deadline): number => Math.max(1000, d.at - Date.now())

export async function graph(
  method: 'GET' | 'POST',
  path: string,
  params: Record<string, string>,
  token: string,
  deadline: Deadline,
  fetchImpl?: typeof fetch,
): Promise<Record<string, unknown>> {
  const headers = { authorization: `Bearer ${token}` }
  const url = `${GRAPH}${path}`
  let res: Response
  try {
    res = method === 'GET'
      ? await fetchWithTimeout(fetchImpl, `${url}?${new URLSearchParams(params)}`, { headers, redirect: 'error', cache: 'no-store' }, left(deadline))
      : await fetchWithTimeout(fetchImpl, url, { method, headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params), redirect: 'error', cache: 'no-store' }, left(deadline))
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError'
    throw new AdPlatformError(aborted ? 'Meta took too long to answer' : 'Could not reach Meta')
  }
  let body: Record<string, unknown> = {}
  try { body = (await res.json()) as Record<string, unknown> } catch { body = {} }
  if (!res.ok) {
    const err = (body.error ?? {}) as { code?: unknown; error_subcode?: unknown }
    const codes = [err.code, err.error_subcode].filter((c) => typeof c === 'number').join('/')
    const where = path.replace(/\d{5,}/g, '<id>')
    throw new AdPlatformError(`Meta refused ${method} ${where} (HTTP ${res.status}${codes ? `, code ${codes}` : ''})`)
  }
  return body
}

/** Meta's key for a US state, for excluded_geo_locations. */
async function regionKey(name: string, token: string, deadline: Deadline, fetchImpl?: typeof fetch): Promise<string> {
  const r = await graph('GET', '/search', { type: 'adgeolocation', location_types: JSON.stringify(['region']), q: name, country_code: 'US' }, token, deadline, fetchImpl)
  const rows = Array.isArray(r.data) ? (r.data as { key?: unknown; name?: unknown; country_code?: unknown }[]) : []
  const hit = rows.find((x) => x.name === name && x.country_code === 'US')
  if (!hit || (typeof hit.key !== 'string' && typeof hit.key !== 'number')) throw new AdPlatformError(`Meta did not return a region key for ${name}`)
  return String(hit.key)
}

const toBase64 = (b: Uint8Array): string => Buffer.from(b).toString('base64')

/**
 * Create the whole ad, paused: image, campaign, ad set, creative, ad. On failure the error carries the ids already
 * created, so the caller records them and never creates a second copy.
 */
export async function createMetaPaused(
  d: AdDraft,
  image: Uint8Array,
  env: Env,
  opts: { fetchImpl?: typeof fetch; budgetMs?: number } = {},
): Promise<MetaIds> {
  if (d.platform !== 'meta' || !d.meta) throw new AdPlatformError('not a Meta draft')
  const { token, acct, page } = metaConfig(env)
  const deadline = { at: Date.now() + (opts.budgetMs ?? 25_000) }
  const f = opts.fetchImpl
  const made: MetaIds = {}
  const created = () => Object.fromEntries(Object.entries(made).filter(([, v]) => !!v)) as Record<string, string>
  try {
    const center = CENTERS[d.state]
    const exclude = await regionKey(center.exclude, token, deadline, f)

    const img = await graph('POST', `/act_${acct}/adimages`, { bytes: toBase64(image) }, token, deadline, f)
    const first = Object.values((img.images ?? {}) as Record<string, { hash?: unknown }>)[0]
    if (!first || typeof first.hash !== 'string') throw new AdPlatformError('Meta did not return an image hash')
    made.image_hash = first.hash

    const special = (env.META_SPECIAL_AD_CATEGORY ?? '').trim().toUpperCase() === 'HOUSING' ? ['HOUSING'] : []
    const camp = await graph('POST', `/act_${acct}/campaigns`, {
      name: d.name,
      objective: 'OUTCOME_TRAFFIC',
      status: 'PAUSED',
      special_ad_categories: JSON.stringify(special),
      ...(special.length ? { special_ad_category_country: JSON.stringify(['US']) } : {}),
      is_adset_budget_sharing_enabled: 'false',
    }, token, deadline, f)
    made.campaign_id = String(camp.id ?? '')

    const targeting = {
      geo_locations: {
        custom_locations: [{ latitude: center.lat, longitude: center.lng, radius: d.radius_miles, distance_unit: 'mile' }],
        location_types: ['home', 'recent'],
      },
      excluded_geo_locations: { regions: [{ key: exclude }] },
      targeting_automation: { advantage_audience: 0 },
    }
    const adset = await graph('POST', `/act_${acct}/adsets`, {
      name: `${d.name} - ${d.state}`,
      campaign_id: made.campaign_id,
      daily_budget: String(d.daily_budget_usd * 100),
      end_time: `${d.end_date}T23:59:00-0600`,
      billing_event: 'IMPRESSIONS',
      optimization_goal: 'LINK_CLICKS',
      bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
      destination_type: 'WEBSITE',
      targeting: JSON.stringify(targeting),
      status: 'PAUSED',
    }, token, deadline, f)
    made.adset_id = String(adset.id ?? '')

    const creative = await graph('POST', `/act_${acct}/adcreatives`, {
      name: `${d.name} creative`,
      object_story_spec: JSON.stringify({
        page_id: page,
        link_data: { image_hash: made.image_hash, link: d.landing_url, message: d.meta.primary_text, name: d.meta.headline, call_to_action: { type: d.meta.cta, value: { link: d.landing_url } } },
      }),
      // Meta may not write its own descriptions under our ad: only the approved words show.
      degrees_of_freedom_spec: JSON.stringify({ creative_features_spec: { description_automation: { enroll_status: 'OPT_OUT' } } }),
    }, token, deadline, f)
    made.creative_id = String(creative.id ?? '')

    const ad = await graph('POST', `/act_${acct}/ads`, {
      name: d.name,
      adset_id: made.adset_id,
      creative: JSON.stringify({ creative_id: made.creative_id }),
      status: 'PAUSED',
    }, token, deadline, f)
    made.ad_id = String(ad.id ?? '')
    for (const [k, v] of Object.entries(made)) if (!v) throw new AdPlatformError(`Meta did not return an id for ${k}`)
    return made
  } catch (e) {
    const msg = e instanceof AdPlatformError ? e.message : 'Meta create failed'
    throw new AdPlatformError(msg, created())
  }
}

/** Turn a created ad on (campaign, ad set and ad all ACTIVE) or pause it (the campaign is enough to stop all spend). */
export async function setMetaStatus(ids: MetaIds, status: 'ACTIVE' | 'PAUSED', env: Env, opts: { fetchImpl?: typeof fetch } = {}): Promise<void> {
  const { token } = metaConfig(env)
  const deadline = { at: Date.now() + 20_000 }
  const order = status === 'ACTIVE' ? [ids.ad_id, ids.adset_id, ids.campaign_id] : [ids.campaign_id]
  for (const id of order) {
    if (!id || !ID_RE.test(id)) throw new AdPlatformError('missing Meta ids for this ad')
    await graph('POST', `/${id}`, { status }, token, deadline, opts.fetchImpl)
  }
}

export const metaManagerUrl = (env: Env, ids: MetaIds): string =>
  `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${(env.META_AD_ACCOUNT_ID ?? '').replace(/^act_/, '')}&selected_campaign_ids=${ids.campaign_id ?? ''}`
