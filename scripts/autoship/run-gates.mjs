#!/usr/bin/env node
// Run every gate locally against a diff and print one verdict. This is what the build job runs before it opens a PR, and
// what anyone can run by hand: node scripts/autoship/run-gates.mjs --repo . --base origin/main [--no-critic 1] [--profile facts]
import fs from 'node:fs'
import path from 'node:path'
import { checkScope } from './gate-scope.mjs'
import { checkContent, factsSet } from './gate-content.mjs'
import { checkSeo, countRecentNewPages } from './gate-seo.mjs'
import { checkCritic, makeClient } from './gate-critic.mjs'
import { loadTs } from './lib/ts.mjs'
import { runCli } from './lib/cli.mjs'

export async function runAllGates(ctx, { critic = true, client, item = null, rules = '', mode = 'shadow' } = {}) {
  const lint = loadTs('src/lib/content-lint.ts', { root: ctx.repo })
  const set = factsSet(ctx.repo)
  const allow = [...(set.discount ? ['discount'] : []), ...(set.coupon ? ['coupon'] : [])]
  const results = [
    checkScope(ctx.files, { profile: ctx.profile, repo: ctx.work ?? ctx.repo }),
    checkContent(ctx.files, { lintContent: lint.lintContent, allowedHosts: lint.ALLOWED_HOSTS, allow }),
  ]
  if (ctx.profile === 'content') {
    results.push(checkSeo(ctx.files, { repo: ctx.repo, recentNewPages: ctx.args?.['recent-new-pages'] !== undefined ? Number(ctx.args['recent-new-pages']) : countRecentNewPages(ctx.repo) }))
    if (critic) results.push(await checkCritic({ client, diffText: ctx.diffText, item, rules, mode }))
  }
  return { ok: results.every((r) => r.ok), results }
}

export function markdownSummary(all) {
  const lines = all.results.map((r) => `- ${r.ok ? 'PASS' : 'FAIL'} ${r.gate}${r.skipped ? ' (skipped)' : ''}${r.ok ? '' : `\n${r.errors.slice(0, 8).map((e) => `    - ${e}`).join('\n')}`}`)
  return `Autoship gates: ${all.ok ? 'all passed' : 'FAILED'}\n${lines.join('\n')}`
}

export async function run(ctx) {
  const rulesPath = path.join(ctx.repo, 'AGENTS.md')
  const rules = fs.existsSync(rulesPath) ? fs.readFileSync(rulesPath, 'utf8') : ''
  const item = ctx.args.item ? JSON.parse(fs.readFileSync(String(ctx.args.item), 'utf8')) : null
  const all = await runAllGates(ctx, { critic: !ctx.args['no-critic'], client: await makeClient(), item, rules, mode: String(process.env.AUTOSHIP ?? 'shadow') })
  console.error(markdownSummary(all))
  return { ...all, ok: all.ok }
}
runCli(import.meta.url, run)
