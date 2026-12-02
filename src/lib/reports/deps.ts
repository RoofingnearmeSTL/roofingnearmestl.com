import type { SupabaseClient } from '@supabase/supabase-js'
import { listQueue } from '@/lib/data-store/queue-store'
import { setFactValues } from '@/lib/data-store/facts-store'
import { listAutoshipRuns } from '@/lib/data-store/autoship-store'
import { listMetrics } from '@/lib/data-store/metrics-store'
import type { ReportDeps } from './compile'
import type { ScanSummary } from './types'

// Report inputs read from Supabase with the service role. Aggregates only: no lead rows, no scan text.
export function supabaseDeps(client: SupabaseClient): ReportDeps {
  return {
    metrics: (since, until) => listMetrics(client, { since, until, limit: 5000 }),
    queue: () => listQueue(client, { limit: 1000 }),
    runs: (sinceIso) => listAutoshipRuns(client, { since: sinceIso, limit: 500 }),
    facts: () => setFactValues(client),
    async scans() {
      const { data, error } = await client
        .from('competitor_changes')
        .select('company,company_name,scan_date,pages_before,pages_now,added_count,removed_count')
        .order('scan_date', { ascending: false })
        .limit(300)
      if (error) throw new Error('scans')
      const latest = new Map<string, ScanSummary>()
      for (const r of (data ?? []) as Record<string, unknown>[]) {
        const company = String(r.company ?? '')
        if (!company || latest.has(company)) continue
        latest.set(company, {
          company, name: String(r.company_name ?? company), scan_date: String(r.scan_date ?? ''),
          pages_before: typeof r.pages_before === 'number' ? r.pages_before : null, pages_now: typeof r.pages_now === 'number' ? r.pages_now : null,
          added: Number(r.added_count ?? 0), removed: Number(r.removed_count ?? 0),
        })
      }
      return [...latest.values()]
    },
    async leadCounts(fromIso, toIso) {
      const count = async (testOnly: boolean) => {
        let q = client.from('leads').select('id', { count: 'exact', head: true }).gte('created_at', fromIso).lt('created_at', toIso)
        if (testOnly) q = q.eq('is_test', true)
        const { count: n, error } = await q
        if (error) throw new Error('leads')
        return n ?? 0
      }
      return { total: await count(false), test: await count(true) }
    },
  }
}
