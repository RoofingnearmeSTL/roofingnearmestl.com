import type { MetricRow } from '../data-store/automation-types'

// Local rankings from metrics_daily rows written by the Local Falcon connector / CSV import (source 'local_falcon').
// The metric name says what it is (e.g. avg_rank, solv) and `dimension` the keyword or area. Totals only.

export type RankingRow = { label: string; metric: string; latest: number; previous: number | null; date: string; better: boolean | null }

const LOWER_IS_BETTER = /(rank|position|arp|atrp)/i

const humanize = (s: string): string => s.replace(/[_-]+/g, ' ').trim()

export function buildRankings(rows: MetricRow[], max = 12): RankingRow[] {
  const groups = new Map<string, MetricRow[]>()
  for (const r of rows) {
    if (r.source !== 'local_falcon') continue
    const key = `${r.metric}|${r.dimension ?? ''}`
    const g = groups.get(key) ?? []
    g.push(r)
    groups.set(key, g)
  }
  const out: RankingRow[] = []
  for (const g of groups.values()) {
    g.sort((a, b) => (a.metric_date < b.metric_date ? 1 : -1))
    const [a, b] = g
    const lowerBetter = LOWER_IS_BETTER.test(a.metric)
    out.push({
      label: humanize(a.dimension || a.metric),
      metric: humanize(a.metric),
      latest: a.value,
      previous: b ? b.value : null,
      date: a.metric_date,
      better: b && b.value !== a.value ? (lowerBetter ? a.value < b.value : a.value > b.value) : null,
    })
  }
  return out.sort((x, y) => (x.label < y.label ? -1 : x.label > y.label ? 1 : x.metric < y.metric ? -1 : 1)).slice(0, max)
}
