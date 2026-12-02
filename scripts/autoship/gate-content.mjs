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

export function stateForPath(p) {
  if (IL_PATH.test(p)) return 'IL'
  return undefined
}

const TEST_FILE = /^(?:tests|e2e)\//
const PUBLISHED = /^(?:src|public)\//
const OK_EMAIL = /(?:^|\.)(?:example\.(?:com|org|net)|roofingnearmestl\.com)$|\.(?:invalid|test|example)$/i
const JSON_LD = /<script\s+type=["']application\/ld\+json["'](?![^>]*\bsrc=)/i
const TOKEN_SHAPES = /(?:sk-ant-|ghp_|github_pat_|AKIA[0-9A-Z]{8}|xox[bp]-|eyJ[A-Za-z0-9_-]{20,}\.)/
const GENERIC_SECRET = /(?:api[_-]?key|secret|token|password)\s*[:=]\s*['"][^'"]{12,}['"]/i

export function checkContent(files, { lintContent, allowedHosts, allow = [] } = {}) {
  const errors = []
  const warnings = []
  const hosts = new Set([...(allowedHosts ?? []), ...EXTRA_ALLOWED_HOSTS].map((h) => h.toLowerCase()))
  for (const f of files) {
    if (f.status === 'deleted' || f.binary) continue
    const where = f.path
    const isTest = TEST_FILE.test(f.path)
    const published = PUBLISHED.test(f.path) && !isTest
    f.added.forEach((line) => {
      // what visitors' browsers would load or run (tests and docs are not published)
      if (published) {
        const jsonLd = JSON_LD.test(line)
        if (!jsonLd && (/<\s*(?:script|iframe|object|embed)\b/i.test(line) || /<\s*Script\b/.test(line))) errors.push(`${where}: forbidden_markup (script/iframe/embed): "${line.trim().slice(0, 60)}"`)
        if (/dangerouslySetInnerHTML/.test(line) && !/\bjsonLd\s*\(/.test(line)) errors.push(`${where}: dangerouslySetInnerHTML (only the jsonLd() helper is allowed)`)
        for (const m of line.matchAll(URL_RE)) {
          const host = m[1].toLowerCase().replace(/:\d+$/, '')
          if (!hosts.has(host) && !host.endsWith('.roofingnearmestl.com')) errors.push(`${where}: outside_link: ${host}`)
        }
      }
      // anything, anywhere: running code, reading the environment, secrets, real contact data
      if (/\b(?:eval|new\s+Function)\s*\(|document\.write\s*\(|\.innerHTML\s*=/.test(line)) errors.push(`${where}: unsafe_code: "${line.trim().slice(0, 60)}"`)
      if (/\bprocess\.env\b(?!\.NEXT_PUBLIC_)|child_process|\bspawn(?:Sync)?\s*\(|\bexec(?:Sync|File)\s*\(/.test(line) && !f.path.startsWith('docs/')) errors.push(`${where}: env_or_process_access: "${line.trim().slice(0, 60)}"`)
      for (const m of line.matchAll(EMAIL_RE)) {
        if (!OK_EMAIL.test(m[1])) errors.push(`${where}: email_address (use example.com in fixtures; no real contact data in the repo): ${m[1]}`)
      }
      if (TOKEN_SHAPES.test(line) || (!isTest && GENERIC_SECRET.test(line))) errors.push(`${where}: secret_like_text`)
    })
    for (const line of f.removed) {
      if (GUARD_WEAKEN.test(line) && !f.added.some((a) => GUARD_WEAKEN.test(a))) errors.push(`${where}: guard_removed: "${line.trim().slice(0, 60)}"`)
    }
    if (!COPY_FILE.test(f.path) || isTest) continue
    const state = stateForPath(f.path)
    const fragments = /\.(?:json|mdx?|txt|html)$/.test(f.path) ? f.added.filter((l) => l.trim()) : extractCopy(f.added)
    // each fragment is judged on its own: joining a whole page would pair roofing wording on one line with Illinois on another
    for (const frag of fragments) {
      for (const e of lintContent(frag, { state, allow }).errors) errors.push(`${where}: ${e}`)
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
