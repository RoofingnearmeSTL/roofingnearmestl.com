import { answerFact } from '@/lib/data-store/queue-store'
import { FACT_KEY_RE, listFacts } from '@/lib/data-store/facts-store'
import { guard, jsonResponse, OWNER_ONLY_FACTS, readJson } from '@/lib/cockpit/auth'
import { parseFactInput } from '@/lib/cockpit/facts-form'
import { withDb } from '@/lib/cockpit/route-util'

export const dynamic = 'force-dynamic'

// GET /api/dashboard/facts -> the facts table (owner or staff)
export async function GET(req: Request) {
  const g = guard(req)
  if (!g.ok) return g.response
  return withDb(async (db) => jsonResponse({ facts: await listFacts(db) }, 200))
}

// POST /api/dashboard/facts  { key, value }  -> save the answer and mark every queue item that was waiting on it ready.
// Money and legal wording (OWNER_ONLY_FACTS) needs the owner; staff can answer the rest.
export async function POST(req: Request) {
  const g = guard(req, { write: true })
  if (!g.ok) return g.response
  const body = await readJson(req)
  const key = typeof body?.key === 'string' ? body.key : ''
  if (!body || !FACT_KEY_RE.test(key)) return jsonResponse({ error: 'bad_request' }, 400)
  if (g.role !== 'owner' && OWNER_ONLY_FACTS.includes(key)) return jsonResponse({ error: 'owner_only' }, 403)
  const parsed = parseFactInput(key, body.value)
  if (!parsed.ok) return jsonResponse({ error: 'invalid', message: parsed.error }, 422)
  return withDb(async (db) => {
    const out = await answerFact(db, key, parsed.value, g.role)
    return jsonResponse({ ok: true, fact: out.fact, ready: out.ready }, 200)
  })
}
