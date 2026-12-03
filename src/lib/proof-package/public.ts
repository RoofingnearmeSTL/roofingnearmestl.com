// Read side for the public site: published projects only, shaped for pages. Never returns the permission note.
// Any database problem returns "nothing" so the public site never breaks because of it.
import type { SupabaseClient } from '@supabase/supabase-js'
import { getPublishedProject, listProjects } from '../data-store/projects-store'
import type { ProjectRow } from '../data-store/automation-types'
import { publicPhotoPath, STATE_LABEL, type PublishState } from './publish'

export type PublicPhoto = { src: string; caption: string; stage: string }
export type PublicProject = {
  slug: string
  title: string
  state: PublishState
  stateLabel: string
  service: string
  summary: string
  photos: PublicPhoto[]
  cover: PublicPhoto | null
  publishedAt: string | null
  filters: string[]
}

export function filtersForService(service: string): string[] {
  const out: string[] = []
  if (/roof/i.test(service)) out.push('Roofing')
  if (/siding|wrap/i.test(service)) out.push('Siding')
  if (/gutter|downspout/i.test(service)) out.push('Gutters')
  if (/soffit|fascia/i.test(service)) out.push('Soffit & Fascia')
  return out.length ? out : ['Siding']
}

export function toPublic(row: ProjectRow): PublicProject {
  const photos = (row.photos ?? []).map((p, i) => ({ src: publicPhotoPath(row.slug, i), caption: p.caption, stage: p.stage }))
  return {
    slug: row.slug, title: row.title, state: row.state, stateLabel: STATE_LABEL[row.state] ?? 'St. Louis Metro', service: row.service,
    summary: row.summary, photos, cover: photos.find((p) => p.stage === 'After') ?? photos[0] ?? null, publishedAt: row.published_at, filters: filtersForService(row.service),
  }
}

export async function loadPublishedProjects(client: SupabaseClient | null): Promise<PublicProject[]> {
  if (!client) return []
  try { return (await listProjects(client, { published: true })).filter((r) => r.permission_confirmed && r.published).map(toPublic) } catch { return [] }
}

export async function loadPublishedProject(client: SupabaseClient | null, slug: string): Promise<PublicProject | null> {
  if (!client) return null
  try { const r = await getPublishedProject(client, slug); return r ? toPublic(r) : null } catch { return null }
}
