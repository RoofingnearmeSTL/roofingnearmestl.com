import { NextResponse } from 'next/server'
import { serverSupabase } from '@/lib/data-store/server-client'
import { runSocialCron } from '@/lib/social/run'

// Automatic social posting (T-16). Called by a cron with "Authorization: Bearer <CRON_SECRET>" (503 when CRON_SECRET is unset).
// Posts newly published projects and one weekly tip to Facebook, Instagram and Google Business Profile, only for channels
// whose settings exist. Responses hold counts only: never post text, tokens or raw errors.
export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'social cron not configured' }, { status: 503 })
  if (req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const client = serverSupabase(process.env)
  if (!client) return NextResponse.json({ ok: false, setup: 'supabase_missing' }, { status: 503 })
  try {
    const r = await runSocialCron({ client, env: process.env, fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }) })
    console.log('SOCIAL CRON OK', r)
    return NextResponse.json({ ok: true, ...r })
  } catch {
    console.error('SOCIAL CRON FAILED')
    return NextResponse.json({ ok: false, error: 'Unexpected error' }, { status: 500 })
  }
}
