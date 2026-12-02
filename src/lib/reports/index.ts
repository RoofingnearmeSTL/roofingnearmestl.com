import type { SupabaseClient } from '@supabase/supabase-js'
import { saveFile } from '@/lib/data-store/files-store'
import { getReport, markReportEmailed, saveWeeklyReport } from '@/lib/data-store/reports-store'
import { analyzeWeek } from './analyze'
import { compileWeekly, weekStartOf, type ReportDeps } from './compile'
import { ownerEmail, sendReportEmail, type SendFn } from './email'
import { renderMarkdown } from './format'
import type { LlmClient } from './llm'
import type { Analysis, WeeklyReport } from './types'

export const DASHBOARD_URL = 'https://www.roofingnearmestl.com/dashboard'

export type GenerateOptions = {
  now?: Date
  weekStart?: string // any date; normalised to its Monday
  deps: ReportDeps
  llm: LlmClient | null
  analyze?: boolean
}

// Compile + analyse + render. No side effects: the caller decides what to save and send.
export async function buildWeeklyReport(o: GenerateOptions): Promise<WeeklyReport> {
  const weekStart = weekStartOf(o.weekStart ? new Date(`${o.weekStart}T12:00:00Z`) : (o.now ?? new Date()))
  const data = await compileWeekly(o.deps, weekStart)
  let analysis: Analysis | null = null
  let status: WeeklyReport['analysis_status'] = 'skipped'
  if (o.llm && o.analyze !== false) {
    try {
      analysis = await analyzeWeek(o.llm, data)
      status = 'done'
    } catch {
      status = 'failed'
    }
  }
  return { week_start: weekStart, data, analysis, analysis_status: status, markdown: renderMarkdown(data, analysis, status, DASHBOARD_URL) }
}

export type RunResult = { ok: true; week_start: string; analysis: WeeklyReport['analysis_status']; items: number; emailed: boolean; stored_file: boolean; skipped?: 'already_sent' }

// The whole Monday job: skip if this week was already emailed (cron retries), build, save the row, store a copy in
// brain-files, email the owner. Storage and email are best effort; the report row is the source of truth for the dashboard.
export async function runWeeklyReport(o: GenerateOptions & { client: SupabaseClient; send?: SendFn; env?: Record<string, string | undefined>; sendEmail?: boolean; force?: boolean }): Promise<RunResult> {
  const week = weekStartOf(o.weekStart ? new Date(`${o.weekStart}T12:00:00Z`) : (o.now ?? new Date()))
  if (!o.force) {
    const existing = await getReport(o.client, week)
    if (existing?.emailed_at) return { ok: true, week_start: week, analysis: 'skipped', items: 0, emailed: true, stored_file: false, skipped: 'already_sent' }
  }
  const report = await buildWeeklyReport({ ...o, weekStart: week })
  await saveWeeklyReport(o.client, {
    week_start: report.week_start,
    summary_md: report.markdown,
    data: { ...report.data, analysis: report.analysis, analysis_status: report.analysis_status } as unknown as Record<string, unknown>,
  })
  let stored = false
  try {
    await saveFile(o.client, { department: 'marketing-insights', title: `Monday report ${report.week_start}`, mime: 'text/markdown', content: report.markdown, source: 'weekly-report', filename: `monday-report-${report.week_start}.md` })
    stored = true
  } catch { /* the dashboard copy exists; storage is a bonus */ }
  let emailed = false
  const to = ownerEmail(o.env ?? process.env)
  if (o.sendEmail !== false && o.send && to) {
    emailed = await sendReportEmail({ send: o.send, to, weekStart: report.week_start, markdown: report.markdown })
    if (emailed) await markReportEmailed(o.client, report.week_start).catch(() => false)
  }
  return { ok: true, week_start: report.week_start, analysis: report.analysis_status, items: report.analysis?.items.length ?? 0, emailed, stored_file: stored }
}
