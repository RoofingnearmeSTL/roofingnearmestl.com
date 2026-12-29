import { timingSafeEqual } from 'node:crypto'
import { serverSupabase } from '@/lib/data-store/server-client'

// Optional n8n callback, never a command to send a lead. Accept only a delivery
// outcome and opaque reference. The inbound key is separate from the outbound key.
export async function POST(req: Request) {
  const secret = process.env.LEAD_RECEIPT_SECRET
  if (process.env.LEAD_DELIVERY_TRACKING !== '1' || !secret) return new Response(null, { status: 503 })
  const expected = Buffer.from('Bearer ' + secret)
  const header = Buffer.from(req.headers.get('authorization') || '')
  if (header.length !== expected.length || !timingSafeEqual(header, expected)) return new Response(null, { status: 401 })
  const body = await req.json().catch(() => null)
  const { delivery_ref: ref, outcome } = body ?? {}
  if (typeof ref !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(ref)
    || !['confirmed', 'manual', 'unknown'].includes(outcome)) return new Response(null, { status: 400 })
  const db = serverSupabase(process.env)
  if (!db) return new Response(null, { status: 503 })
  let update = db.from('leads').update({ crm_state: outcome }).eq('delivery_ref', ref)
  // Late timeouts must never erase a manual decision or a confirmed job.
  if (outcome === 'unknown') update = update.or('crm_state.is.null,crm_state.in.(accepted,unknown)')
  if (outcome === 'manual') update = update.or('crm_state.is.null,crm_state.neq.confirmed')
  const { data, error } = await update.select('delivery_ref')
  return new Response(null, { status: error ? 503 : data?.length ? 204 : 409 })
}
