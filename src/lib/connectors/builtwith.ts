import { envPresent, type Connector, type ConnectorResult } from './types'
import { asArray, asRecord, cleanDomain, http, httpError, isoDay, str, MAX_MARKET_DOMAINS } from '../competitor/http'

// BuiltWith Domain API: technology stack of a domain (CMS, analytics, chat, forms, booking, ad pixels).
// Docs: https://api.builtwith.com  GET https://api.builtwith.com/v26/api.json?KEY=..&LOOKUP=domain
// BuiltWith only documents the key as a query parameter, so the URL carries it: this connector never logs or returns the
// URL. NOMETA/NOATTR trim the answer to technologies (no contact details are requested). Env: BUILTWITH_API_KEY.

export const BUILTWITH_URL = 'https://api.builtwith.com/v26/api.json'

export type Tech = { name: string; tag: string }

export function parseTechnologies(json: unknown): Tech[] {
  const seen = new Map<string, Tech>()
  for (const res of asArray(asRecord(json).Results)) {
    for (const p of asArray(asRecord(asRecord(res).Result).Paths)) {
      for (const t of asArray(asRecord(p).Technologies)) {
        const r = asRecord(t)
        const name = str(r.Name, 80)
        if (name && !seen.has(name)) seen.set(name, { name, tag: str(r.Tag, 60) })
      }
    }
  }
  return [...seen.values()]
}

export const builtwithConnector: Connector = {
  name: 'builtwith',
  configured: (env) => envPresent(env, 'BUILTWITH_API_KEY'),
  async run(ctx): Promise<ConnectorResult> {
    const key = ctx.env.BUILTWITH_API_KEY!.trim()
    const domains = ((ctx.params?.domains as string[] | undefined) ?? []).map((d) => cleanDomain(String(d))).filter((d): d is string => !!d).slice(0, MAX_MARKET_DOMAINS)
    const today = isoDay((ctx.now ?? (() => new Date()))())
    const stacks: Record<string, Tech[]> = {}
    for (const lookup of domains) {
      const res = await http(ctx.fetchImpl, `${BUILTWITH_URL}?${new URLSearchParams({ KEY: key, LOOKUP: lookup, NOMETA: 'yes', NOATTR: 'yes' })}`)
      if (!res.ok) return { ok: false, error: httpError('builtwith', res.status) }
      stacks[lookup] = parseTechnologies(res.json)
    }
    return {
      ok: true,
      metrics: Object.entries(stacks).map(([d, t]) => ({ metric_date: today, source: 'builtwith', metric: 'technologies_detected', dimension: d, value: t.length })),
      files: domains.length ? [{ department: 'marketing-research', title: `Competitor technology stacks (${today})`, mime: 'application/json', content: JSON.stringify(stacks), source: 'builtwith', filename: 'builtwith-stacks.json' }] : [],
    }
  },
}
