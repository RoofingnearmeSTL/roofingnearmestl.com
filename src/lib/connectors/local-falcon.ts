import { envPresent, type Connector, type ConnectorResult, type MetricRow } from './types'
import { asArray, asRecord, dim, http, httpError, isoDay, num, str } from '../competitor/http'

// Local Falcon: Google Maps grid-scan rankings (ARP = average rank position, ATRP = average rank where the business
// shows, SoLV = share of local voice). Docs: https://docs.localfalcon.com (OpenAPI: /openapi.yaml). Base
// https://api.localfalcon.com. POST /v1/reports/ lists scan reports; POST /v1/reports/{report_key}/ returns one report
// with `data_points`. Auth: `api_key`; sent as Bearer header (documented alternative to the form field).
// Env: LOCAL_FALCON_API_KEY. Scans cost credits in Local Falcon; this connector only READS existing reports, it never
// starts a scan. Field names inside data_points are read defensively because the public page does not spell them out.

export const LOCAL_FALCON_BASE = 'https://api.localfalcon.com'

export type FalconReport = { report_key: string; keyword: string; date: string; grid_size: number | null; arp: number | null; atrp: number | null; solv: number | null }

export function parseReports(json: unknown): FalconReport[] {
  const data = asRecord(asRecord(json).data)
  const out: FalconReport[] = []
  for (const raw of asArray(data.reports)) {
    const r = asRecord(raw)
    const key = str(r.report_key, 80) || str(r.id, 80)
    if (!key) continue
    const date = str(r.date, 40) || str(r.created_at, 40)
    out.push({ report_key: key, keyword: str(r.keyword, 100), date, grid_size: num(r.grid_size), arp: num(r.arp), atrp: num(r.atrp), solv: num(r.solv) })
  }
  return out
}

/** Date text from Local Falcon (MM/DD/YYYY or ISO) to YYYY-MM-DD; null when unreadable. */
export function toIsoDate(s: string): string | null {
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s)
  if (us) return `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(s)
  return iso ? iso[1] : null
}

export function metricsFromReports(reports: FalconReport[], fallbackDate: string): MetricRow[] {
  const out: MetricRow[] = []
  for (const r of reports) {
    const date = toIsoDate(r.date) ?? fallbackDate
    const d = dim(r.keyword) + (r.grid_size ? ` (${r.grid_size}x${r.grid_size})` : '')
    for (const [metric, v] of [['arp', r.arp], ['atrp', r.atrp], ['solv', r.solv]] as const) {
      if (v !== null) out.push({ metric_date: date, source: 'local_falcon', metric, dimension: d, value: v })
    }
  }
  return out
}

export const localFalconConnector: Connector = {
  name: 'local_falcon',
  configured: (env) => envPresent(env, 'LOCAL_FALCON_API_KEY'),
  async run(ctx): Promise<ConnectorResult> {
    const key = ctx.env.LOCAL_FALCON_API_KEY!.trim()
    const now = (ctx.now ?? (() => new Date()))()
    const body = new URLSearchParams({ limit: String(Math.min(Math.max(Number(ctx.params?.limit ?? 20) || 20, 1), 100)) })
    const res = await http(ctx.fetchImpl, `${LOCAL_FALCON_BASE}/v1/reports/`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded' },
      body,
    })
    if (!res.ok) return { ok: false, error: httpError('local_falcon', res.status) }
    const reports = parseReports(res.json)
    // full report (with the grid points) for the newest few: feeds the "map rank by area" part of the competitor breakdown
    const files = [{ department: 'marketing-data', title: 'Local Falcon report list', mime: 'application/json', content: JSON.stringify(reports), source: 'local_falcon', filename: 'local-falcon-reports.json' }]
    const detail = Math.min(Number(ctx.params?.detail ?? 3) || 0, 5)
    const grids: { report_key: string; keyword: string; data_points: unknown[] }[] = []
    for (const r of reports.slice(0, detail)) {
      const d = await http(ctx.fetchImpl, `${LOCAL_FALCON_BASE}/v1/reports/${encodeURIComponent(r.report_key)}/`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({}),
      })
      if (d.ok) grids.push({ report_key: r.report_key, keyword: r.keyword, data_points: asArray(asRecord(asRecord(d.json).data).data_points ?? asRecord(d.json).data_points) })
    }
    if (grids.length) files.push({ department: 'marketing-data', title: 'Local Falcon grid points (latest reports)', mime: 'application/json', content: JSON.stringify(grids), source: 'local_falcon', filename: 'local-falcon-grids.json' })
    return { ok: true, metrics: metricsFromReports(reports, isoDay(now)), files }
  },
}
