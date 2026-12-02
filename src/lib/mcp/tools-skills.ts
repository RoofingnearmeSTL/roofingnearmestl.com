import { getSkill, listSkills, saveSkill, SKILL_NAME_RE } from '../data-store/skills-store'
import { ToolInputError, refuseSecrets, requireDepartment, strArg, type ToolDef } from './tools-shared'

// T-02 "remember this as a skill": skill_save / skill_list / skill_get. Every saved skill is also an MCP prompt
// (see skillPrompt in server.ts), so a client can run it from its prompt menu.

const DEPT_RE = /^[a-z0-9-]{1,60}$/

export const SKILL_TOOLS: ToolDef[] = [
  {
    name: 'skill_save',
    description:
      'Save a repeatable flow as a named skill (for example "weekly-competitor-check"). Include when to use it and the steps in plain markdown. Saving an existing name replaces it. To run a skill later, call skill_get and follow the steps with the other tools.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Lowercase letters, digits and dashes, max 60.' },
        description: { type: 'string', description: 'One line: what it does (max 500).' },
        when_to_use: { type: 'string', description: 'When Mike would want this (max 1000).' },
        steps: { type: 'string', description: 'The steps, in markdown (max 12000).' },
        department: { type: 'string', description: 'Folder slug (see folder_list).' },
      },
      required: ['name', 'steps'],
      additionalProperties: false,
    },
    write: true,
    async run(client, args) {
      const name = strArg(args.name, 60)
      if (!SKILL_NAME_RE.test(name)) throw new ToolInputError('bad_name: lowercase letters, digits and dashes only, max 60')
      const steps = strArg(args.steps, 12000)
      if (!steps) throw new ToolInputError('bad_steps: the steps are required')
      const description = strArg(args.description, 500)
      const whenToUse = strArg(args.when_to_use, 1000)
      refuseSecrets(description, whenToUse, steps)
      const deptArg = strArg(args.department, 60)
      if (deptArg && !DEPT_RE.test(deptArg)) throw new ToolInputError('bad_department: lowercase letters, digits and dashes only')
      const department = await requireDepartment(client, deptArg || null)
      const row = await saveSkill(client, { name, description, when_to_use: whenToUse, steps, department })
      return { saved: true, name: row.name, department: row.department }
    },
  },
  {
    name: 'skill_list',
    description: 'List saved skills (name, what it does, when to use it, folder). Call skill_get for the steps.',
    inputSchema: {
      type: 'object',
      properties: { department: { type: 'string', description: 'Only this folder.' } },
      additionalProperties: false,
    },
    async run(client, args) {
      const dept = strArg(args.department, 60)
      const rows = await listSkills(client, { department: DEPT_RE.test(dept) ? dept : undefined })
      return { count: rows.length, skills: rows.map((r) => ({ name: r.name, description: r.description, when_to_use: r.when_to_use, department: r.department, updated_at: r.updated_at })) }
    },
  },
  {
    name: 'skill_get',
    description: 'Get one saved skill with its full steps. Run it by following the steps with the other tools, starting from context_pack.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string' } },
      required: ['name'],
      additionalProperties: false,
    },
    async run(client, args) {
      const name = strArg(args.name, 60)
      const row = await getSkill(client, name)
      if (!row) return { found: false, name }
      return { found: true, skill: { name: row.name, description: row.description, when_to_use: row.when_to_use, department: row.department, steps: row.steps, updated_at: row.updated_at } }
    },
  },
]
