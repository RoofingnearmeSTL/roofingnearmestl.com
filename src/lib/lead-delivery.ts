import type { SupabaseClient } from '@supabase/supabase-js'
import type { Resend } from 'resend'

// Opt in only after the reviewed migration. The reference is written with the lead,
// so even a process exit immediately after insertion leaves a visible pending step.
export function tracking(ref: string): { delivery_ref?: string } {
  return process.env.LEAD_DELIVERY_TRACKING === '1' ? { delivery_ref: ref } : {}
}

export async function recordStep(db: SupabaseClient, ref: string | undefined, step: { team_mail_id: string } | { crm_state: 'accepted' | 'unknown' | 'manual' }) {
  if (!ref) return
  try {
    let query = db.from('leads').update(step).eq('delivery_ref', ref)
    // A fast callback may have already recorded the final outcome.
    if ('crm_state' in step) query = query.is('crm_state', null)
    const { error } = await query
    if (error) console.error('LEAD STEP RECORD FAILED')
  } catch { console.error('LEAD STEP RECORD FAILED') }
}

export function retryable(name: string, status?: number | null) {
  return status === 429 || (status != null && status >= 500) ||
    ['concurrent_idempotent_requests', 'rate_limit_exceeded', 'application_error', 'internal_server_error', 'api_error'].includes(name)
}

// These notices must never carry form fields, raw exceptions or campaign URLs.
export async function incident(ResendClass: typeof Resend, kind: 'website save' | 'Meta save' | 'CRM handoff' | 'tracking schema', ref: string) {
  console.error('LEAD ACTION REQUIRED', { kind })
  const { RESEND_API_KEY: key } = process.env
  const to = process.env.LEAD_FAILURE_TO?.trim() || process.env.LEAD_TO_EMAIL
  if (!to || !key) return
  try {
    const { error } = await new ResendClass(key).emails.send({
      from: 'RoofingnearmeSTL <leads@roofingnearmestl.com>', to,
      subject: 'Lead delivery needs review - ' + kind,
      text: 'Check ' + kind + ' in the server logs. Confirm the saved lead and search RoofLink for duplicates before taking any action.',
    }, { idempotencyKey: 'lead-incident/' + kind.replaceAll(' ', '-') + '/' + ref })
    if (error) console.error('LEAD INCIDENT SEND FAILED')
  } catch { console.error('LEAD INCIDENT SEND FAILED') }
}

// Only the normal lead inbox gets callback details, never a monitoring address.
// This is a recovery notice, not a successful conversion or customer confirmation.
export async function unsaved(ResendClass: typeof Resend, ref: string, callback: string) {
  const { LEAD_TO_EMAIL: to, RESEND_API_KEY: key, LEAD_FAILURE_TO: ops } = process.env
  let sent = false
  if (key && to && callback) {
    try {
      const { data, error } = await new ResendClass(key).emails.send({
        from: 'RoofingnearmeSTL <leads@roofingnearmestl.com>', to,
        subject: 'NOT SAVED - verify website request before calling',
        text: 'Save unconfirmed. Check for a retry or existing record before adding manually.\n' + callback,
      }, { idempotencyKey: 'unsaved/' + ref })
      sent = Boolean(data?.id && !error)
    } catch { console.error('RECOVERY EMAIL FAILED') }
  }
  if (!sent || (ops?.trim() && ops.trim() !== to)) await incident(ResendClass, 'website save', ref)
}

type Receipt = { delivery_ref: string; created_at: string; team_mail_id: string | null; crm_state: string | null }
type Mail = { id: string; last_event: string }
export function exceptions(rows: Receipt[], emails: Mail[], now: number) {
  const delivered = new Set(emails.filter(e => ['delivered', 'opened', 'clicked'].includes(e.last_event)).map(e => e.id))
  return rows.flatMap(row => {
    const issues = []
    if (!row.team_mail_id || (!delivered.has(row.team_mail_id) && Date.parse(row.created_at) >= now - 87300000)) issues.push('team delivery unconfirmed')
    if (row.crm_state === 'manual') issues.push('manual CRM review')
    else if (row.crm_state !== 'confirmed') issues.push('CRM unconfirmed')
    return issues.length ? [row.created_at + ' UTC record - ' + issues.join(', ')] : []
  })
}

// Ping an independent dead-man monitor only after all checks and required alerts succeeded.
export async function heartbeat() {
  const url = process.env.LEAD_WATCH_HEARTBEAT_URL
  if (!url) return true
  try {
    if (!url.startsWith('https://')) return false
    const res = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000) })
    if (!res.ok) return false
    // Healthchecks can answer HTTP 200 for a nonexistent or rate-limited check.
    const host = new URL(url).hostname
    if (host === 'hc-ping.com' || host === 'healthchecks.io' || host.endsWith('.healthchecks.io')
      || process.env.LEAD_WATCH_REQUIRE_OK === '1') {
      return res.status === 200 && (await res.text()).trim() === 'OK'
    }
    return true
  } catch { return false }
}
