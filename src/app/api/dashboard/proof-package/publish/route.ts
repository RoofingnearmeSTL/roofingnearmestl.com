import { NextResponse } from 'next/server'
import { serverSupabase } from '@/lib/data-store/server-client'
import { publishFromUpload, takeDown } from '@/lib/proof-package/publish-run'
import { listProjects } from '@/lib/data-store/projects-store'
import { guard } from '@/lib/cockpit/auth'
import { areaNames } from '@/lib/service-areas'
import { projects } from '@/lib/projects'
import type { PublishInput } from '@/lib/proof-package/publish'

// "Publish to website". Behind the dashboard password (src/proxy.ts matches /api/dashboard/*). Every POST also passes the
// cockpit write guard (x-cockpit header, JSON body, same-site): the browser re-sends the saved password on cross-site
// requests, so without it another website could take a published job page down. Owner and staff may publish (T-13:
// simple enough for the office); the homeowner-permission box is still required.
//   POST { action: 'publish', ...fields }  -> validates, records the homeowner permission, publishes. 200 { ok, url } or 400 { errors }.
//   POST { action: 'unpublish', slug }     -> takes the page down (photos stay stored).
//   GET                                     -> the jobs already saved, so they can be taken down.
export const runtime = 'nodejs'
const towns = Object.values(areaNames).map((n) => n.split(',')[0])
const reserved = projects.map((p) => p.slug)
const noDb = () => NextResponse.json({ ok: false, errors: ['Publishing is not set up yet (database settings missing).'] }, { status: 503 })

export async function GET(req: Request) {
  const g = guard(req)
  if (!g.ok) return g.response
  const client = serverSupabase(process.env)
  if (!client) return noDb()
  try {
    const rows = await listProjects(client)
    return NextResponse.json({ ok: true, projects: rows.map((r) => ({ slug: r.slug, title: r.title, state: r.state, published: r.published, publishedAt: r.published_at })) })
  } catch {
    return NextResponse.json({ ok: false, errors: ['Could not read the list of jobs.'] }, { status: 500 })
  }
}

export async function POST(req: Request) {
  const g = guard(req, { write: true })
  if (!g.ok) return g.response
  const client = serverSupabase(process.env)
  if (!client) return noDb()
  let body: Record<string, unknown>
  try { body = (await req.json()) as Record<string, unknown> } catch { return NextResponse.json({ ok: false, errors: ['Bad request.'] }, { status: 400 }) }
  try {
    if (body.action === 'unpublish') {
      const ok = await takeDown(client, typeof body.slug === 'string' ? body.slug : '')
      return NextResponse.json({ ok }, { status: ok ? 200 : 404 })
    }
    const input: PublishInput = {
      slug: String(body.slug ?? ''), title: String(body.title ?? ''), state: String(body.state ?? ''), service: String(body.service ?? ''),
      summary: String(body.summary ?? ''), permission_confirmed: body.permission_confirmed === true, permission_note: String(body.permission_note ?? ''),
      photos: Array.isArray(body.photos) ? (body.photos as PublishInput['photos']) : [],
    }
    const r = await publishFromUpload(client, input, { towns, reservedSlugs: reserved })
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  } catch {
    return NextResponse.json({ ok: false, errors: ['Publishing did not work. Try again in a minute.'] }, { status: 500 })
  }
}
