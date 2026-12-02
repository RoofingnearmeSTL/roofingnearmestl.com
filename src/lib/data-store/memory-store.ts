import type { MemoryCreatedBy, MemoryKind, MemoryRow } from './automation-types'
import { StoreError } from './errors'
import { listFacts, isFactSet } from './facts-store'
import { listQueue } from './queue-store'
import { cap, check, clampInt, nowIso, strList, type Client } from './store-util'

// brain_memory: facts, decisions, pending changes and preferences that stick across chats. contextPack() renders
// everything a chat needs at the start (company facts, decisions, pending changes, answered site facts, open queue).

export const MEMORY_KINDS: readonly MemoryKind[] = ['fact', 'decision', 'pending_change', 'preference', 'note']
const CREATED_BY: readonly MemoryCreatedBy[] = ['mcp', 'cockpit', 'analyzer', 'sync']
const COLS = 'id,kind,department,title,body,tags,created_by,created_at,updated_at,archived'
const DEPT_RE = /^[a-z0-9-]{1,60}$/
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type MemoryInput = { kind: MemoryKind; title: string; body?: string; department?: string | null; tags?: string[]; created_by?: MemoryCreatedBy }

export async function saveMemory(client: Client, input: MemoryInput): Promise<MemoryRow> {
  if (!MEMORY_KINDS.includes(input.kind)) throw new StoreError('save memory', 'bad_kind')
  const title = cap(input.title, 300)
  if (!title) throw new StoreError('save memory', 'bad_title')
  const department = input.department && DEPT_RE.test(input.department) ? input.department : null
  const row = {
    kind: input.kind,
    department,
    title,
    body: cap(input.body, 8000),
    tags: strList(input.tags, 20, 40),
    created_by: input.created_by && CREATED_BY.includes(input.created_by) ? input.created_by : 'mcp',
  }
  const { data, error } = await client.from('brain_memory').insert(row).select(COLS)
  check('save memory', error)
  return ((data ?? [])[0] ?? row) as unknown as MemoryRow
}

export type MemoryFilter = { kind?: MemoryKind; department?: string; tag?: string; includeArchived?: boolean; limit?: number }

// Newest first. Archived rows are hidden unless includeArchived.
export async function listMemory(client: Client, f: MemoryFilter = {}): Promise<MemoryRow[]> {
  let q = client.from('brain_memory').select(COLS)
  if (f.kind) q = q.eq('kind', f.kind)
  if (f.department) q = q.eq('department', f.department)
  if (f.tag) q = q.contains('tags', [f.tag])
  if (!f.includeArchived) q = q.eq('archived', false)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(clampInt(f.limit, 100, 1, 500))
  check('read memory', error)
  return (data ?? []) as unknown as MemoryRow[]
}

// Soft delete. Returns false when the id does not exist.
export async function archiveMemory(client: Client, id: string): Promise<boolean> {
  if (!ID_RE.test(id)) return false
  const { data, error } = await client.from('brain_memory').update({ archived: true, updated_at: nowIso() }).eq('id', id).select('id')
  check('archive memory', error)
  return (data ?? []).length > 0
}

export type ContextPack = {
  generated_at: string
  memory: Record<MemoryKind, { id: string; title: string; body: string; department: string | null; created_at: string }[]>
  site_facts: Record<string, unknown>
  queue: { counts: Record<string, number>; open_questions: { id: string; title: string; facts_needed: string[] }[]; open_decisions: { id: string; title: string; question: string | null }[] }
  markdown: string
}

const PER_KIND = 30
const MD_MAX = 12000

// Everything a chat should know before answering. `markdown` is the ready-to-inject text; the rest is the same data
// structured. Bounded: 30 memory rows per kind, 12k characters of markdown.
export async function contextPack(client: Client, now: Date = new Date()): Promise<ContextPack> {
  const memory = { fact: [], decision: [], pending_change: [], preference: [], note: [] } as ContextPack['memory']
  const rows = await listMemory(client, { limit: 500 })
  for (const r of rows) {
    const bucket = memory[r.kind]
    if (bucket && bucket.length < PER_KIND) bucket.push({ id: r.id, title: r.title, body: r.body, department: r.department, created_at: r.created_at })
  }
  const site_facts: Record<string, unknown> = {}
  for (const f of await listFacts(client)) if (isFactSet(f.value)) site_facts[f.key] = f.value

  const queueRows = await listQueue(client, { limit: 1000 })
  const counts: Record<string, number> = {}
  for (const r of queueRows) counts[r.runtime_status ?? r.status] = (counts[r.runtime_status ?? r.status] ?? 0) + 1
  const waiting = queueRows.filter((r) => !r.runtime_status && ['needs_fact', 'needs_decision'].includes(r.status))
  const open_questions = waiting
    .filter((r) => r.status === 'needs_fact')
    .map((r) => ({ id: r.id, title: r.title, facts_needed: (r.facts_needed ?? []).filter((k) => !isFactSet(site_facts[k])) }))
  const open_decisions = waiting.filter((r) => r.status === 'needs_decision').map((r) => ({ id: r.id, title: r.title, question: r.decision_question }))

  const md: string[] = [`# Business context (${now.toISOString().slice(0, 10)})`]
  const section = (title: string, items: { title: string; body: string }[]) => {
    if (!items.length) return
    md.push(`\n## ${title}`)
    for (const i of items) md.push(`- ${i.title}${i.body ? `: ${i.body.replace(/\s+/g, ' ').slice(0, 400)}` : ''}`)
  }
  section('Company facts', memory.fact)
  section('Decisions already made', memory.decision)
  section('Pending changes', memory.pending_change)
  section('Preferences', memory.preference)
  const factKeys = Object.keys(site_facts)
  if (factKeys.length) {
    md.push('\n## Answered site facts')
    for (const k of factKeys) md.push(`- ${k}: ${JSON.stringify(site_facts[k]).slice(0, 300)}`)
  }
  md.push('\n## Queue')
  md.push(Object.entries(counts).map(([k, v]) => `${k}: ${v}`).join(', ') || 'empty')
  if (open_questions.length) md.push(`Waiting on facts: ${open_questions.map((q) => `${q.id} (${q.facts_needed.join(', ')})`).join('; ')}`)
  if (open_decisions.length) md.push(`Waiting on a decision: ${open_decisions.map((d) => d.id).join(', ')}`)

  return { generated_at: now.toISOString(), memory, site_facts, queue: { counts, open_questions, open_decisions }, markdown: md.join('\n').slice(0, MD_MAX) }
}
