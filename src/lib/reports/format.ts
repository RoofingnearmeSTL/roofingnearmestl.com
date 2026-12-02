import type { Analysis, WeeklyData } from './types'

// Markdown for the dashboard and a plain/HTML email. Everything that came from a model or from queue titles is escaped
// in the HTML; the markdown is plain text.

const pct = (n: number | null): string => (n === null ? '' : ` (${n > 0 ? '+' : ''}${n}%)`)
const list = (xs: string[]): string => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : '- none')

export function renderMarkdown(data: WeeklyData, analysis: Analysis | null, status: 'done' | 'skipped' | 'failed', dashboardUrl: string): string {
  const q = data.queue
  const out: string[] = []
  out.push(`# Monday report: week of ${data.week_start}`)
  out.push(`Covers ${data.window.from} to ${data.window.to}, compared with the week before.`)
  if (analysis?.headline) out.push(`\n**${analysis.headline}**`)

  out.push(`\n## Needs you`)
  out.push(`Questions (facts only you can answer): ${q.waiting_for_facts.length}`)
  out.push(list(q.waiting_for_facts.map((i) => `${i.id}: ${i.title}. Needs: ${(i.facts_needed ?? []).join(', ')}`)))
  out.push(`Decisions (money or legal): ${q.waiting_for_decisions.length}`)
  out.push(list(q.waiting_for_decisions.map((i) => `${i.id}: ${i.question || i.title}`)))
  out.push(`Open the dashboard to answer: ${dashboardUrl}`)

  out.push(`\n## What we recommend`)
  if (status === 'skipped') out.push('No analysis this week (no Anthropic key is set on the site). The numbers and the queue below are complete.')
  else if (status === 'failed') out.push('The analysis could not be written this week. The numbers and the queue below are complete.')
  else if (analysis && analysis.items.length === 0) out.push('Nothing to recommend beyond the queue.')
  analysis?.items.forEach((it, i) => {
    out.push(`\n### ${i + 1}. ${it.decision}`)
    out.push(`- Decision: ${it.decision}`)
    out.push(`- Evidence: ${it.evidence}`)
    out.push(`- Cost: ${it.cost}`)
    out.push(`- How we verify: ${it.verify}`)
    if (it.flags?.length) out.push(`- Check: ${it.flags.join('; ')}`)
  })
  if (analysis?.watch.length) out.push(`\nKeep an eye on:\n${list(analysis.watch)}`)

  out.push(`\n## Shipped by autoship this week`)
  out.push(list(data.autoship.shipped.map((s) => `${s.queue_id} (${s.state}${s.pr_number ? `, PR #${s.pr_number}` : ''})`)))
  if (data.autoship.rolled_back.length) out.push(`Rolled back: ${data.autoship.rolled_back.map((r) => r.queue_id).join(', ')}${data.autoship.paused ? '. Autoship is paused until someone looks.' : ''}`)
  if (data.autoship.failed.length) out.push(`Could not build: ${data.autoship.failed.map((f) => f.queue_id).join(', ')}`)
  if (data.autoship.shadow) out.push(`Shadow runs (nothing published): ${data.autoship.shadow}`)
  out.push(`Ready to ship next:\n${list(q.ready_to_ship.map((i) => `${i.id}: ${i.title}`))}`)

  out.push(`\n## Numbers`)
  if (data.leads) out.push(`Leads (test leads excluded): ${data.leads.this_week}${data.leads.prev_week === null ? '' : ` vs ${data.leads.prev_week} the week before`}.`)
  if (data.metrics.length) {
    out.push('| Source | Metric | This week | Last week | Change |\n|---|---|---|---|---|')
    for (const m of data.metrics) out.push(`| ${m.source} | ${m.metric}${m.agg === 'avg' ? ' (avg)' : ''} | ${m.this_week} | ${m.prev_week ?? ''} | ${pct(m.change_pct).trim()} |`)
  } else out.push('No numbers arrived this week.')

  out.push(`\n## Competitor scans`)
  out.push(list(data.scans.map((s) => `${s.name}: ${s.pages_before ?? '?'} to ${s.pages_now ?? '?'} pages (+${s.added} / -${s.removed}), scanned ${s.scan_date}`)))

  const notes = [...data.gaps, ...(analysis?.critic_notes ?? []), ...(analysis?.dropped ?? []).map((d) => `Dropped before sending: "${d.decision.slice(0, 80)}" (${d.reason})`)]
  if (notes.length) out.push(`\n## Notes\n${list(notes)}`)
  return out.join('\n') + '\n'
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Minimal markdown -> HTML for the email: headings, bullets, paragraphs, tables as plain rows. Escaped first.
export function markdownToHtml(md: string): string {
  const lines = md.split('\n')
  const out: string[] = []
  let inList = false
  const close = () => { if (inList) { out.push('</ul>'); inList = false } }
  for (const raw of lines) {
    const l = esc(raw)
    if (/^\|[-|]+\|$/.test(raw.trim())) continue
    if (raw.startsWith('### ')) { close(); out.push(`<h3>${l.slice(4)}</h3>`) }
    else if (raw.startsWith('## ')) { close(); out.push(`<h2>${l.slice(3)}</h2>`) }
    else if (raw.startsWith('# ')) { close(); out.push(`<h1>${l.slice(2)}</h1>`) }
    else if (raw.startsWith('- ')) { if (!inList) { out.push('<ul>'); inList = true } out.push(`<li>${l.slice(2).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')}</li>`) }
    else if (raw.startsWith('|')) { close(); out.push(`<p style="margin:2px 0">${l.replace(/\|/g, ' &nbsp; ').trim()}</p>`) }
    else if (raw.trim() === '') close()
    else { close(); out.push(`<p>${l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')}</p>`) }
  }
  close()
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;font-size:16px;line-height:1.5;max-width:680px">${out.join('\n')}</div>`
}
