import { envPresent, type Connector, type ConnectorResult } from './types'
import { asArray, asRecord, http, httpError, isoDay, str } from '../competitor/http'

// PlePer (pleper.com): local SEO tools incl. a Google Business Profile Scrape API.
// DOCS STATUS: PlePer states that the API documentation is shown only after registration (page
// /index.php?do=api_docs_scrape behind login). The base URL, auth scheme and response schema are NOT public, so this
// connector is deliberately thin and configurable instead of guessing:
//   - base URL: ctx.params.baseUrl or env PLEPER_API_BASE (must be https://...pleper.com); no default;
//   - auth: Authorization: Bearer PLEPER_API_KEY (the common scheme; change here once the registered docs say otherwise);
//   - request: GET {base}?cid=<GBP CID> or ?q=<name>; the raw JSON answer is stored as-is and any `services`/`categories`
//     arrays found are summarised. Treat this as UNVERIFIED until Mike pastes the docs from his PlePer account.
// Without PLEPER_API_KEY and a base URL it reports not_configured. Env: PLEPER_API_KEY, PLEPER_API_BASE (optional).

function baseUrl(ctx: { env: Record<string, string | undefined>; params?: Record<string, unknown> }): string | null {
  const b = String(ctx.params?.baseUrl ?? ctx.env.PLEPER_API_BASE ?? '').trim()
  try {
    const u = new URL(b)
    return u.protocol === 'https:' && (u.hostname === 'pleper.com' || u.hostname.endsWith('.pleper.com')) ? u.toString() : null
  } catch {
    return null
  }
}

export const pleperConnector: Connector = {
  name: 'pleper',
  configured: (env) => envPresent(env, 'PLEPER_API_KEY') && !!baseUrl({ env }),
  async run(ctx): Promise<ConnectorResult> {
    const base = baseUrl(ctx)
    if (!base) return { ok: true, skipped: 'not_configured' }
    const cids = ((ctx.params?.cids as string[] | undefined) ?? []).filter((c) => /^\d{5,25}$/.test(String(c))).slice(0, 10)
    const today = isoDay((ctx.now ?? (() => new Date()))())
    const out: Record<string, unknown> = {}
    let services = 0
    for (const cid of cids) {
      const res = await http(ctx.fetchImpl, `${base}${base.includes('?') ? '&' : '?'}${new URLSearchParams({ cid })}`, { headers: { authorization: `Bearer ${ctx.env.PLEPER_API_KEY!.trim()}`, accept: 'application/json' } })
      if (!res.ok) return { ok: false, error: httpError('pleper', res.status) }
      out[cid] = res.json
      const r = asRecord(res.json)
      services += asArray(r.services).length + asArray(r.categories).length + (str(r.primary_category) ? 1 : 0)
    }
    return {
      ok: true,
      metrics: [{ metric_date: today, source: 'pleper', metric: 'gbp_profiles_fetched', dimension: '', value: cids.length }, { metric_date: today, source: 'pleper', metric: 'gbp_services_and_categories', dimension: '', value: services }],
      files: cids.length ? [{ department: 'marketing-scrapes', title: `PlePer GBP data (${today})`, mime: 'application/json', content: JSON.stringify(out), source: 'pleper', filename: 'pleper-gbp.json' }] : [],
    }
  },
}
