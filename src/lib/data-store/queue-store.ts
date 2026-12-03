import type { QueueItem, QueueRow } from './automation-types'
import { StoreError } from './errors'
import { FACT_KEY_RE, isFactSet, setFact, setFactValues } from './facts-store'
import { check, chunks, clampInt, nowIso, type Client } from './store-util'

// work_queue: the single queue. Content columns come from Brain-Data queue/queue.json via upsertQueueFromBrain (which
// never writes the runtime columns). Runtime columns are written by the cockpit and autoship through the functions here.
//
// "ready" rule (runtime_status = 'ready'): an item that needs a decision has Mike's yes (needsDecision: on the fact lane the
// decision_question is just the fact's prompt, answered by the fact itself), every key in facts_needed is set in site_facts, and its lane is
// not 'external'. answerFact and decideQueueItem re-evaluate it, so autoship only has to call nextAutoItem.
// Autoship builds website code only (AUTOSHIP_AREAS, mirrors scripts/autoship/config.mjs).

export const QUEUE_ID_RE = /^(?:[A-Z]{1,6}-[0-9]{1,5}|[A-Z]{2,8})$/
export const AUTOSHIP_AREAS: readonly string[] = ['website']

const CONTENT_COLS =
  'id,title,detail,evidence,source,area,lane,priority,status,facts_needed,decision_question,target_files,verify,metric,links,wp'
const RUNTIME_COLS = 'decision,decided_by,decided_at,runtime_status,pr_url,shipped_at,note'
export const QUEUE_COLS = `${CONTENT_COLS},${RUNTIME_COLS},origin,synced_at,updated_at`

export type QueueFilter = { status?: string | string[]; lane?: string; area?: string; wp?: string; limit?: number }

// List queue rows, ordered priority (1 = most urgent) then id.
export async function listQueue(client: Client, f: QueueFilter = {}): Promise<QueueRow[]> {
  let q = client.from('work_queue').select(QUEUE_COLS)
  if (Array.isArray(f.status)) q = q.in('status', f.status)
  else if (f.status) q = q.eq('status', f.status)
  if (f.lane) q = q.eq('lane', f.lane)
  if (f.area) q = q.eq('area', f.area)
  if (f.wp) q = q.eq('wp', f.wp)
  const { data, error } = await q.order('priority', { ascending: true }).order('id', { ascending: true }).limit(clampInt(f.limit, 500, 1, 1000))
  check('read queue', error)
  return (data ?? []) as unknown as QueueRow[]
}

export async function getQueueItem(client: Client, id: string): Promise<QueueRow | null> {
  if (!QUEUE_ID_RE.test(id)) return null
  const { data, error } = await client.from('work_queue').select(QUEUE_COLS).eq('id', id).limit(1)
  check('read queue item', error)
  return ((data ?? [])[0] as unknown as QueueRow | undefined) ?? null
}

// Load items parsed from Brain-Data queue/queue.json. Writes ONLY content columns + origin/synced_at/updated_at, so
// decision, decided_*, runtime_status, pr_url, shipped_at and note survive every sync. Invalid ids are dropped.
export async function upsertQueueFromBrain(client: Client, items: QueueItem[], now: string = nowIso()): Promise<{ upserted: number; dropped: number }> {
  const valid = items.filter((i) => i && typeof i.id === 'string' && QUEUE_ID_RE.test(i.id) && typeof i.title === 'string' && i.title.trim() !== '')
  const rows = valid.map((i) => ({
    id: i.id,
    title: i.title,
    detail: i.detail ?? null,
    evidence: i.evidence ?? null,
    source: i.source ?? null,
    area: i.area,
    lane: i.lane,
    priority: i.priority,
    status: i.status,
    facts_needed: i.facts_needed ?? [],
    decision_question: i.decision_question ?? null,
    target_files: i.target_files ?? [],
    verify: i.verify ?? null,
    metric: i.metric ?? null,
    links: i.links ?? [],
    wp: i.wp ?? null,
    origin: 'brain-data' as const,
    synced_at: now,
    updated_at: now,
  }))
  for (const batch of chunks(rows, 100)) {
    const { error } = await client.from('work_queue').upsert(batch, { onConflict: 'id' })
    check('save queue', error)
  }
  return { upserted: rows.length, dropped: items.length - valid.length }
}

async function patchRuntime(client: Client, id: string, patch: Record<string, unknown>): Promise<QueueRow | null> {
  if (!QUEUE_ID_RE.test(id)) return null
  const { data, error } = await client.from('work_queue').update({ ...patch, updated_at: nowIso() }).eq('id', id).select(QUEUE_COLS)
  check('update queue item', error)
  return ((data ?? [])[0] as unknown as QueueRow | undefined) ?? null
}

// Does this item wait for Mike's yes? Always on the decision lane; never on the fact lane (there decision_question is the
// fact's prompt, answered by setting the fact); on other lanes only when a question is attached.
export function needsDecision(item: Pick<QueueRow, 'lane' | 'decision_question'>): boolean {
  if (item.lane === 'decision') return true
  if (item.lane === 'fact') return false
  return !!item.decision_question
}

// Is this item eligible to be built right now (see the "ready" rule above)?
export function isReadyToBuild(item: QueueRow, facts: Record<string, unknown>): boolean {
  if (item.lane === 'external') return false
  if (item.decision === 'no') return false
  if (needsDecision(item) && item.decision !== 'yes') return false
  return (item.facts_needed ?? []).every((k) => isFactSet(facts[k]))
}

// Re-evaluate one item after a fact or decision changed; marks it 'ready' when it newly qualifies. Never downgrades an
// item that is already building/shipped/failed/rolled_back.
async function refreshReady(client: Client, id: string): Promise<QueueRow | null> {
  const item = await getQueueItem(client, id)
  if (!item) return null
  if (item.runtime_status && item.runtime_status !== 'ready') return item
  if (['done', 'shipped', 'declined'].includes(item.status)) return item
  // an untouched auto item with nothing to wait for is picked as it is; one that waits for facts is marked ready below
  if (item.lane === 'auto' && item.status === 'queued' && !item.decision_question && (item.facts_needed ?? []).length === 0) return item
  if (isReadyToBuild(item, await setFactValues(client))) {
    return item.runtime_status === 'ready' ? item : await patchRuntime(client, id, { runtime_status: 'ready' })
  }
  return item
}

// Mike answered a fact: store it in site_facts, then mark every queue item that was waiting on it (and is now complete) ready.
// Returns the ids that became ready.
export async function answerFact(client: Client, key: string, value: unknown, by: string, note?: string | null): Promise<{ fact: string; ready: string[] }> {
  if (!FACT_KEY_RE.test(key)) throw new StoreError('save fact', 'bad_key')
  await setFact(client, key, value, by, note)
  const { data, error } = await client.from('work_queue').select('id').contains('facts_needed', [key])
  check('read queue', error)
  const ready: string[] = []
  for (const r of (data ?? []) as { id: string }[]) {
    const before = await getQueueItem(client, r.id)
    const after = await refreshReady(client, r.id)
    if (after?.runtime_status === 'ready' && before?.runtime_status !== 'ready') ready.push(r.id)
  }
  return { fact: key, ready }
}

// Mike's yes/no on a decision item. `by` is the role/user. Returns the updated row, or null for an unknown id.
export async function decideQueueItem(client: Client, id: string, decision: 'yes' | 'no', by: string): Promise<QueueRow | null> {
  if (decision !== 'yes' && decision !== 'no') throw new StoreError('decide queue item', 'bad_decision')
  const patch: Record<string, unknown> = { decision, decided_by: String(by).slice(0, 60), decided_at: nowIso() }
  if (decision === 'no') patch.runtime_status = 'declined'
  else {
    // a yes after an earlier no: lift the 'declined' so the item can become ready again
    const before = await getQueueItem(client, id)
    if (before?.runtime_status === 'declined') patch.runtime_status = null
  }
  const row = await patchRuntime(client, id, patch)
  if (!row) return null
  return decision === 'yes' ? await refreshReady(client, id) : row
}

export type RuntimePatch = { runtime_status?: string | null; pr_url?: string | null; shipped_at?: string | null; note?: string | null }

// Autoship/cockpit write-back. Only the four runtime fields are accepted; everything else in `patch` is ignored.
export async function setQueueRuntime(client: Client, id: string, patch: RuntimePatch): Promise<QueueRow | null> {
  const out: Record<string, unknown> = {}
  if ('runtime_status' in patch) out.runtime_status = patch.runtime_status ? String(patch.runtime_status).slice(0, 40) : null
  if ('pr_url' in patch) out.pr_url = patch.pr_url ? String(patch.pr_url).slice(0, 300) : null
  if ('shipped_at' in patch) out.shipped_at = patch.shipped_at ?? null
  if ('note' in patch) out.note = patch.note ? String(patch.note).slice(0, 2000) : null
  if (Object.keys(out).length === 0) return getQueueItem(client, id)
  return patchRuntime(client, id, out)
}

// The next item autoship should build: website items that are runtime 'ready', or lane 'auto' + status 'queued' items nobody
// has touched (runtime_status null) whose facts, if any, are all set. Lowest priority number first, then id. null when
// nothing is eligible. (Autoship's own pick also waits until a fact is synced into src/lib/facts.ts.)
export async function nextAutoItem(client: Client): Promise<QueueRow | null> {
  const rows = await listQueue(client, { status: ['queued', 'needs_fact', 'needs_decision'], limit: 1000 })
  const needsFacts = rows.some((r) => (r.facts_needed ?? []).length > 0)
  const facts = needsFacts ? await setFactValues(client) : {}
  const eligible = rows.filter((r) => {
    if (r.decision === 'no' || r.lane === 'external' || !AUTOSHIP_AREAS.includes(r.area)) return false
    if (needsDecision(r) && r.decision !== 'yes') return false
    if (r.runtime_status === 'ready') return true
    return r.lane === 'auto' && r.status === 'queued' && !r.runtime_status && (r.facts_needed ?? []).every((k) => isFactSet(facts[k]))
  })
  eligible.sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1))
  return eligible[0] ?? null
}
