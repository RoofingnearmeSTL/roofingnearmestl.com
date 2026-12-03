import { fetchWithTimeout } from '../connectors/types'

// robots.txt check (plan section 1: crawlers respect robots.txt). Conservative parser for the `User-agent: *` group
// and for our own agent name. A missing/unreadable robots.txt (404, network error) means allowed; a 401/403 means we
// do not fetch. Pure parsing is exported for tests.

export const CRAWLER_NAME = 'RoofingNearMeMarketBot'

export function robotsAllows(robotsTxt: string, path: string, agent: string = CRAWLER_NAME): boolean {
  type Group = { agents: string[]; rules: { allow: boolean; path: string }[] }
  const groups: Group[] = []
  let cur: Group | null = null
  let lastWasAgent = false
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    if (!line) continue
    const i = line.indexOf(':')
    if (i < 0) continue
    const k = line.slice(0, i).trim().toLowerCase()
    const v = line.slice(i + 1).trim()
    if (k === 'user-agent') {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] }
        groups.push(cur)
      }
      cur.agents.push(v.toLowerCase())
      lastWasAgent = true
    } else if ((k === 'allow' || k === 'disallow') && cur) {
      cur.rules.push({ allow: k === 'allow', path: v })
      lastWasAgent = false
    } else {
      lastWasAgent = false
    }
  }
  const a = agent.toLowerCase()
  const specific = groups.filter((g) => g.agents.some((x) => x !== '*' && a.includes(x)))
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes('*'))
  let best: { allow: boolean; len: number } | null = null
  for (const g of chosen) {
    for (const r of g.rules) {
      if (r.path === '') continue // "Disallow:" with no path allows everything
      const rx = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'))
      if (rx.test(path) && (!best || r.path.length > best.len || (r.path.length === best.len && r.allow))) best = { allow: r.allow, len: r.path.length }
    }
  }
  return best ? best.allow : true
}

export async function urlAllowedByRobots(url: string, fetchImpl?: typeof fetch): Promise<boolean> {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
  try {
    const res = await fetchWithTimeout(fetchImpl, `${u.origin}/robots.txt`, { headers: { 'user-agent': CRAWLER_NAME } }, 8000)
    if (res.status === 401 || res.status === 403) return false
    if (!res.ok) return true
    return robotsAllows((await res.text()).slice(0, 200_000), u.pathname + u.search)
  } catch {
    return true
  }
}
