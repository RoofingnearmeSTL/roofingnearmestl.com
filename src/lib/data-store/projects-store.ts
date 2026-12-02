import type { ProjectPhoto, ProjectRow, ProjectState } from './automation-types'
import { StoreError } from './errors'
import { cap, capOrNull, check, nowIso, type Client } from './store-util'

// site_projects: published job pages. Rules enforced here (the first also by a database check constraint):
//  - nothing is published without permission_confirmed (the homeowner's written OK);
//  - Illinois and Metro projects can never be roofing (AGENTS.md section 1; roofing projects are Missouri only);
//  - photos are stored in the private "site-projects" bucket and served only for published projects through a route.
// Photo paths and captions must contain no street address or GPS: the publish step (WP-J) strips EXIF before upload.

export const PROJECTS_BUCKET = 'site-projects'
const COLS = 'slug,title,state,service,summary,photos,permission_confirmed,permission_note,published,published_at,created_at'
export const PROJECT_SLUG_RE = /^[a-z0-9-]{1,80}$/
const STATES: readonly ProjectState[] = ['MO', 'IL', 'METRO']

export type ProjectInput = {
  slug: string
  title: string
  state: ProjectState
  service: string
  summary?: string
  photos?: ProjectPhoto[]
}

// IL (and METRO, which is the universal example for both states) may never show a roofing job.
export function projectRuleError(state: string, service: string): string | null {
  if (!STATES.includes(state as ProjectState)) return 'bad_state'
  if ((state === 'IL' || state === 'METRO') && /roof/i.test(service)) return 'il_roofing_blocked'
  return null
}

const cleanPhotos = (v: unknown): ProjectPhoto[] =>
  Array.isArray(v)
    ? v
        .filter((p): p is ProjectPhoto => !!p && typeof (p as ProjectPhoto).path === 'string' && !/(^|\/)\.\.(\/|$)/.test((p as ProjectPhoto).path))
        .slice(0, 40)
        .map((p) => ({ path: p.path.slice(0, 300), caption: cap(p.caption, 300), stage: cap(p.stage, 40) }))
    : []

// Create or update a DRAFT project (never touches published / permission fields).
export async function saveProject(client: Client, input: ProjectInput): Promise<ProjectRow> {
  if (!PROJECT_SLUG_RE.test(input.slug)) throw new StoreError('save project', 'bad_slug')
  const ruleErr = projectRuleError(input.state, input.service)
  if (ruleErr) throw new StoreError('save project', ruleErr)
  const title = cap(input.title, 200)
  if (!title) throw new StoreError('save project', 'bad_title')
  const row = { slug: input.slug, title, state: input.state, service: cap(input.service, 80), summary: cap(input.summary, 4000), photos: cleanPhotos(input.photos) }
  const { data, error } = await client.from('site_projects').upsert(row, { onConflict: 'slug' }).select(COLS)
  check('save project', error)
  return ((data ?? [])[0] ?? row) as unknown as ProjectRow
}

export async function setProjectPermission(client: Client, slug: string, confirmed: boolean, note?: string | null): Promise<ProjectRow | null> {
  if (!PROJECT_SLUG_RE.test(slug)) return null
  // withdrawing permission also unpublishes
  const patch: Record<string, unknown> = { permission_confirmed: confirmed === true, permission_note: capOrNull(note, 500) }
  if (confirmed !== true) Object.assign(patch, { published: false, published_at: null })
  const { data, error } = await client.from('site_projects').update(patch).eq('slug', slug).select(COLS)
  check('update project', error)
  return ((data ?? [])[0] as unknown as ProjectRow | undefined) ?? null
}

export type PublishResult = { ok: true; project: ProjectRow } | { ok: false; reason: 'not_found' | 'permission_not_confirmed' | 'il_roofing_blocked' }

// Publish only when permission_confirmed is true. The update itself filters on permission_confirmed, so a race cannot publish.
export async function publishProject(client: Client, slug: string): Promise<PublishResult> {
  if (!PROJECT_SLUG_RE.test(slug)) return { ok: false, reason: 'not_found' }
  const current = await getProject(client, slug)
  if (!current) return { ok: false, reason: 'not_found' }
  if (projectRuleError(current.state, current.service)) return { ok: false, reason: 'il_roofing_blocked' }
  if (!current.permission_confirmed) return { ok: false, reason: 'permission_not_confirmed' }
  const { data, error } = await client
    .from('site_projects')
    .update({ published: true, published_at: nowIso() })
    .eq('slug', slug)
    .eq('permission_confirmed', true)
    .select(COLS)
  check('publish project', error)
  const row = (data ?? [])[0] as unknown as ProjectRow | undefined
  return row ? { ok: true, project: row } : { ok: false, reason: 'permission_not_confirmed' }
}

export async function unpublishProject(client: Client, slug: string): Promise<boolean> {
  if (!PROJECT_SLUG_RE.test(slug)) return false
  const { data, error } = await client.from('site_projects').update({ published: false, published_at: null }).eq('slug', slug).select('slug')
  check('update project', error)
  return (data ?? []).length > 0
}

export async function getProject(client: Client, slug: string): Promise<ProjectRow | null> {
  if (!PROJECT_SLUG_RE.test(slug)) return null
  const { data, error } = await client.from('site_projects').select(COLS).eq('slug', slug).limit(1)
  check('read project', error)
  return ((data ?? [])[0] as unknown as ProjectRow | undefined) ?? null
}

// Public pages: published AND permission confirmed only.
export async function getPublishedProject(client: Client, slug: string): Promise<ProjectRow | null> {
  if (!PROJECT_SLUG_RE.test(slug)) return null
  const { data, error } = await client.from('site_projects').select(COLS).eq('slug', slug).eq('published', true).eq('permission_confirmed', true).limit(1)
  check('read project', error)
  return ((data ?? [])[0] as unknown as ProjectRow | undefined) ?? null
}

export async function listProjects(client: Client, f: { published?: boolean; state?: ProjectState } = {}): Promise<ProjectRow[]> {
  let q = client.from('site_projects').select(COLS)
  if (f.published !== undefined) q = q.eq('published', f.published)
  if (f.published === true) q = q.eq('permission_confirmed', true)
  if (f.state) q = q.eq('state', f.state)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(500)
  check('read projects', error)
  return (data ?? []) as unknown as ProjectRow[]
}
