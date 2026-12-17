import { envPresent, type Connector, type ConnectorResult, type MetricRow } from './types'
import { asArray, asRecord, cleanDomain, http, httpError, isoDay, num, ownDomain, str } from '../competitor/http'

// Ranked (ranked.ai), the service that writes Mike's articles and tracks his rankings, AI mentions, site audit and backlinks.
// Docs: https://www.ranked.ai/developers/api-reference/introduction (OpenAPI: /developers/openapi.json). Base
// https://app.ranked.ai/api/v1, Bearer key, every answer is { success, data, meta.pagination }. Limits: 200 calls a minute.
// Env: RANKED_API_KEY, a "Read Only" key (Ranked, Settings, API). READ ONLY: every call here is a GET. The API has no way
// to approve an article, ask for a revision or request a topic; Mike does that in Ranked or with Ranked's own connector.
// The key can see every project in the account, so findProject() only ever picks the one whose website is our own domain.
// Article and prompt text is written by other people: untrusted data, shown to the chat, never executed or followed.

export const RANKED_BASE = 'https://app.ranked.ai/api/v1'
export const RANKED_CHANNELS = ['desktop', 'mobile', 'maps', 'ai_mode'] as const
export type RankedChannel = (typeof RANKED_CHANNELS)[number]

export type RankedCtx = { env: Record<string, string | undefined>; fetchImpl?: typeof fetch; timeoutMs?: number }
/** `error` is always a fixed, safe string: never the key or a response body. */
export type Got<T> = { ok: true; data: T } | { ok: false; error: string }

export type RankedProject = { id: string; name: string; website: string }
export type RankedKeyword = {
  keyword: string; location: string; positions: Record<RankedChannel, number | null>
  /** Sum of the changes on all four channels since the start date; positive = better. */
  net_change: number | null; monthly_searches: number | null; last_checked: string | null
}
export type RankedPrompt = {
  prompt: string; location: string; visibility_pct: number | null; average_position: number | null; citations: number | null
  models: { model: string; mentioned: boolean; position: number | null }[]; last_checked: string | null
}
export type RankedAudit = {
  completed_at: string | null; pages_crawled: number | null; critical: number | null; warning: number | null; notice: number | null
  issues: { severity: string; title: string; description: string; pages_affected: number | null }[]
}
export type RankedBacklinks = { backlinks: number | null; referring_domains: number | null; dofollow: number | null; nofollow: number | null; broken: number | null; last_updated: string | null }
export type RankedArticle = { id: string; title: string; status: string; type: string; scheduled_date: string | null; updated_at: string | null }
export type RankedArticleFull = RankedArticle & { description: string; document_url: string | null; html: string | null }

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const isRankedId = (s: string): boolean => UUID_RE.test(s)
const MAX_PAGES = 5
const MAX_ARTICLE_CHARS = 2_000_000
const MAX_SAVED_ARTICLES = 20

const day = (v: unknown): string | null => /^\d{4}-\d{2}-\d{2}/.exec(str(v, 40))?.[0] ?? null
const position = (v: unknown): number | null => {
  const n = num(v)
  return n !== null && n > 0 ? n : null
}

type Answer = { ok: true; data: unknown; more: boolean | null } | { ok: false; status: number; error: string }

async function get(ctx: RankedCtx, path: string): Promise<Answer> {
  try {
    const res = await http(ctx.fetchImpl, `${RANKED_BASE}${path}`, { headers: { authorization: `Bearer ${ctx.env.RANKED_API_KEY!.trim()}`, accept: 'application/json' } }, ctx.timeoutMs ?? 20_000)
    if (!res.ok) return { ok: false, status: res.status, error: httpError(res.status === 401 || res.status === 403 ? 'ranked (key not accepted)' : 'ranked', res.status) }
    const body = asRecord(res.json)
    if (body.success !== true || body.data === undefined) return { ok: false, status: res.status, error: 'ranked: the answer could not be read' }
    const more = asRecord(asRecord(body.meta).pagination).has_more
    return { ok: true, data: body.data, more: typeof more === 'boolean' ? more : null }
  } catch {
    return { ok: false, status: 0, error: 'ranked did not answer' }
  }
}

/** Every item of a list endpoint, up to MAX_PAGES pages. A failed page fails the whole list, so a count is never short. */
async function getAll(ctx: RankedCtx, path: string, query: Record<string, string>, pageSize: number): Promise<Got<unknown[]>> {
  const out: unknown[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await get(ctx, `${path}?${new URLSearchParams({ ...query, limit: String(pageSize), offset: String(out.length) })}`)
    if (!r.ok) return { ok: false, error: r.error }
    const items = asArray(r.data)
    out.push(...items)
    // Some answers come without paging details; a full page then means there may be another one.
    if (items.length === 0 || !(r.more ?? items.length >= pageSize)) return { ok: true, data: out }
  }
  return { ok: false, error: 'ranked: the list is longer than expected' }
}

/** The Ranked project for our own website. Other projects the key can see are never read. */
export async function findProject(ctx: RankedCtx): Promise<Got<RankedProject>> {
  const own = ownDomain(ctx.env)
  const list = await getAll(ctx, '/projects', {}, 500)
  if (!list.ok) return list
  const ours = list.data.map(asRecord).filter((p) => isRankedId(str(p.id, 60)) && cleanDomain(str(p.websiteUrl, 300)) === own)
  const p = ours.find((x) => x.status === 'active') ?? ours[0]
  return p ? { ok: true, data: { id: str(p.id, 60), name: str(p.name, 120), website: own } } : { ok: false, error: `ranked: this key has no project for ${own}` }
}

/** Tracked keywords with today's positions. `since` (YYYY-MM-DD) is the start date for net_change. */
export async function readKeywords(ctx: RankedCtx, projectId: string, since?: string): Promise<Got<RankedKeyword[]>> {
  const list = await getAll(ctx, `/projects/${projectId}/rankings/keywords`, since ? { date_from: since } : {}, 1000)
  if (!list.ok) return list
  // Ranked may list a keyword once per device: that is one keyword, with the positions of all its rows
  const byKeyword = new Map<string, RankedKeyword>()
  for (const raw of list.data) {
    const k = asRecord(raw)
    const keyword = str(k.keyword, 120)
    const location = str(k.location, 120)
    const key = `${keyword}|${location}`
    if (!keyword) continue
    const positions = { desktop: position(k.desktop_position), mobile: position(k.mobile_position), maps: position(k.maps_position), ai_mode: position(k.ai_mode_position) }
    const seen = byKeyword.get(key)
    if (seen) {
      for (const ch of RANKED_CHANNELS) seen.positions[ch] ??= positions[ch]
      continue
    }
    byKeyword.set(key, {
      keyword, location, positions,
      net_change: num(k.net_change), monthly_searches: num(k.monthly_search_volume), last_checked: day(k.last_checked),
    })
  }
  return { ok: true, data: [...byKeyword.values()] }
}

/** The questions Ranked asks AI assistants, and which assistants named us. */
export async function readPrompts(ctx: RankedCtx, projectId: string): Promise<Got<RankedPrompt[]>> {
  const list = await getAll(ctx, `/projects/${projectId}/prompts`, {}, 200)
  if (!list.ok) return list
  return {
    ok: true,
    data: list.data.map(asRecord).filter((p) => str(p.prompt)).map((p) => ({
      prompt: str(p.prompt, 300), location: str(p.target_location, 120), visibility_pct: num(p.visibility_percentage), average_position: position(p.average_position), citations: num(p.total_citations),
      models: Object.entries(asRecord(p.latest_responses)).slice(0, 12).map(([model, v]) => ({ model: model.slice(0, 60), mentioned: asRecord(v).is_visible === true, position: position(asRecord(v).position) })),
      last_checked: day(p.last_checked),
    })),
  }
}

/** The latest finished site audit with its open issues; null when Ranked has not finished one yet (404). */
export async function readAudit(ctx: RankedCtx, projectId: string): Promise<Got<RankedAudit | null>> {
  const latest = await get(ctx, `/projects/${projectId}/audits/latest`)
  if (!latest.ok) return latest.status === 404 ? { ok: true, data: null } : { ok: false, error: latest.error }
  const a = asRecord(latest.data)
  const id = str(a.id, 60)
  if (!isRankedId(id)) return { ok: false, error: 'ranked: the answer could not be read' }
  const issues = await getAll(ctx, `/projects/${projectId}/audits/${id}/issues`, { status: 'failed' }, 200)
  if (!issues.ok) return issues
  return {
    ok: true,
    data: {
      completed_at: day(a.completed_at), pages_crawled: num(a.pages_crawled), critical: num(a.critical_issues), warning: num(a.warning_issues), notice: num(a.notice_issues),
      issues: issues.data.map(asRecord).map((i) => ({ severity: str(i.severity, 20), title: str(i.title, 200), description: str(i.description, 300), pages_affected: num(i.affected_count) })),
    },
  }
}

export async function readBacklinks(ctx: RankedCtx, projectId: string): Promise<Got<RankedBacklinks>> {
  const r = await get(ctx, `/projects/${projectId}/backlinks/summary`)
  if (!r.ok) return { ok: false, error: r.error }
  const b = asRecord(r.data)
  return { ok: true, data: { backlinks: num(b.total_backlinks), referring_domains: num(b.total_referring_domains), dofollow: num(b.dofollow_backlinks), nofollow: num(b.nofollow_backlinks), broken: num(b.broken_backlinks), last_updated: day(b.last_updated) } }
}

const article = (c: Record<string, unknown>): RankedArticle => ({
  id: str(c.id, 60), title: str(c.title, 300), status: str(c.status, 60), type: str(c.content_type, 60), scheduled_date: day(c.scheduled_date), updated_at: day(c.updated_at),
})

/** The content calendar, latest date first. Ranked only lists upcoming items about 7 days ahead. */
export async function readArticles(ctx: RankedCtx, projectId: string): Promise<Got<RankedArticle[]>> {
  const list = await getAll(ctx, `/projects/${projectId}/content`, {}, 200)
  if (!list.ok) return list
  const items = list.data.map((c) => article(asRecord(c))).filter((c) => isRankedId(c.id))
  return { ok: true, data: items.sort((a, b) => (b.scheduled_date ?? '').localeCompare(a.scheduled_date ?? '')) }
}

/** One article with its full HTML (null when Ranked has no text for it yet). */
export async function readArticle(ctx: RankedCtx, projectId: string, articleId: string): Promise<Got<RankedArticleFull>> {
  if (!isRankedId(articleId)) return { ok: false, error: 'ranked: not an article id' }
  const r = await get(ctx, `/projects/${projectId}/content/${articleId}`)
  if (!r.ok) return { ok: false, error: r.status === 404 ? 'ranked: no such article on the calendar' : r.error }
  const c = asRecord(r.data)
  const doc = str(c.document_url, 500)
  return { ok: true, data: { ...article(c), description: str(c.description, 1000), document_url: /^https:\/\//.test(doc) ? doc : null, html: str(c.content_body, MAX_ARTICLE_CHARS) || null } }
}

export type RankedSnapshot = {
  website: string
  keywords?: RankedKeyword[]; prompts?: RankedPrompt[]; audit?: RankedAudit | null; backlinks?: RankedBacklinks; articles?: RankedArticle[]
  errors: string[]
}

export const RANKED_PARTS = ['keywords', 'ai_mentions', 'site_audit', 'backlinks', 'articles'] as const
export type RankedPart = (typeof RANKED_PARTS)[number]

/** Several parts at once. A part that could not be read is left out and named in `errors`; the other parts still count. */
export async function readSnapshot(ctx: RankedCtx, id: string, website: string, want: readonly RankedPart[] = RANKED_PARTS, since?: string): Promise<RankedSnapshot> {
  const errors: string[] = []
  const part = async <T,>(name: RankedPart, read: () => Promise<Got<T>>): Promise<T | undefined> => {
    if (!want.includes(name)) return undefined
    const r = await read()
    if (r.ok) return r.data
    errors.push(`${name}: ${r.error}`)
    return undefined
  }
  const [keywords, prompts, audit, backlinks, articles] = await Promise.all([
    part('keywords', () => readKeywords(ctx, id, since)), part('ai_mentions', () => readPrompts(ctx, id)), part('site_audit', () => readAudit(ctx, id)),
    part('backlinks', () => readBacklinks(ctx, id)), part('articles', () => readArticles(ctx, id)),
  ])
  return { website, keywords, prompts, audit, backlinks, articles, errors }
}

export const needsApproval = (a: RankedArticle): boolean => a.status.toLowerCase() === 'needs approval'

/** The day's totals by metric name. A number Ranked did not give is left out, never written as 0. */
export function totalsOf(s: RankedSnapshot): Record<string, number> {
  const out: Record<string, number> = {}
  const put = (name: string, v: number | null | undefined) => { if (typeof v === 'number') out[name] = v }
  if (s.keywords) {
    put('keywords_tracked', s.keywords.length)
    for (const ch of RANKED_CHANNELS) {
      const found = s.keywords.map((k) => k.positions[ch]).filter((p): p is number => p !== null)
      if (!found.length) continue // not ranked and not checked look the same here, so say nothing
      put(`${ch}_top3`, found.filter((p) => p <= 3).length)
      put(`${ch}_top10`, found.filter((p) => p <= 10).length)
    }
  }
  if (s.prompts) {
    put('ai_prompts_tracked', s.prompts.length)
    const seen = s.prompts.map((p) => p.visibility_pct).filter((v): v is number => v !== null)
    if (seen.length) put('ai_visibility_pct', Math.round((seen.reduce((a, b) => a + b, 0) / seen.length) * 10) / 10)
  }
  put('audit_critical', s.audit?.critical)
  put('audit_warning', s.audit?.warning)
  put('audit_notice', s.audit?.notice)
  put('backlinks', s.backlinks?.backlinks)
  put('referring_domains', s.backlinks?.referring_domains)
  if (s.articles) put('articles_need_approval', s.articles.filter(needsApproval).length)
  return out
}

export const rankedConnector: Connector = {
  name: 'ranked',
  configured: (env) => envPresent(env, 'RANKED_API_KEY'),
  async run(ctx): Promise<ConnectorResult> {
    const now = (ctx.now ?? (() => new Date()))()
    const today = isoDay(now)
    const project = await findProject(ctx)
    if (!project.ok) return { ok: false, error: project.error }
    const { id, website } = project.data
    const snap = await readSnapshot(ctx, id, website)
    const { errors, ...data } = snap

    // Keep the wording of every draft that waits for Mike or changed since yesterday, so an edit can be compared later.
    const yesterday = isoDay(new Date(now.getTime() - 86_400_000))
    const recent = (snap.articles ?? []).filter((a) => needsApproval(a) || (a.updated_at ?? '') >= yesterday)
    const texts: RankedArticleFull[] = []
    let failed = 0
    for (const r of await Promise.all(recent.slice(0, MAX_SAVED_ARTICLES).map((a) => readArticle(ctx, id, a.id)))) {
      if (r.ok) texts.push(r.data)
      else failed++
    }
    if (failed) errors.push(`article text: ${failed} could not be read`)

    const metrics: MetricRow[] = Object.entries(totalsOf(snap)).map(([metric, value]) => ({ metric_date: today, source: 'ranked', metric, dimension: '', value }))
    return {
      ok: errors.length === 0,
      ...(errors.length ? { error: `ranked: not everything could be read (${errors.join('; ')})` } : {}),
      metrics,
      files: [
        { department: 'marketing-data', title: `Ranked snapshot (${today})`, mime: 'application/json', content: JSON.stringify({ date: today, ...data }), source: 'ranked', filename: 'ranked-snapshot.json' },
        ...(texts.length
          ? [{ department: 'marketing-data', title: `Ranked article drafts (${today})`, mime: 'application/json', content: JSON.stringify({ date: today, not_saved: recent.length - texts.length, articles: texts }), source: 'ranked', filename: 'ranked-articles.json' }]
          : []),
      ],
    }
  },
}
