import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// Every Vercel cron, on purpose. Vercel calls each path with GET and "Authorization: Bearer <CRON_SECRET>".
// The autoship pick, facts sync and release jobs run in GitHub Actions (.github/workflows/autoship*.yml), not here.
test('vercel.json holds exactly the expected crons', () => {
  const config = JSON.parse(fs.readFileSync('vercel.json', 'utf8'))
  assert.deepEqual(config.crons, [
    { path: '/api/lead-check', schedule: '0 13 * * *' },
    { path: '/api/meta/lead-watch', schedule: '10 * * * *' }, // Facebook form leads Meta has but we don't: hourly
    { path: '/api/sync/brain', schedule: '0 11 * * *' },
    { path: '/api/n8n-usage-check', schedule: '0 14 * * *' },
    { path: '/api/sync/metrics', schedule: '30 10 * * *' }, // GA4, Search Console, Google Ads: daily
    { path: '/api/sync/market', schedule: '0 8 * * *' }, // market connectors + competitor breakdown: Sundays, before the report
    { path: '/api/report/weekly', schedule: '0 11 * * 1' }, // Monday report (GitHub Actions re-tries at 11:45; sent weeks are skipped)
    { path: '/api/social/cron', schedule: '0 15 * * *' }, // social posting: daily
  ])
})

test('every cron path is a GET route handler that checks CRON_SECRET', () => {
  const config = JSON.parse(fs.readFileSync('vercel.json', 'utf8'))
  for (const { path } of config.crons) {
    const src = fs.readFileSync(`src/app${path}/route.ts`, 'utf8')
    assert.match(src, /export async function GET\(/, path)
    assert.match(src, /CRON_SECRET/, path)
  }
})
