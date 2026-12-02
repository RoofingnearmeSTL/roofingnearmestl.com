// Deciding whether autoship may start a change now, and which queue item it builds. Pure: callers pass what they read.
import { AUTOSHIP_AREAS, LIMITS, WINDOW } from '../config.mjs'

// Is `date` inside the weekday working window in Central Time?
export function inWindow(date = new Date(), win = WINDOW) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: win.timeZone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(date)
  const wd = parts.find((p) => p.type === 'weekday')?.value
  const hour = Number(parts.find((p) => p.type === 'hour')?.value)
  const day = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[wd]
  return win.days.includes(day) && hour >= win.fromHour && hour < win.toHourExclusive
}

// May a change start? `force` (a person pressed "Run now") skips the clock and the daily limit, never the pause or the one-PR rule.
export function decide({ mode, now = new Date(), openBotPrs = 0, runsLast24h = 0, rollbacksInWindow = 0, force = false, limits = LIMITS }) {
  if (mode === 'off') return { go: false, reason: 'autoship_off' }
  if (rollbacksInWindow >= limits.pauseAfterRollbacks) return { go: false, reason: `paused (${rollbacksInWindow} rollbacks in ${limits.pauseWindowDays} days; a person must look)` }
  if (limits.oneBotPrAtATime && openBotPrs > 0) return { go: false, reason: 'a_bot_pr_is_already_open' }
  if (!force && !inWindow(now)) return { go: false, reason: 'outside_working_window (weekdays 9-15 Central)' }
  if (!force && runsLast24h >= limits.maxPerDay) return { go: false, reason: 'daily_limit_reached' }
  return { go: true, reason: 'ok' }
}

// Which autoship_runs rows use up the daily slot: only builds pick.mjs started (planned, then gates/failed/shadow via
// record.mjs). Rows the release job writes (merged, promoted, rolled_back), facts merges (FACTS) and reverts do not.
export function countsTowardDailyLimit(r) {
  const id = String(r?.queue_id ?? '')
  if (id === 'FACTS' || id.startsWith('REVERT')) return false
  return ['planned', 'building', 'gates', 'failed', 'shadow'].includes(r?.state)
}

// Same rule as needsDecision in src/lib/data-store/queue-store.ts: the fact lane's question is answered by the fact itself.
export const needsDecision = (r) => r.lane === 'decision' || (r.lane !== 'fact' && !!r.decision_question)

// Items whose build must not be started automatically.
const NEVER_AUTO = /^TOWN/ // more town x service pages: held until local proof exists (Growth Plan v4)

// rows: queue rows (QueueRow). factSet(key): is the fact set in site_facts. inRepo(key): is it already in src/lib/facts.ts.
// runs: autoship_runs rows. Returns the row to build, or null with a reason in `skipped`.
// Rules: only website code (AUTOSHIP_AREAS); a yes is needed only on the decision lane (a fact item's question is answered
// with the fact itself); an auto item that lists facts builds once they are set and synced into facts.ts.
export function selectItem(rows, { factSet = () => true, inRepo = () => true, runs = [], mode = 'shadow', now = new Date(), forceId = null } = {}) {
  const skipped = []
  const day = now.getTime() - 24 * 3600 * 1000
  const blockedByRun = new Set()
  for (const r of runs) {
    const t = Date.parse(r.created_at)
    if (['failed', 'merged', 'promoted', 'rolled_back'].includes(r.state)) blockedByRun.add(r.queue_id)
    else if (r.state === 'shadow' && mode === 'shadow') blockedByRun.add(r.queue_id)
    else if (['planned', 'building', 'gates'].includes(r.state) && t >= day) blockedByRun.add(r.queue_id)
  }
  const eligible = []
  for (const r of rows) {
    const why = (m) => skipped.push({ id: r.id, why: m })
    if (forceId && r.id !== forceId) continue
    if (NEVER_AUTO.test(r.id)) { why('held (town pages)'); continue }
    if (r.lane === 'external') { why('external lane'); continue }
    if (!AUTOSHIP_AREAS.includes(r.area)) { why(`not website code (area ${r.area}); done by its own job or by hand`); continue }
    if (r.decision === 'no' || r.status === 'declined') { why('declined'); continue }
    if (['shipped', 'done', 'blocked', 'in_progress'].includes(r.status)) { why(`status ${r.status}`); continue }
    if (!forceId && blockedByRun.has(r.id)) { why('already tried'); continue }
    if (['building', 'failed', 'rolled_back', 'shipped', 'declined'].includes(r.runtime_status ?? '')) { why(`runtime ${r.runtime_status}`); continue }
    if (needsDecision(r) && r.decision !== 'yes') { why('waiting for Mike (decision)'); continue }
    const needs = r.facts_needed ?? []
    if (needs.some((k) => !factSet(k))) { why('waiting for Mike (fact)'); continue }
    if (needs.some((k) => !inRepo(k))) { why('fact not synced into src/lib/facts.ts yet'); continue }
    const untouchedAuto = r.lane === 'auto' && r.status === 'queued' && !r.runtime_status
    if (r.runtime_status === 'ready' || untouchedAuto || (forceId && r.id === forceId)) eligible.push(r)
    else why('not ready')
  }
  eligible.sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1))
  return { item: eligible[0] ?? null, skipped }
}
