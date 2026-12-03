import { lintContent } from '@/lib/content-lint'
import { updateSocialPost } from '@/lib/data-store/social-store'
import { guard, jsonResponse, readJson } from '@/lib/cockpit/auth'
import { withDb } from '@/lib/cockpit/route-util'

export const dynamic = 'force-dynamic'
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// POST /api/dashboard/social  { id, action: 'approve' | 'reject' }  -> owner or staff.
// Approving re-checks the post text against the content rules first (the same lint autoship uses); a post that fails
// cannot be approved, only rejected. Approved posts are scheduled for now and the social cron posts them.
export async function POST(req: Request) {
  const g = guard(req, { write: true })
  if (!g.ok) return g.response
  const body = await readJson(req)
  const id = typeof body?.id === 'string' ? body.id : ''
  if (!body || !ID_RE.test(id) || (body.action !== 'approve' && body.action !== 'reject')) return jsonResponse({ error: 'bad_request' }, 400)
  return withDb(async (db) => {
    if (body.action === 'reject') {
      const row = await updateSocialPost(db, id, { status: 'blocked', lint_errors: ['Rejected in the cockpit'] })
      return row ? jsonResponse({ ok: true }, 200) : jsonResponse({ error: 'not_found' }, 404)
    }
    const { data, error } = await db.from('social_posts').select('body,status').eq('id', id).limit(1)
    const post = (data ?? [])[0] as { body?: unknown; status?: unknown } | undefined
    if (error || !post) return jsonResponse({ error: 'not_found' }, 404)
    if (post.status !== 'draft') return jsonResponse({ error: 'not_a_draft' }, 409)
    const lint = lintContent(typeof post.body === 'string' ? post.body : '')
    if (!lint.ok) return jsonResponse({ error: 'lint_failed', errors: lint.errors.slice(0, 10) }, 422)
    const row = await updateSocialPost(db, id, { status: 'scheduled', scheduled_for: new Date().toISOString(), lint_errors: [] })
    return row ? jsonResponse({ ok: true }, 200) : jsonResponse({ error: 'not_found' }, 404)
  })
}
