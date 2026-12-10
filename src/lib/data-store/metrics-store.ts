import type { MetricRow } from './automation-types'
import { check, chunks, clampInt, type Client } from './store-util'

// metrics_daily (v1 table): daily totals from GA4, Ads, Meta, Local Falcon, imports. Totals only, never personal data.
// sync_runs (v1 table): one row per connector run.

const SOURCE_RE = /^[a-z0-9_]{1,40}$/
const METRIC_RE = /^[a-z0-9_]{1,60}$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

// Upsert on (metric_date, source, metric, dimension); rows that fail validation are counted in `dropped`, not thrown.
export async function upsertMetrics(client: Client, rows: MetricRow[]): Promise<{ upserted: number; dropped: number }> {
  const clean = rows
    .filter((r) => r && DATE_RE.test(r.metric_date) && SOURCE_RE.test(r.source) && METRIC_RE.test(r.metric) && typeof r.value === 'number' && Number.isFinite(r.value))
    .map((r) => ({ metric_date: r.metric_date, source: r.source, metric: r.metric, dimension: (r.dimension ?? '').slice(0, 200), value: r.value }))
  // the same key twice in one request makes Postgres reject the batch: last one wins
  const byKey = new Map(clean.map((r) => [`${r.metric_date}|${r.source}|${r.metric}|${r.dimension}`, r]))
  const unique = [...byKey.values()]
  for (const batch of chunks(unique, 500)) {
    const { error } = await client.from('metrics_daily').upsert(batch, { onConflict: 'metric_date,source,metric,dimension' })
    check('save metrics', error)
  }
  return { upserted: unique.length, dropped: rows.length - unique.length }
}

export type MetricFilter = { source?: string; metric?: string; metrics?: readonly string[]; since?: string; until?: string; limit?: number }

export async function listMetrics(client: Client, f: MetricFilter = {}): Promise<MetricRow[]> {
  let q = client.from('metrics_daily').select('metric_date,source,metric,dimension,value')
  if (f.source && SOURCE_RE.test(f.source)) q = q.eq('source', f.source)
  if (f.metric && METRIC_RE.test(f.metric)) q = q.eq('metric', f.metric)
  if (f.metrics) q = q.in('metric', f.metrics.filter((m) => METRIC_RE.test(m)))
  if (f.since && DATE_RE.test(f.since)) q = q.gte('metric_date', f.since)
  if (f.until && DATE_RE.test(f.until)) q = q.lte('metric_date', f.until)
  const { data, error } = await q.order('metric_date', { ascending: false }).limit(clampInt(f.limit, 500, 1, 5000))
  check('read metrics', error)
  return (data ?? []) as unknown as MetricRow[]
}

export type SyncRunInput = {
  kind: string
  trigger?: 'cron' | 'manual'
  ok: boolean
  counts?: Record<string, number>
  error?: string | null
  startedAt?: string
}

// Record one finished run in sync_runs (kind e.g. 'metrics', 'market'). `error` must be a fixed message, never a response body.
export async function recordSyncRun(client: Client, r: SyncRunInput): Promise<void> {
  const kind = SOURCE_RE.test(r.kind) ? r.kind : 'unknown'
  const { error } = await client.from('sync_runs').insert({
    kind,
    trigger: r.trigger ?? 'cron',
    ...(r.startedAt ? { started_at: r.startedAt } : {}),
    finished_at: new Date().toISOString(),
    ok: r.ok,
    counts: r.counts ?? {},
    error: r.error ? r.error.slice(0, 500) : null,
  })
  check('record run', error)
}
