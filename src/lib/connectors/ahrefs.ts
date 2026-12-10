import { envPresent, type Connector, type ConnectorResult, type MetricRow } from './types'
import { asRecord, dim, http, httpError, isoDay, num, MAX_MARKET_DOMAINS } from '../competitor/http'
import { cleanDomain } from '../competitor/http'

// Ahrefs API v3 (Site Explorer): domain rating and organic totals for our site and each competitor domain.
// Docs: https://docs.ahrefs.com/api/reference/site-explorer/get-domain-rating  GET https://api.ahrefs.com/v3/site-explorer/...
// Auth: Authorization: Bearer <AHREFS_API_KEY>. PLAN NOTE: Ahrefs says direct API v3 access needs a paid plan (Lite or up,
// each plan has a fixed unit allowance; extra units are Enterprise only), and 60 requests/minute. Without that the calls
// return 401/403 and this connector reports a fixed error, never the body. Env: AHREFS_API_KEY.

export const AHREFS_BASE = 'https://api.ahrefs.com/v3/site-explorer'

export const ahrefsConnector: Connector = {
  name: 'ahrefs',
  configured: (env) => envPresent(env, 'AHREFS_API_KEY'),
  async run(ctx): Promise<ConnectorResult> {
    const key = ctx.env.AHREFS_API_KEY!.trim()
    const now = (ctx.now ?? (() => new Date()))()
    const today = isoDay(now)
    const domains = ((ctx.params?.domains as string[] | undefined) ?? []).map((d) => cleanDomain(String(d))).filter((d): d is string => !!d).slice(0, MAX_MARKET_DOMAINS)
    if (!domains.length) return { ok: true, metrics: [] }
    const headers = { authorization: `Bearer ${key}`, accept: 'application/json' }
    const metrics: MetricRow[] = []
    const raw: Record<string, unknown> = {}
    let failures = 0
    for (const target of domains) {
      const dr = await http(ctx.fetchImpl, `${AHREFS_BASE}/domain-rating?${new URLSearchParams({ target, date: today })}`, { headers })
      const mt = await http(ctx.fetchImpl, `${AHREFS_BASE}/metrics?${new URLSearchParams({ target, date: today, country: 'us', mode: 'subdomains' })}`, { headers })
      if (!dr.ok && !mt.ok) {
        failures++
        if (dr.status === 401 || dr.status === 403) return { ok: false, error: httpError('ahrefs (key or plan has no API access)', dr.status) }
        continue
      }
      raw[target] = { domain_rating: dr.json, metrics: mt.json }
      const d = dim(target)
      const add = (metric: string, v: number | null) => {
        if (v !== null) metrics.push({ metric_date: today, source: 'ahrefs', metric, dimension: d, value: v })
      }
      const drRec = asRecord(asRecord(dr.json).domain_rating)
      add('domain_rating', num(drRec.domain_rating))
      add('ahrefs_rank', num(drRec.ahrefs_rank))
      const m = asRecord(asRecord(mt.json).metrics)
      add('organic_keywords', num(m.org_keywords))
      add('organic_traffic', num(m.org_traffic))
    }
    if (failures === domains.length) return { ok: false, error: 'ahrefs: every request failed' }
    return { ok: true, metrics, files: [{ department: 'marketing-data', title: `Ahrefs domain metrics (${today})`, mime: 'application/json', content: JSON.stringify(raw), source: 'ahrefs', filename: 'ahrefs-domains.json' }] }
  },
}
