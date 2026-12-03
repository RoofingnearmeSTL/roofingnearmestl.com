'use client'

// Browser helper for the cockpit API. The x-cockpit header is what the routes check on every change (see ../auth.ts).
export type ApiResult = { ok: boolean; status: number; body: Record<string, unknown> }

export async function postJson(url: string, payload: Record<string, unknown>): Promise<ApiResult> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cockpit': '1' },
      body: JSON.stringify(payload),
      credentials: 'same-origin',
    })
    let body: Record<string, unknown> = {}
    try {
      body = (await res.json()) as Record<string, unknown>
    } catch {
      body = {}
    }
    return { ok: res.ok, status: res.status, body }
  } catch {
    return { ok: false, status: 0, body: {} }
  }
}

// One short sentence for a failed call. Never shows server text.
export function failMessage(r: ApiResult): string {
  const e = r.body.error
  if (r.status === 0) return 'Could not reach the server. Check your connection and try again.'
  if (e === 'owner_only') return 'Only the owner can do this.'
  if (e === 'not_configured') return 'This is not set up yet (a setting is missing in Vercel).'
  if (e === 'tables_not_set_up' || e === 'not_set_up') return 'The database is not set up yet.'
  if (e === 'invalid' && typeof r.body.message === 'string') return r.body.message.slice(0, 160)
  if (e === 'lint_failed') return 'This text breaks the content rules, so it cannot go out.'
  if (e === 'nothing_to_undo') return 'There is nothing live to undo for this change.'
  if (e === 'rate_limited') return 'Too many requests. Wait a minute.'
  return 'That did not work. Try again.'
}
