import {
  CENTERS, HASH_PREFIX, META_CTAS, RADIUS, draftDetail, draftFromItem, draftJson, draftProblems, draftQuestion, fetchAdImage, maxDailyUsd, sha256Hex, totalUsd,
  type AdDraft, type AdPlatform, type AdService, type MetaCta,
} from '../ads-launch/draft'
import { AdPlatformError, createMetaPaused, metaManagerUrl, metaMissing, setMetaStatus, type MetaIds } from '../ads-launch/meta'
import { createGooglePaused, googleMissing, setGoogleStatus, type GoogleIds } from '../ads-launch/google'
import type { State } from '../business'
import { getQueueItem, QUEUE_ID_RE, setQueueRuntime } from '../data-store/queue-store'
import { nowIso } from '../data-store/store-util'
import type { QueueRow } from '../data-store/automation-types'
import { QUEUE_TOOLS } from './tools-queue'
import { ToolInputError, enumArg, intArg, refuseSecrets, strArg, strListArg, type Args, type ToolCtx, type ToolDef } from './tools-shared'

// Ads from the brain (plan: docs/plans/brain-ad-launch.md):
//   ad_draft          checks an ad against the site's rules and saves it as a queue decision for Mike. Calls no ad platform.
//   ad_create_paused  after Mike's yes: creates exactly the approved ad on Meta or Google, PAUSED.
//   ad_go_live        turns a created ad on, only when Mike says go live.
//   ad_pause          pauses it again.
// Spending needs all of: Mike's yes on the queue item, ADS_AUTOMATION=on and the platform keys. In the cockpit,
// ad_create_paused and ad_go_live are owner-only (OWNER_ONLY_TOOLS).

const CREATED_MARKER = 'AD_CREATED '
type Created = { platform: AdPlatform; state: 'paused' | 'live' | 'partial'; at: string; meta?: MetaIds; google?: GoogleIds; partial?: Record<string, string> }

const env = (ctx?: ToolCtx): Record<string, string | undefined> => ctx?.env ?? process.env

function createdFrom(note: string | null): Created | null {
  if (!note) return null
  const at = note.indexOf(CREATED_MARKER)
  if (at < 0) return null
  try {
    return JSON.parse(note.slice(at + CREATED_MARKER.length)) as Created
  } catch {
    return null
  }
}

async function saveCreated(client: Parameters<ToolDef['run']>[0], id: string, c: Created, runtime_status: string, summary: string): Promise<void> {
  await setQueueRuntime(client, id, {
    runtime_status,
    shipped_at: c.state === 'live' ? nowIso() : null,
    note: `${summary}\n${CREATED_MARKER}${JSON.stringify(c)}`,
  })
}

/** The approved ad for a queue id, or a ToolInputError that says why it can't be used. */
async function approvedDraft(client: Parameters<ToolDef['run']>[0], args: Args): Promise<{ item: QueueRow; draft: AdDraft }> {
  const id = strArg(args.id, 20)
  if (!QUEUE_ID_RE.test(id)) throw new ToolInputError('bad_id: the queue id ad_draft returned, e.g. MCP-12')
  const item = await getQueueItem(client, id)
  if (!item) throw new ToolInputError(`not_found: no queue item ${id}`)
  const draft = item.area === 'ads' ? draftFromItem(item.detail, item.evidence) : null
  if (!draft) throw new ToolInputError(`not_an_ad_draft: ${id} is not an ad saved by ad_draft, or it was changed after it was saved. Save a new one with ad_draft.`)
  if (item.decision !== 'yes') throw new ToolInputError(`not_approved: Mike has not said yes to ${id}. Show him the ad and its budget; record his answer with queue_decide.`)
  return { item, draft }
}

function automationBlocker(e: Record<string, string | undefined>, platform: AdPlatform): string | null {
  if (e.ADS_AUTOMATION !== 'on') return 'Ad changes are switched off (ADS_AUTOMATION is not "on" in Vercel).'
  const missing = platform === 'meta' ? metaMissing(e) : googleMissing(e)
  return missing.length ? `${platform === 'meta' ? 'Meta' : 'Google Ads'} is not connected yet. Missing: ${missing.join(', ')}.` : null
}

export const AD_TOOLS: ToolDef[] = [
  {
    name: 'ad_draft',
    description:
      'Step 1 of creating an ad. Checks a Meta image ad or a Google Search ad against the site\'s rules (Illinois is exterior-only, no prices or invented offers, only our phone numbers, the never-claim list, our own landing pages and photos, a daily budget cap and an end date) and saves it as a queue decision for Mike. It does not contact Meta or Google. Write the copy from Mike\'s own facts. If it returns problems, fix them and call again. After Mike says yes (queue_decide), call ad_create_paused.',
    inputSchema: {
      type: 'object',
      properties: {
        platform: { type: 'string', enum: ['meta', 'google'] },
        state: { type: 'string', enum: ['MO', 'IL'], description: 'Missouri: roofing or exterior. Illinois: exterior only (siding, gutters, soffit, fascia).' },
        service: { type: 'string', enum: ['roofing', 'exterior'] },
        name: { type: 'string', description: 'Campaign name (max 80).' },
        daily_budget_usd: { type: 'integer', description: 'Whole dollars per day. Capped by ADS_MAX_DAILY_BUDGET (default 25).' },
        end_date: { type: 'string', description: 'Last day, YYYY-MM-DD, at most 60 days away.' },
        landing_url: { type: 'string', description: 'https page on roofingnearmestl.com.' },
        radius_miles: { type: 'integer', default: 30, minimum: RADIUS.min, maximum: RADIUS.max, description: 'Around St. Louis (MO) or Waterloo (IL); the other state is always excluded.' },
        primary_text: { type: 'string', description: 'Meta: the main text (max 600).' },
        headline: { type: 'string', description: 'Meta: headline (max 60).' },
        cta: { type: 'string', enum: [...META_CTAS], description: 'Meta: button.' },
        image_url: { type: 'string', description: 'Meta: an https .jpg/.png on roofingnearmestl.com (our own photo).' },
        headlines: { type: 'array', items: { type: 'string' }, description: 'Google: 3-15 headlines, each max 30.' },
        descriptions: { type: 'array', items: { type: 'string' }, description: 'Google: 2-4 descriptions, each max 90.' },
        keywords: { type: 'array', items: { type: 'string' }, description: 'Google: 1-20 phrase-match keywords.' },
      },
      required: ['platform', 'state', 'service', 'name', 'daily_budget_usd', 'end_date', 'landing_url'],
      additionalProperties: false,
    },
    write: true,
    async run(client, args, ctx) {
      const e = env(ctx)
      const now = new Date()
      const platform = enumArg(args.platform, ['meta', 'google'] as const)
      if (!platform) throw new ToolInputError('bad_platform: meta or google')
      const draft: AdDraft = {
        v: 1,
        platform,
        state: (enumArg(args.state, ['MO', 'IL'] as const) ?? '') as State,
        service: (enumArg(args.service, ['roofing', 'exterior'] as const) ?? '') as AdService,
        name: strArg(args.name, 120),
        daily_budget_usd: typeof args.daily_budget_usd === 'number' ? args.daily_budget_usd : NaN,
        end_date: strArg(args.end_date, 10),
        landing_url: strArg(args.landing_url, 500),
        radius_miles: intArg(args.radius_miles, 30, 1, 500),
      }
      if (platform === 'meta') {
        draft.meta = { primary_text: strArg(args.primary_text, 700), headline: strArg(args.headline, 100), cta: (enumArg(args.cta, META_CTAS, 'LEARN_MORE') ?? 'LEARN_MORE') as MetaCta, image_url: strArg(args.image_url, 500), image_sha256: '' }
      } else {
        draft.google = { headlines: strListArg(args.headlines, 20, 60), descriptions: strListArg(args.descriptions, 6, 120), keywords: strListArg(args.keywords, 30, 80) }
      }
      refuseSecrets(draft.name, draft.meta?.primary_text, draft.meta?.headline, ...(draft.google?.headlines ?? []), ...(draft.google?.descriptions ?? []))

      // the image is fetched once here and its hash saved, so the ad created later uses exactly the picture Mike saw
      if (draft.meta) {
        try {
          draft.meta.image_sha256 = (await fetchAdImage(draft.meta.image_url, ctx?.fetchImpl)).sha256
        } catch (err) {
          return { saved: false, problems: [err instanceof Error ? err.message : 'image: could not fetch it'] }
        }
      }
      const problems = draftProblems(draft, e, now)
      if (problems.length) return { saved: false, problems, max_daily_budget_usd: maxDailyUsd(e) }

      const detail = draftDetail(draft, now)
      if (detail.length > 4000) return { saved: false, problems: ['too_long: shorten the copy or use fewer keywords'] }
      const add = QUEUE_TOOLS.find((t) => t.name === 'queue_add')!
      const res = (await add.run(client, {
        title: `Ad: ${draft.name} (${platform === 'meta' ? 'Meta' : 'Google'}, ${draft.state}, $${draft.daily_budget_usd}/day)`.slice(0, 200),
        detail,
        area: 'ads',
        lane: 'decision',
        priority: 2,
        decision_question: draftQuestion(draft, now),
        evidence: `${HASH_PREFIX}${sha256Hex(draftJson(draft))}`,
      }, ctx)) as { id: string }
      return {
        saved: true,
        id: res.id,
        question_for_mike: draftQuestion(draft, now),
        total_usd_at_most: totalUsd(draft, now),
        where: `${draft.radius_miles} miles around ${CENTERS[draft.state].label}, ${CENTERS[draft.state].exclude} excluded`,
        next: `Show Mike the ad and ask the question. If he says yes, record it with queue_decide (id ${res.id}, yes), then call ad_create_paused.`,
      }
    },
  },
  {
    name: 'ad_create_paused',
    description:
      'Step 2: after Mike said yes to an ad_draft item (queue_decide), create exactly that ad on Meta or Google with status PAUSED, so nothing spends yet. Re-checks the rules and the image. Never creates the same ad twice. Returns the ids and where to look at it.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Queue id from ad_draft.' } },
      required: ['id'],
      additionalProperties: false,
    },
    write: true,
    openWorld: true,
    async run(client, args, ctx) {
      const e = env(ctx)
      const { item, draft } = await approvedDraft(client, args)
      const already = createdFrom(item.note)
      if (already) return { created: false, already: already.state, ids: already.meta ?? already.google ?? already.partial, note: already.state === 'partial' ? 'An earlier try stopped half way. Delete those pieces in the ad platform, then save a new draft.' : 'Already created.' }
      const problems = draftProblems(draft, e, new Date())
      if (problems.length) return { created: false, problems, note: 'The draft no longer passes the rules (settings or dates changed). Save a new one with ad_draft.' }
      const blocked = automationBlocker(e, draft.platform)
      if (blocked) return { created: false, configured: false, message: blocked }

      try {
        if (draft.platform === 'meta') {
          const img = await fetchAdImage(draft.meta!.image_url, ctx?.fetchImpl)
          if (img.sha256 !== draft.meta!.image_sha256) return { created: false, problems: ['image_changed: the picture at image_url is not the one Mike approved. Save a new draft.'] }
          const ids = await createMetaPaused(draft, img.bytes, e, { fetchImpl: ctx?.fetchImpl, budgetMs: 22_000 })
          await saveCreated(client, item.id, { platform: 'meta', state: 'paused', at: nowIso(), meta: ids }, 'in_progress', 'Created on Meta, paused.')
          return { created: true, status: 'PAUSED', ids, review_at: metaManagerUrl(e, ids), next: 'Mike can check it in Ads Manager. Call ad_go_live only when he says go live.' }
        }
        const ids = await createGooglePaused(draft, e, { fetchImpl: ctx?.fetchImpl })
        await saveCreated(client, item.id, { platform: 'google', state: 'paused', at: nowIso(), google: ids }, 'in_progress', 'Created on Google Ads, paused.')
        return { created: true, status: 'PAUSED', ids, review_at: 'https://ads.google.com/aw/campaigns', next: 'Mike can check it in Google Ads. Call ad_go_live only when he says go live.' }
      } catch (err) {
        const msg = err instanceof AdPlatformError ? err.message : 'create failed'
        const partial = err instanceof AdPlatformError ? err.created : {}
        if (Object.keys(partial).length) {
          await saveCreated(client, item.id, { platform: draft.platform, state: 'partial', at: nowIso(), partial }, 'blocked', `Create stopped half way: ${msg}`)
        }
        return { created: false, error: msg, left_behind: partial, note: Object.keys(partial).length ? 'Some pieces were created (all paused, nothing spends). Delete them in Ads Manager before trying again.' : 'Nothing was created.' }
      }
    },
  },
  {
    name: 'ad_go_live',
    description:
      'Step 3: turn on an ad created by ad_create_paused, so it starts spending its approved daily budget. Call it only when Mike has said "go live" (or the same in his words) for this ad in this conversation.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Queue id from ad_draft.' } },
      required: ['id'],
      additionalProperties: false,
    },
    write: true,
    openWorld: true,
    async run(client, args, ctx) {
      const e = env(ctx)
      const { item, draft } = await approvedDraft(client, args)
      const c = createdFrom(item.note)
      if (!c || c.state === 'partial') return { live: false, message: 'This ad has not been created yet. Call ad_create_paused first.' }
      if (c.state === 'live') return { live: true, already: true }
      if (draftProblems(draft, e, new Date()).length) return { live: false, message: 'The draft no longer passes the rules (for example its end date has passed). Save a new one.' }
      const blocked = automationBlocker(e, c.platform)
      if (blocked) return { live: false, configured: false, message: blocked }
      try {
        if (c.platform === 'meta') await setMetaStatus(c.meta ?? {}, 'ACTIVE', e, { fetchImpl: ctx?.fetchImpl })
        else await setGoogleStatus(c.google!, 'ENABLED', e, { fetchImpl: ctx?.fetchImpl })
      } catch (err) {
        return { live: false, error: err instanceof AdPlatformError ? err.message : 'status change failed' }
      }
      await saveCreated(client, item.id, { ...c, state: 'live', at: nowIso() }, 'shipped', 'Live.')
      return { live: true, spends_up_to_usd_per_day: draft.daily_budget_usd, until: draft.end_date, note: 'Meta or Google still reviews the ad before it shows. Pause it any time with ad_pause.' }
    },
  },
  {
    name: 'ad_pause',
    description: 'Pause an ad created by ad_create_paused, so it stops spending. Safe to call any time.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Queue id from ad_draft.' } },
      required: ['id'],
      additionalProperties: false,
    },
    write: true,
    openWorld: true,
    async run(client, args, ctx) {
      const e = env(ctx)
      const id = strArg(args.id, 20)
      if (!QUEUE_ID_RE.test(id)) throw new ToolInputError('bad_id: the queue id ad_draft returned')
      const item = await getQueueItem(client, id)
      const c = item ? createdFrom(item.note) : null
      if (!item || !c || c.state === 'partial') return { paused: false, message: 'No created ad on this queue item.' }
      if (c.state === 'paused') return { paused: true, already: true }
      const missing = c.platform === 'meta' ? metaMissing(e) : googleMissing(e)
      if (missing.length) return { paused: false, message: `Missing settings: ${missing.join(', ')}. Pause it in the ad platform directly.` }
      try {
        if (c.platform === 'meta') await setMetaStatus(c.meta ?? {}, 'PAUSED', e, { fetchImpl: ctx?.fetchImpl })
        else await setGoogleStatus(c.google!, 'PAUSED', e, { fetchImpl: ctx?.fetchImpl })
      } catch (err) {
        return { paused: false, error: err instanceof AdPlatformError ? err.message : 'status change failed', note: 'Pause it in the ad platform directly.' }
      }
      await saveCreated(client, item.id, { ...c, state: 'paused', at: nowIso() }, 'in_progress', 'Paused.')
      return { paused: true }
    },
  },
]
