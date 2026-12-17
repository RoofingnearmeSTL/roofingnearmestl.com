// GitHub workflow_dispatch for Undo, Run now and the weekday autoship start (/api/autoship/cron). Best-effort, injectable fetch, never throws, never logs the token.

export const AUTOSHIP_REPO = 'RoofingnearmeSTL/roofingnearmestl.com'
export const UNDO_WORKFLOW = 'autoship-undo.yml'
export const RUN_WORKFLOW = 'autoship.yml'
const TIMEOUT_MS = 8000

export type DispatchResult = { ok: true } | { ok: false; reason: 'not_configured' | 'rejected' | 'unreachable'; status?: number }

export async function dispatchWorkflow(
  env: Record<string, string | undefined>,
  workflow: string,
  inputs: Record<string, string>,
  fetchImpl: typeof fetch = fetch,
): Promise<DispatchResult> {
  const token = (env.GITHUB_DISPATCH_TOKEN ?? '').trim()
  if (!token) return { ok: false, reason: 'not_configured' }
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${AUTOSHIP_REPO}/actions/workflows/${workflow}/dispatches`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'content-type': 'application/json',
        'user-agent': 'roofingnearmestl-cockpit',
      },
      body: JSON.stringify({ ref: 'main', inputs }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return res.status === 204 || res.ok ? { ok: true } : { ok: false, reason: 'rejected', status: res.status }
  } catch {
    return { ok: false, reason: 'unreachable' }
  }
}
