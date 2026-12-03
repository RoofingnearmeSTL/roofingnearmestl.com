import type { WeeklyReportRow } from './automation-types'
import { StoreError } from './errors'
import { cap, check, clampInt, nowIso, type Client } from './store-util'

// weekly_reports: the Monday report (one row per week; saving the same week again replaces it).

const COLS = 'id,week_start,summary_md,data,emailed_at,created_at'
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export async function saveWeeklyReport(client: Client, r: { week_start: string; summary_md: string; data?: Record<string, unknown> }): Promise<WeeklyReportRow> {
  if (!DATE_RE.test(r.week_start)) throw new StoreError('save report', 'bad_date')
  const row = { week_start: r.week_start, summary_md: cap(r.summary_md, 200000), data: r.data ?? {} }
  const { data, error } = await client.from('weekly_reports').upsert(row, { onConflict: 'week_start' }).select(COLS)
  check('save report', error)
  return ((data ?? [])[0] ?? row) as unknown as WeeklyReportRow
}

export async function latestReport(client: Client): Promise<WeeklyReportRow | null> {
  const { data, error } = await client.from('weekly_reports').select(COLS).order('week_start', { ascending: false }).limit(1)
  check('read report', error)
  return ((data ?? [])[0] as unknown as WeeklyReportRow | undefined) ?? null
}

export async function getReport(client: Client, weekStart: string): Promise<WeeklyReportRow | null> {
  if (!DATE_RE.test(weekStart)) return null
  const { data, error } = await client.from('weekly_reports').select(COLS).eq('week_start', weekStart).limit(1)
  check('read report', error)
  return ((data ?? [])[0] as unknown as WeeklyReportRow | undefined) ?? null
}

export async function listReports(client: Client, limit = 12): Promise<WeeklyReportRow[]> {
  const { data, error } = await client.from('weekly_reports').select(COLS).order('week_start', { ascending: false }).limit(clampInt(limit, 12, 1, 100))
  check('read reports', error)
  return (data ?? []) as unknown as WeeklyReportRow[]
}

export async function markReportEmailed(client: Client, weekStart: string, at: string = nowIso()): Promise<boolean> {
  if (!DATE_RE.test(weekStart)) return false
  const { data, error } = await client.from('weekly_reports').update({ emailed_at: at }).eq('week_start', weekStart).select('id')
  check('update report', error)
  return (data ?? []).length > 0
}
