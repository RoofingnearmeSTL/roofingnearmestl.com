// The social cron: (1) queue posts for newly published projects (last 14 days) and the weekly tip, (2) send the posts that
// are due. Fully automatic once SOCIAL_POSTING=on (without it nothing is queued or sent), with these safety rules:
//  - a channel without its settings is skipped entirely (no backlog that would suddenly post when keys are added);
//  - every post is linted when queued AND again right before sending; lint errors -> 'blocked', never sent;
//  - a project post is only sent while the project is still published with permission confirmed;
//  - one post per channel per day for projects (new ones are queued behind the last), one tip per week;
//  - a due post is leased for 15 minutes before sending so an overlapping run cannot send it twice;
//  - a source that failed twice in the last 7 days is not retried again.
import type { SupabaseClient } from '@supabase/supabase-js'
import { lintContent } from '../content-lint'
import type { SocialChannel, SocialPostRow } from '../data-store/automation-types'
import { getPublishedProject, listProjects } from '../data-store/projects-store'
import { createSocialPost, dueSocialPosts, hasPostForRef, listSocialPosts, updateSocialPost } from '../data-store/social-store'
import { composeProjectPost, composeTipPost, SITE, type Composed } from './compose'
import { channelConfigured, postTo, type Env, type FetchLike } from './channels'
import { toPublic } from '../proof-package/public'

const DAY = 86_400_000
export const PROJECT_WINDOW_DAYS = 14
export const MAX_SENDS_PER_RUN = 6
const CHANNELS: SocialChannel[] = ['facebook', 'instagram', 'gbp']

export type SocialRunResult = { queued: number; blocked: number; posted: number; failed: number; skipped: string[] }

type Deps = { client: SupabaseClient; env: Env; fetchImpl: FetchLike; now?: Date }

async function failuresFor(client: SupabaseClient, ref: string, channel: SocialChannel, sinceMs: number): Promise<number> {
  const failed = await listSocialPosts(client, { status: 'failed', channel, limit: 200 })
  return failed.filter((p) => p.source_ref === ref && Date.parse(p.created_at) >= sinceMs).length
}

async function queue(client: SupabaseClient, c: Composed, scheduledFor: string, r: SocialRunResult): Promise<void> {
  const row = await createSocialPost(client, { channel: c.channel, body: c.body, media: c.media, source_ref: c.source_ref, status: 'scheduled', lint_errors: c.lint_errors, scheduled_for: scheduledFor })
  if (row.status === 'blocked') r.blocked++
  else r.queued++
}

export async function runSocialCron({ client, env, fetchImpl, now = new Date() }: Deps): Promise<SocialRunResult> {
  const r: SocialRunResult = { queued: 0, blocked: 0, posted: 0, failed: 0, skipped: [] }
  const channels = CHANNELS.filter((c) => channelConfigured(c, env))
  for (const c of CHANNELS) if (!channels.includes(c)) r.skipped.push(`${c}:not_configured`)

  if (channels.length) {
    // 1a. New published projects, oldest first.
    const recent = (await listProjects(client, { published: true }))
      .filter((p) => p.published_at && now.getTime() - Date.parse(p.published_at) <= PROJECT_WINDOW_DAYS * DAY)
      .sort((a, b) => (a.published_at ?? '').localeCompare(b.published_at ?? ''))
    const existing = await listSocialPosts(client, { limit: 500 })
    for (const row of recent) {
      const pub = toPublic(row)
      for (const channel of channels) {
        const ref = `project:${row.slug}`
        if (await hasPostForRef(client, ref, channel)) continue
        if ((await failuresFor(client, ref, channel, now.getTime() - 7 * DAY)) >= 2) continue
        const composed = composeProjectPost({ slug: pub.slug, title: pub.title, state: pub.state, service: pub.service, summary: pub.summary, photos: pub.photos }, channel)
        // Hold for an hour (so an undo is possible), then one per channel per day.
        const last = existing.filter((p) => p.channel === channel && p.source_ref?.startsWith('project:') && p.scheduled_for).map((p) => Date.parse(p.scheduled_for!)).filter(Number.isFinite)
        const at = Math.max(now.getTime() + 3_600_000, last.length ? Math.max(...last) + DAY : 0)
        await queue(client, composed, new Date(at).toISOString(), r)
        existing.push({ channel, source_ref: ref, scheduled_for: new Date(at).toISOString() } as SocialPostRow)
      }
    }
    // 1b. The weekly tip (Facebook and Google Business Profile only).
    for (const channel of channels.filter((c) => c !== 'instagram')) {
      const tip = composeTipPost(now, channel)
      if (await hasPostForRef(client, tip.source_ref, channel)) continue
      if ((await failuresFor(client, tip.source_ref, channel, now.getTime() - 7 * DAY)) >= 2) continue
      await queue(client, tip, now.toISOString(), r)
    }
  }

  // 2. Send what is due.
  const due = (await dueSocialPosts(client, now.toISOString(), MAX_SENDS_PER_RUN * 2)).filter((p) => channels.includes(p.channel)).slice(0, MAX_SENDS_PER_RUN)
  for (const post of due) {
    await updateSocialPost(client, post.id, { scheduled_for: new Date(now.getTime() + 15 * 60_000).toISOString() }) // lease
    const block = async (why: string) => { await updateSocialPost(client, post.id, { status: 'blocked', lint_errors: [why] }); r.blocked++ }
    const state = await stateOf(client, post)
    if (state === 'gone') { await block('project_unpublished'); continue }
    const lint = lintContent(post.body, { state: state === 'none' ? undefined : state })
    if (!lint.ok) { await block(lint.errors[0] ?? 'lint'); continue }
    const media = (Array.isArray(post.media) ? post.media : []).filter((m): m is { url: string } => !!m && typeof (m as { url?: unknown }).url === 'string' && (m as { url: string }).url.startsWith(`${SITE}/`))
    const res = await postTo(post.channel, env, { body: post.body, media, linkUrl: post.channel === 'gbp' ? `${SITE}${post.source_ref?.startsWith('project:') ? `/projects/${post.source_ref.slice(8)}` : '/free-inspection'}` : undefined }, fetchImpl)
    if (res.ok) { await updateSocialPost(client, post.id, { status: 'posted', posted_at: new Date().toISOString(), external_id: res.external_id }); r.posted++ }
    else if (res.skipped) { await updateSocialPost(client, post.id, { scheduled_for: post.scheduled_for }) }
    else { await updateSocialPost(client, post.id, { status: 'failed', lint_errors: [`send_failed:${res.error ?? 'unknown'}`] }); r.failed++ }
  }
  return r
}

// Which lint state applies to a queued post, or 'gone' when its project is no longer public.
async function stateOf(client: SupabaseClient, post: SocialPostRow): Promise<'MO' | 'IL' | 'METRO' | 'none' | 'gone'> {
  const ref = post.source_ref ?? ''
  if (ref.startsWith('project:')) {
    const p = await getPublishedProject(client, ref.slice(8))
    return p ? p.state : 'gone'
  }
  return /\bMissouri weekly tip\b/.test(post.body) ? 'MO' : 'METRO'
}
