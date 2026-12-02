#!/usr/bin/env node
// Autoship step N (trusted job): write the outcome back to autoship_runs and the queue row.
// node record.mjs --run-id <uuid> --queue-id <ID> --state <state> [--detail "..."] [--pr <n>] [--pr-url <url>] [--runtime shipped|failed|rolled_back|ready]
//   [--branch <name>] [--once 1]   --once: do not add a run row when the newest run for this id already has this state
//                                  (a revert PR merging after a rollback was already recorded counts once, not twice)
// Writes nothing when AUTOSHIP_SUPABASE_* is missing (prints why). Details are cut to 500 chars and contain no response bodies.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dbClient, stores } from './lib/db.mjs'
import { parseArgs } from './lib/cli.mjs'

const STATES = ['planned', 'building', 'gates', 'merged', 'promoted', 'rolled_back', 'failed', 'shadow']
const RUNTIME = ['ready', 'building', 'shipped', 'failed', 'rolled_back', 'declined']

export async function record(args, client, s) {
  const out = {}
  const state = String(args.state ?? '')
  if (!STATES.includes(state)) throw new Error('bad_state')
  const detail = args.detail ? String(args.detail).replace(/https?:\/\/\S+/g, '[link]').slice(0, 500) : undefined
  const pr = args.pr && /^\d+$/.test(String(args.pr)) ? Number(args.pr) : undefined
  if (args['run-id'] && args['run-id'] !== 'true') {
    out.run = await s.autoship.updateAutoshipRun(client, String(args['run-id']), { state, ...(detail !== undefined ? { detail } : {}), ...(pr !== undefined ? { pr_number: pr } : {}), ...(args.branch ? { branch: String(args.branch) } : {}) })
  } else if (args['queue-id']) {
    const latest = args.once ? (await s.autoship.listAutoshipRuns(client, { queue_id: String(args['queue-id']), limit: 1 }))[0] : null
    if (latest && latest.state === state) out.skipped = 'already_recorded'
    else out.run = await s.autoship.createAutoshipRun(client, { queue_id: String(args['queue-id']), state, detail, pr_number: pr ?? null, ...(args.branch ? { branch: String(args.branch) } : {}) })
  }
  const runtime = args.runtime ? String(args.runtime) : null
  if (runtime && args['queue-id'] && !String(args['queue-id']).startsWith('REVERT')) {
    if (!RUNTIME.includes(runtime)) throw new Error('bad_runtime')
    const patch = { runtime_status: runtime }
    if (runtime === 'shipped') patch.shipped_at = new Date().toISOString()
    if (args['pr-url']) patch.pr_url = String(args['pr-url'])
    if (detail !== undefined) patch.note = detail
    out.queue = await s.queue.setQueueRuntime(client, String(args['queue-id']), patch)
  }
  return out
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const client = dbClient()
  if (!client) { console.log('record skipped: AUTOSHIP_SUPABASE_* not set'); process.exit(0) }
  record(parseArgs(process.argv.slice(2)), client, stores())
    .then(() => console.log('recorded'))
    .catch((e) => { console.error(`record failed: ${String(e?.message ?? e).replace(/[^\w :().-]/g, '').slice(0, 80)}`); process.exit(0) })
}
