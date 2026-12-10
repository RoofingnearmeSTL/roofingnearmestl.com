import { envPresent, type Connector, type ConnectorResult, type MetricRow } from './types'
import { asArray, asRecord, cleanDomain, dim, http, httpError, isoDay, num, str, MAX_MARKET_DOMAINS } from '../competitor/http'
import { AHREFS_DR_ATTRIBUTION } from './sources'

// Ahrefs free Domain Rating for our site and each competitor domain: ONE batch call per run.
// Docs: https://docs.ahrefs.com/reference/public.json  POST https://api.ahrefs.com/v3/public/domain-rating-free
// body {"targets": [...]} (up to 1000) -> {"domain_rating": {"targets": [{"target", "domain_rating"}], "license"}}.
// Free: costs no API units and works with a free "API v3 for public endpoints" key (Ahrefs account settings, API keys).
// Mike's account can only create those keys, so the paid Site Explorer endpoints this connector used before Dec 10 2026
// (domain-rating + metrics, Lite plan and up, 50+ units a call) always answered 401. Restore them from git history if he
// ever buys API units. Licence (https://ahrefs.com/legal/domain-rating-license): wherever a DR value is shown,
// "Domain Rating by Ahrefs" linked to https://ahrefs.com/ must sit next to it (AHREFS_DR_ATTRIBUTION, which the MCP
// metrics tools add); no reselling or redistributing. Errors are fixed strings, never the response body. Env: AHREFS_API_KEY.

export const AHREFS_DR_URL = 'https://api.ahrefs.com/v3/public/domain-rating-free'

export const ahrefsConnector: Connector = {
  name: 'ahrefs',
  configured: (env) => envPresent(env, 'AHREFS_API_KEY'),
  async run(ctx): Promise<ConnectorResult> {
    const key = ctx.env.AHREFS_API_KEY!.trim()
    const now = (ctx.now ?? (() => new Date()))()
    const today = isoDay(now)
    const cleaned = ((ctx.params?.domains as string[] | undefined) ?? []).map((d) => cleanDomain(String(d))).filter((d): d is string => !!d)
    const domains = [...new Set(cleaned)].slice(0, MAX_MARKET_DOMAINS)
    if (!domains.length) return { ok: true, metrics: [] }
    const res = await http(ctx.fetchImpl, AHREFS_DR_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ targets: domains }),
    })
    if (!res.ok) return { ok: false, error: httpError(res.status === 401 || res.status === 403 ? 'ahrefs (key not accepted)' : 'ahrefs', res.status) }
    const wanted = new Set(domains)
    const metrics: MetricRow[] = []
    for (const item of asArray(asRecord(asRecord(res.json).domain_rating).targets)) {
      const rec = asRecord(item)
      const domain = cleanDomain(str(rec.target, 300))
      const value = num(rec.domain_rating)
      if (!domain || !wanted.has(domain) || value === null || value < 0 || value > 100) continue
      wanted.delete(domain) // first answer per domain wins
      metrics.push({ metric_date: today, source: 'ahrefs', metric: 'domain_rating', dimension: dim(domain), value })
    }
    if (!metrics.length) return { ok: false, error: 'ahrefs: no domain rating in the answer' }
    const content = JSON.stringify({
      attribution: AHREFS_DR_ATTRIBUTION,
      date: today,
      ratings: metrics.map((m) => ({ domain: m.dimension, domain_rating: m.value })),
    })
    return {
      ok: true,
      metrics,
      files: [{ department: 'marketing-data', title: `Ahrefs Domain Rating (${today})`, mime: 'application/json', content, source: 'ahrefs', filename: 'ahrefs-domain-rating.json' }],
    }
  },
}
