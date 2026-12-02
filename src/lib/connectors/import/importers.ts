import type { MetricRow } from '../types'
import { decodeText, detectDelimiter, parseDateRange, parseDelimited, parseNumber, snake, validIsoDate } from './parse'

// CSV/TSV importers for Mike's manual exports -> metrics_daily rows. Totals and labels only:
//  - any column that looks like a person's name, email, phone or street address is dropped before anything else happens;
//  - any dimension label containing an email or phone number is redacted;
//  - Local Falcon keeps only OUR business's rows (competitor listings carry phones and addresses).
// Supported: GA4 CSV (# comment header), Google Ads reports and Keyword Planner stats (UTF-16 tab), Meta Ads CSV,
// Local Falcon CSV, Ahrefs TSV. Fixtures in tests/fixtures/import/ are synthetic; real exports are never committed.

export type ImportKind = 'ga4_csv' | 'ads_report' | 'keyword_planner' | 'meta_csv' | 'local_falcon' | 'ahrefs_tsv'
export type ImportResult = { ok: boolean; kind?: ImportKind; rows: MetricRow[]; droppedColumns: string[]; error?: string }
export type ImportOptions = { filename?: string; now?: Date; date?: string; ownBusiness?: RegExp }

// 'phone' alone is a person's number; "20-second phone calls" is an aggregate count and stays.
const PII_HEADER = /e-?mail|^(phone|mobile|cell|telephone)(\s*number)?$|phone\s*number|first\s*name|last\s*name|full\s*name|^name$|^contact\b|street|^address$|\bssn\b|ip\s*address/i
const PII_VALUE = /[^\s@]+@[^\s@]+\.[^\s@]+|\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/

export const isPiiHeader = (h: string): boolean => PII_HEADER.test(h.trim())

export function redact(label: string): string {
  return PII_VALUE.test(label) ? label.replace(new RegExp(PII_VALUE.source, 'g'), '[redacted]') : label
}

const dim = (prefix: string, parts: (string | undefined)[], suffix = ''): string => {
  const body = parts.filter((p): p is string => !!p && p.trim() !== '').map((p) => redact(p.trim().split('?')[0])).join('|')
  const tail = suffix ? ` ${suffix}` : ''
  return `${prefix}:${body}`.slice(0, 200 - tail.length) + tail
}

function toRows(date: string, source: string, dimension: string, values: [string, number | null][]): MetricRow[] {
  return values
    .filter((v): v is [string, number] => v[1] !== null && v[0] !== '')
    .map(([metric, value]) => ({ metric_date: date, source, metric, dimension, value }))
}

function dropPii(header: string[]): { keep: boolean[]; dropped: string[] } {
  const dropped: string[] = []
  const keep = header.map((h) => {
    const bad = isPiiHeader(h)
    if (bad) dropped.push(h)
    return !bad
  })
  return { keep, dropped }
}

const isTotalLabel = (s: string): boolean => /^(grand\s+)?total\b/i.test(s.trim())

export function detectKind(text: string): ImportKind | null {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '')
  const first = lines[0] ?? ''
  const head = lines.slice(0, 6).join('\n')
  if (first.startsWith('#') && /^# (Start date|End date)/m.test(text.slice(0, 2000))) return 'ga4_csv'
  if (/"?Campaign name"?,/.test(head) && /Amount spent|Impressions/.test(head)) return 'meta_csv'
  if (/"?Rank"?,\s*"?Business"?/.test(head) && /ARP/.test(head) && /SoLV/.test(head)) return 'local_falcon'
  if (/Avg\. monthly searches/.test(head)) return 'keyword_planner'
  if (/"?Link type"?\t|"?PR"?\t"?URL"?\t|"?Source URL"?\t/.test(head)) return 'ahrefs_tsv'
  if (lines.length >= 3 && parseDateRange(lines[1] ?? '') && (lines[2] ?? '').includes('\t')) return 'ads_report'
  return null
}

// GA4 export: "# ..." lines (report title, account, property, segment, Start date: YYYYMMDD, End date), then CSV.
function importGa4(text: string, o: ImportOptions): ImportResult {
  const lines = text.split(/\r?\n/)
  const meta = lines.filter((l) => l.startsWith('#')).map((l) => l.replace(/^#\s?/, '').trim())
  const get = (k: string) => meta.find((l) => l.toLowerCase().startsWith(k))?.split(':')[1]?.trim() ?? ''
  const fix = (v: string) => (/^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : v)
  const start = fix(get('start date'))
  const end = fix(get('end date'))
  if (!validIsoDate(end)) return { ok: false, rows: [], droppedColumns: [], error: 'ga4 export has no end date' }
  const title = meta.find((l) => l && !/^[-\s]*$/.test(l) && !/^(Account|Property|Start date|End date|All Users)/i.test(l)) ?? o.filename ?? 'report'
  const slug = snake(title.split(':')[0]).slice(0, 40) || 'report'
  const body = parseDelimited(lines.filter((l) => !l.startsWith('#')).join('\n'), ',')
  const header = body[0]
  if (!header) return { ok: false, rows: [], droppedColumns: [], error: 'ga4 export has no data' }
  const { keep, dropped } = dropPii(header)
  const rows: MetricRow[] = []
  for (const r of body.slice(1)) {
    const label = r[0] ?? ''
    if (!label.trim() || isTotalLabel(label) || !keep[0]) continue
    const d = dim(slug, [label], `[${start}..${end}]`)
    rows.push(...toRows(end, 'ga4_import', d, header.slice(1).map((h, i): [string, number | null] => [keep[i + 1] ? snake(h) : '', parseNumber(r[i + 1])])))
  }
  return { ok: true, kind: 'ga4_csv', rows, droppedColumns: dropped }
}

const LABEL_COLS = new Set(['search term', 'device', 'location', 'campaign', 'ad group', 'keyword', 'landing page', 'match type', 'keyword status', 'final url', 'level', 'status', 'status reasons', 'added/excluded', 'campaign type', 'currency code', 'selected by', 'asset', 'asset type', 'in account?', 'in plan?'])
const ADS_DIM_COLS = ['campaign', 'search term', 'device', 'location', 'keyword', 'landing page', 'match type']

// Google Ads report (tab-separated, title line, date-range line, header, rows, optional Total rows).
function importAds(text: string): ImportResult {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '')
  const range = parseDateRange(lines[1] ?? '')
  if (!range) return { ok: false, rows: [], droppedColumns: [], error: 'ads export has no date range' }
  const title = (lines[0] ?? '').replace(/"/g, '')
  const table = parseDelimited(lines.slice(2).join('\n'), '\t')
  const header = table[0]
  if (!header) return { ok: false, rows: [], droppedColumns: [], error: 'ads export has no data' }
  const isPlanner = header.some((h) => /Avg\. monthly searches/i.test(h))
  const slug = isPlanner ? 'keyword_planner' : snake(title).replace(/_\d.*$/, '').slice(0, 40) || 'ads_report'
  const { keep, dropped } = dropPii(header)
  const lower = header.map((h) => h.trim().toLowerCase())
  const dimIdx = ADS_DIM_COLS.map((n) => lower.indexOf(n)).filter((i) => i >= 0)
  const firstLabel = lower.findIndex((h, i) => i === 0 || !LABEL_COLS.has(h))
  const dimCols = dimIdx.length ? dimIdx : [firstLabel]
  const body = table.slice(1)
  const numeric = header.map((h, i) => {
    if (!keep[i] || LABEL_COLS.has(lower[i]) || dimCols.includes(i)) return false
    const vals = body.map((r) => r[i]).filter((v) => v !== undefined && v.trim() !== '' && !/^\s*-+\s*$/.test(v))
    return vals.length === 0 ? false : vals.filter((v) => parseNumber(v) !== null).length / vals.length >= 0.5
  })
  const rows: MetricRow[] = []
  const source = isPlanner ? 'keyword_planner_import' : 'google_ads_import'
  for (const r of body) {
    if (isTotalLabel(r[0] ?? '') || r.every((c) => !c.trim())) continue
    const d = dim(slug, dimCols.map((i) => r[i]), `[${range.start}..${range.end}]`)
    rows.push(...toRows(range.end, source, d, header.map((h, i): [string, number | null] => [numeric[i] ? snake(h) : '', numeric[i] ? parseNumber(r[i]) : null])))
  }
  return { ok: true, kind: isPlanner ? 'keyword_planner' : 'ads_report', rows, droppedColumns: dropped }
}

const META_NUMERIC = ['Reach', 'Impressions', 'Frequency', 'Results', 'Amount spent (USD)', 'Cost per result', 'Link clicks', 'CPC (cost per link click)', 'CPM (cost per 1,000 impressions)', 'CTR (all)', '20-second phone calls', '60-second phone calls', '20-second Messenger calls', '60-second Messenger calls', 'Page engagement', 'Viewers', 'Views']

function importMeta(text: string): ImportResult {
  const table = parseDelimited(text, detectDelimiter(text.split(/\r?\n/)[0] ?? ''))
  const header = table[0]
  if (!header) return { ok: false, rows: [], droppedColumns: [], error: 'meta export has no data' }
  const { keep, dropped } = dropPii(header)
  const idx = (n: string) => header.indexOf(n)
  const cols = META_NUMERIC.map((n) => ({ n, i: idx(n) })).filter((c) => c.i >= 0 && keep[c.i])
  const rows: MetricRow[] = []
  for (const r of table.slice(1)) {
    const date = [r[idx('Reporting ends')], r[idx('Ends')], r[idx('Reporting starts')]].find((v) => v && validIsoDate(v.trim()))?.trim()
    if (!date) continue
    const d = dim('campaign', [r[idx('Campaign name')], r[idx('Ad set name')]])
    rows.push(...toRows(date, 'meta_ads_import', d, cols.map((c): [string, number | null] => [snake(c.n.replace(/\(USD\)/, 'usd')), parseNumber(r[c.i])])))
  }
  return { ok: true, kind: 'meta_csv', rows, droppedColumns: dropped }
}

function importLocalFalcon(text: string, o: ImportOptions): ImportResult {
  const table = parseDelimited(text, ',')
  const header = table[0]
  if (!header) return { ok: false, rows: [], droppedColumns: [], error: 'local falcon export has no data' }
  const { dropped } = dropPii(header)
  const idx = (n: string) => header.indexOf(n)
  const own = o.ownBusiness ?? /roofing\s*near\s*me/i
  const rows: MetricRow[] = []
  for (const r of table.slice(1)) {
    if (!own.test(r[idx('Business')] ?? '')) continue
    const date = (r[idx('Scan Date')] ?? '').slice(0, 10)
    if (!validIsoDate(date)) continue
    const d = dim('keyword', [r[idx('Keyword')], r[idx('Grid Size')]])
    const pct = (r[idx('Found Percentage')] ?? '').trim()
    rows.push(...toRows(date, 'local_falcon_import', d, [
      ['arp', parseNumber(r[idx('ARP')])], ['atrp', parseNumber(r[idx('ATRP')])], ['solv', parseNumber(r[idx('SoLV')])],
      ['found_in', parseNumber(r[idx('Found In')])], ['found_pct', parseNumber(pct)], ['business_rank', parseNumber(r[idx('Rank')])],
    ]))
  }
  return { ok: true, kind: 'local_falcon', rows, droppedColumns: dropped }
}

function filenameDate(name: string | undefined): string | null {
  const n = name ?? ''
  const iso = n.match(/(\d{4}-\d{2}-\d{2})/)
  if (iso && validIsoDate(iso[1])) return iso[1]
  const m = n.match(/(\d{1,2})-([a-z]{3})-(\d{4})/i)
  if (m) {
    const mi = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase())
    if (mi >= 0) {
      const s = `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`
      if (validIsoDate(s)) return s
    }
  }
  return null
}

// Ahrefs site-audit exports have no date inside: use opts.date, then the date in the file name, then today.
function importAhrefs(text: string, o: ImportOptions): ImportResult {
  const table = parseDelimited(text, '\t')
  const header = table[0]
  if (!header) return { ok: false, rows: [], droppedColumns: [], error: 'ahrefs export has no data' }
  const { dropped } = dropPii(header)
  const date = (o.date && validIsoDate(o.date) ? o.date : null) ?? filenameDate(o.filename) ?? (o.now ?? new Date()).toISOString().slice(0, 10)
  const idx = (n: string) => header.indexOf(n)
  const body = table.slice(1)
  const num = (r: string[], n: string) => parseNumber(r[idx(n)])
  const out: [string, number | null][] = [['rows', body.length]]
  let kind = 'export'
  if (idx('Link type') >= 0) {
    kind = idx('Anchor') >= 0 && idx('Target HTTP status code') >= 0 ? 'anchor_texts' : 'uncrawled_links'
    out.push(['nofollow_links', body.filter((r) => (r[idx('Is nofollow')] ?? '').toLowerCase() === 'true').length])
    if (idx('Target HTTP status code') >= 0) out.push(['broken_targets', body.filter((r) => (num(r, 'Target HTTP status code') ?? 0) >= 400).length])
    out.push(['source_not_200', body.filter((r) => { const s = num(r, 'Source HTTP status code'); return s !== null && s !== 200 }).length])
  } else if (idx('URL') >= 0 && idx('HTTP status code') >= 0) {
    kind = 'internal_urls'
    out.push(['not_200', body.filter((r) => num(r, 'HTTP status code') !== 200).length])
    out.push(['not_indexable', body.filter((r) => (r[idx('Is indexable page')] ?? '').toLowerCase() === 'false').length])
    out.push(['title_over_60', body.filter((r) => (num(r, 'Title length') ?? 0) > 60).length])
    out.push(['missing_title', body.filter((r) => (num(r, 'Title length') ?? 1) === 0).length])
  }
  return { ok: true, kind: 'ahrefs_tsv', rows: toRows(date, 'ahrefs_import', `export:${kind}`, out), droppedColumns: dropped }
}

export function importExport(bytes: Uint8Array, o: ImportOptions = {}): ImportResult {
  let text: string
  try {
    text = decodeText(bytes)
  } catch {
    return { ok: false, rows: [], droppedColumns: [], error: 'could not read the file' }
  }
  const kind = detectKind(text)
  if (!kind) return { ok: false, rows: [], droppedColumns: [], error: 'unrecognised export format' }
  try {
    switch (kind) {
      case 'ga4_csv': return importGa4(text, o)
      case 'ads_report':
      case 'keyword_planner': return importAds(text)
      case 'meta_csv': return importMeta(text)
      case 'local_falcon': return importLocalFalcon(text, o)
      case 'ahrefs_tsv': return importAhrefs(text, o)
    }
  } catch {
    return { ok: false, kind, rows: [], droppedColumns: [], error: 'could not parse the file' }
  }
}
