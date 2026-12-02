#!/usr/bin/env node
// Build-job verification, run from the TRUSTED checkout against the working tree the model edited:
//   1. snapshot the change as a diff against origin/main,
//   2. run the scope, content and seo gates (no code from the change runs yet),
//   3. only then run eslint on the changed files, the type check and the tests, with a stripped environment (no keys).
// node verify.mjs --work <dir> --base origin/main --diff <out file> --out autoship-verify.json [--repo <trusted dir>]
// Result: { ok, stage: 'gates'|'checks'|'done', errors[], log }. "checks" failures may be repaired once by the model; "gates" never.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { parseDiff } from './lib/diff.mjs'
import { parseArgs } from './lib/cli.mjs'
import { runAllGates } from './run-gates.mjs'

const LINTABLE = /\.(?:tsx?|jsx?|mjs)$/
const tail = (s, n = 4000) => String(s ?? '').slice(-n)
// No secrets reach code from the change: only what node and npm need.
export const cleanEnv = (env = process.env) => ({ PATH: env.PATH, HOME: env.HOME, CI: '1', NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'test', LANG: env.LANG ?? 'C.UTF-8' })

export function planChecks(files) {
  const lint = files.filter((f) => f.status !== 'deleted' && LINTABLE.test(f.path)).map((f) => f.path)
  const checks = []
  if (lint.length) checks.push({ name: 'eslint', cmd: 'npx', args: ['eslint', ...lint] })
  checks.push({ name: 'types', cmd: 'sh', args: ['-c', 'npx next typegen && npx tsc --noEmit'] })
  checks.push({ name: 'tests', cmd: 'node', args: ['--test', ...fs.readdirSync('tests').filter((n) => n.endsWith('.mjs')).map((n) => `tests/${n}`)] })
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

export async function verify({ work, trusted, base = 'origin/main', diffOut, exec = execFileSync, checks = true }) {
  const git = (...a) => exec('git', ['-C', work, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  git('add', '-A')
  const diffText = git('diff', '--cached', '--no-color', '--no-ext-diff', '-M', base)
  if (diffOut) fs.writeFileSync(diffOut, diffText)
  const files = parseDiff(diffText)
  const gates = await runAllGates({ repo: trusted, work, files, diffText, profile: 'content', args: {} }, { critic: false })
  if (!gates.ok) return { ok: false, stage: 'gates', errors: gates.results.filter((r) => !r.ok).flatMap((r) => r.errors.map((e) => `${r.gate}: ${e}`)), files: files.map((f) => f.path) }
  if (!checks) return { ok: true, stage: 'done', errors: [], files: files.map((f) => f.path) }
  const errors = runChecks(planChecks(files), { cwd: work, exec })
  return { ok: errors.length === 0, stage: errors.length ? 'checks' : 'done', errors, files: files.map((f) => f.path) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2))
  const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  verify({ work: path.resolve(String(a.work ?? '.')), trusted: path.resolve(String(a.repo ?? here)), base: String(a.base ?? 'origin/main'), diffOut: a.diff ? String(a.diff) : undefined })
    .then((r) => { fs.writeFileSync(String(a.out ?? 'autoship-verify.json'), JSON.stringify(r, null, 2)); console.log(JSON.stringify({ ok: r.ok, stage: r.stage, errors: r.errors.map((e) => e.slice(0, 200)) }, null, 2)); process.exit(0) })
    .catch((e) => { fs.writeFileSync(String(a.out ?? 'autoship-verify.json'), JSON.stringify({ ok: false, stage: 'gates', errors: [`verify crashed: ${String(e?.message ?? e).slice(0, 200)}`] })); process.exit(0) })
}
