#!/usr/bin/env node
// autoship/seo: a change may not hurt what already ranks.
//  - no page removed (or its address changed) unless a redirect FROM the old address already exists in next.config (autoship
//    may not edit next.config, so removal effectively needs a person). Only redirect sources count: a page that is the
//    destination of a redirect is still a live page. Data-driven pages count too: slugs in site-pages, service-areas and
//    questions, and the cities/services of the /services/<service>/<city> grid;
//  - no noindex / robots disallow / X-Robots-Tag added;
//  - a new page's wording must be < 70% similar to every existing page (5-word shingles, Jaccard);
//  - at most 3 new pages per rolling 7 days (new page files + new `slug:` entries, plus recent merged autoship pages).
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { LIMITS } from './config.mjs'
import { extractCopy, words } from './lib/text.mjs'
import { loadTs } from './lib/ts.mjs'
import { runCli } from './lib/cli.mjs'

const PAGE_FILE = /^src\/app\/(?:(.*)\/)?page\.tsx$/
// Data files whose `slug:` entries are pages, and the address prefix of those pages (null: not a page of its own).
export const DATA_FILES = {
  'src/lib/site-pages.ts': '/',
  'src/lib/service-areas.ts': '/',
  'src/lib/questions.ts': '/questions/',
  'src/lib/projects.ts': null,
  'src/lib/service-grid.ts': '/',
}
const GRID_FILE = 'src/lib/service-grid.ts'
const SLUG_LINE = /^\s*slug:\s*["'`]([a-z0-9][a-z0-9-/]*)["'`]/
const KEBAB_TOKEN = /["'`]([a-z0-9]+(?:-[a-z0-9]+)*)["'`]/g

export function routeOf(p) {
  const m = PAGE_FILE.exec(p)
  if (!m) return null
  const segs = (m[1] ?? '').split('/').filter(Boolean).filter((s) => !/^\(.*\)$/.test(s))
  return '/' + segs.join('/')
}

export function shingles(text, n = 5) {
  const w = words(text)
  const out = new Set()
  if (w.length < n) { if (w.length) out.add(w.join(' ')); return out }
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' '))
  return out
}
export function jaccard(a, b) {
  if (a.size === 0 || b.size === 0) return 0
  let inter = 0
  const [small, big] = a.size <= b.size ? [a, b] : [b, a]
  for (const x of small) if (big.has(x)) inter++
  return inter / (a.size + b.size - inter)
}

// Literal `source: "..."` values in a config text (fallback when next.config cannot be evaluated).
export function sourcesFromText(text) {
  return [...String(text ?? '').matchAll(/\bsource:\s*["'`]([^"'`$]+)["'`]/g)].map((m) => m[1])
}

// The redirect sources the TRUSTED next.config produces (evaluated: ilRedirects and the service hubs are computed). Falls
// back to the literal `source:` values in the text when the config cannot be loaded.
export async function redirectSources(repo) {
  for (const name of ['next.config.ts', 'next.config.mjs', 'next.config.js']) {
    if (!fs.existsSync(path.join(repo, name))) continue
    try {
      const mod = loadTs(name, { root: repo, mocks: { 'botid/next/config': { withBotId: (c) => c } } })
      const cfg = mod.default ?? mod
      const list = typeof cfg?.redirects === 'function' ? await cfg.redirects() : []
      return (Array.isArray(list) ? list : []).map((r) => r?.source).filter((x) => typeof x === 'string')
    } catch {
      return sourcesFromText(redirectText(repo))
    }
  }
  return []
}

// The grid pages of the TRUSTED tree: [{ path, city, state, service }]. null when the module cannot be loaded.
export function gridRoutes(repo) {
  try {
    const { gridPages } = loadTs(GRID_FILE, { root: repo })
    return gridPages.map((p) => ({ path: p.path, city: p.city.key, state: p.city.state, service: p.service.key }))
  } catch {
    return null
  }
}

// Everything checkSeo needs from the trusted tree that takes I/O or evaluation.
export async function seoOptions(repo) {
  return { redirects: await redirectSources(repo), grid: gridRoutes(repo) }
}

function redirectText(repo) {
  let text = ''
  for (const name of ['next.config.ts', 'next.config.mjs', 'next.config.js']) {
    const p = path.join(repo, name)
    if (!fs.existsSync(p)) continue
    const src = fs.readFileSync(p, 'utf8')
    text += src + '\n'
    for (const m of src.matchAll(/from\s+["'](\.{1,2}\/[^"']+|@\/[^"']+)["']/g)) {
      const rel = m[1].startsWith('@/') ? path.join('src', m[1].slice(2)) : path.join(path.dirname(name), m[1])
      for (const ext of ['', '.ts', '.tsx', '.mjs', '.js', '/index.ts']) {
        const f = path.join(repo, rel + ext)
        if (fs.existsSync(f) && fs.statSync(f).isFile()) { text += fs.readFileSync(f, 'utf8') + '\n'; break }
      }
    }
  }
  return text
}
// Does a redirect FROM `route` exist? `sources` is a list of redirect sources (or a config text, whose literal sources are
// used). Sources may use path parameters (":slug", ":path*").
export const hasRedirectFor = (route, sources) => {
  const list = typeof sources === 'string' ? sourcesFromText(sources) : (sources ?? [])
  const want = route.replace(/\/+$/, '') || '/'
  return list.some((src) => {
    const s = String(src).replace(/\/+$/, '') || '/'
    if (s === want) return true
    if (!s.includes(':')) return false
    const re = s.split('/').map((seg) => (/^:\w+\*$/.test(seg) ? '.*' : /^:\w+\+$/.test(seg) ? '.+' : /^:\w+$/.test(seg) ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/')
    return new RegExp(`^${re}$`).test(want)
  })
}

function allPageTexts(repo, exclude) {
  const out = []
  const root = path.join(repo, 'src/app')
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name === 'page.tsx') {
        const rel = path.relative(repo, p).split(path.sep).join('/')
        if (!exclude.has(rel)) out.push({ path: rel, text: extractCopy(fs.readFileSync(p, 'utf8').split('\n')).join(' ') })
      }
    }
  }
  walk(root)
  return out
}

// Count page files added to main in the last `days` by autoship commits (subject starts with "autoship"). Injectable runner for tests.
export function countRecentNewPages(repo, { days = 7, ref = 'origin/main', run = defaultGit } = {}) {
  try {
    const out = run(repo, ['log', ref, `--since=${days}.days.ago`, '--diff-filter=A', '--name-only', '--format=@@%s', '--', 'src/app/**/page.tsx', 'src/lib/site-pages.ts'])
    let n = 0
    let mine = false
    for (const line of out.split('\n')) {
      if (line.startsWith('@@')) mine = /^autoship/i.test(line.slice(2))
      else if (mine && PAGE_FILE.test(line.trim())) n++
    }
    return n
  } catch {
    return 0
  }
}
const defaultGit = (repo, args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })

export function checkSeo(files, { repo, recentNewPages = 0, limits = LIMITS, similarityPages, profile = 'content', redirects: given, grid } = {}) {
  const errors = []
  const warnings = []
  const redirects = given ?? (repo ? sourcesFromText(redirectText(repo)) : [])
  const newPageFiles = []
  let newDataPages = 0

  for (const f of files) {
    // removed or moved pages
    // (a revert removes pages the reverted change added; those are allowed to go)
    if (profile !== 'revert' && (f.status === 'deleted' || f.status === 'renamed')) {
      const old = f.status === 'renamed' ? f.oldPath : f.path
      const r = routeOf(old ?? '')
      if (r && !(f.status === 'renamed' && routeOf(f.path) === r) && !hasRedirectFor(r, redirects)) errors.push(`url_removed_without_redirect: ${r} (add a redirect in next.config first)`)
    }
    if (f.status === 'added' && routeOf(f.path)) newPageFiles.push(f)
    if (f.status === 'renamed' && routeOf(f.path) && routeOf(f.path) !== routeOf(f.oldPath ?? '')) newPageFiles.push(f)

    // noindex and crawl blocks
    f.added.forEach((line) => {
      if (/noindex|["']?index["']?\s*:\s*false|X-Robots-Tag/i.test(line)) errors.push(`${f.path}: noindex_added: "${line.trim().slice(0, 60)}"`)
      if (/disallow/i.test(line) && /robots/i.test(f.path)) errors.push(`${f.path}: robots_disallow_added`)
    })
    if (/(?:^|\/)sitemap\.ts$/.test(f.path) && f.removedCount > f.addedCount) warnings.push(`${f.path}: sitemap_shrunk`)

    // data-driven pages: slug entries
    if (Object.hasOwn(DATA_FILES, f.path)) {
      const prefix = DATA_FILES[f.path]
      const addedSlugs = f.added.map((l) => SLUG_LINE.exec(l)?.[1]).filter(Boolean)
      const removedSlugs = f.removed.map((l) => SLUG_LINE.exec(l)?.[1]).filter(Boolean)
      if (profile !== 'revert') {
        for (const s of removedSlugs) {
          if (addedSlugs.includes(s)) continue
          if (prefix === null) warnings.push(`${f.path}: entry_removed: ${s}`)
          else if (!hasRedirectFor(`${prefix}${s}`, redirects)) errors.push(`url_removed_without_redirect: ${prefix}${s} (add a redirect in next.config first)`)
        }
      }
      if (prefix !== null) newDataPages += addedSlugs.filter((s) => !removedSlugs.includes(s)).length
    }
    // the /services/<service>/<city> grid: a city or service key that disappears takes its pages with it
    if (f.path === GRID_FILE && profile !== 'revert') {
      // tokens carry the state of the city list they sit in (MO_GRID_CITIES / IL_GRID_CITIES), '' when not on such a line
      const stateOf = (l) => (/\bMO_GRID_CITIES\b/.test(l) ? 'mo' : /\bIL_GRID_CITIES\b/.test(l) ? 'il' : '')
      const tokens = (lines) => lines.flatMap((l) => [...l.matchAll(KEBAB_TOKEN)].map((m) => ({ t: m[1], st: stateOf(l) })))
      const kept = tokens(f.added)
      const isKept = (x) => kept.some((k) => k.t === x.t && (k.st === x.st || !k.st || !x.st))
      const gone = tokens(f.removed).filter((x) => !isKept(x))
      if (gone.length) {
        if (!grid) {
          for (const x of gone) errors.push(`grid_entry_removed: "${x.t}" (could not work out which /services pages it removes; a person must check)`)
        } else {
          const hit = (p) => gone.some((x) => p.service === x.t || p.city === x.t || (x.st ? p.city === `${x.t}-${x.st}` : p.city.startsWith(`${x.t}-`)))
          for (const r of grid.filter(hit)) {
            if (!hasRedirectFor(r.path, redirects)) errors.push(`url_removed_without_redirect: ${r.path} (add a redirect in next.config first)`)
          }
        }
      }
    }
    // titles over 60 characters (the build enforces it too; this reports early)
    for (const l of f.added) {
      const t = /\btitle:\s*["'`]([^"'`]{61,})["'`]/.exec(l)
      if (t) warnings.push(`${f.path}: title_over_60 (${t[1].length}): "${t[1].slice(0, 40)}..."`)
    }
  }

  // similarity of new pages
  if (repo && newPageFiles.length) {
    const exclude = new Set(newPageFiles.map((f) => f.path))
    const existing = similarityPages ?? allPageTexts(repo, exclude)
    for (const f of newPageFiles) {
      const mine = shingles(extractCopy(f.added).join(' '))
      let worst = { s: 0, p: '' }
      for (const o of existing) {
        const s = jaccard(mine, shingles(o.text))
        if (s > worst.s) worst = { s, p: o.path }
      }
      if (worst.s >= limits.maxPagesSimilarity) errors.push(`page_too_similar: ${f.path} is ${Math.round(worst.s * 100)}% like ${worst.p} (limit ${Math.round(limits.maxPagesSimilarity * 100)}%)`)
    }
  }

  const newPages = newPageFiles.length + newDataPages
  if (newDataPages > 0) warnings.push(`new_data_pages: ${newDataPages} new slug entries counted as pages (similarity is not checked for data-driven pages; town pages stay blocked)`)
  if (recentNewPages + newPages > limits.maxNewPagesPerWeek) errors.push(`too_many_new_pages (${recentNewPages} this week + ${newPages} here > ${limits.maxNewPagesPerWeek})`)

  return { gate: 'autoship/seo', ok: errors.length === 0, errors: [...new Set(errors)], warnings, stats: { newPages, recentNewPages } }
}

export async function run(ctx) {
  if (ctx.profile === 'facts') return { gate: 'autoship/seo', ok: true, skipped: true, errors: [], warnings: ['not applicable to a facts update'] }
  const recent = ctx.args['recent-new-pages'] !== undefined ? Number(ctx.args['recent-new-pages']) : countRecentNewPages(ctx.repo)
  return checkSeo(ctx.files, { ...(await seoOptions(ctx.repo)), repo: ctx.repo, recentNewPages: Number.isFinite(recent) ? recent : 0, profile: ctx.profile })
}
runCli(import.meta.url, run)
