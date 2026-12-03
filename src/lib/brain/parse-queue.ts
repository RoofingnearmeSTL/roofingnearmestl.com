import type { QueueArea, QueueItem, QueueLane, QueueStatus } from '../data-store/automation-types'

// Parses Brain-Data queue/queue.json: { version: 1, updated, items: QueueItem[] } (snake_case keys = work_queue content
// columns). Pure. Bad items are skipped and counted, never thrown; a wrong/missing envelope is { ok: false }.

export const QUEUE_PATH = 'queue/queue.json'
export const QUEUE_MAX_ITEMS = 500

const ID_RE = /^(?:[A-Z]{1,6}-[0-9]{1,5}|[A-Z]{2,8})$/
const AREAS: readonly QueueArea[] = ['website', 'ads', 'tracking', 'data', 'brain', 'reports', 'social', 'gbp', 'ops']
const LANES: readonly QueueLane[] = ['auto', 'fact', 'decision', 'external']
const STATUSES: readonly QueueStatus[] = ['queued', 'in_progress', 'shipped', 'done', 'blocked', 'declined', 'needs_fact', 'needs_decision']
const FACT_KEY_RE = /^[a-z0-9_]{1,60}$/

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t === '' ? null : t.slice(0, max)
}
const list = (v: unknown, maxItems: number, maxLen: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, maxItems).map((x) => x.trim().slice(0, maxLen)) : []

export type ParsedQueue =
  | { ok: true; items: QueueItem[]; skipped: number; updated: string | null }
  | { ok: false; reason: 'invalid_json' | 'not_object' | 'bad_version' | 'no_items' }

export function parseQueueItem(raw: unknown): QueueItem | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const id = typeof r.id === 'string' ? r.id.trim() : ''
  const title = str(r.title, 300)
  if (!ID_RE.test(id) || !title) return null
  const area = typeof r.area === 'string' && (AREAS as readonly string[]).includes(r.area) ? (r.area as QueueArea) : null
  if (!area) return null
  const lane = typeof r.lane === 'string' && (LANES as readonly string[]).includes(r.lane) ? (r.lane as QueueLane) : null
  if (!lane) return null
  const status = typeof r.status === 'string' && (STATUSES as readonly string[]).includes(r.status) ? (r.status as QueueStatus) : 'queued'
  const p = typeof r.priority === 'number' && Number.isFinite(r.priority) ? Math.trunc(r.priority) : 3
  return {
    id,
    title,
    detail: str(r.detail, 4000),
    evidence: str(r.evidence, 4000),
    source: str(r.source, 300),
    area,
    lane,
    priority: Math.min(5, Math.max(1, p)),
    status,
    facts_needed: list(r.facts_needed, 20, 60).filter((k) => FACT_KEY_RE.test(k)),
    decision_question: str(r.decision_question, 1000),
    target_files: list(r.target_files, 50, 200),
    verify: str(r.verify, 2000),
    metric: str(r.metric, 500),
    links: list(r.links, 20, 300),
    wp: str(r.wp, 20),
  }
}

export function parseQueue(text: string): ParsedQueue {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'invalid_json' }
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { ok: false, reason: 'not_object' }
  const o = json as Record<string, unknown>
  if (o.version !== 1) return { ok: false, reason: 'bad_version' }
  if (!Array.isArray(o.items)) return { ok: false, reason: 'no_items' }
  const seen = new Set<string>()
  const items: QueueItem[] = []
  let skipped = 0
  for (const raw of o.items.slice(0, QUEUE_MAX_ITEMS)) {
    const item = parseQueueItem(raw)
    if (!item || seen.has(item.id)) {
      skipped++
      continue
    }
    seen.add(item.id)
    items.push(item)
  }
  skipped += Math.max(0, o.items.length - QUEUE_MAX_ITEMS)
  return { ok: true, items, skipped, updated: str(o.updated, 40) }
}
