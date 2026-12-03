import { NextResponse } from 'next/server'
import { serverSupabase } from '@/lib/data-store/server-client'
import { recordSyncRun, upsertMetrics } from '@/lib/data-store/metrics-store'
import { runMetricsSync } from '@/lib/connectors/google/sync'

// Daily metrics pull (T-07 GA4, T-08 Google Ads + Search Console). Vercel Cron calls this with "Authorization: Bearer <CRON_SECRET>"
// (same pattern as /api/sync/brain; 503 when CRON_SECRET is unset). Each connector stays inactive until its keys are set.
// Responses and logs hold fixed messages only: never a key, token or provider response body.
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'metrics sync not configured' }, { status: 503 })
  if (req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  try {
    const client = serverSupabase(process.env)
    if (!client) return NextResponse.json({ ok: false, setup: 'supabase_missing' }, { status: 503 })
    const days = Number(new URL(req.url).searchParams.get('days') ?? '3')
    const trigger = (req.headers.get('user-agent') ?? '').startsWith('vercel-cron') ? 'cron' : 'manual'
    const result = await runMetricsSync({
      env: process.env,
      fetchImpl: globalThis.fetch,
      store: { upsertMetrics: (rows) => upsertMetrics(client, rows), recordSyncRun: (r) => recordSyncRun(client, r) },
      trigger,
      days: Number.isFinite(days) ? days : 3,
    })
    console.log('METRICS SYNC', { ok: result.ok, configured: result.configured, upserted: result.upserted })
    return NextResponse.json(result, { status: result.ok ? 200 : 502 })
  } catch {
    console.error('METRICS SYNC FAILED', { error: 'Unexpected error' })
    return NextResponse.json({ ok: false, error: 'Unexpected error' }, { status: 500 })
  }
}
