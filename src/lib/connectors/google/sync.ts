import { runConnector, type Connector, type MetricRow } from '../types'
import { ga4Connector } from './ga4'
import { googleAdsConnector } from './ads'
import { searchConsoleConnector } from './search-console'

// Daily metrics sync: GA4 + Search Console + Google Ads -> metrics_daily. Each connector is independent and inactive until its
// keys exist; one failing never stops the others. The route (src/app/api/sync/metrics/route.ts) passes the real store; tests pass fakes.

export type MetricsSyncStore = {
  upsertMetrics: (rows: MetricRow[]) => Promise<{ upserted: number; dropped: number }>
  recordSyncRun: (r: { kind: string; trigger?: 'cron' | 'manual'; ok: boolean; counts?: Record<string, number>; error?: string | null; startedAt?: string }) => Promise<void>
}

export type MetricsSyncResult = {
  ok: boolean
  configured: number
  results: { connector: string; status: 'ok' | 'skipped' | 'failed'; rows: number; note?: string }[]
  upserted: number
}

export const METRIC_CONNECTORS: Connector[] = [ga4Connector, searchConsoleConnector, googleAdsConnector]

export async function runMetricsSync(o: {
  env: Record<string, string | undefined>
  fetchImpl?: typeof fetch
  store: MetricsSyncStore
  trigger?: 'cron' | 'manual'
  days?: number
  now?: () => Date
  connectors?: Connector[]
}): Promise<MetricsSyncResult> {
  const startedAt = new Date().toISOString()
  const results: MetricsSyncResult['results'] = []
  const all: MetricRow[] = []
  for (const c of o.connectors ?? METRIC_CONNECTORS) {
    const r = await runConnector(c, { env: o.env, fetchImpl: o.fetchImpl, now: o.now, params: { days: o.days } })
    if (r.skipped) results.push({ connector: c.name, status: 'skipped', rows: 0 })
    else if (!r.ok) results.push({ connector: c.name, status: 'failed', rows: 0, note: r.error })
    else {
      all.push(...(r.metrics ?? []))
      results.push({ connector: c.name, status: 'ok', rows: r.metrics?.length ?? 0, ...(r.error ? { note: r.error } : {}) })
    }
  }
  const configured = results.filter((r) => r.status !== 'skipped').length
  let upserted = 0
  let storeFailed = false
  if (all.length) {
    try {
      upserted = (await o.store.upsertMetrics(all)).upserted
    } catch {
      storeFailed = true
    }
  }
  const failed = results.some((r) => r.status === 'failed') || storeFailed
  if (configured > 0 || storeFailed) {
    try {
      await o.store.recordSyncRun({
        kind: 'metrics',
        trigger: o.trigger,
        ok: !failed,
        counts: { upserted, connectors: configured },
        error: failed ? 'one or more connectors failed' : null,
        startedAt,
      })
    } catch {
      // the run log is best-effort
    }
  }
  const ok = configured === 0 ? true : !storeFailed && results.some((r) => r.status === 'ok')
  return { ok, configured, results, upserted }
}
