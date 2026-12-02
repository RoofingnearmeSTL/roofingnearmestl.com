#!/usr/bin/env node
// autoship/content: wording and links in the ADDED lines of a change. Reuses src/lib/content-lint.ts (Illinois exterior-only,
// no prices/invented offers/other phones/never-claim list/competitors/markup/outside links) plus raw-line checks that cannot be
// judged from copy alone (new scripts, iframes, outside hosts, dangerouslySetInnerHTML, emails, weakened guards).
// Facts: discount/coupon wording is only allowed when the matching fact is set in src/lib/facts.ts.
import path from 'node:path'
import { EXTRA_ALLOWED_HOSTS, FACTS_FILE } from './config.mjs'
import { extractCopy } from './lib/text.mjs'
import { loadTs } from './lib/ts.mjs'
import { runCli } from './lib/cli.mjs'

const COPY_FILE = /\.(?:tsx?|jsx?|mdx?|html|json|txt|xml)$/i
const IL_PATH = /(?:^|[/_-])(?:il|illinois)(?:[/_.-]|$)|waterloo|belleville|o-?fallon-il|columbia-il|millstadt|dupo|smithton|red-bud|monroe-county|siding-gutters/i
const URL_RE = /\bhttps?:\/\/([^\s/)"'`<>\]]+)([^\s)"'`<>\]]*)/gi
const EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g
const OK_EMAIL_DOMAINS = ['example.com', 'roofingnearmestl.com']
const GUARD_WEAKEN = /assertIllinoisExteriorOnly|illinois-guard|offersRoofing|ROOFING_STATES|content-lint|lintContent/

export function factsSet(root) {
  try {
    const { SITE_FACTS, hasFact } = loadTs(path.join(root, FACTS_FILE), { root })
    return { discount: hasFact('senior_discount') || hasFact('veteran_discount'), coupon: hasFact('repair_coupon'), facts: SITE_FACTS }
  } catch {
    return { discount: false, coupon: false, facts: null }
  }
}

export function stateForPath(p, text = '') {
  if (IL_PATH.test(p)) return 'IL'
  return undefined
}

export function checkContent(files, { lintContent, allowedHosts, allow = [] } = {}) {
  const errors = []
  const warnings = []
  const hosts = new Set([...(allowedHosts ?? []), ...EXTRA_ALLOWED_HOSTS].map((h) => h.toLowerCase()))
  for (const f of files) {
    if (f.status === 'deleted' || f.binary) continue
    const where = f.path
    // raw checks on every added line of any text file
    f.added.forEach((line) => {
      if (/<\s*(?:script|iframe|object|embed)\b/i.test(line) || /<\s*Script\b/.test(line)) errors.push(`${where}: forbidden_markup (script/iframe/embed): "${line.trim().slice(0, 60)}"`)
      if (/dangerouslySetInnerHTML/.test(line) && !/application\/ld\+json/.test(line)) errors.push(`${where}: dangerouslySetInnerHTML (only JSON-LD allowed)`)
      if (/\b(?:eval|new\s+Function)\s*\(|document\.write\s*\(|\.innerHTML\s*=/.test(line)) errors.push(`${where}: unsafe_code: "${line.trim().slice(0, 60)}"`)
      for (const m of line.matchAll(URL_RE)) {
        const host = m[1].toLowerCase().replace(/:\d+$/, '')
        if (!hosts.has(host) && !host.endsWith('.roofingnearmestl.com')) errors.push(`${where}: outside_link: ${host}`)
      }
      for (const m of line.matchAll(EMAIL_RE)) {
        if (!OK_EMAIL_DOMAINS.includes(m[1].toLowerCase())) errors.push(`${where}: email_address (no real contact data in the repo): ${m[1]}`)
      }
      if (/\bprocess\.env\b(?!\.NEXT_PUBLIC_)|child_process|\bspawn(?:Sync)?\s*\(|\bexec(?:Sync|File)\s*\(/.test(line) && !f.path.startsWith('docs/')) errors.push(`${where}: env_or_process_access: "${line.trim().slice(0, 60)}"`)
      if (/(?:sk-ant|ghp_|github_pat_|AKIA|xox[bp]-|eyJ[A-Za-z0-9_-]{20,}\.)/.test(line) || /(?:api[_-]?key|secret|token|password)\s*[:=]\s*['"][^'"]{12,}['"]/i.test(line)) errors.push(`${where}: secret_like_text`)
    })
    // removing guard wording
    for (const line of f.removed) {
      if (GUARD_WEAKEN.test(line) && !f.added.some((a) => GUARD_WEAKEN.test(a))) errors.push(`${where}: guard_removed: "${line.trim().slice(0, 60)}"`)
    }
    if (!COPY_FILE.test(f.path)) continue
    const state = stateForPath(f.path)
    const fragments = f.path.endsWith('.json') || /\.mdx?$|\.txt$|\.html$/.test(f.path) ? f.added.filter((l) => l.trim()) : extractCopy(f.added)
    for (const frag of fragments) {
      const r = lintContent(frag, { state, allow })
      for (const e of r.errors) errors.push(`${where}: ${e}`)
    }
    // a whole added block read together catches wording split across lines
    const joined = fragments.join(' ')
    if (fragments.length > 1) {
      const r = lintContent(joined, { state, allow })
      for (const e of r.errors) if (!errors.includes(`${where}: ${e}`)) errors.push(`${where}: ${e}`)
    }
  }
  return { gate: 'autoship/content', ok: errors.length === 0, errors: [...new Set(errors)], warnings }
}

export async function run(ctx) {
  const lint = loadTs('src/lib/content-lint.ts', { root: ctx.repo })
  const set = factsSet(ctx.repo)
  const allow = [...(set.discount ? ['discount'] : []), ...(set.coupon ? ['coupon'] : [])]
  return checkContent(ctx.files, { lintContent: lint.lintContent, allowedHosts: lint.ALLOWED_HOSTS, allow })
}
runCli(import.meta.url, run)
