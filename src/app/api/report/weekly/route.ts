import { NextResponse } from 'next/server'
import { Resend } from 'resend'
import { serverSupabase } from '@/lib/data-store/server-client'
import { MissingTableError } from '@/lib/data-store/errors'
import { supabaseDeps } from '@/lib/reports/deps'
import { runWeeklyReport } from '@/lib/reports'
import { makeLlmClient } from '@/lib/reports/llm'

// Monday report (T-09). Vercel Cron calls this Mondays 11:00 UTC (vercel.json) with "Authorization: Bearer <CRON_SECRET>",
// the same pattern as /api/lead-check and /api/sync/brain: 503 when CRON_SECRET is unset, 401 for a wrong header.
// It compiles the numbers, has the analyzer and the critic discuss them, saves the row the dashboard reads
// (weekly_reports), stores a copy in the private brain-files bucket and emails OWNER_EMAIL through Resend.
// Query: ?week=YYYY-MM-DD (rebuild that week), ?send=0 (no email), ?analyze=0 (numbers only), ?force=1 (resend).
// Responses and logs hold fixed messages only: never report text, keys or raw errors.
export const runtime = 'nodejs'
export const maxDuration = 300

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'weekly report not configured' }, { status: 503 })
  if (req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const client = serverSupabase(process.env)
  if (!client) return NextResponse.json({ ok: false, setup: 'supabase_missing' }, { status: 503 })

  const url = new URL(req.url)
  const week = url.searchParams.get('week')
  if (week && !/^\d{4}-\d{2}-\d{2}$/.test(week)) return NextResponse.json({ error: 'bad week' }, { status: 400 })
  const resendKey = process.env.RESEND_API_KEY
  const resend = resendKey ? new Resend(resendKey) : null
  try {
    const result = await runWeeklyReport({
      client,
      deps: supabaseDeps(client),
      llm: makeLlmClient(process.env),
      weekStart: week ?? undefined,
      analyze: url.searchParams.get('analyze') !== '0',
      sendEmail: url.searchParams.get('send') !== '0',
      force: url.searchParams.get('force') === '1',
      env: process.env,
      send: resend ? (m) => resend.emails.send(m) : undefined,
    })
    console.log('WEEKLY REPORT OK', { week: result.week_start, analysis: result.analysis, items: result.items, emailed: result.emailed })
    return NextResponse.json(result)
  } catch (e) {
    if (e instanceof MissingTableError) {
      return NextResponse.json({ ok: false, setup: 'tables_missing', hint: 'Run supabase/migrations/20261201120000_automation_system.sql in the Supabase SQL Editor' }, { status: 503 })
    }
    console.error('WEEKLY REPORT FAILED', { name: e instanceof Error ? e.name : 'unknown' })
    return NextResponse.json({ ok: false, error: 'report failed' }, { status: 500 })
  }
}
