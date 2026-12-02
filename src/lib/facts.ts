// Facts only Mike can supply. EVERY value is null today, so every page, block and post that needs one renders nothing
// until it is set. Never invent a value here: the autoship facts-sync job rewrites the block between the BEGIN/END markers
// from the site_facts table (src/lib/data-store/facts-store.ts) once Mike answers in the cockpit.
//
// Gated content must check hasFact(key) (pages: 404 and stay out of the sitemap; blocks: render nothing).
// Written prices are still forbidden (AGENTS.md section 3), so a discount/coupon/financing fact is wording, never a number
// the site computes; WP-I decides how it is displayed.

export type CrewMember = { name: string; role: string; bio?: string; photo?: string }

export type SiteFacts = {
  /** Wording of a verified senior discount, e.g. as Mike states it. */
  senior_discount: string | null
  veteran_discount: string | null
  /** Wording of the repair coupon offer. */
  repair_coupon: string | null
  /** Description of the yearly gutter + roof check-up plan. */
  checkup_plan: string | null
  /** Real financing terms with the full disclosure (Reg Z trigger terms need all disclosures). */
  financing_terms: string | null
  /** Real crew members for the meet-the-crew page. */
  crew: CrewMember[] | null
  /** Typical install time wording ("most projects ..." conditions included). */
  typical_install_time: string | null
  /** When the written estimate arrives; null = use only the verified wording in AGENTS.md. */
  estimate_turnaround: string | null
  /** Decision, not a fact: true only after Mike approves the claim-denied page (legal). */
  claim_denied_page_approved: boolean | null
  /** null = use the AGENTS.md verified wording ("24/7 emergency roof repair and tarping, Missouri"). */
  covers_24_7: boolean | null
}

export type FactKey = keyof SiteFacts

export const FACT_KEYS: readonly FactKey[] = [
  'senior_discount',
  'veteran_discount',
  'repair_coupon',
  'checkup_plan',
  'financing_terms',
  'crew',
  'typical_install_time',
  'estimate_turnaround',
  'claim_denied_page_approved',
  'covers_24_7',
]

// BEGIN:SITE_FACTS (autoship rewrites this block from the site_facts table; do not hand-edit values)
export const SITE_FACTS: SiteFacts = {
  senior_discount: null,
  veteran_discount: null,
  repair_coupon: null,
  checkup_plan: null,
  financing_terms: null,
  crew: null,
  typical_install_time: null,
  estimate_turnaround: null,
  claim_denied_page_approved: null,
  covers_24_7: null,
}
// END:SITE_FACTS

/**
 * True when the fact is set. Text: non-empty. Crew: at least one member. claim_denied_page_approved: only `true`
 * (a "no" or unanswered keeps the page off). covers_24_7: any answer (true or false) counts as set.
 */
export function hasFact(key: FactKey, facts: SiteFacts = SITE_FACTS): boolean {
  const v = facts[key]
  if (v === null || v === undefined) return false
  if (key === 'claim_denied_page_approved') return v === true
  if (typeof v === 'string') return v.trim() !== ''
  if (Array.isArray(v)) return v.length > 0
  return true
}
