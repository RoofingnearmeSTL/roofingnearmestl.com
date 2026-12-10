import { NextResponse } from 'next/server'
import { dispatchWorkflow, RUN_WORKFLOW } from '@/lib/cockpit/dispatch'

// Autoship start. Vercel Cron calls this twice each weekday (vercel.json) with "Authorization: Bearer <CRON_SECRET>",
// and it starts GitHub's autoship.yml through workflow_dispatch with GITHUB_DISPATCH_TOKEN (the token the cockpit's Run now
// and Undo use). It replaces autoship.yml's own GitHub schedule, which GitHub delayed or skipped so often that no run ever
// landed inside the working window.
// No item id is sent, so scripts/autoship/pick.mjs still decides everything: the weekday 9:00-15:00 Central window, one
// change a day, one bot PR at a time, the pause after rollbacks and AUTOSHIP=off. The second slot only matters when the
// first could not start a build (a bot PR still open, GitHub unreachable).
// 503 when CRON_SECRET or GITHUB_DISPATCH_TOKEN is unset, 401 for a wrong header, 502 when GitHub refuses or cannot be
// reached. Responses and logs hold fixed messages only: never the token.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'autoship cron not configured' }, { status: 503 })
  if (req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const r = await dispatchWorkflow(process.env, RUN_WORKFLOW, {})
  if (r.ok) {
    console.log('AUTOSHIP CRON OK', { workflow: RUN_WORKFLOW })
    return NextResponse.json({ ok: true, started: RUN_WORKFLOW })
  }
  console.error('AUTOSHIP CRON FAILED', { reason: r.reason, status: r.status ?? null })
  return NextResponse.json({ ok: false, error: r.reason }, { status: r.reason === 'not_configured' ? 503 : 502 })
}
