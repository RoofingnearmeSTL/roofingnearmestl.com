// Shapes of the Monday report. The report is built from numbers already in our own database (metrics_daily, work_queue,
// autoship_runs, competitor_changes counts, lead COUNTS): no lead rows, no names, no scraped text.

export type MetricSummary = {
  source: string
  metric: string
  agg: 'sum' | 'avg'
  this_week: number
  prev_week: number | null
  change_pct: number | null
  days: number
}

export type ScanSummary = {
  company: string
  name: string
  scan_date: string
  pages_before: number | null
  pages_now: number | null
  added: number
  removed: number
}

export type QueueBrief = { id: string; title: string; area: string; priority: number; question?: string; facts_needed?: string[] }

export type QueueSummary = {
  total: number
  by_status: Record<string, number>
  ready_to_ship: QueueBrief[]
  waiting_for_facts: QueueBrief[]
  waiting_for_decisions: QueueBrief[]
  external_setup: QueueBrief[]
  done_this_week: QueueBrief[]
}

export type AutoshipSummary = {
  shipped: { queue_id: string; state: string; pr_number: number | null; at: string }[]
  rolled_back: { queue_id: string; at: string }[]
  failed: { queue_id: string; detail: string | null }[]
  shadow: number
  paused: boolean
}

export type WeeklyData = {
  week_start: string
  window: { from: string; to: string; prev_from: string }
  metrics: MetricSummary[]
  metrics_note: string | null
  scans: ScanSummary[]
  queue: QueueSummary
  autoship: AutoshipSummary
  leads: { this_week: number; prev_week: number | null; test_excluded: number } | null
  gaps: string[]
}

export type ReportItem = { decision: string; evidence: string; cost: string; verify: string; lane?: string; flags?: string[] }
export type Analysis = { headline: string; items: ReportItem[]; watch: string[]; critic_notes: string[]; dropped: { decision: string; reason: string }[] }

export type WeeklyReport = { week_start: string; data: WeeklyData; analysis: Analysis | null; analysis_status: 'done' | 'skipped' | 'failed'; markdown: string }
