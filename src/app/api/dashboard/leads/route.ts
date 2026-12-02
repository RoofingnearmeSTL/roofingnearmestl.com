import { guard, jsonResponse, readJson } from '@/lib/cockpit/auth'
import { LEAD_ID_RE, listLeadCards, markLeadTest } from '@/lib/cockpit/leads'
import { withDb } from '@/lib/cockpit/route-util'

export const dynamic = 'force-dynamic'

// GET /api/dashboard/leads -> the latest lead cards (owner or staff)
export async function GET(req: Request) {
  const g = guard(req)
  if (!g.ok) return g.response
  return withDb(async (db) => jsonResponse({ leads: await listLeadCards(db, 12) }, 200))
}

// POST /api/dashboard/leads  { id, is_test }  -> mark (or un-mark) a lead as a test. Owner only.
export async function POST(req: Request) {
  const g = guard(req, { write: true, ownerOnly: true })
  if (!g.ok) return g.response
  const body = await readJson(req)
  const id = body && (typeof body.id === 'string' || typeof body.id === 'number') ? String(body.id) : ''
  if (!body || !LEAD_ID_RE.test(id) || typeof body.is_test !== 'boolean') return jsonResponse({ error: 'bad_request' }, 400)
  return withDb(async (db) => ((await markLeadTest(db, id, body.is_test as boolean)) ? jsonResponse({ ok: true, id, is_test: body.is_test }, 200) : jsonResponse({ error: 'not_found' }, 404)))
}
