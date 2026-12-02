// Post-merge logic: smoke the new production deployment, optionally promote it, watch for two hours, roll back on failure.
// All I/O is injected (fetch, sleep, clock) so tests run instantly with mocks.
import { LIMITS, SITE_URL } from '../config.mjs'
import { smokeSite } from './smoke-checks.mjs'
import { previousProduction, promote } from './vercel.mjs'

const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms))

// Poll the site every `intervalSeconds` for `minutes`. Two bad checks in a row = failure (one bad check can be a blip).
export async function watch({ base = SITE_URL, minutes = LIMITS.watchMinutes, intervalSeconds = LIMITS.watchIntervalSeconds, fetchImpl = fetch, sleep = sleepReal, headers = {} } = {}) {
  const rounds = Math.max(1, Math.floor((minutes * 60) / intervalSeconds))
  let bad = 0
  const log = []
  for (let i = 0; i < rounds; i++) {
    const r = await smokeSite(base, { fetchImpl, headers })
    log.push({ round: i + 1, ok: r.ok, errors: r.errors.slice(0, 3) })
    bad = r.ok ? 0 : bad + 1
    if (bad >= 2) return { ok: false, rounds: i + 1, log, errors: r.errors }
    if (i < rounds - 1) await sleep(intervalSeconds * 1000)
  }
  return { ok: true, rounds, log, errors: [] }
}

// Roll production back to the previous READY production deployment. Returns what happened; never throws.
export async function rollback({ cfg, currentId, fetchImpl = fetch }) {
  try {
    const prev = await previousProduction(cfg, currentId, { fetchImpl })
    if (!prev) return { ok: false, error: 'no_previous_deployment' }
    await promote(cfg, prev.id, { fetchImpl })
    return { ok: true, deploymentId: prev.id }
  } catch (e) {
    return { ok: false, error: String(e?.message ?? e).replace(/[^\w :().-]/g, '').slice(0, 80) }
  }
}

// Pause rule: two rollbacks inside the window stops autoship until a person resets it (by recording a new row or flipping the variable).
export const shouldPause = (rollbacks, limit = LIMITS.pauseAfterRollbacks) => rollbacks >= limit
