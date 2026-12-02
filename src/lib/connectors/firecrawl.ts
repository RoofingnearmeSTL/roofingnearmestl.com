import { envPresent, type Connector, type ConnectorResult } from './types'
import { cleanDomain, asRecord, http, httpError, isoDay, str } from '../competitor/http'
import { urlAllowedByRobots } from '../competitor/robots'

// Firecrawl: fetch a competitor page as HTML + markdown for the competitor breakdown (T-10).
// Docs: https://docs.firecrawl.dev/api-reference/endpoint/scrape  POST https://api.firecrawl.dev/v2/scrape  Bearer auth.
// Body {url, formats:['markdown','html'], onlyMainContent:false, proxy:'basic'}; answer {success, data:{markdown, html, metadata}}.
// Plan section 1 (no bot-detection evasion): robots.txt is checked first (urlAllowedByRobots) and a disallowed page is
// skipped, not fetched. `proxy: 'basic'` is sent on purpose: Firecrawl's default ("auto") retries a page that blocked the
// basic request through its enhanced anti-bot proxies. A page that answers 401/403/429/503 or shows a bot check is
// treated as blocked and skipped, never retried another way. Env: FIRECRAWL_API_KEY. Params: urls (https URLs on public hosts).

export const FIRECRAWL_URL = 'https://api.firecrawl.dev/v2/scrape'

export type ScrapedPage = { url: string; html: string; markdown: string; title: string; status: number | null }

// Same wording the Brain-Data scanner uses to recognise a bot wall (scripts/browser-fetch.mjs CHECK).
const BOT_CHECK = /(enable javascript|checking your browser|verify you are human|just a moment|captcha|access denied|attention required)/i
const BLOCKED_STATUS = new Set([401, 403, 429, 503])

/** True when what came back is a block or a bot check rather than the page. */
export function looksBlocked(status: number | null, title: string, text: string): boolean {
  if (status !== null && BLOCKED_STATUS.has(status)) return true
  return BOT_CHECK.test(title) || (BOT_CHECK.test(text.slice(0, 4000)) && text.length < 4000)
}

function publicUrl(u: string): URL | null {
  try {
    const p = new URL(u)
    if (p.protocol !== 'https:' && p.protocol !== 'http:') return null
    return cleanDomain(p.hostname) ? p : null
  } catch {
    return null
  }
}

/** Scrape one page. Returns null when robots.txt disallows it, the URL is not public, the page is blocked, or the call fails. */
export async function scrapePage(env: Record<string, string | undefined>, url: string, fetchImpl?: typeof fetch): Promise<ScrapedPage | null> {
  const p = publicUrl(url)
  if (!p || !env.FIRECRAWL_API_KEY?.trim()) return null
  if (!(await urlAllowedByRobots(p.toString(), fetchImpl))) return null
  const res = await http(
    fetchImpl,
    FIRECRAWL_URL,
    { method: 'POST', headers: { authorization: `Bearer ${env.FIRECRAWL_API_KEY.trim()}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: p.toString(), formats: ['markdown', 'html'], onlyMainContent: false, proxy: 'basic' }) },
    70_000,
  )
  if (!res.ok) return null
  const data = asRecord(asRecord(res.json).data)
  const meta = asRecord(data.metadata)
  const html = str(data.html, 2_000_000)
  const markdown = str(data.markdown, 1_000_000)
  if (!html && !markdown) return null
  const status = typeof meta.statusCode === 'number' ? meta.statusCode : null
  const title = str(meta.title, 200)
  if (looksBlocked(status, title, markdown || html)) return null // blocked: skipped, never retried through other proxies
  return { url: p.toString(), html, markdown, title, status }
}

export const firecrawlConnector: Connector = {
  name: 'firecrawl',
  configured: (env) => envPresent(env, 'FIRECRAWL_API_KEY'),
  async run(ctx): Promise<ConnectorResult> {
    const urls = ((ctx.params?.urls as string[] | undefined) ?? []).slice(0, 12)
    const today = isoDay((ctx.now ?? (() => new Date()))())
    const pages: ScrapedPage[] = []
    let skipped = 0
    for (const u of urls) {
      const page = await scrapePage(ctx.env, u, ctx.fetchImpl)
      if (page) pages.push(page)
      else skipped++
    }
    if (urls.length && !pages.length) return { ok: false, error: httpError('firecrawl (no page could be fetched)', 0) }
    return {
      ok: true,
      metrics: [{ metric_date: today, source: 'firecrawl', metric: 'pages_fetched', dimension: '', value: pages.length }, { metric_date: today, source: 'firecrawl', metric: 'pages_skipped', dimension: '', value: skipped }],
      files: pages.length ? [{ department: 'marketing-scrapes', title: `Firecrawl competitor pages (${today})`, mime: 'application/json', content: JSON.stringify(pages), source: 'firecrawl', filename: 'firecrawl-pages.json' }] : [],
    }
  },
}
