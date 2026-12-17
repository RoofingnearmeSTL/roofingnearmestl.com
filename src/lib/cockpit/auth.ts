import { checkRole, type DashboardRole } from '../dashboard-auth'

// Request guards for the cockpit API routes. The proxy already gates /api/dashboard/*, but every route re-checks the
// Authorization header itself (the role header from the proxy is never trusted) and applies the role rules below.

export const COCKPIT_HEADER = 'x-cockpit'

// Facts that are money or legal wording: only the owner may answer these (staff can answer the rest).
export const OWNER_ONLY_FACTS: readonly string[] = [
  'senior_discount',
  'veteran_discount',
  'repair_coupon',
  'checkup_plan',
  'financing_terms',
  'claim_denied_page_approved',
]

// MCP tools staff may not use in chat. The owner decides money/legal items, and starting a Tesseract agent spends the
// owner's monthly agent budget and runs with the owner's access there, so that is the owner's too. Staff can still see
// which agents exist and read the status and result of a job the owner started.
// Creating an ad on Meta/Google and turning it on spend the owner's money, so those are the owner's too. So are creating
// a Facebook lead form and switching a live ad to it.
export const OWNER_ONLY_TOOLS: readonly string[] = ['queue_decide', 'tesseract_agent_run', 'ad_create_paused', 'ad_go_live', 'fb_form_create', 'fb_ad_form_switch']

export type Guard = { ok: true; role: DashboardRole } | { ok: false; response: Response }

const json = (body: unknown, status: number): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow' } })

export const jsonResponse = json

export function roleOf(req: Request, env: Record<string, string | undefined> = process.env): DashboardRole | null {
  const r = checkRole(req.headers.get('authorization'), env.DASHBOARD_PASSWORD, env.DASHBOARD_STAFF_PASSWORD)
  return r.result === 'ok' ? r.role : null
}

// GET: signed in. Writes (POST): signed in + a custom header only our own pages send, so another website cannot make the
// browser (which attaches the saved password automatically) change anything. `ownerOnly` also requires the owner role.
// `upload: true` is for routes whose body is a file (photos, CSV exports): same header and same-site rules, any body type.
export function guard(req: Request, opts: { write?: boolean; ownerOnly?: boolean; upload?: boolean } = {}, env: Record<string, string | undefined> = process.env): Guard {
  const role = roleOf(req, env)
  if (!role) return { ok: false, response: json({ error: 'unauthorized' }, 401) }
  if (opts.write) {
    if (req.headers.get(COCKPIT_HEADER) !== '1') return { ok: false, response: json({ error: 'bad_request' }, 403) }
    if (!opts.upload && !/^application\/json\b/i.test(req.headers.get('content-type') ?? '')) return { ok: false, response: json({ error: 'bad_request' }, 415) }
    const site = req.headers.get('sec-fetch-site')
    if (site && !['same-origin', 'none'].includes(site)) return { ok: false, response: json({ error: 'bad_request' }, 403) }
  }
  if (opts.ownerOnly && role !== 'owner') return { ok: false, response: json({ error: 'owner_only' }, 403) }
  return { ok: true, role }
}

export async function readJson(req: Request, maxBytes = 20_000): Promise<Record<string, unknown> | null> {
  try {
    const text = await req.text()
    if (text.length > maxBytes) return null
    const v = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}
