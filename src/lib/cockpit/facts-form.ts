import type { CrewMember } from '../facts'
import { lintFact } from '../content-lint'

// The questions the cockpit asks Mike. Pure: no wording here is ever shown on the website; the answer is stored as typed
// (after trimming) and only a page/block that checks hasFact(key) renders it.

export type FactKind = 'text' | 'longtext' | 'yesno' | 'crew'
export type FactPrompt = { key: string; label: string; help: string; kind: FactKind; money?: boolean }

export const FACT_PROMPTS: Record<string, FactPrompt> = {
  senior_discount: { key: 'senior_discount', label: 'Senior discount', help: 'Say the offer exactly as you want it shown, or leave it if you do not offer one.', kind: 'longtext', money: true },
  veteran_discount: { key: 'veteran_discount', label: 'Veteran discount', help: 'Say the offer exactly as you want it shown.', kind: 'longtext', money: true },
  repair_coupon: { key: 'repair_coupon', label: 'Repair coupon', help: 'The coupon wording, including any limits.', kind: 'longtext', money: true },
  checkup_plan: { key: 'checkup_plan', label: 'Yearly gutter and roof check-up plan', help: 'What is included, how often, and who it is for.', kind: 'longtext', money: true },
  financing_terms: { key: 'financing_terms', label: 'Financing terms', help: 'The real terms with every required disclosure (rate, term, payments).', kind: 'longtext', money: true },
  crew: { key: 'crew', label: 'Your crew', help: 'One person per line: Name | Role | short bio (bio optional).', kind: 'crew' },
  typical_install_time: { key: 'typical_install_time', label: 'Typical install time', help: 'How long a roof usually takes, with the conditions.', kind: 'text' },
  estimate_turnaround: { key: 'estimate_turnaround', label: 'When the written estimate arrives', help: 'For example "within two business days" (only if true).', kind: 'text' },
  claim_denied_page_approved: { key: 'claim_denied_page_approved', label: 'Publish the claim-denied page?', help: 'Legal check: yes only after your attorney is fine with the wording.', kind: 'yesno' },
  covers_24_7: { key: 'covers_24_7', label: '24/7 coverage', help: 'Do you answer emergency roof calls around the clock in Missouri?', kind: 'yesno' },
}

export function promptFor(key: string): FactPrompt {
  return FACT_PROMPTS[key] ?? { key, label: key.replace(/_/g, ' '), help: 'Type the answer exactly as it should be used.', kind: 'longtext' }
}

export type ParsedFact = { ok: true; value: string | boolean | CrewMember[] } | { ok: false; error: string }

// Turn what was typed into the stored value. Empty answers are rejected (a blank would look like "set" to nothing), and so
// is an answer the website could never show (the same content rules the facts job and the gates apply), so Mike hears it
// now instead of the answer silently never appearing.
export function parseFactInput(key: string, raw: unknown): ParsedFact {
  const parsed = parseRaw(key, raw)
  if (!parsed.ok) return parsed
  return factLintError(key, parsed.value) ?? parsed
}

/** null when the value passes the website's content rules for this fact, else a short message for the owner. */
export function factLintError(key: string, value: unknown): { ok: false; error: string } | null {
  const lint = lintFact(key, value)
  if (lint.ok) return null
  return { ok: false, error: `This answer cannot go on the website as written (${lint.errors[0].slice(0, 120)}). Please reword it.` }
}

function parseRaw(key: string, raw: unknown): ParsedFact {
  const kind = promptFor(key).kind
  if (kind === 'yesno') {
    if (raw === true || raw === 'yes') return { ok: true, value: true }
    if (raw === false || raw === 'no') return { ok: true, value: false }
    return { ok: false, error: 'Choose yes or no.' }
  }
  if (typeof raw !== 'string' && !Array.isArray(raw)) return { ok: false, error: 'Type an answer.' }
  if (kind === 'crew') {
    const lines = Array.isArray(raw) ? raw.map((r) => (typeof r === 'string' ? r : '')) : String(raw).split(/\r?\n/)
    const crew: CrewMember[] = []
    for (const line of lines) {
      const parts = line.split('|').map((p) => p.trim())
      if (!parts[0]) continue
      if (!parts[1]) return { ok: false, error: `Add a role after the name: "${parts[0].slice(0, 40)} | Role".` }
      crew.push({ name: parts[0].slice(0, 80), role: parts[1].slice(0, 80), ...(parts[2] ? { bio: parts.slice(2).join(' | ').slice(0, 600) } : {}) })
      if (crew.length >= 30) break
    }
    return crew.length ? { ok: true, value: crew } : { ok: false, error: 'Add at least one person.' }
  }
  const text = String(raw).trim().slice(0, kind === 'text' ? 300 : 1500)
  return text ? { ok: true, value: text } : { ok: false, error: 'Type an answer.' }
}
