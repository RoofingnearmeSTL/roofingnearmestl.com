import { envPresent, type Connector, type ConnectorResult, type MetricRow } from './types'
import { asArray, asRecord, dim, http, httpError, isoDay, num, str } from '../competitor/http'
import type { SCAN_SETTING_METRICS } from './sources'

// Local Falcon: Google Maps grid-scan rankings (ARP = average rank position, ATRP = average rank where the business
// shows, SoLV = share of local voice). Docs: https://docs.localfalcon.com (OpenAPI: /openapi.yaml). Base
// https://api.localfalcon.com. POST /v1/reports/ lists scan reports; POST /v1/reports/{report_key}/ returns one report
// with `data_points`. Auth: `api_key`; sent as Bearer header (documented alternative to the form field).
// Env: LOCAL_FALCON_API_KEY. Scans cost credits in Local Falcon; this connector only READS existing reports, it never
// starts a scan. Field names inside data_points are read defensively because the public page does not spell them out.
// Two scans of a keyword only compare when they were set up the same way, so the grid size and (when it isn't Google) the
// platform go in the dimension, and the map center and radius are saved as their own rows (SCAN_SETTING_METRICS).

export const LOCAL_FALCON_BASE = 'https://api.localfalcon.com'

export type FalconReport = {
  report_key: string; keyword: string; date: string; timestamp: number | null; platform: string; grid_size: number | null
  center_lat: number | null; center_lng: number | null; radius_mi: number | null
  arp: number | null; atrp: number | null; solv: number | null
}

const KM_TO_MI = 0.621371
const round = (n: number, places: number): number => Number(n.toFixed(places))

/** Map center to 4 decimals (about 11 m), or null unless both halves are real coordinates. */
function scanCenter(lat: number | null, lng: number | null): { lat: number; lng: number } | null {
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  return { lat: round(lat, 4), lng: round(lng, 4) }
}

/** Radius in miles; null when the unit isn't one we know, so a km radius is never read as miles. */
function radiusMiles(radius: number | null, unit: string): number | null {
  if (radius === null || radius <= 0) return null
  if (unit === 'mi') return round(radius, 2)
  if (unit === 'km') return round(radius * KM_TO_MI, 2)
  return null
}

export function parseReports(json: unknown): FalconReport[] {
  const data = asRecord(asRecord(json).data)
  const out: FalconReport[] = []
  for (const raw of asArray(data.reports)) {
    const r = asRecord(raw)
    const key = str(r.report_key, 80) || str(r.id, 80)
    if (!key) continue
    const date = str(r.date, 40) || str(r.created_at, 40)
    const platform = str(r.platform, 20).toLowerCase()
    const center = scanCenter(num(r.lat), num(r.lng))
    out.push({
      report_key: key, keyword: str(r.keyword, 100), date, timestamp: num(r.timestamp), platform: /^[a-z]+$/.test(platform) ? platform : '', grid_size: num(r.grid_size),
      center_lat: center?.lat ?? null, center_lng: center?.lng ?? null, radius_mi: radiusMiles(num(r.radius), str(r.measurement, 10).toLowerCase()),
      arp: num(r.arp), atrp: num(r.atrp), solv: num(r.solv),
    })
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

/** "roof repair (9x9)", or "roof repair (9x9, apple)" for a scan of anything other than Google Maps. */
function scanLabel(r: FalconReport): string {
  const setup = [r.grid_size ? `${r.grid_size}x${r.grid_size}` : '', r.platform === 'google' ? '' : r.platform].filter(Boolean).join(', ')
  return dim(r.keyword) + (setup ? ` (${setup})` : '')
}

export function metricsFromReports(reports: FalconReport[], fallbackDate: string): MetricRow[] {
  // One scan per keyword, setup and day: the newest. All its rows come from that scan, so results never sit next to
  // another scan's center or radius.
  const scans = new Map<string, { date: string; label: string; r: FalconReport }>()
  for (const r of [...reports].sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0))) {
    const date = toIsoDate(r.date) ?? fallbackDate
    const label = scanLabel(r)
    scans.set(`${date}|${label}`, { date, label, r })
  }
  const out: MetricRow[] = []
  for (const { date, label, r } of scans.values()) {
    const settings: Record<(typeof SCAN_SETTING_METRICS)[number], number | null> = { center_lat: r.center_lat, center_lng: r.center_lng, radius_mi: r.radius_mi }
    for (const [metric, v] of Object.entries({ arp: r.arp, atrp: r.atrp, solv: r.solv, ...settings })) {
      if (v !== null) out.push({ metric_date: date, source: 'local_falcon', metric, dimension: label, value: v })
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
