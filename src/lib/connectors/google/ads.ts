import { type Connector, type ConnectorContext, type ConnectorResult, type MetricRow } from '../types'
import { adsConfigured, adsQuery, openAdsSession, type AdsSession } from './ads-client'
import { cleanDimension, dayRange } from './dates'

// Google Ads performance into metrics_daily (source 'google_ads'): per-campaign and total impressions, clicks, cost (USD),
// conversions, plus search terms (needed for the weekly negatives review). Read-only. Keys: see ads-client.ts.

type Metrics = { impressions?: string | number; clicks?: string | number; costMicros?: string | number; conversions?: string | number }
type Row = { segments?: { date?: string }; campaign?: { name?: string }; searchTermView?: { searchTerm?: string }; metrics?: Metrics }

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

function metricRows(date: string, dim: string, m: Metrics | undefined): MetricRow[] {
  if (!m) return []
  const cost = num(m.costMicros)
  const vals: [string, number | null][] = [
    ['impressions', num(m.impressions)],
    ['clicks', num(m.clicks)],
    ['cost_usd', cost === null ? null : Math.round(cost / 10000) / 100],
    ['conversions', num(m.conversions)],
  ]
  return vals.filter((v): v is [string, number] => v[1] !== null).map(([metric, value]) => ({ metric_date: date, source: 'google_ads', metric, dimension: dim, value }))
}

// Pure: campaign rows -> per-campaign metrics + a day total (dimension '').
export function campaignRowsToMetrics(rows: Row[]): MetricRow[] {
  const out: MetricRow[] = []
  const totals = new Map<string, Record<string, number>>()
  for (const r of rows) {
    const date = r.segments?.date
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    out.push(...metricRows(date, cleanDimension('campaign', [r.campaign?.name ?? 'unknown']), r.metrics))
    const t = totals.get(date) ?? {}
    for (const m of metricRows(date, '', r.metrics)) t[m.metric] = (t[m.metric] ?? 0) + m.value
    totals.set(date, t)
  }
  for (const [date, t] of totals) for (const [metric, value] of Object.entries(t)) out.push({ metric_date: date, source: 'google_ads', metric, dimension: '', value: Math.round(value * 100) / 100 })
  return out
}

export function searchTermRowsToMetrics(rows: Row[]): MetricRow[] {
  const out: MetricRow[] = []
  for (const r of rows) {
    const date = r.segments?.date
    const term = r.searchTermView?.searchTerm
    if (!date || !term) continue
    out.push(...metricRows(date, cleanDimension('term', [term.toLowerCase()]), r.metrics).filter((m) => m.metric !== 'conversions' || m.value > 0))
  }
  return out
}

export async function adsPerformance(s: AdsSession, range: { start: string; end: string }): Promise<MetricRow[]> {
  const between = `segments.date BETWEEN '${range.start}' AND '${range.end}'`
  const campaigns = await adsQuery<Row>(s, `SELECT segments.date, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE ${between}`)
  const out = campaignRowsToMetrics(campaigns)
  try {
    const terms = await adsQuery<Row>(s, `SELECT segments.date, search_term_view.search_term, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM search_term_view WHERE ${between} AND metrics.impressions > 0`)
    out.push(...searchTermRowsToMetrics(terms))
  } catch {
    // search terms are a bonus; campaign totals already succeeded
  }
  return out
}

export const googleAdsConnector: Connector = {
  name: 'google_ads',
  configured: adsConfigured,
  async run(ctx: ConnectorContext): Promise<ConnectorResult> {
    const range = dayRange(ctx.now?.() ?? new Date(), Number(ctx.params?.days ?? 3), 1)
    const s = await openAdsSession(ctx.env, ctx.fetchImpl)
    return { ok: true, metrics: await adsPerformance(s, range) }
  },
}
