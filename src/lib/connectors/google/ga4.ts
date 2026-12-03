import { envPresent, fetchWithTimeout, type Connector, type ConnectorContext, type ConnectorResult, type MetricRow } from '../types'
import { getServiceAccountToken, SCOPE_GA4 } from './auth'
import { cleanDimension, dayRange, ga4Date, snake } from './dates'

// GA4 Data API (v1beta runReport): landing pages, acquisition, pages/screens, events, devices, locations, plus daily totals.
// Totals and counts only; no user-level data exists in these reports. Env: GOOGLE_SERVICE_ACCOUNT_JSON, GA4_PROPERTY_ID.
// The service account's email must be added as a Viewer on the GA4 property (Admin > Property access management).

export const GA4_BASE = 'https://analyticsdata.googleapis.com/v1beta'

export type Ga4Report = { name: string; dimensions: string[]; metrics: string[]; limit: number }

export const GA4_REPORTS: Ga4Report[] = [
  { name: 'total', dimensions: [], metrics: ['sessions', 'totalUsers', 'newUsers', 'engagedSessions', 'screenPageViews', 'keyEvents'], limit: 100 },
  { name: 'landing', dimensions: ['landingPage'], metrics: ['sessions', 'keyEvents'], limit: 500 },
  { name: 'channel', dimensions: ['sessionDefaultChannelGroup'], metrics: ['sessions', 'newUsers', 'keyEvents'], limit: 200 },
  { name: 'source_medium', dimensions: ['sessionSourceMedium'], metrics: ['sessions', 'keyEvents'], limit: 300 },
  { name: 'page', dimensions: ['pagePath'], metrics: ['screenPageViews', 'activeUsers'], limit: 500 },
  { name: 'event', dimensions: ['eventName'], metrics: ['eventCount'], limit: 300 },
  { name: 'device', dimensions: ['deviceCategory'], metrics: ['sessions', 'keyEvents'], limit: 50 },
  { name: 'region', dimensions: ['region'], metrics: ['sessions', 'keyEvents'], limit: 200 },
  { name: 'city', dimensions: ['city'], metrics: ['sessions', 'keyEvents'], limit: 300 },
]

type Ga4Response = {
  dimensionHeaders?: { name?: string }[]
  metricHeaders?: { name?: string }[]
  rows?: { dimensionValues?: { value?: string }[]; metricValues?: { value?: string }[] }[]
}

// Pure: turn one runReport response into metric rows (date comes from the `date` dimension).
export function ga4RowsToMetrics(report: Ga4Report, res: Ga4Response): MetricRow[] {
  const out: MetricRow[] = []
  const metricNames = (res.metricHeaders ?? []).map((h) => snake(h.name ?? ''))
  for (const row of res.rows ?? []) {
    const dv = (row.dimensionValues ?? []).map((d) => d.value ?? '')
    const date = ga4Date(dv[0] ?? '')
    if (!date) continue
    const dim = report.name === 'total' ? '' : cleanDimension(report.name, dv.slice(1))
    ;(row.metricValues ?? []).forEach((mv, i) => {
      const value = Number(mv.value)
      if (metricNames[i] && Number.isFinite(value)) out.push({ metric_date: date, source: 'ga4', metric: metricNames[i], dimension: dim, value })
    })
  }
  return out
}

export async function runGa4Report(env: Record<string, string | undefined>, token: string, report: Ga4Report, range: { start: string; end: string }, fetchImpl?: typeof fetch): Promise<Ga4Response> {
  const property = (env.GA4_PROPERTY_ID ?? '').replace(/^properties\//, '').trim()
  if (!/^\d{1,20}$/.test(property)) throw new Error('ga4 property id invalid')
  const res = await fetchWithTimeout(fetchImpl, `${GA4_BASE}/properties/${property}:runReport`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      dateRanges: [{ startDate: range.start, endDate: range.end }],
      dimensions: [{ name: 'date' }, ...report.dimensions.map((name) => ({ name }))],
      metrics: report.metrics.map((name) => ({ name })),
      limit: String(report.limit),
    }),
  })
  if (!res.ok) throw new Error(`ga4 ${report.name} http ${res.status}`)
  return (await res.json()) as Ga4Response
}

export const ga4Connector: Connector = {
  name: 'ga4',
  configured: (env) => envPresent(env, 'GOOGLE_SERVICE_ACCOUNT_JSON', 'GA4_PROPERTY_ID'),
  async run(ctx: ConnectorContext): Promise<ConnectorResult> {
    const now = ctx.now?.() ?? new Date()
    const range = dayRange(now, Number(ctx.params?.days ?? 3), 1)
    const token = await getServiceAccountToken(ctx.env, SCOPE_GA4, ctx.fetchImpl, ctx.now)
    const metrics: MetricRow[] = []
    let failed = 0
    for (const report of GA4_REPORTS) {
      try {
        metrics.push(...ga4RowsToMetrics(report, await runGa4Report(ctx.env, token, report, range, ctx.fetchImpl)))
      } catch {
        failed++ // one broken report must not lose the others
      }
    }
    if (failed === GA4_REPORTS.length) return { ok: false, error: 'ga4 failed' }
    return { ok: true, metrics, ...(failed ? { error: `ga4 ${failed} reports failed` } : {}) }
  },
}
