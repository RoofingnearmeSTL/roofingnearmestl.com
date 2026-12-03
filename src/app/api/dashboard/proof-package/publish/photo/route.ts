import { NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { serverSupabase } from '@/lib/data-store/server-client'
import { storeProjectPhoto } from '@/lib/proof-package/publish-run'
import { MAX_PHOTO_BYTES } from '@/lib/proof-package/publish'
import { projects } from '@/lib/projects'
import { guard } from '@/lib/cockpit/auth'

// Stores ONE photo for a project that is being published. Body = the JPEG bytes. Query: slug, n (1-based).
// Behind the dashboard password (src/proxy.ts matches /api/dashboard/*) and the cockpit write guard for uploads (x-cockpit
// header + same-site; the body is the photo). Metadata (EXIF/GPS) is stripped before storing.
export const runtime = 'nodejs'
const reserved = projects.map((p) => p.slug)
const MESSAGES: Record<string, string> = {
  bad_slug: 'The page name is not valid. Reload the page.',
  bad_photo: 'That photo is empty.',
  too_large: 'That photo is too big. Try a smaller one.',
  not_jpeg: 'That photo could not be read as a JPEG.',
  slug_taken: 'That page name is already published. Reload the page.',
  upload_failed: 'The photo could not be saved. Try again.',
}

export async function POST(req: Request) {
  const g = guard(req, { write: true, upload: true })
  if (!g.ok) return g.response
  const client = serverSupabase(process.env)
  if (!client) return NextResponse.json({ ok: false, error: 'Publishing is not set up yet (database settings missing).' }, { status: 503 })
  const url = new URL(req.url)
  const slug = url.searchParams.get('slug') ?? ''
  const n = Number(url.searchParams.get('n') ?? '1')
  if (!Number.isInteger(n) || n < 1 || n > 99) return NextResponse.json({ ok: false, error: MESSAGES.bad_photo }, { status: 400 })
  const declared = Number(req.headers.get('content-length') ?? '0')
  if (declared > MAX_PHOTO_BYTES) return NextResponse.json({ ok: false, error: MESSAGES.too_large }, { status: 413 })
  try {
    const bytes = new Uint8Array(await req.arrayBuffer())
    const r = await storeProjectPhoto(client, slug, n, bytes, randomBytes(4).toString('hex'), reserved)
    if (!r.ok) return NextResponse.json({ ok: false, error: MESSAGES[r.reason] }, { status: r.reason === 'upload_failed' ? 500 : 400 })
    return NextResponse.json({ ok: true, path: r.path })
  } catch {
    return NextResponse.json({ ok: false, error: MESSAGES.upload_failed }, { status: 500 })
  }
}
