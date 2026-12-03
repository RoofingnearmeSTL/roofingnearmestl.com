// Shared command-line plumbing for the gate scripts: parse flags, load the diff (from a file or from git), run, print JSON,
// exit 1 when the gate fails (2 on a crash). Importing a gate module never runs it; only `node gate-x.mjs` does.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { parseDiff } from './diff.mjs'

export function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) continue
    const key = a.slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) out[key] = true
    else { out[key] = next; i++ }
  }
  return out
}

export function gitDiff(repo, base, head) {
  const args = ['-C', repo, 'diff', '--no-color', '--no-ext-diff', '-M', '--binary', head ? `${base}...${head}` : base]
  // --binary would inline the patch: gates only need to know a file is binary, so ask for the short form instead
  const safe = args.filter((a) => a !== '--binary')
  return execFileSync('git', safe, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}

export function loadContext(args) {
  const repo = path.resolve(String(args.repo ?? '.'))
  let text
  if (args.diff) text = fs.readFileSync(String(args.diff), 'utf8')
  else text = gitDiff(repo, String(args.base ?? 'origin/main'), args.head ? String(args.head) : null)
  // repo = where the TRUSTED scripts and rules live; work = the tree that holds the change (defaults to repo)
  const work = path.resolve(String(args.work ?? repo))
  return { repo, work, files: parseDiff(text), diffText: text, profile: String(args.profile ?? 'content'), args }
}

export function runCli(metaUrl, run) {
  if (!process.argv[1] || path.resolve(process.argv[1]) !== fileURLToPath(metaUrl)) return
  const args = parseArgs(process.argv.slice(2))
  Promise.resolve()
    .then(() => run(loadContext(args)))
    .then((result) => {
      if (args.out) fs.writeFileSync(String(args.out), JSON.stringify(result, null, 2))
      console.log(JSON.stringify(result, null, 2))
      process.exit(result.ok ? 0 : 1)
    })
    .catch((e) => {
      console.error(JSON.stringify({ ok: false, crashed: true, error: String(e?.message ?? e).slice(0, 300) }))
      process.exit(2)
    })
}
