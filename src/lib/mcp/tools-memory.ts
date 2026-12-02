import { listMemory, archiveMemory, contextPack, saveMemory, MEMORY_KINDS } from '../data-store/memory-store'
import { listFacts, isFactSet } from '../data-store/facts-store'
import { FACT_KEYS } from '../facts'
import { HARD_RULES, ToolInputError, enumArg, intArg, refuseSecrets, requireDepartment, strArg, strListArg, type ToolDef } from './tools-shared'

// T-01 memory that sticks: context_pack (read first in every chat), memory_save / memory_list / memory_archive.

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DEPT_RE = /^[a-z0-9-]{1,60}$/
const KIND_HELP = 'fact (company fact), decision (something Mike decided), pending_change (a site/ads change Mike wants made), preference (how he likes things done), note (anything else)'

export const MEMORY_TOOLS: ToolDef[] = [
  {
    name: 'context_pack',
    description:
      'CALL THIS FIRST in every conversation. Returns everything saved about the business: company facts, decisions already made, pending changes, preferences, answered site facts, and what the work queue is waiting on (questions for Mike, decisions). Also returns the rules every chat must follow.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run(client) {
      const p = await contextPack(client)
      return {
        generated_at: p.generated_at,
        rules: HARD_RULES,
        markdown: p.markdown,
        site_facts: p.site_facts,
        queue_counts: p.queue.counts,
        open_questions: p.queue.open_questions,
        open_decisions: p.queue.open_decisions,
      }
    },
  },
  {
    name: 'memory_save',
    description:
      `Save something to the business memory so every later chat knows it. kind: ${KIND_HELP}. Only save what Mike actually said or decided; never guess. No secrets, keys or customer details. Saving the same kind + title twice returns the existing entry.`,
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: [...MEMORY_KINDS], description: KIND_HELP },
        title: { type: 'string', description: 'One short line (max 300 characters).' },
        body: { type: 'string', description: 'Details (max 8000 characters).' },
        department: { type: 'string', description: 'Folder slug, e.g. marketing-research, website-repairs, ads. See folder_list.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Up to 20 short tags.' },
      },
      required: ['kind', 'title'],
      additionalProperties: false,
    },
    write: true,
    async run(client, args) {
      const kind = enumArg(args.kind, MEMORY_KINDS)
      if (!kind) throw new ToolInputError(`bad_kind: use one of ${MEMORY_KINDS.join(', ')}`)
      const title = strArg(args.title, 300)
      if (!title) throw new ToolInputError('bad_title: a title is required')
      const body = strArg(args.body, 8000)
      refuseSecrets(title, body)
      const deptArg = strArg(args.department, 60)
      if (deptArg && !DEPT_RE.test(deptArg)) throw new ToolInputError('bad_department: lowercase letters, digits and dashes only')
      const department = await requireDepartment(client, deptArg || null)
      const existing = (await listMemory(client, { kind, limit: 500 })).find((r) => r.title.trim().toLowerCase() === title.toLowerCase())
      if (existing) return { saved: false, duplicate_of: existing.id, note: 'An active entry with the same kind and title already exists.' }
      const row = await saveMemory(client, { kind, title, body, department, tags: strListArg(args.tags, 20, 40), created_by: 'mcp' })
      return { saved: true, id: row.id, kind: row.kind, title: row.title, department: row.department }
    },
  },
  {
    name: 'memory_list',
    description: 'List saved memory entries (newest first). Filter by kind, department folder or tag. Archived entries are hidden unless include_archived is true.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: [...MEMORY_KINDS] },
        department: { type: 'string' },
        tag: { type: 'string' },
        include_archived: { type: 'boolean', default: false },
        limit: { type: 'integer', default: 30, minimum: 1, maximum: 200 },
      },
      additionalProperties: false,
    },
    async run(client, args) {
      const dept = strArg(args.department, 60)
      const rows = await listMemory(client, {
        kind: enumArg(args.kind, MEMORY_KINDS),
        department: DEPT_RE.test(dept) ? dept : undefined,
        tag: strArg(args.tag, 40) || undefined,
        includeArchived: args.include_archived === true,
        limit: intArg(args.limit, 30, 1, 200),
      })
      return {
        count: rows.length,
        memory: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          title: r.title,
          body: r.body.length > 1500 ? `${r.body.slice(0, 1500)}...` : r.body,
          department: r.department,
          tags: r.tags,
          created_at: r.created_at,
          archived: r.archived,
        })),
      }
    },
  },
  {
    name: 'memory_archive',
    description: 'Retire a memory entry that is no longer true (it stops appearing in context_pack). Use the id from memory_list.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Memory entry id (uuid).' } },
      required: ['id'],
      additionalProperties: false,
    },
    write: true,
    async run(client, args) {
      const id = strArg(args.id, 60)
      if (!ID_RE.test(id)) throw new ToolInputError('bad_id: expected the uuid from memory_list')
      return { archived: await archiveMemory(client, id), id }
    },
  },
  {
    name: 'facts_list',
    description:
      'The site facts only Mike can supply (discounts, coupon, financing terms, crew, install time...). Shows which are set and which are still missing; pages that need a missing fact stay hidden until it is answered with queue_answer_fact.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run(client) {
      const rows = await listFacts(client)
      const byKey = new Map(rows.map((r) => [r.key, r]))
      const keys = [...new Set([...FACT_KEYS, ...rows.map((r) => r.key)])]
      return {
        facts: keys.map((k) => {
          const r = byKey.get(k)
          return { key: k, set: r ? isFactSet(r.value) : false, value: r && isFactSet(r.value) ? r.value : null, note: r?.note ?? null, set_by: r?.set_by ?? null, set_at: r?.set_at ?? null }
        }),
      }
    },
  },
]
