import { envPresent, type Connector, type ConnectorResult } from './types'
import { cleanDomain, asRecord, http, httpError, isoDay, str } from '../competitor/http'
import { urlAllowedByRobots } from '../competitor/robots'

// Firecrawl: fetch a competitor page as HTML + markdown for the competitor breakdown (T-10).
// Docs: https://docs.firecrawl.dev/api-reference/endpoint/scrape  POST https://api.firecrawl.dev/v2/scrape  Bearer auth.
// Body {url, formats:['markdown','html'], onlyMainContent:false}; answer {success, data:{markdown, html, metadata}}.
// Plan section 1: robots.txt is checked first (urlAllowedByRobots) and a disallowed page is skipped, not fetched; no
// stealth/proxy options are used. Env: FIRECRAWL_API_KEY. Params: urls (https URLs on public hosts).

export const FIRECRAWL_URL = 'https://api.firecrawl.dev/v2/scrape'

export type ScrapedPage = { url: string; html: string; markdown: string; title: string; status: number | null }

function publicUrl(u: string): URL | null {
  try {
    const p = new URL(u)
    if (p.protocol !== 'https:' && p.protocol !== 'http:') return null
    return cleanDomain(p.hostname) ? p : null
  } catch {
    return null
  }
}

/** Scrape one page. Returns null when robots.txt disallows it, the URL is not public, or the call fails. */
export async function scrapePage(env: Record<string, string | undefined>, url: string, fetchImpl?: typeof fetch): Promise<ScrapedPage | null> {
  const p = publicUrl(url)
  if (!p || !env.FIRECRAWL_API_KEY?.trim()) return null
  if (!(await urlAllowedByRobots(p.toString(), fetchImpl))) return null
  const res = await http(
    fetchImpl,
    FIRECRAWL_URL,
    { method: 'POST', headers: { authorization: `Bearer ${env.FIRECRAWL_API_KEY.trim()}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: p.toString(), formats: ['markdown', 'html'], onlyMainContent: false }) },
    70_000,
  )
  if (!res.ok) return null
  const data = asRecord(asRecord(res.json).data)
  const meta = asRecord(data.metadata)
  const html = str(data.html, 2_000_000)
  const markdown = str(data.markdown, 1_000_000)
  if (!html && !markdown) return null
  return { url: p.toString(), html, markdown, title: str(meta.title, 200), status: typeof meta.statusCode === 'number' ? meta.statusCode : null }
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
