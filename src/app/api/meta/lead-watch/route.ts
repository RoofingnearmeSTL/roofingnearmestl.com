import { NextResponse } from 'next/server'
import { createHash } from 'node:crypto'
import { Resend } from 'resend'
import { formsMissing, recentFormLeads } from '@/lib/ads-launch/form'
import { AdPlatformError } from '@/lib/ads-launch/meta'
import { serverSupabase } from '@/lib/data-store/server-client'
import { leadKey } from '@/lib/meta-leads'
import { blockedEmail, emailNow, missedEmail, missedLeads, watchSince } from '@/lib/meta-lead-watch'

// Missed Facebook lead alarm. Vercel Cron calls this every hour (vercel.json) with "Authorization: Bearer <CRON_SECRET>".
// It asks Meta which form leads came in over the last seven days and emails Mike (LEAD_TO_EMAIL) when one is not in our
// leads table, or when Meta won't let us look. It checks saving only, not
// the team email or RoofLink (see lib/meta-lead-watch.ts). It is read only: it saves no lead and contacts no homeowner.
// The email's idempotency key is its own content, so Resend sends the same alert at most once in 24 hours.
// Logs and responses hold counts and fixed messages only.
export const runtime = 'nodejs'
export const maxDuration = 90

const FROM = 'RoofingnearmeSTL <leads@roofingnearmestl.com>'

/** True when Resend accepted it (or had already sent the same alert in the last 24 hours). */
async function alert(mail: { subject: string; text: string }): Promise<boolean> {
  const { RESEND_API_KEY: key, LEAD_TO_EMAIL: owner } = process.env
  if (!key || !owner) { console.error('LEAD WATCH ALERT NOT SENT', { reason: 'missing email settings' }); return false }
  try {
    const idempotencyKey = `lead-watch/${createHash('sha256').update(`${owner}\n${mail.subject}\n${mail.text}`).digest('hex')}`
    const { error } = await new Resend(key).emails.send({ from: FROM, to: owner, ...mail }, { idempotencyKey })
    if (error) console.error('LEAD WATCH ALERT FAILED', { name: error.name })
    return !error
  } catch {
    console.error('LEAD WATCH ALERT FAILED', { name: 'SendThrew' })
    return false
  }
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ error: 'lead watch not configured' }, { status: 503 })
  if (req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const now = Date.now()
  try {
    const missing = formsMissing(process.env)
    if (missing.length) throw new AdPlatformError(`These Vercel settings are missing: ${missing.join(', ')}`)
    const leads = await recentFormLeads(process.env, watchSince(now))
    let savedKeys: string[] = []
    if (leads.length) {
      const db = serverSupabase(process.env)
      if (!db) throw new AdPlatformError('The leads database settings are missing in Vercel')
      const { data, error } = await db.from('leads').select('landing_page').in('landing_page', leads.map((lead) => leadKey(lead.id)))
      if (error) throw new AdPlatformError('Could not reach our leads database')
      savedKeys = (data ?? []).map((row) => String(row.landing_page))
    }
    const missed = missedLeads(leads, savedKeys, now)
    const summary = { meta: leads.length, missed: missed.length }
    if (!missed.length) {
      console.log('LEAD WATCH OK', summary)
      return NextResponse.json({ ok: true, ...summary })
    }
    console.error('LEAD WATCH MISSED LEADS', summary)
    return NextResponse.json({ ok: false, ...summary, alerted: await alert(missedEmail(missed)) })
  } catch (error) {
    // Only our own fixed messages; anything else could carry request details.
    const problem = error instanceof AdPlatformError ? error.message : 'Unexpected error in the lead watch'
    console.error('LEAD WATCH BLOCKED', { problem })
    return NextResponse.json({ ok: false, error: problem, alerted: emailNow(problem, now) ? await alert(blockedEmail(problem)) : false }, { status: 500 })
  }
}
