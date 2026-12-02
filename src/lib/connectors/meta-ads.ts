import { envPresent, type Connector, type ConnectorResult, type MetricRow } from './types'
import { asArray, asRecord, dim, http, httpError, isoDay, num, str } from '../competitor/http'

// Meta Marketing API: ad insights (spend, impressions, clicks, leads) by day and by region. READ ONLY (ads_read).
// Docs: https://developers.facebook.com/docs/marketing-api/insights  (GET /{ad-account-id}/insights; examples use v27.0).
// Env: META_SYSTEM_USER_TOKEN, META_AD_ACCOUNT_ID ("123..." or "act_123..."). The token goes in the Authorization
// header, never in the URL. Region breakdown shows Illinois spend (Growth Plan v4: "a third of spend went to IL").
// Totals only: no lead names or contact details are ever requested.

export const META_GRAPH = 'https://graph.facebook.com/v27.0'
const LEAD_ACTIONS = new Set(['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead'])

export function rowsFromInsights(data: unknown[]): MetricRow[] {
  const out: MetricRow[] = []
  for (const raw of data) {
    const r = asRecord(raw)
    const date = str(r.date_start, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    const d = dim(str(r.region, 80))
    const push = (metric: string, v: number | null) => {
      if (v !== null) out.push({ metric_date: date, source: 'meta_ads', metric, dimension: d, value: v })
    }
    push('spend_usd', num(r.spend))
    push('impressions', num(r.impressions))
    push('clicks', num(r.clicks))
    let leads = 0
    for (const a of asArray(r.actions)) {
      const ar = asRecord(a)
      if (LEAD_ACTIONS.has(str(ar.action_type, 80))) leads = Math.max(leads, num(ar.value) ?? 0) // the same lead is reported under several action types
    }
    push('leads', leads)
  }
  return out
}

export const metaAdsConnector: Connector = {
  name: 'meta_ads',
  configured: (env) => envPresent(env, 'META_SYSTEM_USER_TOKEN', 'META_AD_ACCOUNT_ID'),
  async run(ctx): Promise<ConnectorResult> {
    const token = ctx.env.META_SYSTEM_USER_TOKEN!.trim()
    const acct = ctx.env.META_AD_ACCOUNT_ID!.trim().replace(/^act_/, '')
    if (!/^\d{5,20}$/.test(acct)) return { ok: false, error: 'meta_ads: META_AD_ACCOUNT_ID is not a numeric id' }
    const days = Math.min(Math.max(Number(ctx.params?.days ?? 7) || 7, 1), 90)
    const now = (ctx.now ?? (() => new Date()))()
    const since = isoDay(new Date(now.getTime() - days * 86_400_000))
    const q = new URLSearchParams({
      fields: 'spend,impressions,clicks,actions',
      level: 'account',
      time_increment: '1',
      breakdowns: 'region',
      time_range: JSON.stringify({ since, until: isoDay(now) }),
      limit: '500',
    })
    const rows: unknown[] = []
    let url: string | null = `${META_GRAPH}/act_${acct}/insights?${q}`
    for (let page = 0; url && page < 10; page++) {
      const res = await http(ctx.fetchImpl, url, { headers: { authorization: `Bearer ${token}` } })
      if (!res.ok) return { ok: false, error: httpError('meta_ads', res.status) }
      const body = asRecord(res.json)
      rows.push(...asArray(body.data))
      const next = str(asRecord(body.paging).next, 2000)
      url = next.startsWith(`${META_GRAPH}/`) ? next : null // never follow a pagination link to another host (it carries query tokens)
    }
    const metrics = rowsFromInsights(rows)
    return {
      ok: true,
      metrics,
      files: [{ department: 'marketing-data', title: `Meta ads insights by day and region (${since} to ${isoDay(now)})`, mime: 'application/json', content: JSON.stringify(rows), source: 'meta_ads', filename: 'meta-insights.json' }],
    }
  },
}
