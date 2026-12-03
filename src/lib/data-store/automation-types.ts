// Row types for every table in supabase/migrations/20261201120000_automation_system.sql. Types only, no runtime code.
// Column names are snake_case exactly as in the database. Other work packages import these; do not edit.

export type QueueArea = 'website' | 'ads' | 'tracking' | 'data' | 'brain' | 'reports' | 'social' | 'gbp' | 'ops'
export type QueueLane = 'auto' | 'fact' | 'decision' | 'external'
export type QueueStatus = 'queued' | 'in_progress' | 'shipped' | 'done' | 'blocked' | 'declined' | 'needs_fact' | 'needs_decision'
export type QueueOrigin = 'brain-data' | 'cockpit' | 'mcp' | 'analyzer'
// runtime_status values in use (the column is free text so new states do not need a migration).
export type RuntimeStatus = 'ready' | 'building' | 'shipped' | 'failed' | 'rolled_back' | 'declined'

// Content columns: what Brain-Data queue/queue.json carries and what the sync overwrites.
export type QueueItem = {
  id: string
  title: string
  detail: string | null
  evidence: string | null
  source: string | null
  area: QueueArea
  lane: QueueLane
  priority: number
  status: QueueStatus
  facts_needed: string[]
  decision_question: string | null
  target_files: string[]
  verify: string | null
  metric: string | null
  links: string[]
  wp: string | null
}

// A full work_queue row: content + runtime columns (never overwritten by the sync) + bookkeeping.
export type QueueRow = QueueItem & {
  decision: 'yes' | 'no' | null
  decided_by: string | null
  decided_at: string | null
  runtime_status: string | null
  pr_url: string | null
  shipped_at: string | null
  note: string | null
  origin: QueueOrigin
  synced_at: string | null
  updated_at: string
}

export type SiteFactRow = { key: string; value: unknown; note: string | null; set_by: string | null; set_at: string }

export type DepartmentRow = { slug: string; name: string; parent: string | null; description: string | null }

export type MemoryKind = 'fact' | 'decision' | 'pending_change' | 'preference' | 'note'
export type MemoryCreatedBy = 'mcp' | 'cockpit' | 'analyzer' | 'sync'
export type MemoryRow = {
  id: string
  kind: MemoryKind
  department: string | null
  title: string
  body: string
  tags: string[]
  created_by: MemoryCreatedBy
  created_at: string
  updated_at: string
  archived: boolean
}

export type SkillRow = {
  id: string
  name: string
  department: string | null
  description: string
  when_to_use: string
  steps: string
  created_at: string
  updated_at: string
  archived: boolean
}

export type FileRow = {
  id: string
  department: string | null
  storage_path: string
  title: string
  mime: string
  bytes: number
  source: string | null
  created_at: string
}

export type ProjectState = 'MO' | 'IL' | 'METRO'
export type ProjectPhoto = { path: string; caption: string; stage: string }
export type ProjectRow = {
  slug: string
  title: string
  state: ProjectState
  service: string
  summary: string
  photos: ProjectPhoto[]
  permission_confirmed: boolean
  permission_note: string | null
  published: boolean
  published_at: string | null
  created_at: string
}

export type SocialChannel = 'facebook' | 'instagram' | 'gbp'
export type SocialStatus = 'draft' | 'scheduled' | 'posted' | 'failed' | 'blocked'
export type SocialPostRow = {
  id: string
  channel: SocialChannel
  body: string
  media: unknown[]
  source_ref: string | null
  status: SocialStatus
  lint_errors: string[]
  scheduled_for: string | null
  posted_at: string | null
  external_id: string | null
  created_at: string
}

export type WeeklyReportRow = {
  id: string
  week_start: string
  summary_md: string
  data: Record<string, unknown>
  emailed_at: string | null
  created_at: string
}

export type AutoshipState = 'planned' | 'building' | 'gates' | 'merged' | 'promoted' | 'rolled_back' | 'failed' | 'shadow'
export type AutoshipRunRow = {
  id: string
  queue_id: string
  branch: string | null
  pr_number: number | null
  state: AutoshipState
  detail: string | null
  created_at: string
  updated_at: string
}

// One row of metrics_daily (exists since the v1 migration). Totals only, never personal data.
export type MetricRow = { metric_date: string; source: string; metric: string; dimension?: string; value: number }

// The columns this system adds to the existing leads table (the table itself is created outside migrations).
export type LeadAutomationColumns = {
  gbraid: string | null
  wbraid: string | null
  referrer: string | null
  zip: string | null
  is_test: boolean
  completion: 'quick' | 'full'
}
