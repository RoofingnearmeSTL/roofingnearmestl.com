// Date helpers shared by the Google connectors (UTC days, YYYY-MM-DD).
export const isoDay = (d: Date): string => d.toISOString().slice(0, 10)

export function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * 86400000)
}

// Last `days` complete days ending `lagDays` before today (GA4 lag 1, Search Console lag 2).
export function dayRange(now: Date, days: number, lagDays: number): { start: string; end: string } {
  const n = Math.min(90, Math.max(1, Math.trunc(days) || 3))
  const end = addDays(now, -lagDays)
  return { start: isoDay(addDays(end, -(n - 1))), end: isoDay(end) }
}

// GA4 returns dates as YYYYMMDD.
export function ga4Date(v: string): string | null {
  return /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null
}

export function snake(s: string): string {
  return s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase().slice(0, 60)
}

// Dimension values never carry a query string (it can hold personal data); capped to the column limit.
export function cleanDimension(prefix: string, parts: string[]): string {
  return `${prefix}:${parts.map((p) => p.split('?')[0].split('#')[0]).join('|')}`.slice(0, 200)
}
