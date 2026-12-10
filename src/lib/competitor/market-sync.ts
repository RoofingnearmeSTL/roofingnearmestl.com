import { runConnector, type Connector, type ConnectorFile, type MetricRow } from '../connectors/types'
import { metaAdsConnector } from '../connectors/meta-ads'
import { localFalconConnector } from '../connectors/local-falcon'
import { ahrefsConnector } from '../connectors/ahrefs'
import { builtwithConnector } from '../connectors/builtwith'
import { apifyConnector } from '../connectors/apify'
import { firecrawlConnector, scrapePage } from '../connectors/firecrawl'
import { pleperConnector } from '../connectors/pleper'
import { perplexityConnector } from '../connectors/perplexity'
import { rankedConnector } from '../connectors/ranked'
import { analyzePage, buildBreakdown, summaryMarkdown, type PageBreakdown } from './breakdown'
import { asArray, cleanDomain, isoDay, MAX_COMPETITOR_DOMAINS, ownDomain } from './http'

// Weekly market sync (T-10, T-11). Runs every connector that has keys, writes the RAW output to the private brain-files
// bucket (via deps.saveFile), daily totals to metrics_daily, and ONE aggregate note to brain_memory. Pure orchestration:
// every side effect arrives through `deps`, so tests use fakes and nothing real is called.
// Env (all optional): MARKET_COMPETITOR_DOMAINS (comma list of competitor domains), MARKET_OWN_DOMAIN (default
// roofingnearmestl.com), MARKET_PLEPER_CIDS (comma list of GBP CIDs), MARKET_QUESTIONS is NOT used (questions are fixed
// below so scraped text can never steer what gets asked).

export const CONNECTORS: Connector[] = [metaAdsConnector, localFalconConnector, ahrefsConnector, builtwithConnector, apifyConnector, firecrawlConnector, pleperConnector, perplexityConnector, rankedConnector]
export const CONNECTOR_NAMES = CONNECTORS.map((c) => c.name)

// Competitor domains past MAX_COMPETITOR_DOMAINS (./http) are counted in counts.competitors_dropped, so the MARKET SYNC log
// shows them; they are never dropped silently.
export { MAX_COMPETITOR_DOMAINS }
// Firecrawl pages are scraped this many at a time; one scrape may take up to 70 s, so one-by-one could pass the limit.
const SCRAPE_CONCURRENCY = 4

export const RESEARCH_QUESTIONS: string[] = [
  'What free-inspection, warranty and financing offers do roofing contractors in the St. Louis, Missouri area advertise on their websites right now?',
  'What do St. Louis, Missouri homeowners most often ask about roof inspections and hail or storm damage claims?',
]

export type SyncDeps = {
  saveFile: (f: ConnectorFile) => Promise<unknown>
  upsertMetrics: (rows: MetricRow[]) => Promise<{ upserted: number; dropped: number }>
  saveMemory: (m: { kind: 'note'; title: string; body: string; department: string; tags: string[]; created_by: 'sync' }) => Promise<unknown>
  /** Older weekly notes to archive so the chat context pack does not fill with them. Optional. */
  archiveOldNotes?: (keep: number) => Promise<number>
}

export type MarketSyncResult = {
  ok: boolean
  connectors: Record<string, 'ok' | 'skipped' | 'error'>
  errors: string[]
  counts: { metrics: number; files: number; files_failed: number; pages: number; competitors: number; competitors_dropped: number }
}

const list = (v: string | undefined): string[] => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean)

export async function runMarketSync(opts: { env: Record<string, string | undefined>; fetchImpl?: typeof fetch; now?: () => Date; deps: SyncDeps; only?: string[] }): Promise<MarketSyncResult> {
  const { env, fetchImpl, deps } = opts
  const now = (opts.now ?? (() => new Date()))()
  const own = ownDomain(env)
  const allCompetitors = [...new Set(list(env.MARKET_COMPETITOR_DOMAINS).map(cleanDomain).filter((d): d is string => !!d && d !== own))]
  const competitors = allCompetitors.slice(0, MAX_COMPETITOR_DOMAINS)
  const domains = [own, ...competitors]
  const result: MarketSyncResult = { ok: true, connectors: {}, errors: [], counts: { metrics: 0, files: 0, files_failed: 0, pages: 0, competitors: competitors.length, competitors_dropped: allCompetitors.length - competitors.length } }
  const metrics: MetricRow[] = []
  const files: ConnectorFile[] = []
  let grids: { report_key: string; keyword: string; data_points: unknown[] }[] = []
  let gbpItems: unknown[] = []

  const params: Record<string, Record<string, unknown>> = {
    meta_ads: { days: 7 },
    local_falcon: { limit: 20, detail: 3 },
    ahrefs: { domains },
    builtwith: { domains },
    apify: { limit: 20 },
    firecrawl: {}, // pages are scraped below so the raw HTML can be analysed in memory and stored once
    pleper: { cids: list(env.MARKET_PLEPER_CIDS) },
    perplexity: { questions: RESEARCH_QUESTIONS },
  }

  const selected = CONNECTORS.filter((c) => c.name !== 'firecrawl' && (!opts.only?.length || opts.only.includes(c.name)))
  const outcomes = await Promise.all(selected.map(async (c) => [c, await runConnector(c, { env, fetchImpl, now: () => now, params: params[c.name] })] as const))
  for (const [c, r] of outcomes) {
    if (r.skipped) result.connectors[c.name] = 'skipped'
    else if (!r.ok) {
      result.connectors[c.name] = 'error'
      result.errors.push(r.error ?? `${c.name} failed`)
    } else result.connectors[c.name] = 'ok'
    metrics.push(...(r.metrics ?? []))
    files.push(...(r.files ?? []))
    if (c.name === 'local_falcon') {
      const g = r.files?.find((f) => f.filename === 'local-falcon-grids.json')
      if (g && typeof g.content === 'string') {
        try { grids = JSON.parse(g.content) } catch { grids = [] }
      }
    }
    if (c.name === 'apify') {
      const g = r.files?.find((f) => f.filename === 'apify-places.json')
      if (g && typeof g.content === 'string') {
        try { gbpItems = asArray(JSON.parse(g.content)) } catch { gbpItems = [] }
      }
    }
  }

  // Competitor pages through Firecrawl (robots.txt checked inside scrapePage).
  const pages: { domain: string; page: PageBreakdown }[] = []
  const fcSelected = !opts.only?.length || opts.only.includes('firecrawl')
  if (fcSelected && firecrawlConnector.configured(env)) {
    const raw: unknown[] = []
    let skipped = 0
    // A few scrapes at a time; results are kept in domain order (own site first).
    const scraped: (Awaited<ReturnType<typeof scrapePage>> | null)[] = domains.map(() => null)
    let next = 0
    const worker = async () => {
      while (next < domains.length) {
        const i = next++
        try {
          scraped[i] = await scrapePage(env, `https://${domains[i]}/`, fetchImpl)
        } catch {
          scraped[i] = null
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(SCRAPE_CONCURRENCY, domains.length) }, worker))
    domains.forEach((d, i) => {
      const p = scraped[i]
      if (!p) { skipped++; return }
      raw.push(p)
      pages.push({ domain: d, page: analyzePage({ url: p.url, html: p.html, title: p.title }) })
    })
    result.connectors.firecrawl = pages.length || !domains.length ? 'ok' : 'error'
    if (!pages.length && domains.length) result.errors.push('firecrawl: no page could be fetched')
    result.counts.pages = pages.length
    metrics.push({ metric_date: isoDay(now), source: 'firecrawl', metric: 'pages_fetched', dimension: '', value: pages.length }, { metric_date: isoDay(now), source: 'firecrawl', metric: 'pages_skipped', dimension: '', value: skipped })
    if (raw.length) files.push({ department: 'marketing-scrapes', title: `Competitor pages, raw (${isoDay(now)})`, mime: 'application/json', content: JSON.stringify(raw), source: 'firecrawl', filename: 'competitor-pages.json' })
  } else if (fcSelected) {
    result.connectors.firecrawl = 'skipped'
  }

  // T-10: structured breakdown, stored as an insight file + aggregate note.
  if (pages.length || gbpItems.length || grids.length) {
    const breakdown = buildBreakdown({ now, pages, gbpItems, grids })
    files.push({ department: 'marketing-insights', title: `Competitor breakdown (${isoDay(now)})`, mime: 'application/json', content: JSON.stringify(breakdown), source: 'market_sync', filename: 'competitor-breakdown.json' })
    try {
      await deps.saveMemory({ kind: 'note', title: `Market sync ${isoDay(now)}: competitor breakdown`, body: summaryMarkdown(breakdown), department: 'marketing-insights', tags: ['market-sync'], created_by: 'sync' })
      await deps.archiveOldNotes?.(2)
    } catch {
      result.errors.push('memory note not saved')
    }
  }

  for (const f of files) {
    try {
      await deps.saveFile(f)
      result.counts.files++
    } catch {
      result.counts.files_failed++
      result.errors.push(`file not saved: ${f.source}`)
    }
  }
  try {
    const r = await deps.upsertMetrics(metrics)
    result.counts.metrics = r.upserted
  } catch {
    result.errors.push('metrics not saved')
  }
  result.ok = !result.errors.length
  return result
}
