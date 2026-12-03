import { adsConfigured, adsMutate, adsQuery, openAdsSession, type AdsSession } from './ads-client'
import {
  AD_GROUP_SEARCH, CAMPAIGN_PMAX, CAMPAIGN_SEARCH, assertPlanSafe, keywordOperations, keywordSpecs, negativeOperations, negativeSpecs,
  presenceOperation, specKey, type NegativeSpec,
} from './ads-plan'
import { REMARKETING_LISTS, userListOperation } from './remarketing'

// Applies the GP-05 plan (and optionally the T-15 remarketing lists) to Google Ads.
// DRY-RUN BY DEFAULT. Nothing is written unless ALL are true: apply === true (--apply), env ADS_AUTOMATION === 'on', and every
// Google Ads key is set. With keys but no apply, it only READS the account to show what would change (and, with validateOnly,
// asks Google to validate the mutations without applying them). Without keys it prints the offline plan and touches nothing.

export type ApplyStep = 'negatives' | 'keywords' | 'presence' | 'pmax_il_check' | 'remarketing'
export const ALL_STEPS: ApplyStep[] = ['negatives', 'keywords', 'presence', 'pmax_il_check', 'remarketing']

export type ApplyOptions = {
  env: Record<string, string | undefined>
  fetchImpl?: typeof fetch
  apply?: boolean
  validateOnly?: boolean
  steps?: ApplyStep[]
}

export type StepResult = { step: ApplyStep; target: string; action: string; count: number; status: 'planned' | 'skipped_exists' | 'applied' | 'validated' | 'check' | 'error'; detail?: string }
export type ApplyReport = { mode: 'dry_run_offline' | 'dry_run_read' | 'validate' | 'apply'; steps: StepResult[]; warnings: string[] }

type CampaignRow = { campaign?: { resourceName?: string; name?: string } }
type AdGroupRow = { adGroup?: { resourceName?: string; name?: string }; campaign?: { name?: string } }
type CriterionRow = { campaignCriterion?: { keyword?: { text?: string; matchType?: string }; negative?: boolean }; adGroupCriterion?: { keyword?: { text?: string; matchType?: string } } }
type LocRow = { campaignCriterion?: { location?: { geoTargetConstant?: string } }; geoTargetConstant?: { canonicalName?: string } }

const writeAllowed = (o: ApplyOptions): boolean => o.apply === true && o.env.ADS_AUTOMATION === 'on' && adsConfigured(o.env)
const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
const missing = (specs: NegativeSpec[], have: Set<string>): NegativeSpec[] => specs.filter((s) => !have.has(specKey(s)))

export async function runGoogleApply(o: ApplyOptions): Promise<ApplyReport> {
  assertPlanSafe()
  const steps = o.steps ?? ALL_STEPS
  const out: StepResult[] = []
  const warnings: string[] = []
  const live = adsConfigured(o.env)
  const write = writeAllowed(o)
  if (o.apply && !write) warnings.push('--apply ignored: needs ADS_AUTOMATION=on and all Google Ads keys; staying in dry-run')

  // Offline: nothing is known about the account, so print the plan.
  if (!live) {
    if (steps.includes('negatives')) {
      out.push({ step: 'negatives', target: CAMPAIGN_SEARCH, action: 'add campaign negative keywords', count: negativeSpecs().length, status: 'planned' })
      out.push({ step: 'negatives', target: CAMPAIGN_PMAX, action: 'add campaign negative keywords', count: negativeSpecs().length, status: 'planned' })
    }
    if (steps.includes('keywords')) out.push({ step: 'keywords', target: `${CAMPAIGN_SEARCH} / ${AD_GROUP_SEARCH}`, action: 'add phrase + exact keywords', count: keywordSpecs().length, status: 'planned' })
    if (steps.includes('presence')) out.push({ step: 'presence', target: CAMPAIGN_SEARCH, action: 'set location option to Presence', count: 1, status: 'planned' })
    if (steps.includes('pmax_il_check')) out.push({ step: 'pmax_il_check', target: CAMPAIGN_PMAX, action: 'report Illinois locations on the PMax campaign (read-only)', count: 0, status: 'check' })
    if (steps.includes('remarketing')) out.push({ step: 'remarketing', target: 'user lists', action: 'create website-visitor lists', count: REMARKETING_LISTS.length, status: 'planned' })
    return { mode: 'dry_run_offline', steps: out, warnings: [...warnings, 'Google Ads keys not set: offline plan only'] }
  }

  const s: AdsSession = await openAdsSession(o.env, o.fetchImpl)
  const mode: ApplyReport['mode'] = write ? 'apply' : o.validateOnly ? 'validate' : 'dry_run_read'
  const doMutate = async (resource: string, ops: unknown[]): Promise<'applied' | 'validated' | 'planned'> => {
    if (ops.length === 0) return 'planned'
    if (write) {
      await adsMutate(s, resource, ops, false)
      return 'applied'
    }
    if (o.validateOnly) {
      await adsMutate(s, resource, ops, true)
      return 'validated'
    }
    return 'planned'
  }

  const campaigns = await adsQuery<CampaignRow>(s, "SELECT campaign.resource_name, campaign.name FROM campaign WHERE campaign.status != 'REMOVED'")
  const byName = (n: string) => campaigns.find((c) => c.campaign?.name === n)?.campaign?.resourceName

  const wantNegatives = steps.includes('negatives')
  for (const name of wantNegatives ? [CAMPAIGN_SEARCH, CAMPAIGN_PMAX] : []) {
    const rn = byName(name)
    if (!rn) { out.push({ step: 'negatives', target: name, action: 'campaign not found', count: 0, status: 'error', detail: 'name does not match the account' }); continue }
    try {
      const rows = await adsQuery<CriterionRow>(s, `SELECT campaign_criterion.keyword.text, campaign_criterion.keyword.match_type, campaign_criterion.negative FROM campaign_criterion WHERE campaign.resource_name = '${esc(rn)}' AND campaign_criterion.type = 'KEYWORD'`)
      const have = new Set(rows.filter((r) => r.campaignCriterion?.negative).map((r) => `${r.campaignCriterion?.keyword?.matchType}:${(r.campaignCriterion?.keyword?.text ?? '').toLowerCase()}`))
      const todo = missing(negativeSpecs(), have)
      if (todo.length === 0) { out.push({ step: 'negatives', target: name, action: 'add campaign negative keywords', count: 0, status: 'skipped_exists' }); continue }
      out.push({ step: 'negatives', target: name, action: 'add campaign negative keywords', count: todo.length, status: await doMutate('campaignCriteria', negativeOperations(rn, todo)) })
    } catch {
      out.push({ step: 'negatives', target: name, action: 'add campaign negative keywords', count: 0, status: 'error', detail: 'google ads request failed' })
    }
  }

  if (steps.includes('keywords')) {
    const target = `${CAMPAIGN_SEARCH} / ${AD_GROUP_SEARCH}`
    try {
      const groups = await adsQuery<AdGroupRow>(s, `SELECT ad_group.resource_name, ad_group.name, campaign.name FROM ad_group WHERE ad_group.status != 'REMOVED' AND campaign.name = '${esc(CAMPAIGN_SEARCH)}' AND ad_group.name = '${esc(AD_GROUP_SEARCH)}'`)
      const rn = groups[0]?.adGroup?.resourceName
      if (!rn) out.push({ step: 'keywords', target, action: 'ad group not found', count: 0, status: 'error', detail: 'name does not match the account' })
      else {
        const rows = await adsQuery<CriterionRow>(s, `SELECT ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type FROM ad_group_criterion WHERE ad_group.resource_name = '${esc(rn)}' AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.status != 'REMOVED'`)
        const have = new Set(rows.map((r) => `${r.adGroupCriterion?.keyword?.matchType}:${(r.adGroupCriterion?.keyword?.text ?? '').toLowerCase()}`))
        const todo = missing(keywordSpecs(), have)
        if (todo.length === 0) out.push({ step: 'keywords', target, action: 'add phrase + exact keywords', count: 0, status: 'skipped_exists' })
        else out.push({ step: 'keywords', target, action: 'add phrase + exact keywords', count: todo.length, status: await doMutate('adGroupCriteria', keywordOperations(rn, todo)) })
      }
    } catch {
      out.push({ step: 'keywords', target, action: 'add phrase + exact keywords', count: 0, status: 'error', detail: 'google ads request failed' })
    }
  }

  if (steps.includes('presence')) {
    const rn = byName(CAMPAIGN_SEARCH)
    if (!rn) out.push({ step: 'presence', target: CAMPAIGN_SEARCH, action: 'campaign not found', count: 0, status: 'error' })
    else {
      try {
        out.push({ step: 'presence', target: CAMPAIGN_SEARCH, action: 'set location option to Presence', count: 1, status: await doMutate('campaigns', [presenceOperation(rn)]) })
      } catch {
        out.push({ step: 'presence', target: CAMPAIGN_SEARCH, action: 'set location option to Presence', count: 0, status: 'error', detail: 'google ads request failed' })
      }
    }
  }

  if (steps.includes('pmax_il_check')) {
    const rn = byName(CAMPAIGN_PMAX)
    if (!rn) out.push({ step: 'pmax_il_check', target: CAMPAIGN_PMAX, action: 'campaign not found', count: 0, status: 'error' })
    else {
      try {
        const rows = await adsQuery<LocRow>(s, `SELECT campaign_criterion.location.geo_target_constant, geo_target_constant.canonical_name FROM campaign_criterion WHERE campaign.resource_name = '${esc(rn)}' AND campaign_criterion.type = 'LOCATION' AND campaign_criterion.negative = FALSE`)
        const il = rows.filter((r) => /illinois|, IL\b/i.test(r.geoTargetConstant?.canonicalName ?? '')).length
        out.push({ step: 'pmax_il_check', target: CAMPAIGN_PMAX, action: il > 0 ? 'Illinois locations are targeted: exclude them (read-only check, nothing changed)' : 'no Illinois locations targeted (read-only check)', count: il, status: 'check' })
        if (il > 0) warnings.push('PMax targets Illinois locations: roofing assets must not serve there (AGENTS.md section 1)')
      } catch {
        out.push({ step: 'pmax_il_check', target: CAMPAIGN_PMAX, action: 'read locations', count: 0, status: 'error', detail: 'google ads request failed' })
      }
    }
  }

  if (steps.includes('remarketing')) {
    try {
      const have = new Set((await adsQuery<{ userList?: { name?: string } }>(s, 'SELECT user_list.name FROM user_list')).map((r) => r.userList?.name))
      const todo = REMARKETING_LISTS.filter((l) => !have.has(l.name))
      if (todo.length === 0) out.push({ step: 'remarketing', target: 'user lists', action: 'create website-visitor lists', count: 0, status: 'skipped_exists' })
      else out.push({ step: 'remarketing', target: 'user lists', action: 'create website-visitor lists', count: todo.length, status: await doMutate('userLists', todo.map(userListOperation)) })
    } catch {
      out.push({ step: 'remarketing', target: 'user lists', action: 'create website-visitor lists', count: 0, status: 'error', detail: 'google ads request failed' })
    }
  }

  return { mode, steps: out, warnings }
}
