import { envPresent, fetchWithTimeout, type Connector, type ConnectorContext, type ConnectorResult, type MetricRow } from '../types'
import { getServiceAccountToken, SCOPE_GSC } from './auth'
import { cleanDimension, dayRange } from './dates'

// Search Console searchAnalytics.query: daily totals, top queries, top pages. Env: GOOGLE_SERVICE_ACCOUNT_JSON, GSC_SITE_URL
// (e.g. "sc-domain:roofingnearmestl.com" or "https://www.roofingnearmestl.com/"). The service account's email must be added
// as a user on the Search Console property. Data lags about 2 days.

export const GSC_BASE = 'https://www.googleapis.com/webmasters/v3/sites'

export type GscReport = { name: string; dimensions: string[]; rowLimit: number }
export const GSC_REPORTS: GscReport[] = [
  { name: 'total', dimensions: ['date'], rowLimit: 100 },
  { name: 'query', dimensions: ['date', 'query'], rowLimit: 500 },
  { name: 'page', dimensions: ['date', 'page'], rowLimit: 500 },
]

type GscResponse = { rows?: { keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number }[] }

export function gscRowsToMetrics(report: GscReport, res: GscResponse): MetricRow[] {
  const out: MetricRow[] = []
  for (const row of res.rows ?? []) {
    const keys = row.keys ?? []
    const date = keys[0]
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    const dim = report.name === 'total' ? '' : cleanDimension(report.name, keys.slice(1).map((k) => k.replace(/^https?:\/\/[^/]+/, '')))
    const vals: [string, number | undefined][] = [
      ['clicks', row.clicks],
      ['impressions', row.impressions],
      ['ctr', row.ctr],
      ['position', row.position],
    ]
    for (const [metric, value] of vals) if (typeof value === 'number' && Number.isFinite(value)) out.push({ metric_date: date, source: 'gsc', metric, dimension: dim, value })
  }
  return out
}

export async function runGscReport(env: Record<string, string | undefined>, token: string, report: GscReport, range: { start: string; end: string }, fetchImpl?: typeof fetch): Promise<GscResponse> {
  const site = (env.GSC_SITE_URL ?? '').trim()
  if (!site) throw new Error('gsc site missing')
  const res = await fetchWithTimeout(fetchImpl, `${GSC_BASE}/${encodeURIComponent(site)}/searchAnalytics/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ startDate: range.start, endDate: range.end, dimensions: report.dimensions, rowLimit: report.rowLimit, dataState: 'final' }),
  })
  if (!res.ok) throw new Error(`gsc ${report.name} http ${res.status}`)
  return (await res.json()) as GscResponse
}

export const searchConsoleConnector: Connector = {
  name: 'search_console',
  configured: (env) => envPresent(env, 'GOOGLE_SERVICE_ACCOUNT_JSON', 'GSC_SITE_URL'),
  async run(ctx: ConnectorContext): Promise<ConnectorResult> {
    const range = dayRange(ctx.now?.() ?? new Date(), Number(ctx.params?.days ?? 3), 2)
    const token = await getServiceAccountToken(ctx.env, SCOPE_GSC, ctx.fetchImpl, ctx.now)
    const metrics: MetricRow[] = []
    let failed = 0
    for (const report of GSC_REPORTS) {
      try {
        metrics.push(...gscRowsToMetrics(report, await runGscReport(ctx.env, token, report, range, ctx.fetchImpl)))
      } catch {
        failed++
      }
    }
    if (failed === GSC_REPORTS.length) return { ok: false, error: 'search console failed' }
    return { ok: true, metrics, ...(failed ? { error: `search console ${failed} reports failed` } : {}) }
  },
}
