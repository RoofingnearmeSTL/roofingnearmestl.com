import type { SiteFactRow } from './automation-types'
import { StoreError } from './errors'
import { check, capOrNull, nowIso, type Client } from './store-util'

// site_facts: facts only Mike can supply. A fact counts as "set" when its value is not null (see isFactSet).
// Autoship mirrors these rows into src/lib/facts.ts (SITE_FACTS).

const COLS = 'key,value,note,set_by,set_at'
export const FACT_KEY_RE = /^[a-z0-9_]{1,60}$/

export async function listFacts(client: Client): Promise<SiteFactRow[]> {
  const { data, error } = await client.from('site_facts').select(COLS).order('key', { ascending: true })
  check('read facts', error)
  return (data ?? []) as unknown as SiteFactRow[]
}

// Same rule as hasFact() in src/lib/facts.ts for plain values: null/undefined, '' and [] mean "not set".
export function isFactSet(value: unknown): boolean {
  if (value === null || value === undefined) return false
  if (typeof value === 'string') return value.trim() !== ''
  if (Array.isArray(value)) return value.length > 0
  return true
}

// Map of key -> value for facts that are set.
export async function setFactValues(client: Client): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  for (const f of await listFacts(client)) if (isFactSet(f.value)) out[f.key] = f.value
  return out
}

// Create or replace one fact. `by` is who answered (cockpit user role, 'mcp', ...). Returns the stored row.
export async function setFact(client: Client, key: string, value: unknown, by: string, note?: string | null): Promise<SiteFactRow> {
  if (typeof key !== 'string' || !FACT_KEY_RE.test(key)) throw new StoreError('save fact', 'bad_key')
  const row = { key, value: value === undefined ? null : value, note: capOrNull(note, 1000), set_by: capOrNull(by, 60), set_at: nowIso() }
  const { data, error } = await client.from('site_facts').upsert(row, { onConflict: 'key' }).select(COLS)
  check('save fact', error)
  return ((data ?? [])[0] ?? row) as unknown as SiteFactRow
}

// A short note on one fact (the value is untouched), e.g. why the facts job could not put it on the website.
export async function noteFact(client: Client, key: string, note: string | null): Promise<void> {
  if (typeof key !== 'string' || !FACT_KEY_RE.test(key)) throw new StoreError('save fact note', 'bad_key')
  const { error } = await client.from('site_facts').update({ note: capOrNull(note, 1000) }).eq('key', key)
  check('save fact note', error)
}
