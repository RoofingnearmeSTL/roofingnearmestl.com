// Posting to Facebook Page, Instagram (professional account) and Google Business Profile. `fetchImpl` is injected, so tests
// never touch the network. Missing settings -> { ok: false, skipped: 'not_configured' }, never a throw. Errors carry short
// fixed codes only (no tokens, no response bodies).
import type { SocialChannel } from '../data-store/automation-types'

export type Env = Record<string, string | undefined>
export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>
export type PostResult = { ok: true; external_id: string } | { ok: false; skipped?: 'not_configured'; error?: string }
export type Outgoing = { body: string; media: { url: string }[]; linkUrl?: string }

const GRAPH = 'https://graph.facebook.com/v21.0'
const has = (env: Env, ...keys: string[]) => keys.every((k) => (env[k] ?? '').trim() !== '')

// Posting is public, so it needs its own switch: the Meta and Google settings are also used for leads and ads, and adding
// those must never start posts by itself. Only the exact value 'on' counts.
export const postingOn = (env: Env): boolean => (env.SOCIAL_POSTING ?? '').trim() === 'on'

export function channelConfigured(channel: SocialChannel, env: Env): boolean {
  if (!postingOn(env)) return false
  if (channel === 'facebook') return has(env, 'META_SYSTEM_USER_TOKEN', 'META_PAGE_ID')
  if (channel === 'instagram') return has(env, 'META_SYSTEM_USER_TOKEN', 'META_IG_USER_ID')
  return has(env, 'GBP_ACCOUNT_ID', 'GBP_LOCATION_ID', 'GOOGLE_BUSINESS_REFRESH_TOKEN', 'GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET')
}

async function jsonOf(res: { json: () => Promise<unknown> }): Promise<Record<string, unknown>> {
  try { const v = await res.json(); return v && typeof v === 'object' ? (v as Record<string, unknown>) : {} } catch { return {} }
}
const code = (status: number) => `http_${status}`
const idOf = (j: Record<string, unknown>, ...keys: string[]) => { for (const k of keys) if (typeof j[k] === 'string' && j[k]) return j[k] as string; return null }
const form = (o: Record<string, string>) => new URLSearchParams(o).toString()
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' }

async function graphPost(f: FetchLike, path: string, params: Record<string, string>): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  const res = await f(`${GRAPH}/${path}`, { method: 'POST', headers: FORM, body: form(params) })
  return { ok: res.ok, status: res.status, json: await jsonOf(res) }
}

export async function postToFacebook(env: Env, post: Outgoing, f: FetchLike): Promise<PostResult> {
  if (!channelConfigured('facebook', env)) return { ok: false, skipped: 'not_configured' }
  try {
    const page = env.META_PAGE_ID!.trim()
    let token = env.META_SYSTEM_USER_TOKEN!.trim()
    // A system user token needs the Page's own token to post as the Page.
    const pt = await f(`${GRAPH}/${encodeURIComponent(page)}?${form({ fields: 'access_token', access_token: token })}`)
    if (pt.ok) { const t = idOf(await jsonOf(pt), 'access_token'); if (t) token = t }
    const photo = post.media[0]?.url
    const r = photo
      ? await graphPost(f, `${encodeURIComponent(page)}/photos`, { url: photo, caption: post.body, access_token: token })
      : await graphPost(f, `${encodeURIComponent(page)}/feed`, { message: post.body, access_token: token, ...(post.linkUrl ? { link: post.linkUrl } : {}) })
    const id = idOf(r.json, 'post_id', 'id')
    return r.ok && id ? { ok: true, external_id: id } : { ok: false, error: code(r.status) }
  } catch {
    return { ok: false, error: 'network' }
  }
}

export async function postToInstagram(env: Env, post: Outgoing, f: FetchLike): Promise<PostResult> {
  if (!channelConfigured('instagram', env)) return { ok: false, skipped: 'not_configured' }
  const image = post.media[0]?.url
  if (!image) return { ok: false, error: 'no_image' }
  try {
    const ig = encodeURIComponent(env.META_IG_USER_ID!.trim())
    const token = env.META_SYSTEM_USER_TOKEN!.trim()
    const made = await graphPost(f, `${ig}/media`, { image_url: image, caption: post.body, access_token: token })
    const creation = idOf(made.json, 'id')
    if (!made.ok || !creation) return { ok: false, error: code(made.status) }
    const pub = await graphPost(f, `${ig}/media_publish`, { creation_id: creation, access_token: token })
    const id = idOf(pub.json, 'id')
    return pub.ok && id ? { ok: true, external_id: id } : { ok: false, error: code(pub.status) }
  } catch {
    return { ok: false, error: 'network' }
  }
}

export async function postToGbp(env: Env, post: Outgoing, f: FetchLike): Promise<PostResult> {
  if (!channelConfigured('gbp', env)) return { ok: false, skipped: 'not_configured' }
  try {
    const tok = await f('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: FORM,
      body: form({ grant_type: 'refresh_token', refresh_token: env.GOOGLE_BUSINESS_REFRESH_TOKEN!.trim(), client_id: env.GOOGLE_ADS_CLIENT_ID!.trim(), client_secret: env.GOOGLE_ADS_CLIENT_SECRET!.trim() }),
    })
    const access = tok.ok ? idOf(await jsonOf(tok), 'access_token') : null
    if (!access) return { ok: false, error: `token_${tok.status}` }
    const body: Record<string, unknown> = { languageCode: 'en-US', topicType: 'STANDARD', summary: post.body.slice(0, 1500) }
    if (post.media[0]) body.media = [{ mediaFormat: 'PHOTO', sourceUrl: post.media[0].url }]
    if (post.linkUrl) body.callToAction = { actionType: 'LEARN_MORE', url: post.linkUrl }
    const res = await f(`https://mybusiness.googleapis.com/v4/accounts/${encodeURIComponent(env.GBP_ACCOUNT_ID!.trim())}/locations/${encodeURIComponent(env.GBP_LOCATION_ID!.trim())}/localPosts`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${access}` }, body: JSON.stringify(body),
    })
    const id = idOf(await jsonOf(res), 'name')
    return res.ok && id ? { ok: true, external_id: id } : { ok: false, error: code(res.status) }
  } catch {
    return { ok: false, error: 'network' }
  }
}

export function postTo(channel: SocialChannel, env: Env, post: Outgoing, f: FetchLike): Promise<PostResult> {
  return channel === 'facebook' ? postToFacebook(env, post, f) : channel === 'instagram' ? postToInstagram(env, post, f) : postToGbp(env, post, f)
}
