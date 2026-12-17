import { fetchWithTimeout } from '../connectors/types'

// Small shared helpers for the market connectors. Nothing here ever returns a response body in an error string.

export type HttpResult = { ok: boolean; status: number; json: unknown; text: string }

export const isoDay = (d: Date): string => d.toISOString().slice(0, 10)

export const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
export const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
export const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}
export const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.slice(0, max) : '')

/** Lowercase, [a-z0-9_] only: safe for the metrics_daily `metric`/`source` columns. */
export const slug = (s: string, max = 60): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, max) || 'x'

/** Dimension text for metrics_daily: a short label, never a URL with a query string. */
export const dim = (s: string): string => s.replace(/[?#].*$/, '').slice(0, 120)

/** fetch + parse. JSON parse failures give json = null. Never throws on HTTP status; may throw on network error/timeout. */
export async function http(fetchImpl: typeof fetch | undefined, url: string, init: RequestInit = {}, ms = 20000): Promise<HttpResult> {
  const res = await fetchWithTimeout(fetchImpl, url, init, ms)
  const text = await res.text().catch(() => '')
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  return { ok: res.ok, status: res.status, json, text }
}

/** Fixed, safe error string for a non-2xx answer (status only). */
export const httpError = (name: string, status: number): string => `${name} request failed (${status})`

/** At most this many competitor domains per market run (Mike's list has 13). Each one costs 1 BuiltWith lookup and 1
 * Firecrawl scrape on every run (Ahrefs Domain Rating is one free batch call for all of them), and the run must finish
 * inside the route's 5-minute limit (maxDuration 300). */
export const MAX_COMPETITOR_DOMAINS = 15
/** Own site + competitors: the most domains one connector (Ahrefs, BuiltWith) looks up in a run. */
export const MAX_MARKET_DOMAINS = MAX_COMPETITOR_DOMAINS + 1

/** Valid public http(s) host name for a competitor/own domain; rejects paths, ports, IPs and localhost. */
export function cleanDomain(input: string): string | null {
  const d = input.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '')
  if (!/^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(d)) return null
  if (/^\d+(\.\d+)+$/.test(d) || d === 'localhost' || d.endsWith('.local') || d.endsWith('.internal')) return null
  return d
}

/** Our own website's domain: MARKET_OWN_DOMAIN, or roofingnearmestl.com when that is unset or not a domain. */
export const ownDomain = (env: Record<string, string | undefined>): string => cleanDomain(env.MARKET_OWN_DOMAIN ?? '') ?? 'roofingnearmestl.com'
