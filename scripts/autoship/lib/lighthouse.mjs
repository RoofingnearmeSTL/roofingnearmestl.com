// Compare Lighthouse category scores of the preview against the live site. Scores are 0..1. A category fails when the
// preview is more than the allowed drop below live. Pure.
import { LIMITS } from '../config.mjs'

export function compareLighthouse(live, preview, tolerance = LIMITS.lighthouseMaxDrop) {
  const errors = []
  const rows = []
  for (const [cat, maxDrop] of Object.entries(tolerance)) {
    const a = live?.[cat]
    const b = preview?.[cat]
    if (typeof a !== 'number' || typeof b !== 'number') { errors.push(`${cat}: score missing`); continue }
    const drop = a - b
    rows.push({ category: cat, live: a, preview: b, drop })
    if (drop > maxDrop + 1e-9) errors.push(`${cat}: ${Math.round(b * 100)} vs live ${Math.round(a * 100)} (drop over ${Math.round(maxDrop * 100)} points)`)
  }
  return { ok: errors.length === 0, errors, rows }
}

export function scoresFromLhr(lhr) {
  const out = {}
  for (const [k, v] of Object.entries(lhr?.categories ?? {})) out[k] = typeof v?.score === 'number' ? v.score : null
  return out
}
