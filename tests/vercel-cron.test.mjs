import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { inWindow } from '../scripts/autoship/lib/pick.mjs'

// Every Vercel cron, on purpose. Vercel calls each path with GET and "Authorization: Bearer <CRON_SECRET>".
// The autoship build, facts sync and release jobs run in GitHub Actions (.github/workflows/autoship*.yml); the autoship
// build is started from here (/api/autoship/cron dispatches autoship.yml) because GitHub's own schedule was unreliable.
test('vercel.json holds exactly the expected crons', () => {
  const config = JSON.parse(fs.readFileSync('vercel.json', 'utf8'))
  assert.deepEqual(config.crons, [
    { path: '/api/lead-check', schedule: '0 13 * * *' },
    { path: '/api/sync/brain', schedule: '0 11 * * *' },
    { path: '/api/n8n-usage-check', schedule: '0 14 * * *' },
    { path: '/api/sync/metrics', schedule: '30 10 * * *' }, // GA4, Search Console, Google Ads: daily
    { path: '/api/sync/market', schedule: '0 8 * * *' }, // market connectors + competitor breakdown: Sundays, before the report
    { path: '/api/report/weekly', schedule: '0 11 * * 1' }, // Monday report (GitHub Actions re-tries at 11:45; sent weeks are skipped)
    { path: '/api/social/cron', schedule: '0 15 * * *' }, // social posting: daily
    { path: '/api/autoship/cron', schedule: '30 15 * * 1-5' }, // autoship start: weekday morning, Central
    { path: '/api/autoship/cron', schedule: '30 18 * * 1-5' }, // second start in case the first could not build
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

// Every autoship start must land inside the weekday 9:00-15:00 Central window in winter (CST) and summer (CDT), anywhere in
// its hour: on a Vercel plan with hourly precision the job may fire at any minute of the hour named in the schedule.
test('autoship cron starts land inside the Central working window, winter and summer, anywhere in the hour', () => {
  const config = JSON.parse(fs.readFileSync('vercel.json', 'utf8'))
  const starts = config.crons.filter((c) => c.path === '/api/autoship/cron')
  assert.ok(starts.length >= 1)
  for (const { schedule } of starts) {
    const [, hour, dom, month, dow] = schedule.split(' ')
    assert.deepEqual([dom, month, dow], ['*', '*', '1-5'], schedule)
    // Tuesdays: Dec 1 2026 (CST, UTC-6) and Jul 7 2026 (CDT, UTC-5).
    for (const day of ['2026-12-01', '2026-07-07']) {
      for (const minute of ['00', '59']) {
        const at = new Date(`${day}T${hour.padStart(2, '0')}:${minute}:00Z`)
        assert.equal(inWindow(at), true, `${schedule} at ${at.toISOString()}`)
      }
    }
  }
})
