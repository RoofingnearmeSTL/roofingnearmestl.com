// Small Vercel REST helpers (injectable fetch, injectable sleep). Used to wait for a deployment, find the previous production
// deployment and promote it (rollback). The token never appears in output. Tests use a mock fetch: nothing here runs in the build.
const API = 'https://api.vercel.com'

const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms))

export function vercelEnv(env = process.env) {
  const token = env.VERCEL_TOKEN
  const projectId = env.VERCEL_PROJECT_ID
  const teamId = env.VERCEL_ORG_ID
  if (!token || !projectId) return null
  return { token, projectId, teamId: teamId || null }
}

async function call(cfg, fetchImpl, method, path, query = {}) {
  const url = new URL(API + path)
  if (cfg.teamId) url.searchParams.set('teamId', cfg.teamId)
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v))
  const res = await fetchImpl(url.toString(), { method, headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' } })
  if (!res.ok) throw new Error(`vercel_${method.toLowerCase()}_${res.status}`)
  const text = await res.text()
  return text ? JSON.parse(text) : {}
}

const commitOf = (d) => d?.meta?.githubCommitSha ?? d?.gitSource?.sha ?? null

// The deployment of a commit: newest first. GET /v7/deployments?sha=<sha> (Vercel REST "List deployments"); the answer is
// checked too, so a filter the API ignored can never hand back another commit's deployment.
export async function findDeployment(cfg, sha, { target, fetchImpl = fetch } = {}) {
  const data = await call(cfg, fetchImpl, 'GET', '/v7/deployments', { projectId: cfg.projectId, sha, target, limit: 10 })
  return (data.deployments ?? []).find((d) => commitOf(d) === sha) ?? null
}

// Poll until the commit's deployment is READY. Returns { url, id, state }. Throws on ERROR/CANCELED or timeout.
export async function waitForDeployment(cfg, sha, { target, timeoutMs = 20 * 60 * 1000, intervalMs = 15000, fetchImpl = fetch, sleep = sleepReal, now = Date.now } = {}) {
  const start = now()
  let last = 'not_found'
  while (now() - start <= timeoutMs) {
    const d = await findDeployment(cfg, sha, { target, fetchImpl }).catch(() => null)
    if (d) {
      last = d.readyState ?? d.state ?? 'unknown'
      if (last === 'READY') return { id: d.uid ?? d.id, url: d.url.startsWith('http') ? d.url : `https://${d.url}`, state: last }
      if (last === 'ERROR' || last === 'CANCELED') throw new Error(`deployment_${last.toLowerCase()}`)
    }
    await sleep(intervalMs)
  }
  throw new Error(`deployment_timeout (last state ${last})`)
}

// Production deployments that are READY, newest first.
export async function listProduction(cfg, { fetchImpl = fetch, limit = 10 } = {}) {
  const data = await call(cfg, fetchImpl, 'GET', '/v7/deployments', { projectId: cfg.projectId, target: 'production', state: 'READY', limit })
  return data.deployments ?? []
}

// The production deployment before `currentId` (what a rollback goes back to).
export async function previousProduction(cfg, currentId, opts = {}) {
  const list = await listProduction(cfg, opts)
  const i = list.findIndex((d) => (d.uid ?? d.id) === currentId)
  const rest = i >= 0 ? list.slice(i + 1) : list.filter((d) => (d.uid ?? d.id) !== currentId)
  const d = rest[0]
  return d ? { id: d.uid ?? d.id, url: d.url.startsWith('http') ? d.url : `https://${d.url}` } : null
}

// Points the production domains at a deployment (works for a new release and for a rollback).
export async function promote(cfg, deploymentId, { fetchImpl = fetch } = {}) {
  await call(cfg, fetchImpl, 'POST', `/v10/projects/${cfg.projectId}/promote/${deploymentId}`)
  return { ok: true }
}
