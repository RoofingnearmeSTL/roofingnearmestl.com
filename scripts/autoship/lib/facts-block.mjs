// Rewrites the SITE_FACTS block of src/lib/facts.ts from site_facts values. Pure: (file text, values) -> new file text.
// Every value is validated per key and written with JSON.stringify, so a fact can never inject code into the file.
export const BEGIN = '// BEGIN:SITE_FACTS'
export const END = '// END:SITE_FACTS'

const TEXT_KEYS = ['senior_discount', 'veteran_discount', 'repair_coupon', 'checkup_plan', 'financing_terms', 'typical_install_time', 'estimate_turnaround']
const BOOL_KEYS = ['claim_denied_page_approved', 'covers_24_7']
const SAFE_PHOTO = /^\/[A-Za-z0-9/_.-]{1,160}\.(?:jpe?g|png|webp|avif)$/i

const text = (v, max = 800) => {
  if (typeof v !== 'string') return null
  const t = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u2028\u2029]/g, ' ').trim()
  return t === '' ? null : t.slice(0, max)
}
const bool = (v) => {
  if (v === true || v === false) return v
  if (typeof v === 'string') { const t = v.trim().toLowerCase(); if (['true', 'yes', 'y'].includes(t)) return true; if (['false', 'no', 'n'].includes(t)) return false }
  return null
}
export function cleanCrew(v) {
  if (!Array.isArray(v)) return null
  const out = []
  for (const m of v.slice(0, 20)) {
    const name = text(m?.name, 120)
    const role = text(m?.role, 120)
    if (!name || !role) continue
    const one = { name, role }
    const bio = text(m?.bio, 600)
    if (bio) one.bio = bio
    if (typeof m?.photo === 'string' && SAFE_PHOTO.test(m.photo)) one.photo = m.photo
    out.push(one)
  }
  return out.length ? out : null
}

// values: { key: rawValue } from site_facts. keys: the FactKey list from facts.ts (order of the block).
export function normalizeFacts(values, keys) {
  const out = {}
  for (const k of keys) {
    const raw = values?.[k]
    if (TEXT_KEYS.includes(k)) out[k] = text(raw)
    else if (BOOL_KEYS.includes(k)) out[k] = bool(raw)
    else if (k === 'crew') out[k] = cleanCrew(raw)
    else out[k] = null // a key this script does not know is never written
  }
  return out
}

export function renderBlock(facts, keys) {
  const lines = keys.map((k) => {
    const json = JSON.stringify(facts[k] ?? null, null, 2).split('\n').map((l, i) => (i === 0 ? l : `  ${l}`)).join('\n')
    return `  ${k}: ${json},`
  })
  return `${BEGIN} (autoship rewrites this block from the site_facts table; do not hand-edit values)\nexport const SITE_FACTS: SiteFacts = {\n${lines.join('\n')}\n}\n${END}`
}

export function rewriteFactsFile(source, values, keys) {
  const a = source.indexOf(BEGIN)
  const b = source.indexOf(END)
  if (a < 0 || b < 0 || b < a) throw new Error('facts_markers_missing')
  const endOfEnd = b + END.length
  const next = source.slice(0, a) + renderBlock(normalizeFacts(values, keys), keys) + source.slice(endOfEnd)
  return { text: next, changed: next !== source }
}
