import type { AutoshipRunRow, MetricRow, QueueRow } from '@/lib/data-store/automation-types'
import { isSnapshotSource } from '@/lib/connectors/sources'
import type { AutoshipSummary, MetricSummary, QueueBrief, QueueSummary, ScanSummary, WeeklyData } from './types'

// Compile the numbers for one Monday report. Pure: every read goes through ReportDeps, so tests use plain functions and
// nothing here knows about Supabase. Window: the 7 days BEFORE week_start (Monday) against the 7 days before that.

export type ReportDeps = {
  metrics(since: string, until: string): Promise<MetricRow[]>
  scans(): Promise<ScanSummary[]>
  queue(): Promise<QueueRow[]>
  runs(sinceIso: string): Promise<AutoshipRunRow[]>
  leadCounts(fromIso: string, toIso: string): Promise<{ total: number; test: number } | null>
  facts(): Promise<Record<string, unknown>>
}

const DAY = 86400000
export const isoDate = (d: Date): string => d.toISOString().slice(0, 10)
export const addDays = (date: string, n: number): string => isoDate(new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY))

// The Monday (UTC) on or before a date.
export function weekStartOf(d: Date): string {
  const day = d.getUTCDay() // 0 = Sunday
  return isoDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((day + 6) % 7))))
}

const AVG_RE = /(?:rate|ctr|position|rank|avg|average|score|share|cpc|cpl|cpa|bounce|duration|percent|pct)/
const round = (n: number, p = 2): number => Math.round(n * 10 ** p) / 10 ** p
const clean = (s: unknown, n: number): string => String(s ?? '').replace(/https?:\/\/\S+/g, '[link]').replace(/\s+/g, ' ').trim().slice(0, n)

type Agg = { sum: number; n: number; days: Set<string> }
function group(rows: MetricRow[]): Map<string, Agg> {
  const out = new Map<string, Agg>()
  for (const r of rows) {
    if ((r.dimension ?? '') !== '') continue // totals only
    const k = `${r.source}|${r.metric}`
    const a = out.get(k) ?? { sum: 0, n: 0, days: new Set<string>() }
    a.sum += Number(r.value)
    a.n++
    a.days.add(r.metric_date)
    out.set(k, a)
  }
  return out
}

export function summarizeMetrics(thisWeek: MetricRow[], prevWeek: MetricRow[], max = 80): MetricSummary[] {
  const a = group(thisWeek)
  const b = group(prevWeek)
  const out: MetricSummary[] = []
  for (const [k, cur] of a) {
    const [source, metric] = k.split('|')
    const avg = AVG_RE.test(metric) || isSnapshotSource(source)
    const value = avg ? cur.sum / cur.n : cur.sum
    const p = b.get(k)
    const prev = p ? (avg ? p.sum / p.n : p.sum) : null
    out.push({
      source, metric, agg: avg ? 'avg' : 'sum', this_week: round(value), prev_week: prev === null ? null : round(prev),
      change_pct: prev !== null && prev !== 0 ? round(((value - prev) / Math.abs(prev)) * 100, 1) : null, days: cur.days.size,
    })
  }
  return out.sort((x, y) => (x.source < y.source ? -1 : x.source > y.source ? 1 : x.metric < y.metric ? -1 : 1)).slice(0, max)
}

const brief = (r: QueueRow, extra: Partial<QueueBrief> = {}): QueueBrief => ({ id: r.id, title: clean(r.title, 140), area: r.area, priority: r.priority, ...extra })
const byPriority = (a: QueueRow, b: QueueRow): number => a.priority - b.priority || (a.id < b.id ? -1 : 1)
const isSet = (v: unknown): boolean => v !== null && v !== undefined && !(typeof v === 'string' && v.trim() === '') && !(Array.isArray(v) && v.length === 0)

export function summarizeQueue(rows: QueueRow[], facts: Record<string, unknown>, windowFromIso: string): QueueSummary {
  const by_status: Record<string, number> = {}
  for (const r of rows) by_status[r.status] = (by_status[r.status] ?? 0) + 1
  const open = rows.filter((r) => !['shipped', 'done', 'declined', 'blocked'].includes(r.status) && r.decision !== 'no')
  const waitingFacts = open.filter((r) => (r.facts_needed ?? []).some((k) => !isSet(facts[k]))).sort(byPriority)
  const waitingDecisions = open.filter((r) => r.decision_question && !r.decision).sort(byPriority)
  const waitIds = new Set([...waitingFacts, ...waitingDecisions].map((r) => r.id))
  const ready = open.filter((r) => !waitIds.has(r.id) && r.lane !== 'external' && !/^TOWN/.test(r.id) && (r.runtime_status === 'ready' || (r.lane === 'auto' && r.status === 'queued' && !r.runtime_status))).sort(byPriority)
  const external = open.filter((r) => r.lane === 'external').sort(byPriority)
  const done = rows.filter((r) => r.shipped_at && r.shipped_at >= windowFromIso)
  return {
    total: rows.length,
    by_status,
    ready_to_ship: ready.slice(0, 8).map((r) => brief(r)),
    waiting_for_facts: waitingFacts.slice(0, 10).map((r) => brief(r, { facts_needed: (r.facts_needed ?? []).filter((k) => !isSet(facts[k])) })),
    waiting_for_decisions: waitingDecisions.slice(0, 10).map((r) => brief(r, { question: clean(r.decision_question, 200) })),
    external_setup: external.slice(0, 10).map((r) => brief(r)),
    done_this_week: done.slice(0, 10).map((r) => brief(r)),
  }
}

export function summarizeAutoship(runs: AutoshipRunRow[], pauseAfter = 2): AutoshipSummary {
  const shipped = runs.filter((r) => r.state === 'merged' || r.state === 'promoted').map((r) => ({ queue_id: r.queue_id, state: r.state, pr_number: r.pr_number, at: r.updated_at }))
  const rolled = runs.filter((r) => r.state === 'rolled_back').map((r) => ({ queue_id: r.queue_id, at: r.updated_at }))
  return {
    shipped,
    rolled_back: rolled,
    failed: runs.filter((r) => r.state === 'failed').slice(0, 10).map((r) => ({ queue_id: r.queue_id, detail: r.detail ? clean(r.detail, 160) : null })),
    shadow: runs.filter((r) => r.state === 'shadow').length,
    paused: rolled.length >= pauseAfter,
  }
}

export async function compileWeekly(deps: ReportDeps, weekStart: string): Promise<WeeklyData> {
  const from = addDays(weekStart, -7)
  const prevFrom = addDays(weekStart, -14)
  const to = addDays(weekStart, -1) // last day of the window (inclusive)
  const gaps: string[] = []
  const soft = async <T,>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try { return await fn() } catch { gaps.push(`${label} could not be read this week`); return fallback }
  }
  const [cur, prev, scans, queue, runs, leadsNow, leadsPrev, facts] = await Promise.all([
    soft('Metrics', () => deps.metrics(from, to), [] as MetricRow[]),
    soft('Previous-week metrics', () => deps.metrics(prevFrom, addDays(from, -1)), [] as MetricRow[]),
    soft('Competitor scans', () => deps.scans(), [] as ScanSummary[]),
    soft('The queue', () => deps.queue(), [] as QueueRow[]),
    soft('Autoship history', () => deps.runs(`${from}T00:00:00Z`), [] as AutoshipRunRow[]),
    soft('Lead counts', () => deps.leadCounts(`${from}T00:00:00Z`, `${weekStart}T00:00:00Z`), null as { total: number; test: number } | null),
    soft('Previous-week lead counts', () => deps.leadCounts(`${prevFrom}T00:00:00Z`, `${from}T00:00:00Z`), null as { total: number; test: number } | null),
    soft('Facts', () => deps.facts(), {} as Record<string, unknown>),
  ])
  const metrics = summarizeMetrics(cur, prev)
  if (metrics.length === 0) gaps.push('No ad, GA4 or Search Console numbers arrived this week (connectors may be waiting for keys or a CSV import).')
  const stale = scans.filter((s) => s.scan_date < from)
  if (scans.length === 0) gaps.push('No competitor scan has been synced yet.')
  else if (stale.length === scans.length) gaps.push(`The latest competitor scan is older than this week (${scans.map((s) => s.scan_date).sort().pop()}).`)
  return {
    week_start: weekStart,
    window: { from, to, prev_from: prevFrom },
    metrics,
    metrics_note: metrics.length >= 80 ? 'Only the first 80 metrics are listed.' : null,
    scans: scans.sort((a, b) => (a.name < b.name ? -1 : 1)).slice(0, 20),
    queue: summarizeQueue(queue, facts, `${from}T00:00:00Z`),
    autoship: summarizeAutoship(runs),
    leads: leadsNow ? { this_week: leadsNow.total - leadsNow.test, prev_week: leadsPrev ? leadsPrev.total - leadsPrev.test : null, test_excluded: leadsNow.test } : null,
    gaps,
  }
}
