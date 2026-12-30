import { NextResponse } from 'next/server'
import { tracking, recordStep, incident, retryable } from '@/lib/lead-delivery'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { Resend } from 'resend'
import { serverSupabase } from '@/lib/data-store/server-client'
import { PHONES } from '@/lib/business'
import { checkPhone } from '@/lib/contact-check'
import { buildCustomerEmail, escapeHtml, introVideoUrl } from '@/lib/customer-email'
import { checkEmailDomain, type EmailCheckField } from '@/lib/email-domain-check'
import { buildMetaLeadRow, buildMetaRooflinkPayload, fetchGraphLead, isTestLead, leadKey, mapGraphLead, serviceLabel, type MappedLead, parseLeadgenEvents, verifySignature } from '@/lib/meta-leads'

// Meta Lead Ads webhook (GP-15). A person fills in the instant form on Facebook/Instagram; Meta calls this route with a
// signed notification; we fetch the lead from the Graph API and save it in the same leads table as every other lead
// (utm_source = meta_lead_ad), then email the team and, when they gave an email, the homeowner, and pass the lead to RoofLink through n8n. It is the one place Meta lead data enters the site.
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
        const built = buildMetaLeadRow(mapped, event)
        const { row } = built
        const testLead = isTestLead(mapped)
        const ref = randomUUID()
        const receipt = testLead ? {} : tracking(ref)
        let { error } = await supabase.from('leads').insert([{ ...row, ...receipt }])
        if (error?.code === 'PGRST204' && receipt.delivery_ref) {
          delete receipt.delivery_ref
          error = (await supabase.from('leads').insert([row])).error
          await incident(Resend, 'tracking schema', ref)
        }
        if (error?.code === 'PGRST204') {
          // A column that the automation migration adds is missing: save without the optional ones rather than lose the lead.
          const lean = Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'completion' && key !== 'zip'))
          error = (await supabase.from('leads').insert([lean])).error
        }
        if (error?.code === '23505') {
          const check = await supabase.from('leads').select('id').eq('landing_page', leadKey(event.leadgenId)).limit(1)
          if (!check.error && check.data?.length) { duplicate++; continue }
        }
        if (error) { await incident(Resend, 'Meta save', event.leadgenId); failed++; console.error('META LEAD INSERT FAILED', { code: error.code }); continue }
        saved++
        // These steps are best-effort and never reject: the lead is already saved.
        const emailCheck: EmailCheckField = row.email && !testLead ? await checkEmailDomain(row.email).catch(() => 'unknown' as const) : 'none'
        const mailId = await alertTeam(built, emailCheck, testLead, mapped, event.leadgenId)
        if (mailId) await recordStep(supabase, receipt.delivery_ref, { team_mail_id: mailId })
        await emailHomeowner(mapped, built, emailCheck, testLead, event.leadgenId)
        const accepted = await sendToCrm(mapped, built, emailCheck, testLead, receipt.delivery_ref)
        if (!testLead) {
          const manual = !mapped.zip || (!mapped.state && !built.illinois) || mapped.phone.replace(/\D/g, '').length < 10
          await recordStep(supabase, receipt.delivery_ref, { crm_state: accepted ? (manual ? 'manual' : 'accepted') : 'unknown' })
          if (!accepted && process.env.LEAD_WEBHOOK_URL) await incident(Resend, 'CRM handoff', ref)
        }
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

type BuiltLead = ReturnType<typeof buildMetaLeadRow>

/** Team email for a saved Meta lead. Best-effort: a failure here never un-saves the lead or makes Meta retry it. */
async function alertTeam({ row, ilLicensePending, illinois }: BuiltLead, emailCheck: EmailCheckField, testLead: boolean, mapped: MappedLead, id: string) {
  try {
    if (!process.env.RESEND_API_KEY || !process.env.LEAD_TO_EMAIL) return
    const fields: [string, string][] = [
      ...(ilLicensePending ? [['Illinois License Pending', 'YES - Illinois home. Do NOT quote, schedule or do any roof work. Call back fast, help with exterior work, and point roof needs to a licensed Illinois roofer.'] as [string, string]] : []),
      ...(testLead ? [['Test lead', 'Looks like a test entry. Saved anyway; no follow-up email was sent to the address given.'] as [string, string]] : []),
      ...(!mapped.zip ? [['Verify ZIP before CRM entry', mapped.invalidZip || 'Missing'] as [string, string]] : []),
      ...(!mapped.state && !illinois ? [['Verify state', 'Missing'] as [string, string]] : []),
      ['Source', 'Meta lead ad (Facebook / Instagram instant form)'],
      ['Name', row.name ?? ''], ['Phone', row.phone ?? ''], ['Email', row.email ?? ''],
      ...(emailCheck === 'no_mail_server' ? [['Email check', 'No mail server found for this address. Saved anyway; no follow-up email was sent. Confirm the address when you call.'] as [string, string]] : []),
      ['City / ZIP', [row.city, 'zip' in row ? row.zip : ''].filter(Boolean).join(' ')],
      ['Service', row.service_type ?? ''], ['Notes', row.message ?? ''],
    ]
    const resend = new Resend(process.env.RESEND_API_KEY)
    const mail = {
      from: 'RoofingnearmeSTL <leads@roofingnearmestl.com>',
      to: process.env.LEAD_TO_EMAIL,
      ...(row.email ? { replyTo: row.email } : {}),
      subject: `${ilLicensePending ? 'IL ROOFING - LICENSE PENDING - do not quote or schedule roofing - ' : ''}New Meta Lead Ad lead: ${row.city ?? ''} - ${row.service_type ?? ''}`.replace(/[\r\n]/g, ' '),
      html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px"><h2>${ilLicensePending ? 'IL License Pending: do not quote or schedule roofing' : 'New Meta Lead Ad lead'}</h2><table style="width:100%;border-collapse:collapse">${fields.map(([l, v]) => `<tr><th style="text-align:left;padding:8px 0">${escapeHtml(l)}:</th><td>${escapeHtml(v).replace(/\r?\n/g, '<br>')}</td></tr>`).join('')}</table></div>`,
      text: fields.map(([l, v]) => `${l}: ${v}`).join('\n'),
    }
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const { data, error } = await resend.emails.send(mail, { idempotencyKey: 'meta-team/' + id })
        if (!error && data?.id) return data.id
        console.error('META TEAM EMAIL FAILED', { attempt })
        if (!error || !retryable(error.name, error.statusCode)) break
      } catch {
        console.error('META TEAM EMAIL CRASH', { attempt })
      }
      if (attempt === 1) await new Promise(resolve => setTimeout(resolve, 1000))
    }
  } catch (emailError) {
    console.error('META LEAD EMAIL CRASH', { name: emailError instanceof Error ? emailError.name : 'UnknownError' })
  }
}

/**
 * The same one follow-up email a website request gets (FUP-01), worded for the Facebook / Instagram form. Only when they
 * gave an email and the owner inbox is set (replies go there). Best-effort: never un-saves the lead or makes Meta retry it.
 * "SENT" means Resend accepted it, not that it reached the inbox.
 */
async function emailHomeowner(mapped: MappedLead, built: BuiltLead, emailCheck: EmailCheckField, testLead: boolean, leadgenId: string) {
  const source = 'meta_lead_ad'
  try {
    const { row, illinois, ilLicensePending, roofing } = built
    if (!row.email) { console.log('CUSTOMER CONFIRMATION SKIPPED', { source, reason: 'no_email' }); return }
    if (testLead) { console.log('CUSTOMER CONFIRMATION SKIPPED', { source, reason: 'test_lead' }); return }
    if (emailCheck === 'no_mail_server') { console.log('CUSTOMER CONFIRMATION SKIPPED', { source, reason: 'no_mail_server' }); return }
    if (!process.env.RESEND_API_KEY || !process.env.LEAD_TO_EMAIL) { console.log('CUSTOMER CONFIRMATION SKIPPED', { source, reason: 'not_configured' }); return }
    const phone = checkPhone(mapped.phone)
    const email = buildCustomerEmail({
      firstName: (row.name ?? '').split(/\s+/)[0] || 'there',
      service: serviceLabel(mapped.service),
      place: row.city ?? '',
      customerPhone: phone.ok ? phone.digits.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3') : '',
      illinois, ilLicensePending, emergencyTarp: false, leadEmergency: false, urgentExterior: false,
      roofing: roofing && !illinois,
      locationUnknown: !illinois && mapped.state !== 'MO',
      origin: 'meta_form',
      videoUrl: introVideoUrl(process.env.INTRO_VIDEO_URL),
      phones: { IL: PHONES.IL.display, MO: PHONES.MO.display },
    })
    const resend = new Resend(process.env.RESEND_API_KEY)
    const { data, error } = await resend.emails.send({
      from: 'RoofingnearmeSTL <leads@roofingnearmestl.com>',
      to: row.email,
      replyTo: process.env.LEAD_TO_EMAIL,
      ...email,
    }, { idempotencyKey: `meta-lead-homeowner/${leadgenId}` }) // two overlapping deliveries of one lead send one email
    if (error) console.error('CUSTOMER CONFIRMATION FAILED', { source, name: error.name })
    else console.log('CUSTOMER CONFIRMATION SENT', { source, id: data?.id })
  } catch (emailError) {
    console.error('CUSTOMER CONFIRMATION CRASH', { source, name: emailError instanceof Error ? emailError.name : 'UnknownError' })
  }
}

/**
 * Hands the saved lead to RoofLink through the same n8n webhook as website leads. Runs once per lead (a repeat delivery is
 * skipped before this), is skipped until LEAD_WEBHOOK_URL is set, and never un-saves the lead or makes Meta retry it.
 */
async function sendToCrm(mapped: MappedLead, built: BuiltLead, emailCheck: EmailCheckField, testLead: boolean, deliveryRef?: string) {
  const source = 'meta_lead_ad'
  try {
    const hook = process.env.LEAD_WEBHOOK_URL
    if (!hook) return
    if (!hook.startsWith('https://')) { console.error('LEAD WEBHOOK URL MUST START WITH https://'); return }
    if (testLead) { console.log('LEAD WEBHOOK SKIPPED', { source, reason: 'test_lead' }); return }
    const hookSecret = process.env.LEAD_WEBHOOK_SECRET?.trim()
    const res = await fetch(hook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(hookSecret ? { 'X-Webhook-Secret': hookSecret } : {}) },
      body: JSON.stringify({ ...buildMetaRooflinkPayload(mapped, built, emailCheck, new Date().toISOString()), delivery_ref: deliveryRef }),
      signal: AbortSignal.timeout(5000),
    })
    if (res.ok) { console.log('LEAD WEBHOOK SENT', { source }); return true }
    else console.error('LEAD WEBHOOK FAILED', { source, status: res.status })
  } catch (hookError) {
    console.error('LEAD WEBHOOK CRASH', { source, name: hookError instanceof Error ? hookError.name : 'UnknownError' })
  }
}
