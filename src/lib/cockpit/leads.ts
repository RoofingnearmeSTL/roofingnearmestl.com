import type { SupabaseClient } from '@supabase/supabase-js'
import { isMissingColumn, isMissingTable, MissingTableError, StoreError, safeCode } from '../data-store/errors'

// Lead cards for the cockpit. Real lead details are read at request time from the leads table (server only) and shown to
// the signed-in dashboard; nothing here stores or logs them.

export type LeadCard = {
  id: string
  createdAt: string
  name: string
  phone: string
  telHref: string | null
  service: string
  city: string
  zip: string
  status: string
  source: string
  isTest: boolean
}

type Row = Record<string, unknown>
const s = (v: unknown, max = 120): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
export const LEAD_ID_RE = /^(?:\d{1,18}|[0-9a-fA-F-]{8,64})$/

// US numbers only (10 digits, or 11 starting with 1). Anything else gets no call button rather than a wrong number.
export function telHref(phone: unknown): string | null {
  const digits = (typeof phone === 'string' ? phone : '').replace(/\D/g, '')
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
  return ten.length === 10 ? `tel:+1${ten}` : null
}

export function toLeadCard(r: Row): LeadCard {
  const phone = s(r.phone, 30)
  return {
    id: String(r.id ?? ''),
    createdAt: s(r.created_at, 40),
    name: s(r.name, 100) || 'No name',
    phone,
    telHref: telHref(phone),
    service: s(r.service_type, 80),
    city: s(r.city, 80),
    zip: s(r.zip, 10),
    status: s(r.status, 40) || 'new',
    source: s(r.utm_source, 60) || (r.gclid ? 'google ads' : r.fbclid ? 'facebook' : 'direct'),
    isTest: r.is_test === true || s(r.status, 40) === 'test',
  }
}

function fail(op: string, error: { code?: unknown }): never {
  if (isMissingTable(error)) throw new MissingTableError()
  throw new StoreError(op, safeCode(error.code))
}

const COLS = 'id,created_at,name,phone,service_type,city,zip,status,utm_source,gclid,fbclid,is_test'
const COLS_OLD = 'id,created_at,name,phone,service_type,city,status,utm_source,gclid,fbclid'

export async function listLeadCards(db: SupabaseClient, limit = 12): Promise<LeadCard[]> {
  const run = (cols: string) => db.from('leads').select(cols).order('created_at', { ascending: false }).limit(Math.min(Math.max(limit, 1), 50))
  let res = await run(COLS)
  // Until the automation migration runs, the zip/is_test columns do not exist: fall back to the old columns.
  if (res.error && isMissingColumn(res.error as { code?: unknown })) res = await run(COLS_OLD)
  if (res.error) fail('read leads', res.error as { code?: unknown })
  return ((res.data ?? []) as unknown as Row[]).map(toLeadCard)
}

// Mark a lead as a test (or undo it). Sets is_test and status 'test' so the existing dashboard counts (which skip status
// 'test') and the brain stop overstating the pipeline immediately. Un-marking restores status 'new' and is_test false.
export async function markLeadTest(db: SupabaseClient, id: string, isTest: boolean): Promise<boolean> {
  if (!LEAD_ID_RE.test(id)) return false
  const patch = isTest ? { is_test: true, status: 'test' } : { is_test: false, status: 'new' }
  let res = await db.from('leads').update(patch).eq('id', id).select('id')
  if (res.error && isMissingColumn(res.error as { code?: unknown })) res = await db.from('leads').update({ status: patch.status }).eq('id', id).select('id')
  if (res.error) fail('update lead', res.error as { code?: unknown })
  return (res.data ?? []).length > 0
}
