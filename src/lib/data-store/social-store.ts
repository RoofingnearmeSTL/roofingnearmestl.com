import type { SocialChannel, SocialPostRow, SocialStatus } from './automation-types'
import { StoreError } from './errors'
import { cap, capOrNull, check, clampInt, strList, type Client } from './store-util'

// social_posts: Facebook, Instagram and Google Business Profile posts. Lifecycle: draft -> scheduled -> posted
// (or failed / blocked). `lint_errors` holds the content-lint result (src/lib/content-lint.ts); a post with lint errors
// must be saved as 'blocked', never 'scheduled' (createSocialPost enforces this).

const COLS = 'id,channel,body,media,source_ref,status,lint_errors,scheduled_for,posted_at,external_id,created_at'
export const SOCIAL_CHANNELS: readonly SocialChannel[] = ['facebook', 'instagram', 'gbp']
export const SOCIAL_STATUSES: readonly SocialStatus[] = ['draft', 'scheduled', 'posted', 'failed', 'blocked']
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type SocialPostInput = {
  channel: SocialChannel
  body: string
  media?: unknown[]
  source_ref?: string | null
  status?: SocialStatus
  lint_errors?: string[]
  scheduled_for?: string | null
}

export async function createSocialPost(client: Client, input: SocialPostInput): Promise<SocialPostRow> {
  if (!SOCIAL_CHANNELS.includes(input.channel)) throw new StoreError('save post', 'bad_channel')
  const body = cap(input.body, 5000)
  if (!body) throw new StoreError('save post', 'bad_body')
  const lint_errors = strList(input.lint_errors, 20, 300)
  let status: SocialStatus = input.status && SOCIAL_STATUSES.includes(input.status) ? input.status : 'draft'
  if (lint_errors.length > 0 && (status === 'scheduled' || status === 'draft')) status = 'blocked'
  const row = {
    channel: input.channel,
    body,
    media: Array.isArray(input.media) ? input.media.slice(0, 10) : [],
    source_ref: capOrNull(input.source_ref, 200),
    status,
    lint_errors,
    scheduled_for: input.scheduled_for ?? null,
  }
  const { data, error } = await client.from('social_posts').insert(row).select(COLS)
  check('save post', error)
  return ((data ?? [])[0] ?? row) as unknown as SocialPostRow
}

export async function listSocialPosts(client: Client, f: { status?: SocialStatus; channel?: SocialChannel; limit?: number } = {}): Promise<SocialPostRow[]> {
  let q = client.from('social_posts').select(COLS)
  if (f.status) q = q.eq('status', f.status)
  if (f.channel) q = q.eq('channel', f.channel)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(clampInt(f.limit, 50, 1, 500))
  check('read posts', error)
  return (data ?? []) as unknown as SocialPostRow[]
}

// Scheduled posts whose time has come (scheduled_for <= now), oldest first. The social cron posts these.
export async function dueSocialPosts(client: Client, nowIsoString: string, limit = 20): Promise<SocialPostRow[]> {
  const { data, error } = await client
    .from('social_posts')
    .select(COLS)
    .eq('status', 'scheduled')
    .lte('scheduled_for', nowIsoString)
    .order('scheduled_for', { ascending: true })
    .limit(clampInt(limit, 20, 1, 100))
  check('read posts', error)
  return (data ?? []) as unknown as SocialPostRow[]
}

// Has this source (e.g. 'project:<slug>', 'tip:2026-12-07') already produced a post on this channel? Used to never double-post.
export async function hasPostForRef(client: Client, sourceRef: string, channel: SocialChannel): Promise<boolean> {
  const { data, error } = await client.from('social_posts').select('id').eq('source_ref', sourceRef).eq('channel', channel).neq('status', 'failed').limit(1)
  check('read posts', error)
  return (data ?? []).length > 0
}

export type SocialPatch = { status?: SocialStatus; body?: string; lint_errors?: string[]; scheduled_for?: string | null; posted_at?: string | null; external_id?: string | null }

export async function updateSocialPost(client: Client, id: string, patch: SocialPatch): Promise<SocialPostRow | null> {
  if (!ID_RE.test(id)) return null
  const out: Record<string, unknown> = {}
  if (patch.status !== undefined) {
    if (!SOCIAL_STATUSES.includes(patch.status)) throw new StoreError('update post', 'bad_status')
    out.status = patch.status
  }
  if (patch.body !== undefined) out.body = cap(patch.body, 5000)
  if (patch.lint_errors !== undefined) out.lint_errors = strList(patch.lint_errors, 20, 300)
  if (patch.scheduled_for !== undefined) out.scheduled_for = patch.scheduled_for
  if (patch.posted_at !== undefined) out.posted_at = patch.posted_at
  if (patch.external_id !== undefined) out.external_id = capOrNull(patch.external_id, 200)
  if (Object.keys(out).length === 0) return null
  const { data, error } = await client.from('social_posts').update(out).eq('id', id).select(COLS)
  check('update post', error)
  return ((data ?? [])[0] as unknown as SocialPostRow | undefined) ?? null
}
