import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { Resend } from 'resend'
import { serverSupabase } from '@/lib/data-store/server-client'
import { escapeHtml } from '@/lib/customer-email'
import { buildMetaLeadRow, fetchGraphLead, leadKey, mapGraphLead, parseLeadgenEvents, verifySignature } from '@/lib/meta-leads'

// Meta Lead Ads webhook (GP-15). A person fills in the instant form on Facebook/Instagram; Meta calls this route with a
// signed notification; we fetch the lead from the Graph API and save it in the same leads table as every other lead
// (utm_source = meta_lead_ad), then email the team. It is the one place Meta lead data enters the site.
//
// GET  = Meta's one-time subscription check (hub.verify_token must equal META_WEBHOOK_VERIFY_TOKEN).
// POST = signed delivery (X-Hub-Signature-256 over the raw body, key META_APP_SECRET). A failure answers 500 so Meta
//        retries; a delivery seen before is recognised by its leadgen id and skipped, so a retry never duplicates a lead.
// Logs and responses hold fixed words and counts only: never a name, phone, email or token.
export const runtime = 'nodejs'

const MAX_BODY_BYTES = 100_000
const MAX_EVENTS = 25

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

export async function GET(req: Request) {
  const expected = process.env.META_WEBHOOK_VERIFY_TOKEN
  if (!expected) return NextResponse.json({ error: 'meta webhook not configured' }, { status: 503 })
  const params = new URL(req.url).searchParams
  const challenge = params.get('hub.challenge') ?? ''
  if (params.get('hub.mode') === 'subscribe' && same(params.get('hub.verify_token') ?? '', expected) && challenge) {
    return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } })
  }
  return NextResponse.json({ error: 'forbidden' }, { status: 403 })
}

export async function POST(req: Request) {
  const appSecret = process.env.META_APP_SECRET
  const token = process.env.META_SYSTEM_USER_TOKEN
  if (!appSecret || !token) return NextResponse.json({ error: 'meta webhook not configured' }, { status: 503 })
  try {
    const raw = await req.text()
    if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: 'too large' }, { status: 413 })
    if (!verifySignature(raw, req.headers.get('x-hub-signature-256'), appSecret)) {
      return NextResponse.json({ error: 'bad signature' }, { status: 401 })
    }
    let payload: unknown
    try { payload = JSON.parse(raw) } catch { return NextResponse.json({ error: 'bad json' }, { status: 400 }) }
    const pageId = process.env.META_PAGE_ID?.trim()
    const events = parseLeadgenEvents(payload).filter((event) => !pageId || !event.pageId || event.pageId === pageId).slice(0, MAX_EVENTS)
    if (events.length === 0) return NextResponse.json({ ok: true, received: 0, saved: 0 })

    const supabase = serverSupabase(process.env)
    if (!supabase) return NextResponse.json({ error: 'database not configured' }, { status: 503 })

    let saved = 0
    let duplicate = 0
    let failed = 0
    for (const event of events) {
      try {
        const existing = await supabase.from('leads').select('id').eq('landing_page', leadKey(event.leadgenId)).limit(1)
        if (!existing.error && (existing.data?.length ?? 0) > 0) { duplicate++; continue }
        const graph = await fetchGraphLead(event.leadgenId, token)
        if (!graph) { failed++; console.error('META LEAD FETCH FAILED'); continue }
        const mapped = mapGraphLead(graph)
        if (!mapped.name && !mapped.phone && !mapped.email) { failed++; console.error('META LEAD EMPTY'); continue }
        const { row, ilLicensePending } = buildMetaLeadRow(mapped, event)
        let { error } = await supabase.from('leads').insert([row])
        if (error?.code === 'PGRST204') {
          // A column that the automation migration adds is missing: save without the optional ones rather than lose the lead.
          const lean = Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'completion' && key !== 'zip'))
          error = (await supabase.from('leads').insert([lean])).error
        }
        if (error) { failed++; console.error('META LEAD INSERT FAILED', { code: error.code }); continue }
        saved++
        await alertTeam(row, ilLicensePending)
      } catch (leadError) {
        failed++
        console.error('META LEAD CRASH', { name: leadError instanceof Error ? leadError.name : 'UnknownError' })
      }
    }
    console.log('META LEADS', { received: events.length, saved, duplicate, failed })
    if (failed > 0) return NextResponse.json({ ok: false, received: events.length, saved, duplicate, failed }, { status: 500 })
    return NextResponse.json({ ok: true, received: events.length, saved, duplicate })
  } catch (error) {
    console.error('META LEADS FAILED', { name: error instanceof Error ? error.name : 'UnknownError' })
    return NextResponse.json({ error: 'failed' }, { status: 500 })
  }
}

/** Team email for a saved Meta lead. Best-effort: a failure here never un-saves the lead or makes Meta retry it. */
async function alertTeam(row: ReturnType<typeof buildMetaLeadRow>['row'], ilLicensePending: boolean) {
  try {
    if (!process.env.RESEND_API_KEY || !process.env.LEAD_TO_EMAIL) return
    const fields: [string, string][] = [
      ...(ilLicensePending ? [['Illinois License Pending', 'YES - Illinois home. Do NOT quote, schedule or do any roof work. Call back fast, help with exterior work, and point roof needs to a licensed Illinois roofer.'] as [string, string]] : []),
      ['Source', 'Meta lead ad (Facebook / Instagram instant form)'],
      ['Name', row.name ?? ''], ['Phone', row.phone ?? ''], ['Email', row.email ?? ''],
      ['City / ZIP', [row.city, 'zip' in row ? row.zip : ''].filter(Boolean).join(' ')],
      ['Service', row.service_type ?? ''], ['Notes', row.message ?? ''],
    ]
    const resend = new Resend(process.env.RESEND_API_KEY)
    await resend.emails.send({
      from: 'RoofingnearmeSTL <leads@roofingnearmestl.com>',
      to: process.env.LEAD_TO_EMAIL,
      ...(row.email ? { replyTo: row.email } : {}),
      subject: `${ilLicensePending ? 'IL ROOFING - LICENSE PENDING - do not quote or schedule roofing - ' : ''}New Meta Lead Ad lead: ${row.city ?? ''} - ${row.service_type ?? ''}`.replace(/[\r\n]/g, ' '),
      html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px"><h2>${ilLicensePending ? 'IL License Pending: do not quote or schedule roofing' : 'New Meta Lead Ad lead'}</h2><table style="width:100%;border-collapse:collapse">${fields.map(([l, v]) => `<tr><th style="text-align:left;padding:8px 0">${escapeHtml(l)}:</th><td>${escapeHtml(v).replace(/\r?\n/g, '<br>')}</td></tr>`).join('')}</table></div>`,
      text: fields.map(([l, v]) => `${l}: ${v}`).join('\n'),
    })
  } catch (emailError) {
    console.error('META LEAD EMAIL CRASH', { name: emailError instanceof Error ? emailError.name : 'UnknownError' })
  }
}
