import type { QueueArea, QueueLane, QueueRow, QueueStatus } from '../data-store/automation-types'
import { listAutoshipRuns, rollbackCount } from '../data-store/autoship-store'
import { FACT_KEY_RE, isFactSet, setFactValues } from '../data-store/facts-store'
import { FACT_KEYS } from '../facts'
import { lintFact } from '../content-lint'
import { QUEUE_ID_RE, answerFact, decideQueueItem, isReadyToBuild, listQueue, nextAutoItem } from '../data-store/queue-store'
import { check, nowIso } from '../data-store/store-util'
import { ToolInputError, enumArg, intArg, refuseSecrets, strArg, strListArg, type ToolDef } from './tools-shared'

// The single queue (T-12): queue_list, queue_add, queue_answer_fact, queue_decide, autoship_status.
// Items added here get origin 'mcp' and ids MCP-1, MCP-2...; they are never touched by the Brain-Data sync.

const AREAS: readonly QueueArea[] = ['website', 'ads', 'tracking', 'data', 'brain', 'reports', 'social', 'gbp', 'ops']
const LANES: readonly QueueLane[] = ['auto', 'fact', 'decision', 'external']
const STATUSES: readonly QueueStatus[] = ['queued', 'in_progress', 'shipped', 'done', 'blocked', 'declined', 'needs_fact', 'needs_decision']
const CLOSED_STATUS = new Set(['shipped', 'done', 'declined'])
const MAX_FACT_JSON = 4000

const compact = (r: QueueRow, factsSet: Record<string, unknown>) => ({
  id: r.id,
  title: r.title,
  area: r.area,
  lane: r.lane,
  priority: r.priority,
  status: r.status,
  runtime_status: r.runtime_status,
  decision: r.decision,
  facts_missing: (r.facts_needed ?? []).filter((k) => !isFactSet(factsSet[k])),
  decision_question: r.decision_question,
  pr_url: r.pr_url,
  note: r.note,
  origin: r.origin,
})

export const QUEUE_TOOLS: ToolDef[] = [
  {
    name: 'queue_list',
    description:
      'The single work queue: everything to be done on the site, ads, tracking, reports, social. lane auto = ships by itself; fact = waiting for a fact from Mike; decision = waiting for his yes/no; external = done in a third-party dashboard. Open items only by default.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: [...STATUSES] },
        lane: { type: 'string', enum: [...LANES] },
        area: { type: 'string', enum: [...AREAS] },
        open_only: { type: 'boolean', description: 'Hide shipped, done and declined items.', default: true },
        limit: { type: 'integer', default: 60, minimum: 1, maximum: 300 },
      },
      additionalProperties: false,
    },
    async run(client, args) {
      const openOnly = args.open_only !== false
      let rows = await listQueue(client, {
        status: enumArg(args.status, STATUSES),
        lane: enumArg(args.lane, LANES),
        area: enumArg(args.area, AREAS),
        limit: 1000,
      })
      if (openOnly) rows = rows.filter((r) => !CLOSED_STATUS.has(r.status) && !['shipped', 'declined'].includes(r.runtime_status ?? ''))
      const facts = await setFactValues(client)
      const limit = intArg(args.limit, 60, 1, 300)
      return { total: rows.length, shown: Math.min(rows.length, limit), items: rows.slice(0, limit).map((r) => compact(r, facts)) }
    },
  },
  {
    name: 'queue_add',
    description:
      'Add a work item to the queue. lane auto: autoship builds and ships it. lane fact: also give facts_needed (keys from facts_list); it ships after Mike answers. lane decision: also give decision_question; it ships after Mike says yes. lane external: a setup step done in another dashboard. Never put a price, discount or claim in the text that Mike has not stated.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'One line (max 200).' },
        detail: { type: 'string', description: 'What to do and why (max 4000).' },
        area: { type: 'string', enum: [...AREAS] },
        lane: { type: 'string', enum: [...LANES] },
        priority: { type: 'integer', description: '1 = most urgent, 5 = least.', default: 3, minimum: 1, maximum: 5 },
        facts_needed: { type: 'array', items: { type: 'string' } },
        decision_question: { type: 'string' },
        target_files: { type: 'array', items: { type: 'string' }, description: 'Repo paths this should touch.' },
        verify: { type: 'string', description: 'How we will know it worked.' },
        metric: { type: 'string', description: 'The number that should move.' },
        evidence: { type: 'string' },
        links: { type: 'array', items: { type: 'string' } },
      },
      required: ['title', 'area', 'lane'],
      additionalProperties: false,
    },
    write: true,
    async run(client, args) {
      const title = strArg(args.title, 200)
      if (!title) throw new ToolInputError('bad_title: a title is required')
      const area = enumArg(args.area, AREAS)
      if (!area) throw new ToolInputError(`bad_area: use one of ${AREAS.join(', ')}`)
      const lane = enumArg(args.lane, LANES)
      if (!lane) throw new ToolInputError(`bad_lane: use one of ${LANES.join(', ')}`)
      const detail = strArg(args.detail, 4000) || null
      const evidence = strArg(args.evidence, 2000) || null
      const verify = strArg(args.verify, 1000) || null
      const metric = strArg(args.metric, 200) || null
      const decision_question = strArg(args.decision_question, 500) || null
      refuseSecrets(title, detail, evidence, verify, decision_question)
      const facts_needed = strListArg(args.facts_needed, 10, 60)
      if (facts_needed.some((k) => !FACT_KEY_RE.test(k))) throw new ToolInputError('bad_facts_needed: keys are lowercase letters, digits and underscores')
      if (lane === 'fact' && facts_needed.length === 0) throw new ToolInputError('facts_needed_required: lane fact needs at least one key (see facts_list)')
      if (lane === 'decision' && !decision_question) throw new ToolInputError('decision_question_required: lane decision needs the yes/no question for Mike')
      const target_files = strListArg(args.target_files, 20, 200)
      if (target_files.some((f) => f.startsWith('/') || f.includes('..'))) throw new ToolInputError('bad_target_files: use repo-relative paths')
      const links = strListArg(args.links, 10, 300).filter((l) => /^https?:\/\//i.test(l))

      const existing = await listQueue(client, { limit: 1000 })
      const nextNum = existing.reduce((m, r) => {
        const n = /^MCP-(\d{1,5})$/.exec(r.id)
        return n ? Math.max(m, Number(n[1])) : m
      }, 0) + 1
      const id = `MCP-${nextNum}`
      if (!QUEUE_ID_RE.test(id)) throw new ToolInputError('queue_full: too many MCP items; ask the developer to renumber')

      const facts = await setFactValues(client)
      const status: QueueStatus = lane === 'decision' ? 'needs_decision' : lane === 'fact' && !facts_needed.every((k) => isFactSet(facts[k])) ? 'needs_fact' : 'queued'
      const now = nowIso()
      const row = {
        id, title, detail, evidence, source: 'MCP chat', area, lane,
        priority: intArg(args.priority, 3, 1, 5), status, facts_needed, decision_question, target_files, verify, metric, links, wp: null,
        origin: 'mcp' as const, synced_at: null, updated_at: now,
      }
      const probe = { ...row, decision: null, decided_by: null, decided_at: null, runtime_status: null, pr_url: null, shipped_at: null, note: null } as QueueRow
      // A fact item whose facts are already set is ready to build right away (decision items wait for a yes).
      const runtime_status = lane === 'fact' && status === 'queued' && isReadyToBuild(probe, facts) ? 'ready' : null
      const { error } = await client.from('work_queue').insert({ ...row, runtime_status })
      check('save queue item', error)
      return { added: true, id, status, runtime_status, note: lane === 'auto' ? 'Autoship will pick it up in order of priority.' : lane === 'external' ? 'External items are done by hand in the other dashboard.' : status === 'needs_fact' ? `Waiting for: ${facts_needed.join(', ')}` : status === 'needs_decision' ? 'Waiting for Mike\'s yes/no.' : 'Ready to build.' }
    },
  },
  {
    name: 'queue_answer_fact',
    description:
      'Record a fact Mike stated (for example senior_discount, repair_coupon, financing_terms, typical_install_time, crew). Use his exact wording; never fill in a guess. Every queue item that was waiting only on this fact becomes ready and ships automatically.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Fact key from facts_list.' },
        value: { description: 'The value, in Mike\'s words (a string, or a list/boolean where the key calls for it).' },
        note: { type: 'string', description: 'Where it came from, e.g. "Mike, Dec 1 call".' },
      },
      required: ['key', 'value'],
      additionalProperties: false,
    },
    write: true,
    async run(client, args) {
      const key = strArg(args.key, 60)
      if (!FACT_KEY_RE.test(key)) throw new ToolInputError('bad_key: lowercase letters, digits and underscores')
      const value = args.value
      if (!isFactSet(value)) throw new ToolInputError('bad_value: give the actual value (an empty value does not answer the question)')
      let json = ''
      try { json = JSON.stringify(value) } catch { json = '' }
      if (!json || json.length > MAX_FACT_JSON) throw new ToolInputError('bad_value: too long or not plain data')
      refuseSecrets(json, args.note)
      // the same content rules the facts job applies before anything reaches the site: say so now, not never
      const lint = lintFact(key, value)
      if (!lint.ok) throw new ToolInputError(`not_publishable: ${lint.errors.slice(0, 3).join('; ')}. Ask Mike to reword it (no dollar amounts, other phone numbers, links, competitor names or Illinois roofing; a percentage is fine for discounts).`)
      const note = strArg(args.note, 300) || null
      const res = await answerFact(client, key, value, 'mcp', note)
      return { fact: res.fact, saved: true, now_ready: res.ready, in_site_facts_file: (FACT_KEYS as readonly string[]).includes(key) }
    },
  },
  {
    name: 'queue_decide',
    description:
      'Record Mike\'s yes or no on a queue item waiting for a decision (money, legal, offers). Yes lets it ship once its facts are set; no declines it. Only call this when Mike has clearly said yes or no in this conversation.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Queue id, e.g. JB-001.' },
        decision: { type: 'string', enum: ['yes', 'no'] },
      },
      required: ['id', 'decision'],
      additionalProperties: false,
    },
    write: true,
    async run(client, args) {
      const id = strArg(args.id, 20)
      if (!QUEUE_ID_RE.test(id)) throw new ToolInputError('bad_id: queue ids look like JB-001 or MCP-3')
      const decision = enumArg(args.decision, ['yes', 'no'] as const)
      if (!decision) throw new ToolInputError('bad_decision: yes or no')
      const row = await decideQueueItem(client, id, decision, 'mcp')
      if (!row) return { found: false, id }
      return { found: true, id, decision: row.decision, status: row.status, runtime_status: row.runtime_status }
    },
  },
  {
    name: 'autoship_status',
    description:
      'What the automatic shipper has been doing: recent runs (planned, building, gates, merged, promoted, rolled back, failed), rollbacks in the last 7 days (two means it pauses itself), and the next item it would build.',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'integer', default: 10, minimum: 1, maximum: 50 } },
      additionalProperties: false,
    },
    async run(client, args) {
      const since = new Date(Date.now() - 7 * 86_400_000).toISOString()
      const runs = await listAutoshipRuns(client, { limit: intArg(args.limit, 10, 1, 50) })
      const rollbacks = await rollbackCount(client, since)
      const facts = await setFactValues(client)
      const next = await nextAutoItem(client)
      return {
        rollbacks_last_7_days: rollbacks,
        paused_by_rollbacks: rollbacks >= 2,
        next_item: next ? compact(next, facts) : null,
        runs: runs.map((r) => ({ queue_id: r.queue_id, state: r.state, branch: r.branch, pr_number: r.pr_number, detail: r.detail, updated_at: r.updated_at })),
        note: 'The AUTOSHIP mode (off, shadow, on) is a GitHub repository variable and is not visible here.',
      }
    },
  },
]
