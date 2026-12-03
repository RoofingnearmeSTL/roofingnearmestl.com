import { NextResponse } from 'next/server'
import { serverSupabase } from '@/lib/data-store/server-client'
import { recordSyncRun, upsertMetrics } from '@/lib/data-store/metrics-store'
import { importExport } from '@/lib/connectors/import/importers'
import { guard } from '@/lib/cockpit/auth'

// Upload Mike's manual exports (GA4 CSV, Google Ads reports and Keyword Planner stats, Meta CSV, Local Falcon CSV, Ahrefs TSV)
// into metrics_daily. Behind the dashboard password (src/proxy.ts matches /api/dashboard/*). Columns that look like names,
// emails, phones or addresses are dropped before anything is stored; the file itself is never stored or logged.
// POST multipart/form-data: field "file" (repeatable, up to 10, 5 MB each); optional "date" (YYYY-MM-DD) for exports with no date inside.
// Owner only, and only from our own page (x-cockpit header + same-site; see src/lib/cockpit/auth.ts). The upload card is
// on the cockpit (src/lib/cockpit/ui/import-upload.tsx).
export const runtime = 'nodejs'
export const maxDuration = 60

const MAX_FILES = 10
const MAX_BYTES = 5 * 1024 * 1024

export async function POST(req: Request) {
  const g = guard(req, { write: true, upload: true, ownerOnly: true })
  if (!g.ok) return g.response
  try {
    const client = serverSupabase(process.env)
    if (!client) return NextResponse.json({ ok: false, setup: 'supabase_missing' }, { status: 503 })
    const form = await req.formData()
    const files = form.getAll('file').filter((f): f is File => typeof f !== 'string')
    if (files.length === 0) return NextResponse.json({ ok: false, error: 'no file' }, { status: 400 })
    if (files.length > MAX_FILES) return NextResponse.json({ ok: false, error: 'too many files' }, { status: 400 })
    const dateField = form.get('date')
    const date = typeof dateField === 'string' ? dateField : undefined
    const report: { name: string; ok: boolean; kind?: string; rows: number; dropped_columns: string[]; error?: string }[] = []
    let total = 0
    for (const f of files) {
      const name = f.name.slice(0, 120)
      if (f.size > MAX_BYTES) { report.push({ name, ok: false, rows: 0, dropped_columns: [], error: 'file too large' }); continue }
      const res = importExport(new Uint8Array(await f.arrayBuffer()), { filename: f.name, date })
      if (res.ok && res.rows.length) total += (await upsertMetrics(client, res.rows)).upserted
      report.push({ name, ok: res.ok, kind: res.kind, rows: res.rows.length, dropped_columns: res.droppedColumns, ...(res.error ? { error: res.error } : {}) })
    }
    await recordSyncRun(client, { kind: 'import', trigger: 'manual', ok: report.every((r) => r.ok), counts: { upserted: total, files: files.length } }).catch(() => undefined)
    return NextResponse.json({ ok: report.every((r) => r.ok), upserted: total, files: report })
  } catch {
    return NextResponse.json({ ok: false, error: 'Unexpected error' }, { status: 500 })
  }
}
