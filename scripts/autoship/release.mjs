#!/usr/bin/env node
// Post-merge commands used by autoship-release.yml (trusted job). One subcommand per step so each shows as its own step.
//   wait      --sha <sha> [--target production|preview]   wait for the commit's deployment; outputs url, deployment_id
//   smoke     --url <deployment url>           smoke the new deployment before it goes live (staged mode)
//   promote   --id <deployment id>             point production at it (only when AUTOSHIP_PROMOTE=staged)
//   watch     [--url <site>] [--minutes 120]   poll the live site; exit 1 when it breaks
//   rollback  --current <deployment id>        promote the previous production deployment; outputs rolled_back
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SITE_URL } from './config.mjs'
import { parseArgs } from './lib/cli.mjs'
import { setOutput } from './lib/output.mjs'
import { vercelEnv, waitForDeployment, promote } from './lib/vercel.mjs'
import { smokeSite } from './lib/smoke-checks.mjs'
import { watch, rollback } from './lib/release.mjs'

async function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  const args = parseArgs(rest)
  const cfg = vercelEnv()
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
  const headers = bypass ? { 'x-vercel-protection-bypass': bypass } : {}
  if (cmd !== 'watch' && cmd !== 'smoke' && !cfg) { console.log('vercel not configured (VERCEL_TOKEN, VERCEL_PROJECT_ID)'); setOutput('skipped', 'true'); return 0 }
  if (cmd === 'wait') {
    const d = await waitForDeployment(cfg, String(args.sha), { target: args.target === 'preview' ? undefined : 'production' })
    setOutput('url', d.url); setOutput('deployment_id', d.id)
    return 0
  }
  if (cmd === 'smoke') {
    const r = await smokeSite(String(args.url), { headers })
    console.log(JSON.stringify(r, null, 2))
    return r.ok ? 0 : 1
  }
  if (cmd === 'promote') {
    await promote(cfg, String(args.id))
    console.log('promoted')
    return 0
  }
  if (cmd === 'watch') {
    const r = await watch({ base: String(args.url ?? SITE_URL), minutes: Number(args.minutes ?? 120), intervalSeconds: Number(args.interval ?? 600) })
    console.log(JSON.stringify(r, null, 2))
    return r.ok ? 0 : 1
  }
  if (cmd === 'rollback') {
    const r = await rollback({ cfg, currentId: String(args.current) })
    console.log(JSON.stringify(r))
    setOutput('rolled_back', r.ok ? 'true' : 'false')
    return r.ok ? 0 : 1
  }
  console.error('unknown command'); return 2
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((c) => process.exit(c)).catch((e) => { console.error(`release step failed: ${String(e?.message ?? e).replace(/[^\w :().-]/g, '').slice(0, 100)}`); process.exit(1) })
}
