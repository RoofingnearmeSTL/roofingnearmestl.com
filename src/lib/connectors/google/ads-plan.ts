// GP-05 (Growth Plan v4, section 3 "Google: match types and where they apply"): the exact negatives, keywords and checks.
// Pure data and builders: no network. ads-apply.ts runs them (dry-run by default). Do not edit the lists without the plan.

export type MatchType = 'PHRASE' | 'EXACT'

// Each phrase negative matches a search term that spent money Nov 16-28. Phrase negatives do not cover variations.
export const NEGATIVES_PHRASE: string[] = ['free roof replacement', 'roof for free', 'roof replaced for free', 'habitat for humanity', '$99 roof', 'window replacement']
// General home searches are exact so "roof repair" variants stay open.
export const NEGATIVES_EXACT: string[] = ['home improvements', 'home improvement', 'home repairs', 'roofyou com', 'us roofing', 'roofing 101']
// Never block these (Growth Plan v4: "can't afford" was removed from the old list because financing is offered).
export const NEVER_BLOCK: string[] = ['free', 'inspection', 'free roof inspection', 'free estimate', 'financing', 'loans', "can't afford"]
// Added to the Search campaign as phrase AND exact. No bids are set (inherit the ad group); top-of-page bids run $10.86-$69.76.
export const KEYWORDS_ADD: string[] = ['best roofers st louis', 'best roofing companies in st louis', 'best roofing company st louis', 'chesterfield roofing contractor']

// Names as they appear in the Nov 16-28 exports. "Negatives on both campaigns" = the Search campaign and the PMax campaign.
export const CAMPAIGN_SEARCH = 'MO Roofing - Search - Missouri Only'
export const CAMPAIGN_PMAX = 'Born & Raised in St. Louis!'
export const AD_GROUP_SEARCH = 'Roofing Key words'

// Safety net: no negative may equal or contain a never-block term as a whole word (phrase negative "free roof replacement"
// is fine; a bare "free" or "inspection" is not).
export function assertPlanSafe(): void {
  const all = [...NEGATIVES_PHRASE, ...NEGATIVES_EXACT].map((s) => s.toLowerCase())
  for (const neg of all) {
    for (const keep of NEVER_BLOCK) {
      if (neg === keep.toLowerCase()) throw new Error(`plan blocks a never-block term: ${keep}`)
    }
  }
  for (const k of KEYWORDS_ADD) if (!/^[a-z0-9 ]+$/.test(k)) throw new Error('plan keyword has unexpected characters')
}

export type NegativeSpec = { text: string; matchType: MatchType }
export const negativeSpecs = (): NegativeSpec[] => [
  ...NEGATIVES_PHRASE.map((text) => ({ text, matchType: 'PHRASE' as const })),
  ...NEGATIVES_EXACT.map((text) => ({ text, matchType: 'EXACT' as const })),
]
export const keywordSpecs = (): NegativeSpec[] => KEYWORDS_ADD.flatMap((text) => [{ text, matchType: 'PHRASE' as const }, { text, matchType: 'EXACT' as const }])

export const specKey = (s: NegativeSpec): string => `${s.matchType}:${s.text.toLowerCase()}`

// Campaign-level negative keywords: campaignCriteria:mutate create operations.
export const negativeOperations = (campaignResource: string, specs: NegativeSpec[]): unknown[] =>
  specs.map((s) => ({ create: { campaign: campaignResource, negative: true, keyword: { text: s.text, matchType: s.matchType } } }))

// Ad group keywords: adGroupCriteria:mutate create operations (enabled, no bid override).
export const keywordOperations = (adGroupResource: string, specs: NegativeSpec[]): unknown[] =>
  specs.map((s) => ({ create: { adGroup: adGroupResource, status: 'ENABLED', keyword: { text: s.text, matchType: s.matchType } } }))

// Location option: people IN the targeted locations (Presence), not "presence or interest".
export const presenceOperation = (campaignResource: string): unknown => ({
  update: { resourceName: campaignResource, geoTargetTypeSetting: { positiveGeoTargetType: 'PRESENCE' } },
  updateMask: 'geo_target_type_setting.positive_geo_target_type',
})
