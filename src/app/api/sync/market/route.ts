import { NextResponse } from 'next/server'
import { serverSupabase } from '@/lib/data-store/server-client'
import { saveFile } from '@/lib/data-store/files-store'
import { upsertMetrics, recordSyncRun } from '@/lib/data-store/metrics-store'
import { saveMemory, listMemory, archiveMemory } from '@/lib/data-store/memory-store'
import { CONNECTOR_NAMES, runMarketSync } from '@/lib/competitor/market-sync'

// Weekly market sync (T-10, T-11): Meta ad insights, Local Falcon, Ahrefs, BuiltWith, Apify, Firecrawl, PlePer,
// Perplexity, Ranked. Raw output goes to the private "brain-files" Storage bucket, totals to metrics_daily, one
// aggregate note to brain_memory. Connectors without keys are skipped. Vercel Cron (vercel.json, Sundays) calls it with
// "Authorization: Bearer <CRON_SECRET>"; ?only=local_falcon,ahrefs runs a subset (if a run is too long for the function
// time limit). Responses and logs hold fixed messages only: never scraped text, keys or raw errors.
export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'market sync not configured' }, { status: 503 })
  if (req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const client = serverSupabase(process.env)
  if (!client) return NextResponse.json({ ok: false, setup: 'supabase_missing' }, { status: 503 })

  const started = new Date().toISOString()
  const trigger = (req.headers.get('user-agent') ?? '').startsWith('vercel-cron') ? 'cron' : 'manual'
  const only = (new URL(req.url).searchParams.get('only') ?? '').split(',').map((s) => s.trim()).filter((s) => CONNECTOR_NAMES.includes(s))
  try {
    const result = await runMarketSync({
      env: process.env,
      fetchImpl: globalThis.fetch,
      only,
      deps: {
        saveFile: (f) => saveFile(client, { department: f.department, title: f.title, mime: f.mime, content: f.content, source: f.source, filename: f.filename }),
        upsertMetrics: (rows) => upsertMetrics(client, rows),
        saveMemory: (m) => saveMemory(client, m),
        archiveOldNotes: async (keep) => {
          const notes = await listMemory(client, { tag: 'market-sync', limit: 50 })
          let n = 0
          for (const old of notes.slice(keep)) if (await archiveMemory(client, old.id)) n++
          return n
        },
      },
    })
    await recordSyncRun(client, { kind: 'market', trigger, ok: result.ok, counts: { ...result.counts, errors: result.errors.length }, error: result.ok ? null : 'market sync finished with errors', startedAt: started }).catch(() => undefined)
    console.log('MARKET SYNC', { ok: result.ok, connectors: result.connectors, counts: result.counts })
    return NextResponse.json(result, { status: result.ok ? 200 : 207 })
  } catch {
    console.error('MARKET SYNC FAILED', { error: 'Unexpected error' })
    await recordSyncRun(client, { kind: 'market', trigger, ok: false, error: 'Unexpected error', startedAt: started }).catch(() => undefined)
    return NextResponse.json({ ok: false, error: 'Unexpected error' }, { status: 500 })
  }
}
