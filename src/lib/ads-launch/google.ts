import { adsCall, adsConfigured, adsMutate, adsQuery, customerId, openAdsSession, ADS_REQUIRED_ENV } from '../connectors/google/ads-client'
import { CENTERS, type AdDraft } from './draft'
import { AdPlatformError } from './meta'

// Google Ads calls for the brain's ad tools: a Search campaign created PAUSED in one atomic googleAds:mutate call (all or
// nothing, so there is never half a campaign). API notes (v26, read Dec 11 2026): Campaign end_date_time is
// "yyyy-MM-dd HH:mm:ss"; targetSpend is Maximize clicks; contains_eu_political_advertising is declared on create.

type Env = Record<string, string | undefined>
export type GoogleIds = { campaign: string; budget?: string; ad_group?: string }

export function googleMissing(env: Env): string[] {
  return adsConfigured(env) ? [] : ADS_REQUIRED_ENV.filter((k) => !(env[k] ?? '').trim())
}

const micro = (n: number): number => Math.round(n * 1_000_000)

async function stateConstant(s: Awaited<ReturnType<typeof openAdsSession>>, name: string): Promise<string> {
  const rows = await adsQuery<{ geoTargetConstant?: { resourceName?: string; name?: string } }>(
    s,
    `SELECT geo_target_constant.resource_name, geo_target_constant.name FROM geo_target_constant WHERE geo_target_constant.name = '${name}' AND geo_target_constant.country_code = 'US' AND geo_target_constant.target_type = 'State'`,
  )
  const hit = rows.find((r) => r.geoTargetConstant?.name === name)?.geoTargetConstant?.resourceName
  if (!hit || !/^geoTargetConstants\/\d+$/.test(hit)) throw new AdPlatformError(`Google did not return the location for ${name}`)
  return hit
}

/** The mutate operations for a draft (exported so tests can read them). Temporary ids -1..-3 tie the pieces together. */
export function googleOperations(d: AdDraft, cid: string, excludeConstant: string): unknown[] {
  if (d.platform !== 'google' || !d.google) throw new AdPlatformError('not a Google draft')
  const c = CENTERS[d.state]
  const budget = `customers/${cid}/campaignBudgets/-1`
  const campaign = `customers/${cid}/campaigns/-2`
  const adGroup = `customers/${cid}/adGroups/-3`
  return [
    { campaignBudgetOperation: { create: { resourceName: budget, name: `${d.name} budget`, amountMicros: String(micro(d.daily_budget_usd)), deliveryMethod: 'STANDARD', explicitlyShared: false } } },
    {
      campaignOperation: {
        create: {
          resourceName: campaign,
          name: d.name,
          status: 'PAUSED',
          advertisingChannelType: 'SEARCH',
          campaignBudget: budget,
          targetSpend: {},
          endDateTime: `${d.end_date} 23:59:59`,
          networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false },
          geoTargetTypeSetting: { positiveGeoTargetType: 'PRESENCE', negativeGeoTargetType: 'PRESENCE' },
          containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
        },
      },
    },
    {
      campaignCriterionOperation: {
        create: {
          campaign,
          proximity: { geoPoint: { latitudeInMicroDegrees: micro(c.lat), longitudeInMicroDegrees: micro(c.lng) }, radius: d.radius_miles, radiusUnits: 'MILES' },
        },
      },
    },
    { campaignCriterionOperation: { create: { campaign, negative: true, location: { geoTargetConstant: excludeConstant } } } },
    { adGroupOperation: { create: { resourceName: adGroup, name: `${d.name} ad group`, campaign, status: 'ENABLED', type: 'SEARCH_STANDARD' } } },
    {
      adGroupAdOperation: {
        create: {
          adGroup,
          status: 'ENABLED',
          ad: {
            finalUrls: [d.landing_url],
            responsiveSearchAd: { headlines: d.google.headlines.map((text) => ({ text })), descriptions: d.google.descriptions.map((text) => ({ text })) },
          },
        },
      },
    },
    ...d.google.keywords.map((text) => ({ adGroupCriterionOperation: { create: { adGroup, status: 'ENABLED', keyword: { text, matchType: 'PHRASE' } } } })),
  ]
}

const errMsg = (e: unknown, fallback: string): string => {
  if (e instanceof AdPlatformError) return e.message
  const m = e instanceof Error ? e.message : ''
  // ads-client errors are fixed strings ("google ads http 400 (CODE, CODE)"); anything else gets a fixed message
  return /^google ads http \d{3}(?: \([A-Z0-9_, ]+\))?$|^ads customer id invalid$/.test(m) ? m : fallback
}

/** Create the Search campaign, paused. Atomic: either everything exists afterwards or nothing does. */
export async function createGooglePaused(d: AdDraft, env: Env, opts: { fetchImpl?: typeof fetch } = {}): Promise<GoogleIds> {
  try {
    const s = await openAdsSession(env, opts.fetchImpl)
    const cid = customerId(env)
    const exclude = await stateConstant(s, CENTERS[d.state].exclude)
    const res = (await adsCall(s, '/googleAds:mutate', { mutateOperations: googleOperations(d, cid, exclude), partialFailure: false })) as {
      mutateOperationResponses?: Record<string, { resourceName?: string }>[]
    }
    const names = (res.mutateOperationResponses ?? []).flatMap((r) => Object.values(r).map((x) => x?.resourceName ?? ''))
    const campaign = names.find((n) => /\/campaigns\/\d+$/.test(n))
    if (!campaign) throw new AdPlatformError('Google did not return the new campaign')
    return { campaign, budget: names.find((n) => /\/campaignBudgets\/\d+$/.test(n)), ad_group: names.find((n) => /\/adGroups\/\d+$/.test(n)) }
  } catch (e) {
    throw new AdPlatformError(errMsg(e, 'Google Ads create failed'))
  }
}

export async function setGoogleStatus(ids: GoogleIds, status: 'ENABLED' | 'PAUSED', env: Env, opts: { fetchImpl?: typeof fetch } = {}): Promise<void> {
  if (!/^customers\/\d+\/campaigns\/\d+$/.test(ids.campaign ?? '')) throw new AdPlatformError('missing Google campaign for this ad')
  try {
    const s = await openAdsSession(env, opts.fetchImpl)
    await adsMutate(s, 'campaigns', [{ update: { resourceName: ids.campaign, status }, updateMask: 'status' }])
  } catch (e) {
    throw new AdPlatformError(errMsg(e, 'Google Ads status change failed'))
  }
}
