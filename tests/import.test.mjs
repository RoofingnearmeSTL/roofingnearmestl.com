// CSV importer for the manual exports. Fixtures in tests/fixtures/import/ are SYNTHETIC (invented numbers, example.com, 555-01xx).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { loadTs } from './helpers/load-ts.mjs'

const cache = new Map()
const { importExport, detectKind, redact } = loadTs('src/lib/connectors/import/importers.ts', { cache })
const parse = loadTs('src/lib/connectors/import/parse.ts', { cache })
const fx = (n) => new Uint8Array(fs.readFileSync(`tests/fixtures/import/${n}`))
const ALL = ['ga4-pages.csv', 'ads-search-terms.csv', 'keyword-stats.csv', 'meta-campaigns.csv', 'local-falcon.csv', 'ahrefs-anchor-texts_2026-11-25.csv']

test('parse: decodes UTF-8 BOM, UTF-16 with and without BOM', () => {
  assert.equal(parse.decodeText(Buffer.from('﻿a,b')), 'a,b')
  assert.equal(parse.decodeText(Buffer.from('﻿ab', 'utf16le')), 'ab')
  assert.equal(parse.decodeText(Buffer.from('abcd', 'utf16le')), 'abcd')
})

test('parse: quotes, embedded commas and newlines, numbers, date ranges', () => {
  assert.deepEqual(parse.parseDelimited('a,"b,c","d ""e"""\n1,2,3\n', ','), [['a', 'b,c', 'd "e"'], ['1', '2', '3']])
  assert.deepEqual(parse.parseDelimited('"x\ny",z', ','), [['x\ny', 'z']])
  assert.equal(parse.parseNumber('"4,268"'.replace(/"/g, '')), 4268)
  assert.equal(parse.parseNumber('21.59%'), 0.2159)
  assert.equal(parse.parseNumber(' --'), null)
  assert.equal(parse.parseNumber('$2.34'), 2.34)
  assert.equal(parse.parseNumber('abc'), null)
  assert.deepEqual(parse.parseDateRange('"November 16, 2026 - November 28, 2026"'), { start: '2026-11-16', end: '2026-11-28' })
})

test('every fixture is recognised as its format', () => {
  const kinds = Object.fromEntries(ALL.map((n) => [n, importExport(fx(n), { filename: n }).kind]))
  assert.deepEqual(kinds, {
    'ga4-pages.csv': 'ga4_csv', 'ads-search-terms.csv': 'ads_report', 'keyword-stats.csv': 'keyword_planner',
    'meta-campaigns.csv': 'meta_csv', 'local-falcon.csv': 'local_falcon', 'ahrefs-anchor-texts_2026-11-25.csv': 'ahrefs_tsv',
  })
  assert.equal(detectKind('just,some,csv\n1,2,3'), null)
  assert.equal(importExport(Buffer.from('hello'), {}).ok, false)
})

test('GA4 CSV: # header dates, totals skipped, email column dropped', () => {
  const r = importExport(fx('ga4-pages.csv'), { filename: 'ga4-pages.csv' })
  assert.equal(r.ok, true)
  assert.deepEqual(r.droppedColumns, ['Contact email'])
  assert.ok(r.rows.every((x) => x.source === 'ga4_import' && x.metric_date === '2026-11-28'))
  const home = r.rows.filter((x) => x.dimension.startsWith('pages_and_screens:Start Your Project'))
  assert.equal(home.find((x) => x.metric === 'views').value, 144)
  assert.equal(home.find((x) => x.metric === 'active_users').value, 120)
  assert.ok(home[0].dimension.endsWith('[2026-11-01..2026-11-28]'))
  assert.ok(!r.rows.some((x) => /grand total/i.test(x.dimension)))
  assert.ok(!r.rows.some((x) => x.metric.includes('email')))
  assert.ok(!JSON.stringify(r.rows).includes('example.com'))
  assert.ok(r.rows.every((x) => x.dimension.length <= 200 && /^[a-z0-9_]{1,60}$/.test(x.metric)))
})

test('Google Ads report (UTF-16 tab): metrics parsed, Total row skipped, phone number redacted', () => {
  const r = importExport(fx('ads-search-terms.csv'), {})
  assert.equal(r.kind, 'ads_report')
  assert.ok(r.rows.every((x) => x.source === 'google_ads_import' && x.metric_date === '2026-11-28'))
  const rr = r.rows.filter((x) => x.dimension.includes('roof repair near me'))
  assert.equal(rr.find((x) => x.metric === 'impr').value, 1204)
  assert.equal(rr.find((x) => x.metric === 'ctr').value, 0.0025)
  assert.equal(rr.find((x) => x.metric === 'cost').value, 6.3)
  assert.ok(!r.rows.some((x) => /total/i.test(x.dimension)))
  assert.ok(!JSON.stringify(r.rows).includes('314-555-0101'))
  assert.ok(r.rows.some((x) => x.dimension.includes('[redacted]')))
  assert.ok(!r.rows.some((x) => ['match_type', 'currency_code'].includes(x.metric)))
})

test('Keyword Planner stats', () => {
  const r = importExport(fx('keyword-stats.csv'), {})
  assert.equal(r.kind, 'keyword_planner')
  assert.ok(r.rows.every((x) => x.source === 'keyword_planner_import' && x.metric_date === '2026-10-31'))
  const k = r.rows.filter((x) => x.dimension.includes('best roofers example city'))
  assert.equal(k.find((x) => x.metric === 'avg_monthly_searches').value, 500)
  assert.equal(k.find((x) => x.metric === 'top_of_page_bid_low_range').value, 10.86)
  assert.equal(k.find((x) => x.metric === 'top_of_page_bid_high_range').value, 69.76)
  assert.ok(!k.some((x) => x.metric === 'competition'))
})

test('Meta CSV: spend and results by campaign; email column dropped', () => {
  const r = importExport(fx('meta-campaigns.csv'), {})
  assert.equal(r.kind, 'meta_csv')
  assert.deepEqual(r.droppedColumns, ['Contact email'])
  assert.ok(r.rows.every((x) => x.source === 'meta_ads_import' && x.metric_date === '2026-11-28' && x.dimension === 'campaign:Example Roofing MO|Example set'))
  const m = (n) => r.rows.find((x) => x.metric === n)?.value
  assert.equal(m('amount_spent_usd'), 260.23)
  assert.equal(m('impressions'), 5256)
  assert.equal(m('link_clicks'), 111)
  assert.equal(m('20_second_phone_calls'), 1)
})

test('Local Falcon CSV: only our business, competitor phones and addresses never kept', () => {
  const r = importExport(fx('local-falcon.csv'), { ownBusiness: /example near me/i })
  assert.equal(r.kind, 'local_falcon')
  assert.ok(r.droppedColumns.includes('Phone') && r.droppedColumns.includes('Address'))
  assert.ok(r.rows.every((x) => x.source === 'local_falcon_import' && x.metric_date === '2026-11-28' && x.dimension === 'keyword:roofing company near me|9x9'))
  const m = (n) => r.rows.find((x) => x.metric === n)?.value
  assert.deepEqual([m('arp'), m('atrp'), m('solv'), m('found_in'), m('found_pct'), m('business_rank')], [4.35, 11.54, 29.63, 46, 0.5679, 3])
  assert.equal(r.rows.length, 6)
  assert.equal(importExport(fx('local-falcon.csv'), { ownBusiness: /nobody/ }).rows.length, 0)
})

test('Ahrefs TSV: counts only, date from the file name, override wins', () => {
  const r = importExport(fx('ahrefs-anchor-texts_2026-11-25.csv'), { filename: 'roofing_25-nov-2026_anchor-texts_2026-11-25_22-18-20.csv' })
  assert.equal(r.kind, 'ahrefs_tsv')
  assert.ok(r.rows.every((x) => x.source === 'ahrefs_import' && x.metric_date === '2026-11-25' && x.dimension === 'export:anchor_texts'))
  const m = (n) => r.rows.find((x) => x.metric === n)?.value
  assert.deepEqual([m('rows'), m('nofollow_links'), m('broken_targets'), m('source_not_200')], [3, 1, 1, 1])
  assert.equal(importExport(fx('ahrefs-anchor-texts_2026-11-25.csv'), { date: '2026-12-01' }).rows[0].metric_date, '2026-12-01')
  assert.equal(importExport(fx('ahrefs-anchor-texts_2026-11-25.csv'), { filename: 'x.csv', now: new Date('2026-12-02T00:00:00Z') }).rows[0].metric_date, '2026-12-02')
})

test('no personal data anywhere in any importer output', () => {
  for (const n of ALL) {
    const out = JSON.stringify(importExport(fx(n), { filename: n, ownBusiness: /example near me/i }).rows)
    assert.ok(!/@example\.com|555-01\d\d|\(314\)|1 Example St/.test(out), n)
  }
  assert.equal(redact('call me at 314-555-0101 or a@b.co'), 'call me at [redacted] or [redacted]')
})

test('rows pass metrics-store validation (source, metric, dimension limits)', () => {
  for (const n of ALL) {
    for (const r of importExport(fx(n), { filename: n, ownBusiness: /example near me/i }).rows) {
      assert.match(r.source, /^[a-z0-9_]{1,40}$/)
      assert.match(r.metric, /^[a-z0-9_]{1,60}$/)
      assert.match(r.metric_date, /^\d{4}-\d{2}-\d{2}$/)
      assert.ok(Number.isFinite(r.value) && r.dimension.length <= 200)
    }
  }
})

test('a header-only Meta export (as in the real folder) imports zero rows without failing', () => {
  const header = '﻿"Campaign name","Ad set name",Impressions,"Amount spent (USD)","Reporting starts","Reporting ends"\n'
  const r = importExport(Buffer.from(header), {})
  assert.deepEqual([r.ok, r.rows.length], [true, 0])
})
