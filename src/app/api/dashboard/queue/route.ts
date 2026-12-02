import { decideQueueItem, listQueue, QUEUE_ID_RE } from '@/lib/data-store/queue-store'
import { guard, jsonResponse, readJson } from '@/lib/cockpit/auth'
import { getDepartment, inDepartment } from '@/lib/cockpit/departments'
import { withDb } from '@/lib/cockpit/route-util'

export const dynamic = 'force-dynamic'

// GET /api/dashboard/queue?dept=website   -> the queue (owner or staff)
export async function GET(req: Request) {
  const g = guard(req)
  if (!g.ok) return g.response
  const dept = getDepartment(new URL(req.url).searchParams.get('dept'))
  return withDb(async (db) => {
    const rows = (await listQueue(db, { limit: 1000 })).filter((r) => inDepartment(dept, r.area))
    return jsonResponse({ department: dept.slug, items: rows }, 200)
  })
}

// POST /api/dashboard/queue  { action: 'decide', id, decision: 'yes' | 'no' }   -> owner only (money and legal items)
export async function POST(req: Request) {
  const g = guard(req, { write: true, ownerOnly: true })
  if (!g.ok) return g.response
  const body = await readJson(req)
  if (!body || body.action !== 'decide') return jsonResponse({ error: 'bad_request' }, 400)
  const id = typeof body.id === 'string' ? body.id : ''
  const decision = body.decision
  if (!QUEUE_ID_RE.test(id) || (decision !== 'yes' && decision !== 'no')) return jsonResponse({ error: 'bad_request' }, 400)
  return withDb(async (db) => {
    const row = await decideQueueItem(db, id, decision, g.role)
    return row ? jsonResponse({ ok: true, id, decision, runtime_status: row.runtime_status }, 200) : jsonResponse({ error: 'not_found' }, 404)
  })
}
