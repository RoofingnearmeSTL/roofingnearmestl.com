import type { FileRow } from './automation-types'
import { StoreError, safeCode } from './errors'
import { cap, check, clampInt, type Client } from './store-util'

// brain_files + the private Storage bucket "brain-files": scrape output, reports and exports live in the cloud, not on
// a laptop. Files are never public; read them through signedUrl() (short-lived link).

export const BRAIN_BUCKET = 'brain-files'
const COLS = 'id,department,storage_path,title,mime,bytes,source,created_at'
const DEPT_RE = /^[a-z0-9-]{1,60}$/
export const MAX_FILE_BYTES = 25 * 1024 * 1024

export type FileInput = {
  department: string
  title: string
  mime?: string
  content: string | Uint8Array
  source?: string
  filename?: string
}

const safeName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80) || 'file'

// Upload to Storage, then index in brain_files. Path: <department>/<yyyy-mm-dd>/<uuid>-<filename>. If indexing fails the
// uploaded object is removed (best effort). Returns the index row.
export async function saveFile(client: Client, input: FileInput, now: Date = new Date()): Promise<FileRow> {
  if (!DEPT_RE.test(input.department)) throw new StoreError('save file', 'bad_department')
  const title = cap(input.title, 300)
  if (!title) throw new StoreError('save file', 'bad_title')
  const body = typeof input.content === 'string' ? new TextEncoder().encode(input.content) : input.content
  if (body.byteLength > MAX_FILE_BYTES) throw new StoreError('save file', 'too_large')
  const mime = cap(input.mime, 120) || 'application/octet-stream'
  const storage_path = `${input.department}/${now.toISOString().slice(0, 10)}/${globalThis.crypto.randomUUID()}-${safeName(input.filename ?? title)}`

  const up = await client.storage.from(BRAIN_BUCKET).upload(storage_path, body, { contentType: mime, upsert: false })
  if (up.error) {
    const e = up.error as { statusCode?: unknown; status?: unknown; code?: unknown }
    throw new StoreError('upload file', safeCode(e.statusCode ?? e.status ?? e.code))
  }
  const row = { department: input.department, storage_path, title, mime, bytes: body.byteLength, source: cap(input.source, 120) || null }
  const { data, error } = await client.from('brain_files').insert(row).select(COLS)
  if (error) {
    await client.storage.from(BRAIN_BUCKET).remove([storage_path]).catch(() => undefined)
    check('save file', error)
  }
  return ((data ?? [])[0] ?? row) as unknown as FileRow
}

export async function listFiles(client: Client, f: { department?: string; limit?: number } = {}): Promise<FileRow[]> {
  let q = client.from('brain_files').select(COLS)
  if (f.department) q = q.eq('department', f.department)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(clampInt(f.limit, 100, 1, 500))
  check('read files', error)
  return (data ?? []) as unknown as FileRow[]
}

// Short-lived download link for a path that exists in brain_files. null when the path is not indexed or signing fails.
export async function signedUrl(client: Client, storagePath: string, expiresInSeconds = 600): Promise<string | null> {
  if (typeof storagePath !== 'string' || storagePath.length > 400 || /(^|\/)\.\.(\/|$)/.test(storagePath)) return null
  const { data, error } = await client.from('brain_files').select('id').eq('storage_path', storagePath).limit(1)
  check('read files', error)
  if (!(data ?? []).length) return null
  const signed = await client.storage.from(BRAIN_BUCKET).createSignedUrl(storagePath, clampInt(expiresInSeconds, 600, 30, 3600))
  return signed.error ? null : (signed.data?.signedUrl ?? null)
}
