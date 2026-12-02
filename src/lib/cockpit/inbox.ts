import type { AutoshipRunRow, QueueRow, SiteFactRow, SocialPostRow } from '../data-store/automation-types'
import { isFactSet } from '../data-store/facts-store'
import { needsDecision } from '../data-store/queue-store'
import { OWNER_ONLY_FACTS } from './auth'
import { type Department, inDepartment } from './departments'
import { promptFor, type FactKind } from './facts-form'

// Pure builders for the cockpit home. No I/O: the page loads rows and passes them in.

const CLOSED = new Set(['done', 'shipped', 'declined'])

export type Question = {
  key: string
  label: string
  help: string
  kind: FactKind
  ownerOnly: boolean
  items: { id: string; title: string }[]
}
export type Decision = { id: string; title: string; question: string; detail: string | null; evidence: string | null; priority: number }
export type ShippedChange = {
  queueId: string
  title: string
  state: AutoshipRunRow['state']
  prNumber: number | null
  prUrl: string | null
  at: string
  canUndo: boolean
  undone: boolean
}
export type SocialDraft = { id: string; channel: string; body: string; lintErrors: string[]; scheduledFor: string | null }

export type Inbox = {
  questions: Question[]
  decisions: Decision[]
  shipped: ShippedChange[]
  shadow: number
  paused: boolean
  social: SocialDraft[]
  counts: { questions: number; decisions: number; ready: number; building: number; shipped: number; queued: number }
}

export function buildInbox(
  queue: QueueRow[],
  facts: SiteFactRow[],
  runs: AutoshipRunRow[],
  posts: SocialPostRow[],
  dept: Department,
  now: Date = new Date(),
): Inbox {
  const setFacts = new Set(facts.filter((f) => isFactSet(f.value)).map((f) => f.key))
  const byId = new Map(queue.map((q) => [q.id, q]))
  const open = queue.filter((q) => !CLOSED.has(q.status) && q.decision !== 'no' && inDepartment(dept, q.area))

  const grouped = new Map<string, { id: string; title: string }[]>()
  for (const q of open) {
    for (const key of q.facts_needed ?? []) {
      if (setFacts.has(key)) continue
      const list = grouped.get(key) ?? []
      list.push({ id: q.id, title: q.title })
      grouped.set(key, list)
    }
  }
  const questions: Question[] = [...grouped.entries()]
    .map(([key, items]) => {
      const p = promptFor(key)
      return { key, label: p.label, help: p.help, kind: p.kind, ownerOnly: OWNER_ONLY_FACTS.includes(key), items }
    })
    .sort((a, b) => b.items.length - a.items.length || (a.key < b.key ? -1 : 1))

  // Yes/No cards are for the decision lane only: on the fact lane the decision_question is the fact's prompt, which the
  // question card above answers (a Yes there would record nothing useful).
  const decisions: Decision[] = open
    .filter((q) => needsDecision(q) && q.decision_question && q.decision === null)
    .map((q) => ({ id: q.id, title: q.title, question: q.decision_question as string, detail: q.detail, evidence: q.evidence, priority: q.priority }))
    .sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1))

  // Latest run per queue item decides the card. A rolled_back run after a merged/promoted one means "undone".
  const latest = new Map<string, AutoshipRunRow>()
  for (const r of [...runs].sort((a, b) => (a.created_at < b.created_at ? -1 : 1))) latest.set(r.queue_id, r)
  const shipped: ShippedChange[] = []
  let shadow = 0
  for (const r of latest.values()) {
    if (r.state === 'shadow') { shadow++; continue }
    if (!['merged', 'promoted', 'rolled_back'].includes(r.state)) continue
    const q = byId.get(r.queue_id)
    if (q && !inDepartment(dept, q.area)) continue
    shipped.push({
      queueId: r.queue_id,
      title: q?.title ?? r.queue_id,
      state: r.state,
      prNumber: r.pr_number,
      prUrl: q?.pr_url ?? null,
      at: r.updated_at ?? r.created_at,
      canUndo: r.state === 'merged' || r.state === 'promoted',
      undone: r.state === 'rolled_back',
    })
  }
  shipped.sort((a, b) => (a.at < b.at ? 1 : -1))

  const weekAgo = new Date(now.getTime() - 7 * 86_400_000).toISOString()
  const paused = runs.filter((r) => r.state === 'rolled_back' && r.created_at >= weekAgo).length >= 2

  const social: SocialDraft[] = posts
    .filter((p) => p.status === 'draft')
    .map((p) => ({ id: p.id, channel: p.channel, body: p.body, lintErrors: p.lint_errors ?? [], scheduledFor: p.scheduled_for }))

  const inScope = queue.filter((q) => inDepartment(dept, q.area))
  const counts = {
    questions: questions.length,
    decisions: decisions.length,
    ready: inScope.filter((q) => q.runtime_status === 'ready').length,
    building: inScope.filter((q) => q.runtime_status === 'building').length,
    shipped: inScope.filter((q) => q.status === 'shipped' || q.status === 'done' || q.runtime_status === 'shipped').length,
    queued: inScope.filter((q) => !CLOSED.has(q.status) && q.decision !== 'no').length,
  }
  return { questions, decisions: decisions, shipped: shipped.slice(0, 20), shadow, paused, social, counts }
}
