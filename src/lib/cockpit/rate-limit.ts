// Small per-instance sliding-window limit so a stuck page or a loop cannot run up the Anthropic bill. Not a security
// boundary (serverless instances each keep their own count); the dashboard password is the real gate.
const hits = new Map<string, number[]>()

export function allow(key: string, limit: number, windowMs: number, now: number = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
  if (recent.length >= limit) {
    hits.set(key, recent)
    return false
  }
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 200) for (const [k, v] of hits) if (v.every((t) => now - t >= windowMs)) hits.delete(k)
  return true
}

export function resetRateLimits(): void {
  hits.clear()
}
