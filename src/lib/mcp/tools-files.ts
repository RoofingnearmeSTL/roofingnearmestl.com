import { saveFile, listFiles, signedUrl } from '../data-store/files-store'
import { check } from '../data-store/store-util'
import { ToolInputError, boolArg, intArg, refuseSecrets, requireDepartment, strArg, type ToolDef } from './tools-shared'
import { listMemory } from '../data-store/memory-store'
import { listSkills } from '../data-store/skills-store'

// T-03 department folders and T-11 cloud storage: folder_list, file_save, file_list. Files live in the private
// "brain-files" Storage bucket, never on a laptop and never public; links are short-lived signed URLs.

const DEPT_RE = /^[a-z0-9-]{1,60}$/
const MAX_TEXT_CHARS = 1_000_000
const MIME_RE = /^(?:text\/[a-z0-9.+-]{1,40}|application\/json)$/

export const FILE_TOOLS: ToolDef[] = [
  {
    name: 'folder_list',
    description:
      'The department folders (marketing and its research / data / scrapes / insights, website and website repairs, SEO audits, ads, operations, field) with how many memory entries, skills and files each holds. Use the slug as the department when saving.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run(client) {
      const { data, error } = await client.from('departments').select('slug,name,parent,description').order('slug', { ascending: true }).limit(200)
      check('read departments', error)
      const mem = new Map<string, number>()
      for (const m of await listMemory(client, { limit: 500 })) if (m.department) mem.set(m.department, (mem.get(m.department) ?? 0) + 1)
      const skills = new Map<string, number>()
      for (const s of await listSkills(client)) if (s.department) skills.set(s.department, (skills.get(s.department) ?? 0) + 1)
      const files = new Map<string, number>()
      for (const f of await listFiles(client, { limit: 500 })) if (f.department) files.set(f.department, (files.get(f.department) ?? 0) + 1)
      return {
        folders: ((data ?? []) as { slug: string; name: string; parent: string | null; description: string | null }[]).map((d) => ({
          slug: d.slug,
          name: d.name,
          parent: d.parent,
          description: d.description,
          memory: mem.get(d.slug) ?? 0,
          skills: skills.get(d.slug) ?? 0,
          files: files.get(d.slug) ?? 0,
        })),
      }
    },
  },
  {
    name: 'file_save',
    description:
      'Save a text file (report, scrape summary, notes, CSV, JSON) into a department folder in cloud storage. Text only, up to about 1 MB. No secrets and no customer details.',
    inputSchema: {
      type: 'object',
      properties: {
        department: { type: 'string', description: 'Folder slug, e.g. marketing-research (see folder_list).' },
        title: { type: 'string', description: 'Short title (max 300).' },
        content: { type: 'string', description: 'The file text.' },
        mime: { type: 'string', description: 'text/markdown (default), text/plain, text/csv or application/json.', default: 'text/markdown' },
        filename: { type: 'string', description: 'Optional file name, e.g. rankings-2026-12-01.csv.' },
      },
      required: ['department', 'title', 'content'],
      additionalProperties: false,
    },
    write: true,
    async run(client, args) {
      const department = strArg(args.department, 60)
      if (!DEPT_RE.test(department)) throw new ToolInputError('bad_department: lowercase letters, digits and dashes only')
      await requireDepartment(client, department)
      const title = strArg(args.title, 300)
      if (!title) throw new ToolInputError('bad_title: a title is required')
      const content = typeof args.content === 'string' ? args.content : ''
      if (!content.trim()) throw new ToolInputError('bad_content: the file text is required')
      if (content.length > MAX_TEXT_CHARS) throw new ToolInputError('too_large: text files are limited to about 1 MB here')
      refuseSecrets(title, content)
      const mime = strArg(args.mime, 120) || 'text/markdown'
      if (!MIME_RE.test(mime)) throw new ToolInputError('bad_mime: use text/markdown, text/plain, text/csv or application/json')
      const row = await saveFile(client, { department, title, mime, content, source: 'mcp', filename: strArg(args.filename, 80) || undefined })
      return { saved: true, id: row.id, department: row.department, title: row.title, storage_path: row.storage_path, bytes: row.bytes }
    },
  },
  {
    name: 'file_list',
    description:
      'List saved files, newest first, optionally for one department. With with_links=true each of the first 20 gets a download link that expires in 10 minutes.',
    inputSchema: {
      type: 'object',
      properties: {
        department: { type: 'string' },
        with_links: { type: 'boolean', default: false },
        limit: { type: 'integer', default: 30, minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
    async run(client, args) {
      const dept = strArg(args.department, 60)
      const rows = await listFiles(client, { department: DEPT_RE.test(dept) ? dept : undefined, limit: intArg(args.limit, 30, 1, 100) })
      const withLinks = boolArg(args.with_links, false)
      const out = []
      for (const [i, r] of rows.entries()) {
        out.push({
          id: r.id,
          department: r.department,
          title: r.title,
          mime: r.mime,
          bytes: r.bytes,
          source: r.source,
          created_at: r.created_at,
          storage_path: r.storage_path,
          ...(withLinks && i < 20 ? { link: await signedUrl(client, r.storage_path, 600) } : {}),
        })
      }
      return { count: out.length, files: out }
    },
  },
]
