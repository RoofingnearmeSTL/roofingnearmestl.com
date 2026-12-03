import type { AutoshipRunRow, AutoshipState } from './automation-types'
import { StoreError } from './errors'
import { capOrNull, check, clampInt, nowIso, type Client } from './store-util'

// autoship_runs: one row per automatic change attempt (plan -> build -> gates -> merged -> promoted, or failed/rolled back).

const COLS = 'id,queue_id,branch,pr_number,state,detail,created_at,updated_at'
const STATES: readonly AutoshipState[] = ['planned', 'building', 'gates', 'merged', 'promoted', 'rolled_back', 'failed', 'shadow']
const QUEUE_ID_RE = /^(?:[A-Z]{1,6}-[0-9]{1,5}|[A-Z]{2,8})$/
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function createAutoshipRun(client: Client, r: { queue_id: string; branch?: string | null; state?: AutoshipState; detail?: string | null; pr_number?: number | null }): Promise<AutoshipRunRow> {
  if (!QUEUE_ID_RE.test(r.queue_id)) throw new StoreError('save run', 'bad_queue_id')
  const state = r.state ?? 'planned'
  if (!STATES.includes(state)) throw new StoreError('save run', 'bad_state')
  const row = { queue_id: r.queue_id, branch: capOrNull(r.branch, 200), pr_number: r.pr_number ?? null, state, detail: capOrNull(r.detail, 2000) }
  const { data, error } = await client.from('autoship_runs').insert(row).select(COLS)
  check('save run', error)
  return ((data ?? [])[0] ?? row) as unknown as AutoshipRunRow
}

export async function updateAutoshipRun(client: Client, id: string, patch: { state?: AutoshipState; detail?: string | null; pr_number?: number | null; branch?: string | null }): Promise<AutoshipRunRow | null> {
  if (!ID_RE.test(id)) return null
  const out: Record<string, unknown> = { updated_at: nowIso() }
  if (patch.state !== undefined) {
    if (!STATES.includes(patch.state)) throw new StoreError('update run', 'bad_state')
    out.state = patch.state
  }
  if (patch.detail !== undefined) out.detail = patch.detail === null ? null : capOrNull(patch.detail, 2000)
  if (patch.pr_number !== undefined) out.pr_number = patch.pr_number
  if (patch.branch !== undefined) out.branch = capOrNull(patch.branch, 200)
  const { data, error } = await client.from('autoship_runs').update(out).eq('id', id).select(COLS)
  check('update run', error)
  return ((data ?? [])[0] as unknown as AutoshipRunRow | undefined) ?? null
}

export async function listAutoshipRuns(client: Client, f: { state?: AutoshipState; queue_id?: string; since?: string; limit?: number } = {}): Promise<AutoshipRunRow[]> {
  let q = client.from('autoship_runs').select(COLS)
  if (f.state) q = q.eq('state', f.state)
  if (f.queue_id) q = q.eq('queue_id', f.queue_id)
  if (f.since) q = q.gte('created_at', f.since)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(clampInt(f.limit, 50, 1, 500))
  check('read runs', error)
  return (data ?? []) as unknown as AutoshipRunRow[]
}

// Rollbacks since a time (e.g. 7 days ago). Autoship pauses itself after 2.
export async function rollbackCount(client: Client, sinceIso: string): Promise<number> {
  return (await listAutoshipRuns(client, { state: 'rolled_back', since: sinceIso, limit: 500 })).length
}
