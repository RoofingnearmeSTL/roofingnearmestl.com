#!/usr/bin/env node
// autoship/scope: which files may change, and how much. Profiles: "content" (default), "facts" (facts-sync PR) and
// "revert" (a revert of an autoship change: same paths, tests may be removed again).
// Usage: node gate-scope.mjs --repo <dir> --base <ref> [--profile content|facts]   |   --diff <file>
import fs from 'node:fs'
import path from 'node:path'
import { ALLOW, DENY, FACTS_ALLOW, LIMITS } from './config.mjs'
import { matchesAny } from './lib/glob.mjs'
import { totalChangedLines } from './lib/diff.mjs'
import { runCli } from './lib/cli.mjs'

const SECRET_NAME = /(?:^|[/._-])(?:secret|secrets|credentials?|private[-_]?key|service[-_]?account|token)s?(?:[/._-]|$)/i

export function checkScope(files, { profile = 'content', repo = null, allow, deny, limits = LIMITS } = {}) {
  const errors = []
  const warnings = []
  const allowList = allow ?? (profile === 'facts' ? FACTS_ALLOW : ALLOW)
  const denyList = deny ?? (profile === 'facts' ? [] : DENY)
  if (files.length === 0) errors.push('empty_diff (nothing changed)')
  if (files.length > limits.maxFiles) errors.push(`too_many_files (${files.length} > ${limits.maxFiles})`)
  const total = totalChangedLines(files)
  const cap = profile === 'facts' ? 80 : limits.maxChangedLines
  if (total > cap) errors.push(`too_many_lines (${total} changed lines > ${cap})`)
  for (const f of files) {
    const paths = [f.path, ...(f.status === 'renamed' && f.oldPath ? [f.oldPath] : [])]
    for (const p of paths) {
      if (p.includes('..') || p.startsWith('/')) errors.push(`bad_path: ${p}`)
      else if (matchesAny(p, denyList)) errors.push(`denied_path: ${p}`)
      else if (!matchesAny(p, allowList)) errors.push(`path_not_allowed: ${p}`)
      if (SECRET_NAME.test(p) && profile !== 'facts') errors.push(`secret_like_path: ${p}`)
    }
    if (f.mode && /^1007(?:55|75)$/.test(f.mode)) errors.push(`executable_file: ${f.path}`)
    if (f.mode && f.mode === '120000') errors.push(`symlink: ${f.path}`)
    if (f.status === 'deleted' && profile !== 'revert' && /^(?:tests|e2e)\//.test(f.path)) errors.push(`test_deleted: ${f.path} (tests may be added or changed, never removed)`)
    if (f.status === 'deleted' && /^src\/app\/(?:.*\/)?(?:page|route)\.tsx?$/.test(f.path)) warnings.push(`page_deleted: ${f.path} (autoship/seo requires a redirect)`)
    if (f.binary && typeof f.bytes === 'number' && f.bytes >= 0 && f.status !== 'deleted') {
      if (f.bytes > limits.maxBinaryBytes) errors.push(`file_too_big: ${f.path} (${f.bytes} bytes > ${limits.maxBinaryBytes})`)
    } else if (f.binary && repo) {
      try {
        const size = fs.statSync(path.join(repo, f.path)).size
        if (size > limits.maxBinaryBytes) errors.push(`file_too_big: ${f.path} (${size} bytes > ${limits.maxBinaryBytes})`)
      } catch { /* deleted binary */ }
    }
  }
  return { gate: 'autoship/scope', ok: errors.length === 0, errors, warnings, stats: { files: files.length, changedLines: total } }
}

export async function run(ctx) {
  return checkScope(ctx.files, { profile: ctx.profile, repo: ctx.work ?? ctx.repo })
}
runCli(import.meta.url, run)
