import { serverSupabase } from '@/lib/data-store/server-client'
import { getPublishedProject, PROJECTS_BUCKET } from '@/lib/data-store/projects-store'

// Photos of PUBLISHED projects only (the bucket is private). Unknown, unpublished or unconfirmed -> plain 404.
export const runtime = 'nodejs'
const notFound = () => new Response('Not found', { status: 404 })

export async function GET(_req: Request, ctx: { params: Promise<{ slug: string; n: string }> }) {
  const { slug, n } = await ctx.params
  const index = /^\d{1,2}$/.test(n) ? Number(n) : -1
  const client = serverSupabase(process.env)
  if (!client || index < 0) return notFound()
  try {
    const project = await getPublishedProject(client, slug)
    const photo = project?.photos?.[index]
    if (!project || !photo) return notFound()
    const file = await client.storage.from(PROJECTS_BUCKET).download(photo.path)
    if (file.error || !file.data) return notFound()
    return new Response(await file.data.arrayBuffer(), {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600, s-maxage=86400', 'X-Content-Type-Options': 'nosniff' },
    })
  } catch {
    return notFound()
  }
}
