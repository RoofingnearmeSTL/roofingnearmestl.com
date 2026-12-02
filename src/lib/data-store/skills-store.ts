import type { SkillRow } from './automation-types'
import { StoreError } from './errors'
import { cap, check, nowIso, type Client } from './store-util'

// brain_skills: "remember this as a skill" prompt flows. Saved by name (upsert); archived instead of deleted.

export const SKILL_NAME_RE = /^[a-z0-9-]{1,60}$/
const COLS = 'id,name,department,description,when_to_use,steps,created_at,updated_at,archived'
const DEPT_RE = /^[a-z0-9-]{1,60}$/

export type SkillInput = { name: string; description?: string; when_to_use?: string; steps: string; department?: string | null }

// Create or replace a skill by name (and un-archive it).
export async function saveSkill(client: Client, input: SkillInput): Promise<SkillRow> {
  if (typeof input.name !== 'string' || !SKILL_NAME_RE.test(input.name)) throw new StoreError('save skill', 'bad_name')
  const steps = cap(input.steps, 12000)
  if (!steps) throw new StoreError('save skill', 'bad_steps')
  const row = {
    name: input.name,
    department: input.department && DEPT_RE.test(input.department) ? input.department : null,
    description: cap(input.description, 500),
    when_to_use: cap(input.when_to_use, 1000),
    steps,
    updated_at: nowIso(),
    archived: false,
  }
  const { data, error } = await client.from('brain_skills').upsert(row, { onConflict: 'name' }).select(COLS)
  check('save skill', error)
  return ((data ?? [])[0] ?? row) as unknown as SkillRow
}

export async function listSkills(client: Client, f: { department?: string; includeArchived?: boolean } = {}): Promise<SkillRow[]> {
  let q = client.from('brain_skills').select(COLS)
  if (f.department) q = q.eq('department', f.department)
  if (!f.includeArchived) q = q.eq('archived', false)
  const { data, error } = await q.order('name', { ascending: true }).limit(500)
  check('read skills', error)
  return (data ?? []) as unknown as SkillRow[]
}

export async function getSkill(client: Client, name: string): Promise<SkillRow | null> {
  if (!SKILL_NAME_RE.test(name)) return null
  const { data, error } = await client.from('brain_skills').select(COLS).eq('name', name).eq('archived', false).limit(1)
  check('read skill', error)
  return ((data ?? [])[0] as unknown as SkillRow | undefined) ?? null
}

export async function archiveSkill(client: Client, name: string): Promise<boolean> {
  if (!SKILL_NAME_RE.test(name)) return false
  const { data, error } = await client.from('brain_skills').update({ archived: true, updated_at: nowIso() }).eq('name', name).select('id')
  check('archive skill', error)
  return (data ?? []).length > 0
}
