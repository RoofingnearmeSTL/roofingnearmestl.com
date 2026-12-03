// Report sections taken from the v11 sample report (plan section 6): the "telling similar marks apart" table, the roof
// diagram with test-square counts, the repair-or-replace questions, the pricing line, warranty and financing, and the
// contact block with the legal name. Pure HTML strings; every dynamic value is escaped. Wording follows the public sample
// report; nothing here states a price, a discount or an unverified claim.
import { LEGAL_NAME, PHONES } from '../business'
import type { TestSquare } from './model'

const esc = (v: unknown): string => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function similarMarksHtml(): string {
  const rows: [string, string, string][] = [
    ['Round mark or missing granules', 'Pattern across slopes, soft spots, dents on nearby metal', 'Blister, foot traffic, age'],
    ['Creased or lifted shingle', 'Direction, position and seal', 'Installation, age'],
    ['Crack', 'Direction, length and edges', 'Movement from heat and cold'],
  ]
  return `<h3>Telling similar marks apart</h3><table><thead><tr><th>What we see</th><th>What we check</th><th>What else it could be</th></tr></thead><tbody>` +
    rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') +
    `</tbody></table><p class="note">One mark does not decide the cause. We look at the pattern and the whole roof.</p>`
}

const SLOPES = ['front', 'right', 'back', 'left'] as const

/** Per-slope mark counts from the test squares whose slope is named front, right, back or left. null when none are. */
export function slopeCounts(squares: Pick<TestSquare, 'slope' | 'hits'>[]): Record<(typeof SLOPES)[number], string> | null {
  const out: Record<string, string> = {}
  for (const s of squares) {
    const name = s.slope.trim().toLowerCase().replace(/\s*slope$/, '')
    if ((SLOPES as readonly string[]).includes(name) && s.hits.trim() && !(name in out)) out[name] = s.hits.trim()
  }
  return Object.keys(out).length ? ({ front: '-', right: '-', back: '-', left: '-', ...out } as Record<(typeof SLOPES)[number], string>) : null
}

export function roofDiagramHtml(squares: Pick<TestSquare, 'slope' | 'hits'>[]): string {
  const c = slopeCounts(squares)
  if (!c) return ''
  const t = (x: number, y: number, label: string, n: string) => `<text x="${x}" y="${y}" text-anchor="middle" font-size="11" fill="#555">${esc(label)}</text><text x="${x}" y="${y + 24}" text-anchor="middle" font-size="22" font-weight="700" fill="#0b4f7a">${esc(n)}</text>`
  return `<h3>Roof diagram</h3><svg viewBox="0 0 320 220" role="img" aria-label="Roof diagram with the number of marks counted in each test square" style="max-width:4.2in;width:100%">` +
    `<polygon points="60,40 260,40 220,90 100,90" fill="#eef6fb" stroke="#0b4f7a"/><polygon points="260,40 260,180 220,130 220,90" fill="#eef6fb" stroke="#0b4f7a"/>` +
    `<polygon points="60,180 260,180 220,130 100,130" fill="#eef6fb" stroke="#0b4f7a"/><polygon points="60,40 60,180 100,130 100,90" fill="#eef6fb" stroke="#0b4f7a"/>` +
    t(160, 62, 'BACK', c.back) + t(160, 148, 'FRONT', c.front) + t(30, 106, 'LEFT', c.left) + t(290, 106, 'RIGHT', c.right) +
    `</svg><p class="note">Numbers are the marks counted in a 10 ft x 10 ft test square on each slope. Not to scale.</p>`
}

export function repairOrReplaceHtml(): string {
  const rows: [string, string][] = [
    ['Does it match?', 'Size, exposure, thickness and color next to the existing shingle'],
    ['Can you still get it?', 'Whether that shingle, or one that works with it, is available'],
    ['Can it be repaired?', 'Whether nearby shingles can be lifted and sealed again without more damage'],
  ]
  return `<h3>Repair or replace: three questions</h3><table><thead><tr><th>Question</th><th>What we look at</th></tr></thead><tbody>` +
    rows.map((r) => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('') + `</tbody></table><p class="note">A repair may be the right answer. Photos show why.</p>`
}

export const PRICING_LINE = 'Every home gets its own written quote based on size, pitch, materials and condition.'

export function warrantyFinancingHtml(): string {
  return `<h3>Warranty and financing</h3><ul><li>10-Year Workmanship Warranty</li><li>Financing available</li></ul>`
}

/** Both phones by state; for an Illinois property only the Illinois line (no Missouri roofing number on an Illinois report). */
export function contactBlockHtml(illinois = false): string {
  return `<div class="contact"><p><strong>${esc(LEGAL_NAME)}</strong> (RoofingnearmeSTL)<br>Serving the St. Louis Metro<br>` +
    (illinois ? '' : `Missouri: roofing, siding, gutters, soffit, fascia and wraps. ${esc(PHONES.MO.display)}<br>`) +
    `Illinois: siding, gutters, soffit, fascia and wraps. ${esc(PHONES.IL.display)}</p></div>`
}
