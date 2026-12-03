#!/usr/bin/env node
// Verification, run from the TRUSTED checkout (scripts + rules from main) against a work tree that holds the change:
//   1. get the change: --patch <file> applies the diff the implement job uploaded to a clean checkout of main (the normal
//      path: this job never saw the model run), or --diff <out file> snapshots the work tree against --base (local use),
//   2. run the scope, content and seo gates (no code from the change runs yet),
//   3. only then run eslint on the changed files, the type check and the tests, with a stripped environment (no keys).
//      From here on the change's own code has run on this machine, so nothing after it in the same job may hold a secret
//      or be trusted: the workflow runs the critic and the PR in separate jobs on fresh runners (.github/workflows/autoship.yml).
// node verify.mjs --work <dir> --repo <trusted dir> (--patch <diff file> | --base origin/main --diff <out file>) --out autoship-verify.json
// Result: { ok, stage: 'gates'|'checks'|'done', errors[], files[] }. "checks" failures may be repaired once by the model; "gates" never.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { parseDiff } from './lib/diff.mjs'
import { parseArgs } from './lib/cli.mjs'
import { runAllGates } from './run-gates.mjs'
import { setOutput } from './lib/output.mjs'

const LINTABLE = /\.(?:tsx?|jsx?|mjs)$/
const tail = (s, n = 4000) => String(s ?? '').slice(-n)
// No secrets reach code from the change: only what node and npm need.
export const cleanEnv = (env = process.env) => ({ PATH: env.PATH, HOME: env.HOME, CI: '1', NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'test', LANG: env.LANG ?? 'C.UTF-8' })

export function planChecks(files, work = '.') {
  const lint = files.filter((f) => f.status !== 'deleted' && LINTABLE.test(f.path)).map((f) => f.path)
  const checks = []
  if (lint.length) checks.push({ name: 'eslint', cmd: 'npx', args: ['eslint', ...lint] })
  checks.push({ name: 'types', cmd: 'sh', args: ['-c', 'npx next typegen && npx tsc --noEmit'] })
  const testDir = path.join(work, 'tests')
  const tests = fs.existsSync(testDir) ? fs.readdirSync(testDir).filter((n) => n.endsWith('.mjs')).map((n) => `tests/${n}`) : []
  if (tests.length) checks.push({ name: 'tests', cmd: 'node', args: ['--test', ...tests] })
  return checks
}

export function runChecks(checks, { cwd, exec = execFileSync, env = cleanEnv() } = {}) {
  const errors = []
  for (const c of checks) {
    try {
      exec(c.cmd, c.args, { cwd, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15 * 60 * 1000 })
    } catch (e) {
      errors.push(`${c.name} failed:\n${tail(`${e.stdout ?? ''}\n${e.stderr ?? ''}`)}`)
    }
  }
  return errors
}

export async function verify({ work, trusted, base = 'origin/main', diffOut, patch, exec = execFileSync, checks = true }) {
  // hooks off for every git call: nothing in the work tree may run code before the gates have judged the change
  const git = (...a) => exec('git', ['-C', work, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  let diffText
  if (patch) {
    diffText = fs.readFileSync(patch, 'utf8')
    if (!diffText.trim()) return { ok: false, stage: 'gates', errors: ['scope: empty_diff (nothing changed)'], files: [] }
    try {
      git('apply', '--index', '--whitespace=nowarn', path.resolve(patch))
    } catch (e) {
      return { ok: false, stage: 'gates', errors: [`patch_does_not_apply: ${String(e?.stderr ?? e?.message ?? e).slice(0, 300)}`], files: parseDiff(diffText).map((f) => f.path) }
    }
  } else {
    git('add', '-A')
    diffText = git('diff', '--cached', '--binary', '--no-color', '--no-ext-diff', '-M', base)
    if (diffOut) fs.writeFileSync(diffOut, diffText)
  }
  const files = parseDiff(diffText)
  const gates = await runAllGates({ repo: trusted, work, files, diffText, profile: 'content', args: {} }, { critic: false })
  if (!gates.ok) return { ok: false, stage: 'gates', errors: gates.results.filter((r) => !r.ok).flatMap((r) => r.errors.map((e) => `${r.gate}: ${e}`)), files: files.map((f) => f.path) }
  if (!checks) return { ok: true, stage: 'done', errors: [], files: files.map((f) => f.path) }
  const errors = runChecks(planChecks(files, work), { cwd: work, exec })
  return { ok: errors.length === 0, stage: errors.length ? 'checks' : 'done', errors, files: files.map((f) => f.path) }
}

// Only the checks, on a work tree that already holds the change (the workflow's second step, after --gates-only applied it).
export function checksOnly({ work, patch, exec = execFileSync }) {
  const files = parseDiff(fs.readFileSync(patch, 'utf8'))
  const errors = runChecks(planChecks(files, work), { cwd: work, exec })
  return { ok: errors.length === 0, stage: errors.length ? 'checks' : 'done', errors, files: files.map((f) => f.path) }
}

const b64 = (errors) => Buffer.from(errors.join('\n\n').slice(0, 6000)).toString('base64')

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2))
  const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const out = a.out ? String(a.out) : null
  const done = (r, prefix) => {
    if (out) fs.writeFileSync(out, JSON.stringify(r, null, 2))
    // step outputs: <prefix>_ok, stage, errors_b64 (base64 so a newline can never start another output line), files
    setOutput(`${prefix}_ok`, r.ok ? 'true' : 'false')
    setOutput('stage', r.stage)
    setOutput('files', String(r.files?.length ?? 0))
    setOutput('errors_b64', b64(r.errors ?? []), process.env, 9000)
    console.log(JSON.stringify({ ok: r.ok, stage: r.stage, files: r.files, errors: (r.errors ?? []).map((e) => e.slice(0, 300)) }, null, 2))
    process.exit(0)
  }
  const work = path.resolve(String(a.work ?? '.'))
  if (a['checks-only']) {
    try { done(checksOnly({ work, patch: String(a.patch) }), 'checks') } catch (e) { done({ ok: false, stage: 'checks', errors: [`checks crashed: ${String(e?.message ?? e).slice(0, 200)}`], files: [] }, 'checks') }
  } else {
    const prefix = a['gates-only'] ? 'gates' : 'verify'
    verify({ work, trusted: path.resolve(String(a.repo ?? here)), base: String(a.base ?? 'origin/main'), diffOut: a.diff ? String(a.diff) : undefined, patch: a.patch ? String(a.patch) : undefined, checks: !a['gates-only'] })
      .then((r) => done(r, prefix))
      .catch((e) => done({ ok: false, stage: 'gates', errors: [`verify crashed: ${String(e?.message ?? e).slice(0, 200)}`], files: [] }, prefix))
  }
}
