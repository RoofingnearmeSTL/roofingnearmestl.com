#!/usr/bin/env node
// autoship/content: wording and links in the ADDED lines of a change. Reuses src/lib/content-lint.ts (Illinois exterior-only,
// no prices/invented offers/other phones/never-claim list/competitors/markup/outside links) plus raw-line checks that cannot be
// judged from copy alone (new scripts, iframes, outside hosts, dangerouslySetInnerHTML, emails, weakened guards).
// Facts: discount/coupon wording is only allowed when the matching fact is set in src/lib/facts.ts (the BASE tree).
// Facts profile (the facts-sync PR): the SITE_FACTS block is read from the PR's tree as data (never run) and every value is
// judged with the owner-fact rules for its key (lintFact in content-lint.ts), not with the invented-offer rules.
import fs from 'node:fs'
import path from 'node:path'
import { EXTRA_ALLOWED_HOSTS, FACTS_FILE } from './config.mjs'
import { extractCopy } from './lib/text.mjs'
import { loadTs } from './lib/ts.mjs'
import { parseFactsBlock } from './lib/facts-block.mjs'
import { runCli } from './lib/cli.mjs'

const COPY_FILE = /\.(?:tsx?|jsx?|mdx?|html|json|txt|xml)$/i
const IL_PATH = /(?:^|[/_-])(?:il|illinois)(?:[/_.-]|$)|waterloo|belleville|o-?fallon-il|columbia-il|millstadt|dupo|smithton|red-bud|monroe-county|siding-gutters/i
// http(s)://host and protocol-relative //host (in an attribute, a string or url()): both load from another site.
const URL_RE = /(?:\bhttps?:\/\/|(?<![\w:/.\\])\/\/(?=[a-z0-9-]+\.[a-z0-9.-]*[a-z]))([^\s/)"'`<>\]\\]+)([^\s)"'`<>\]]*)/gi
// Code that loads or sends something to another site without a literal URL in markup.
const DYNAMIC_LOAD = /\bcreateElement\s*\(\s*["'`](?:script|iframe|img|image|link|object|embed|frame)["'`]|\bnew\s+Image\s*\(|navigator\s*\.\s*sendBeacon|\bimportScripts\s*\(|\bnew\s+(?:WebSocket|EventSource|Worker|SharedWorker)\s*\(|\.setAttribute\s*\(\s*["'`](?:src|href)["'`]/
// The runner and the repository's own machinery: a change never needs to name these (a test that writes .git/hooks or the
// trusted checkout would run later with more access).
const REPO_INTERNALS = /(?:^|[^\w])\.git[\\/]|\bcore\.hooksPath\b|(?:^|["'`\s/(])trusted[\\/]|\/home\/runner\b|_runner_file_commands|\bGITHUB_(?:OUTPUT|ENV|PATH|STEP_SUMMARY|TOKEN)\b|\bACTIONS_(?:RUNTIME|ID_TOKEN|CACHE)|\bRUNNER_TEMP\b|(?:^|["'`\s/(])node_modules[\\/](?!next\/dist\/docs)/
const EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g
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

// One owner-supplied fact, judged as data: the owner-fact lint for its key plus the raw checks below (emails, secrets).
export function checkFactValue(key, value, lintFact) {
  const errors = lintFact(key, value).errors.map((e) => `${key}: ${e}`)
  const text = JSON.stringify(value ?? null)
  for (const m of text.matchAll(EMAIL_RE)) if (!OK_EMAIL.test(m[1])) errors.push(`${key}: email_address: ${m[1]}`)
  if (TOKEN_SHAPES.test(text) || GENERIC_SECRET.test(text)) errors.push(`${key}: secret_like_text`)
  return errors
}

export function checkContent(files, { lintContent, allowedHosts, allow = [], profile = 'content', facts, lintFact } = {}) {
  const errors = []
  const warnings = []
  const hosts = new Set([...(allowedHosts ?? []), ...EXTRA_ALLOWED_HOSTS].map((h) => h.toLowerCase()))
  if (profile === 'facts') {
    if (!facts || typeof lintFact !== 'function') errors.push(`${FACTS_FILE}: facts_block_unreadable (the SITE_FACTS block is not in the format facts-sync writes)`)
    else for (const [k, v] of Object.entries(facts)) for (const e of checkFactValue(k, v, lintFact)) errors.push(`${FACTS_FILE}: ${e}`)
  }
  for (const f of files) {
    if (f.status === 'deleted' || f.binary) continue
    const where = f.path
    const isTest = TEST_FILE.test(f.path)
    const published = PUBLISHED.test(f.path) && !isTest
    const factsData = profile === 'facts' && f.path === FACTS_FILE
    f.added.forEach((line) => {
      // what visitors' browsers would load or run (tests and docs are not published)
      if (published) {
        const jsonLd = JSON_LD.test(line)
        if (!jsonLd && (/<\s*(?:script|iframe|object|embed)\b/i.test(line) || /<\s*Script\b/.test(line))) errors.push(`${where}: forbidden_markup (script/iframe/embed): "${line.trim().slice(0, 60)}"`)
        if (DYNAMIC_LOAD.test(line)) errors.push(`${where}: forbidden_markup (script/pixel/beacon created in code): "${line.trim().slice(0, 60)}"`)
        if (/dangerouslySetInnerHTML/.test(line) && !/\bjsonLd\s*\(/.test(line)) errors.push(`${where}: dangerouslySetInnerHTML (only the jsonLd() helper is allowed)`)
        if (!factsData) for (const m of line.matchAll(URL_RE)) {
          const host = m[1].toLowerCase().replace(/:\d+$/, '')
          if (!hosts.has(host) && !host.endsWith('.roofingnearmestl.com')) errors.push(`${where}: outside_link: ${host}`)
        }
      }
      if (REPO_INTERNALS.test(line) && !f.path.startsWith('docs/')) errors.push(`${where}: repo_internals (a change may not touch .git, the trusted checkout, the runner or node_modules): "${line.trim().slice(0, 60)}"`)
      // anything, anywhere: running code, reading the environment, secrets, real contact data
      if (/\b(?:eval|new\s+Function)\s*\(|document\.write\s*\(|\.innerHTML\s*=/.test(line)) errors.push(`${where}: unsafe_code: "${line.trim().slice(0, 60)}"`)
      if (/\bprocess\.env\b(?!\.NEXT_PUBLIC_)|child_process|\bspawn(?:Sync)?\s*\(|\bexec(?:Sync|File)\s*\(/.test(line) && !f.path.startsWith('docs/')) errors.push(`${where}: env_or_process_access: "${line.trim().slice(0, 60)}"`)
      if (!factsData) for (const m of line.matchAll(EMAIL_RE)) {
        if (!OK_EMAIL.test(m[1])) errors.push(`${where}: email_address (use example.com in fixtures; no real contact data in the repo): ${m[1]}`)
      }
      if (!factsData && (TOKEN_SHAPES.test(line) || (!isTest && GENERIC_SECRET.test(line)))) errors.push(`${where}: secret_like_text`)
    })
    for (const line of f.removed) {
      if (GUARD_WEAKEN.test(line) && !f.added.some((a) => GUARD_WEAKEN.test(a))) errors.push(`${where}: guard_removed: "${line.trim().slice(0, 60)}"`)
    }
    if (!COPY_FILE.test(f.path) || isTest || factsData) continue
    const state = stateForPath(f.path)
    const fragments = /\.(?:json|mdx?|txt|html)$/.test(f.path) ? f.added.filter((l) => l.trim()) : extractCopy(f.added)
    // each fragment is judged on its own: joining a whole page would pair roofing wording on one line with Illinois on another
    for (const frag of fragments) {
      for (const e of lintContent(frag, { state, allow }).errors) errors.push(`${where}: ${e}`)
    }
  }
  return { gate: 'autoship/content', ok: errors.length === 0, errors: [...new Set(errors)], warnings }
}

// Options for checkContent from a gate context. The rules (content-lint.ts) always come from the trusted repo; for the facts
// profile the facts come from the change's tree (they ARE the change), read as data.
export function contentOptions(ctx) {
  const lint = loadTs('src/lib/content-lint.ts', { root: ctx.repo })
  const set = factsSet(ctx.repo)
  const allow = [...(set.discount ? ['discount'] : []), ...(set.coupon ? ['coupon'] : [])]
  const opts = { lintContent: lint.lintContent, lintFact: lint.lintFact, allowedHosts: lint.ALLOWED_HOSTS, allow, profile: ctx.profile ?? 'content' }
  if (opts.profile === 'facts') {
    let text = ''
    try { text = fs.readFileSync(path.join(ctx.work ?? ctx.repo, FACTS_FILE), 'utf8') } catch { text = '' }
    opts.facts = parseFactsBlock(text)
  }
  return opts
}

export async function run(ctx) {
  return checkContent(ctx.files, contentOptions(ctx))
}
runCli(import.meta.url, run)
