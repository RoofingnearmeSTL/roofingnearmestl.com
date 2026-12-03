import { listAutoshipRuns } from '@/lib/data-store/autoship-store'
import { QUEUE_ID_RE, setQueueRuntime } from '@/lib/data-store/queue-store'
import { guard, jsonResponse, readJson } from '@/lib/cockpit/auth'
import { dispatchWorkflow, RUN_WORKFLOW, UNDO_WORKFLOW } from '@/lib/cockpit/dispatch'
import { withDb } from '@/lib/cockpit/route-util'

export const dynamic = 'force-dynamic'

// GET /api/dashboard/autoship -> recent automatic-change runs (owner or staff)
export async function GET(req: Request) {
  const g = guard(req)
  if (!g.ok) return g.response
  return withDb(async (db) => jsonResponse({ runs: await listAutoshipRuns(db, { limit: 50 }) }, 200))
}

// POST /api/dashboard/autoship  Owner only.
//   { action: 'undo', queue_id }  -> starts the GitHub undo workflow (reverts the change and promotes the previous deploy)
//   { action: 'run_now' }         -> starts the autoship workflow now instead of waiting for the schedule
export async function POST(req: Request) {
  const g = guard(req, { write: true, ownerOnly: true })
  if (!g.ok) return g.response
  const body = await readJson(req)
  if (!body) return jsonResponse({ error: 'bad_request' }, 400)

  if (body.action === 'run_now') {
    const r = await dispatchWorkflow(process.env, RUN_WORKFLOW, {})
    return r.ok ? jsonResponse({ ok: true }, 200) : jsonResponse({ error: r.reason }, r.reason === 'not_configured' ? 503 : 502)
  }

  if (body.action === 'undo') {
    const queueId = typeof body.queue_id === 'string' ? body.queue_id : ''
    if (!QUEUE_ID_RE.test(queueId)) return jsonResponse({ error: 'bad_request' }, 400)
    return withDb(async (db) => {
      // Only a change that is actually live can be undone (look it up here; never trust a PR number from the browser).
      const runs = await listAutoshipRuns(db, { queue_id: queueId, limit: 5 })
      const latest = runs[0]
      if (!latest || !['merged', 'promoted'].includes(latest.state)) return jsonResponse({ error: 'nothing_to_undo' }, 409)
      const r = await dispatchWorkflow(process.env, UNDO_WORKFLOW, { queue_id: queueId, ...(latest.pr_number ? { pr_number: String(latest.pr_number) } : {}) })
      if (!r.ok) return jsonResponse({ error: r.reason }, r.reason === 'not_configured' ? 503 : 502)
      try {
        await setQueueRuntime(db, queueId, { note: `Undo requested from the cockpit ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC` })
      } catch {
        // The undo is already running; the note is a convenience.
      }
      return jsonResponse({ ok: true, queue_id: queueId }, 200)
    })
  }
  return jsonResponse({ error: 'bad_request' }, 400)
}
