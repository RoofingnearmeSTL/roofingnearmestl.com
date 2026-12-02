#!/usr/bin/env node
// Opens a revert PR for a merged autoship change (used by the rollback step and by the cockpit's Undo).
// node revert.mjs --sha <merge commit> --queue-id <ID> [--reason "..."]     env: GH_TOKEN (App token), GITHUB_REPOSITORY
// Creates autoship/revert-<id>-<short sha> from origin/main, `git revert`s the commit, pushes, opens a PR labelled
// autoship + autoship-revert, and turns on auto-merge. Everything goes through the same gates as any other PR.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { PR_LABEL, PR_TITLE_PREFIX, REVERT_LABEL } from './config.mjs'
import { parseArgs } from './lib/cli.mjs'
import { setOutput } from './lib/output.mjs'

const SHA_RE = /^[0-9a-f]{7,40}$/
const ID_RE = /^(?:[A-Z]{1,6}-[0-9]{1,5}|[A-Z]{2,8})$/

export function plan({ sha, queueId, reason = '', repo }) {
  if (!SHA_RE.test(sha ?? '')) throw new Error('bad_sha')
  if (!ID_RE.test(queueId ?? '')) throw new Error('bad_queue_id')
  const branch = `autoship/revert-${queueId.toLowerCase()}-${sha.slice(0, 7)}`
  const title = `${PR_TITLE_PREFIX}(${queueId}): revert`
  const body = `Reverts the automatic change for ${queueId} (commit ${sha.slice(0, 7)}).${reason ? ` Reason: ${String(reason).replace(/[^\w .,:()/-]/g, '').slice(0, 200)}` : ''}\n\nOpened automatically. The same gates run before it merges.`
  return { branch, title, body, repo, sha }
}

export function revert(p, { run = (cmd, args, opts) => execFileSync(cmd, args, { encoding: 'utf8', ...opts }), token } = {}) {
  const git = (...a) => run('git', [...a])
  git('config', 'user.name', 'autoship[bot]')
  git('config', 'user.email', 'autoship@users.noreply.github.com')
  git('fetch', 'origin', 'main')
  git('checkout', '-B', p.branch, 'origin/main')
  git('revert', '--no-edit', '--no-commit', p.sha)
  git('commit', '-m', `${p.title}\n\n${p.body}\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`)
  run('git', ['push', `https://x-access-token:${token}@github.com/${p.repo}.git`, `HEAD:refs/heads/${p.branch}`, '--force-with-lease'], { stdio: 'pipe' })
  const out = run('gh', ['pr', 'create', '--base', 'main', '--head', p.branch, '--title', p.title, '--body', p.body, '--label', PR_LABEL, '--label', REVERT_LABEL], {})
  const url = String(out).trim().split('\n').pop()
  run('gh', ['pr', 'merge', url, '--auto', '--squash'], {})
  return { url }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2))
  try {
    const p = plan({ sha: String(a.sha), queueId: String(a['queue-id']), reason: a.reason ? String(a.reason) : '', repo: process.env.GITHUB_REPOSITORY })
    const r = revert(p, { token: process.env.GH_TOKEN })
    setOutput('revert_pr', r.url)
    console.log(`revert PR opened: ${r.url}`)
  } catch (e) {
    console.error(`revert failed: ${String(e?.message ?? e).replace(/x-access-token:[^@]+@/g, '').replace(/[^\w :().-]/g, '').slice(0, 100)}`)
    process.exit(1)
  }
}
