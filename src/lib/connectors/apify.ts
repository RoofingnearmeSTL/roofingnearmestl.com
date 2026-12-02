import { envPresent, type Connector, type ConnectorResult } from './types'
import { asArray, asRecord, http, httpError, isoDay, num } from '../competitor/http'

// Apify: run a public Actor synchronously and read its dataset. Used for Google Maps / Business Profile data of local
// competitors (GBP services, categories, rating, review count).
// Docs: https://docs.apify.com/api/v2/act-run-sync-get-dataset-items-post
//   POST https://api.apify.com/v2/actors/{owner}~{actor}/run-sync-get-dataset-items?timeout=..&limit=..  body = Actor input.
//   201 = JSON array of items; 408 when the run takes longer than 300 s (we ask for 120 s). Auth: Bearer APIFY_TOKEN.
// The Actor INPUT fields are Actor-specific and not part of the Apify API; the defaults below match the Actor named in the
// Apify docs example (compass~google-maps-extractor) and can be replaced through ctx.params.input. Only business listing
// data is requested (no personal profiles, no review author names: the Actor output is trimmed to aggregates in the breakdown).
// Env: APIFY_TOKEN.

export const APIFY_BASE = 'https://api.apify.com/v2'
export const DEFAULT_ACTOR = 'compass~google-maps-extractor'

export const apifyConnector: Connector = {
  name: 'apify',
  configured: (env) => envPresent(env, 'APIFY_TOKEN'),
  async run(ctx): Promise<ConnectorResult> {
    const actor = String(ctx.params?.actor ?? DEFAULT_ACTOR)
    if (!/^[A-Za-z0-9_.-]{1,60}[~/][A-Za-z0-9_.-]{1,80}$/.test(actor)) return { ok: false, error: 'apify: invalid actor id' }
    const limit = Math.min(Math.max(Number(ctx.params?.limit ?? 20) || 20, 1), 100)
    const input = (ctx.params?.input as Record<string, unknown> | undefined) ?? { searchStringsArray: ['roofing contractor'], locationQuery: 'St. Louis, MO, USA', maxCrawledPlacesPerSearch: limit }
    const today = isoDay((ctx.now ?? (() => new Date()))())
    const res = await http(
      ctx.fetchImpl,
      `${APIFY_BASE}/actors/${actor.replace('/', '~')}/run-sync-get-dataset-items?${new URLSearchParams({ timeout: '120', limit: String(limit), clean: 'true' })}`,
      { method: 'POST', headers: { authorization: `Bearer ${ctx.env.APIFY_TOKEN!.trim()}`, 'content-type': 'application/json' }, body: JSON.stringify(input) },
      150_000,
    )
    if (!res.ok) return { ok: false, error: httpError('apify', res.status) }
    const items = asArray(res.json)
    const ratings = items.map((i) => num(asRecord(i).totalScore)).filter((n): n is number => n !== null)
    return {
      ok: true,
      metrics: [
        { metric_date: today, source: 'apify', metric: 'places_found', dimension: 'google_maps', value: items.length },
        ...(ratings.length ? [{ metric_date: today, source: 'apify', metric: 'avg_rating', dimension: 'google_maps', value: Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100 }] : []),
      ],
      files: [{ department: 'marketing-scrapes', title: `Apify Google Maps listings (${today})`, mime: 'application/json', content: JSON.stringify(items), source: 'apify', filename: 'apify-places.json' }],
    }
  },
}
