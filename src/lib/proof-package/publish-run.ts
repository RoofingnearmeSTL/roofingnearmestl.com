// Server side of "Publish to website": store one photo, then save + publish the project. Takes a Supabase client
// (injected, so tests use a fake). Only fixed, safe strings leave this module.
import type { SupabaseClient } from '@supabase/supabase-js'
import { PROJECTS_BUCKET, getProject, publishProject, saveProject, setProjectPermission, unpublishProject } from '../data-store/projects-store'
import { hasJpegMetadata, MAX_PHOTO_BYTES, PHOTO_PATH_RE, SLUG_RE, photoPath, stripJpegMetadata, validatePublish, type PublishInput, type ValidateOptions } from './publish'

export type PhotoResult = { ok: true; path: string; bytes: number } | { ok: false; reason: 'bad_slug' | 'bad_photo' | 'too_large' | 'not_jpeg' | 'slug_taken' | 'upload_failed' }

// Strip metadata, then store at <slug>/<n>-<random>.jpg in the private bucket.
export async function storeProjectPhoto(client: SupabaseClient, slug: string, n: number, bytes: Uint8Array, hex8: string, reserved: readonly string[] = []): Promise<PhotoResult> {
  if (!SLUG_RE.test(slug) || reserved.includes(slug)) return { ok: false, reason: 'bad_slug' }
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return { ok: false, reason: 'bad_photo' }
  if (bytes.length > MAX_PHOTO_BYTES) return { ok: false, reason: 'too_large' }
  const clean = stripJpegMetadata(bytes)
  if (!clean || hasJpegMetadata(clean)) return { ok: false, reason: 'not_jpeg' }
  // A slug that already belongs to a published project cannot receive new photos here.
  const existing = await getProject(client, slug).catch(() => null)
  if (existing?.published) return { ok: false, reason: 'slug_taken' }
  const path = photoPath(slug, n, hex8)
  const up = await client.storage.from(PROJECTS_BUCKET).upload(path, clean, { contentType: 'image/jpeg', upsert: false })
  return up.error ? { ok: false, reason: 'upload_failed' } : { ok: true, path, bytes: clean.length }
}

export type PublishOutcome =
  | { ok: true; slug: string; url: string }
  | { ok: false; errors: string[] }

// Validate everything, check the photos are really in the bucket, save the draft, record permission, publish.
export async function publishFromUpload(client: SupabaseClient, input: PublishInput, opts: ValidateOptions = {}): Promise<PublishOutcome> {
  const v = validatePublish(input, opts)
  if (!v.ok) return { ok: false, errors: v.errors }
  const c = v.clean
  const existing = await getProject(client, c.slug)
  if (existing?.published) return { ok: false, errors: ['That page name is already published. Reload the page and start again.'] }
  const listed = await client.storage.from(PROJECTS_BUCKET).list(c.slug, { limit: 100 })
  const have = new Set((listed.data ?? []).map((f: { name: string }) => `${c.slug}/${f.name}`))
  const missing = c.photos.filter((p) => !PHOTO_PATH_RE.test(p.path) || !have.has(p.path))
  if (listed.error || missing.length) return { ok: false, errors: ['A photo did not finish uploading. Add the photos again.'] }

  await saveProject(client, { slug: c.slug, title: c.title, state: c.state, service: c.service, summary: c.summary, photos: c.photos })
  await setProjectPermission(client, c.slug, true, c.permission_note || 'Homeowner written OK confirmed on the publish form')
  const res = await publishProject(client, c.slug)
  if (!res.ok) return { ok: false, errors: [res.reason === 'il_roofing_blocked' ? 'Roofing jobs can only be shown for Missouri.' : 'Permission was not recorded, so nothing was published.'] }
  return { ok: true, slug: c.slug, url: `/projects/${c.slug}` }
}

export async function takeDown(client: SupabaseClient, slug: string): Promise<boolean> {
  return unpublishProject(client, slug)
}
