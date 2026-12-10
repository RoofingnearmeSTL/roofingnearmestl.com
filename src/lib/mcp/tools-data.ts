import { latestReport } from '../data-store/reports-store'
import { listMetrics } from '../data-store/metrics-store'
import { keywordIdeas } from '../connectors/google/keyword-planner'
import { integrationStatus } from '../connectors/registry'
import { isScanSetting, LOCAL_FALCON_SOURCES, SCAN_SETTING_METRICS } from '../connectors/sources'
import { intArg, strArg, strListArg, type ToolDef } from './tools-shared'

// Read-through tools for the Monday report (T-09), local map rankings (T-06 Local Falcon via metrics_daily) and
// Keyword Planner ideas (T-08, WP-D's connector), and which outside services are switched on (connector registry).

const METRIC_RE = /^[a-z0-9_]{1,60}$/
const REPORT_MAX = 12000

export const DATA_TOOLS: ToolDef[] = [
  {
    name: 'report_latest',
    description: 'The latest weekly (Monday) report: scans, numbers, what shipped, what is waiting on Mike. Markdown summary; add include_data=true for the raw numbers.',
    inputSchema: {
      type: 'object',
      properties: { include_data: { type: 'boolean', default: false } },
      additionalProperties: false,
    },
    async run(client, args) {
      const r = await latestReport(client)
      if (!r) return { found: false, hint: 'No weekly report has been generated yet. The first one is built on the next Monday run.' }
      return {
        found: true,
        week_start: r.week_start,
        emailed_at: r.emailed_at,
        created_at: r.created_at,
        summary_md: r.summary_md.length > REPORT_MAX ? `${r.summary_md.slice(0, REPORT_MAX)}...` : r.summary_md,
        ...(args.include_data === true ? { data: r.data } : {}),
      }
    },
  },
  {
    name: 'rankings_local',
    description:
      'Local map rankings (Local Falcon grid scans) by area, newest first, from the daily metrics table, each with the map center and radius of its scan (scan_settings). Read-only: it cannot start or rerun a scan, which Mike does in Local Falcon. Empty until the Local Falcon key is set and a scan has run.',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer', description: 'Look back this many days.', default: 30, minimum: 1, maximum: 365 },
        metric: { type: 'string', description: 'Optional metric name filter.' },
        limit: { type: 'integer', default: 200, minimum: 1, maximum: 1000 },
      },
      additionalProperties: false,
    },
    async run(client, args) {
      const days = intArg(args.days, 30, 1, 365)
      const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
      const metric = strArg(args.metric, 60)
      const limit = intArg(args.limit, 200, 1, 1000)
      // Daily API pull and dashboard CSV imports, newest first. A scan has as many setting rows as result rows, so twice
      // the limit is read before the settings are taken out.
      const [found, settingRows] = await Promise.all([
        Promise.all(LOCAL_FALCON_SOURCES.map((source) => listMetrics(client, { source, metric: METRIC_RE.test(metric) ? metric : undefined, since, limit: limit * 2 }))),
        listMetrics(client, { source: 'local_falcon', metrics: SCAN_SETTING_METRICS, since, limit: 5000 }),
      ])
      const settings = new Map<string, Record<string, number>>()
      for (const s of settingRows) {
        const key = `${s.metric_date}|${s.dimension ?? ''}`
        settings.set(key, { ...settings.get(key), [s.metric]: s.value })
      }
      const rows = found
        .flat()
        .filter((r) => !isScanSetting(r.metric))
        .sort((a, b) => (a.metric_date < b.metric_date ? 1 : a.metric_date > b.metric_date ? -1 : 0))
        .slice(0, limit)
      if (rows.length === 0) return { days, since, count: 0, rankings: [], hint: 'No Local Falcon data yet: set LOCAL_FALCON_API_KEY and wait for the daily market run, or import a Local Falcon CSV in the dashboard.' }
      return {
        days,
        since,
        count: rows.length,
        note: 'Two scans only compare when the area text, map center and radius are the same. A ranking without scan_settings: its center and radius are not known, so say that instead of guessing why it moved.',
        rankings: rows.map((r) => {
          const scan = r.source === 'local_falcon' ? settings.get(`${r.metric_date}|${r.dimension ?? ''}`) : undefined
          return { date: r.metric_date, metric: r.metric, area: r.dimension ?? '', value: r.value, source: r.source === 'local_falcon' ? 'api' : 'import', ...(scan ? { scan_settings: scan } : {}) }
        }),
      }
    },
  },
  {
    name: 'keyword_ideas',
    description:
      'Google Keyword Planner ideas for seed keywords: average monthly searches and low/high top-of-page bid in USD. Needs the Google Ads keys; says so when they are missing. Never invents numbers.',
    inputSchema: {
      type: 'object',
      properties: {
        seeds: { type: 'array', items: { type: 'string' }, description: '1 to 10 seed keywords.', minItems: 1, maxItems: 10 },
        geo: { type: 'string', description: 'Optional place, e.g. "St. Louis, MO".' },
      },
      required: ['seeds'],
      additionalProperties: false,
    },
    needsDb: false,
    openWorld: true,
    async run(_client, args, ctx) {
      const seeds = strListArg(args.seeds, 10, 80)
      if (seeds.length === 0) return { ok: false, error: 'bad_seeds: give 1 to 10 seed keywords' }
      const geo = strArg(args.geo, 80) || undefined
      const r = await keywordIdeas(ctx?.env ?? process.env, { seeds, geo }, ctx?.fetchImpl)
      if (r.skipped === 'not_configured') {
        return { ok: true, configured: false, hint: 'Google Ads keys are not set yet (GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET, GOOGLE_ADS_REFRESH_TOKEN, GOOGLE_ADS_CUSTOMER_ID).' }
      }
      return { ok: r.ok, configured: true, ideas: (r.ideas ?? []).slice(0, 100), ...(r.error ? { error: r.error } : {}) }
    },
  },
  {
    name: 'connections_status',
    description:
      'Which outside services are switched on (Google, Meta, Local Falcon, Ahrefs, social posting, chat, email...) and, for each one that is not, the setting names still missing and what it unlocks. Names only, never values.',
    inputSchema: {
      type: 'object',
      properties: { only_missing: { type: 'boolean', description: 'Only list services that are not set up yet.', default: false } },
      additionalProperties: false,
    },
    needsDb: false,
    async run(_client, args, ctx) {
      const all = integrationStatus(ctx?.env ?? process.env)
      const list = args.only_missing === true ? all.filter((i) => !i.configured) : all
      return { configured: all.filter((i) => i.configured).length, total: all.length, services: list, setup_guide: 'docs/automation-setup.md in the website repo' }
    },
  },
]
