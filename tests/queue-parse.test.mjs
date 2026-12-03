// Brain-Data queue/queue.json parsing and its load into work_queue by the daily Brain sync (mocked GitHub, in-memory stores).
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { loadTs } from './helpers/load-ts.mjs'

const cache = new Map()
const { parseQueue, parseQueueItem, QUEUE_PATH } = loadTs('src/lib/brain/parse-queue.ts', { cache })
const sync = loadTs('src/lib/brain/sync.ts', { mocks: { 'server-only': {} }, cache })
const { MissingTableError } = loadTs('src/lib/data-store/errors.ts', { cache })

const good = (over = {}) => ({ id: 'GP-08', title: 'Warranty block', area: 'website', lane: 'auto', priority: 2, status: 'queued', facts_needed: ['crew'], target_files: ['src/lib/site-pages.ts'], links: ['https://example.com'], wp: 'I', ...over })

test('QUEUE_PATH is the Brain-Data location', () => assert.equal(QUEUE_PATH, 'queue/queue.json'))

test('parseQueueItem applies defaults, clamps and rejects bad rows', () => {
  const i = parseQueueItem(good({ priority: 99, detail: '  hi  ', status: 'weird' }))
  assert.equal(i.priority, 5)
  assert.equal(i.detail, 'hi')
  assert.equal(i.status, 'queued')
  assert.equal(i.decision_question, null)
  assert.deepEqual(i.facts_needed, ['crew'])
  assert.equal(parseQueueItem(good({ priority: 0 })).priority, 1)
  assert.equal(parseQueueItem(good({ priority: undefined })).priority, 3)
  assert.equal(parseQueueItem(good({ facts_needed: ['ok_key', 'Bad Key'] })).facts_needed.length, 1)
  for (const bad of [null, [], 'x', good({ id: 'lower-1' }), good({ id: 'TOOLONGID-1' }), good({ title: '  ' }), good({ area: 'nope' }), good({ lane: 'nope' })]) {
    assert.equal(parseQueueItem(bad), null)
  }
  assert.equal(parseQueueItem(good({ id: 'TOWN' })).id, 'TOWN')
})

test('parseQueue envelope errors, duplicates and skip counts', () => {
  assert.deepEqual(parseQueue('{nope'), { ok: false, reason: 'invalid_json' })
  assert.deepEqual(parseQueue('[]'), { ok: false, reason: 'not_object' })
  assert.deepEqual(parseQueue(JSON.stringify({ version: 2, items: [] })), { ok: false, reason: 'bad_version' })
  assert.deepEqual(parseQueue(JSON.stringify({ version: 1 })), { ok: false, reason: 'no_items' })
  const r = parseQueue(JSON.stringify({ version: 1, updated: '2026-12-01', items: [good(), good(), good({ id: 'bad' }), good({ id: 'GP-09' })] }))
  assert.equal(r.ok, true)
  assert.deepEqual(r.items.map((x) => x.id), ['GP-08', 'GP-09'])
  assert.equal(r.skipped, 2)
  assert.equal(r.updated, '2026-12-01')
})

// ---- the sync loads the queue ----
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex')
function gh(files) {
  const bySha = new Map()
  const tree = Object.entries(files).map(([path, text]) => { const s = sha(path + text); bySha.set(s, text); return { path, sha: s, type: 'blob', size: Buffer.byteLength(text) } })
  const head = sha('head')
  const res = (status, body) => ({ ok: status < 300, status, headers: { get: () => null }, text: async () => body })
  return async (url) => {
    if (url.endsWith('/commits/main')) return res(200, head)
    if (url.includes('/git/trees/')) return res(200, JSON.stringify({ tree, truncated: false }))
    const m = /\/git\/blobs\/([0-9a-f]+)$/.exec(url)
    return m && bySha.has(m[1]) ? res(200, bySha.get(m[1])) : res(404, 'x')
  }
}
const brainStore = () => ({
  async startRun() { return 1 }, async finishRun(id, r) { this.finish = r }, async listNotes() { return [] }, async upsertNotes() {}, async deleteNotes() {},
  async listLinks() { return [] }, async upsertLinks() {}, async deleteLinks() {}, async listScans() { return [] }, async upsertScans() {}, async deleteScans() {},
  async listRecommendationKeys() { return [] }, async upsertRecommendations() {}, async deleteRecommendations() {},
})
const files = (queueText) => ({ 'README.md': '# Home', ...(queueText === undefined ? {} : { [QUEUE_PATH]: queueText }) })
const run = (fetch, store, queue) => sync.runBrainSync({ env: { BRAIN_GITHUB_TOKEN: 't' }, fetch, store, trigger: 'manual', queue })

test('sync loads queue/queue.json into work_queue and counts it', async () => {
  const seen = []
  const store = brainStore()
  const r = await run(gh(files(JSON.stringify({ version: 1, items: [good(), good({ id: 'GP-09' }), good({ id: 'bad' })] }))), store, { async upsertQueueFromBrain(items) { seen.push(...items); return { upserted: items.length, dropped: 0 } } })
  assert.equal(r.ok, true)
  assert.deepEqual(seen.map((i) => i.id), ['GP-08', 'GP-09'])
  assert.equal(r.counts.queue_items, 2)
  assert.deepEqual(store.finish.skipped, [{ path: QUEUE_PATH, reason: '1_items_invalid' }])
})

test('queue problems never fail the notes copy', async () => {
  for (const [text, q, reason] of [
    ['{bad json', { async upsertQueueFromBrain() { throw new Error('no') } }, 'invalid_json'],
    [JSON.stringify({ version: 1, items: [good()] }), { async upsertQueueFromBrain() { throw new MissingTableError() } }, 'queue_table_missing'],
    [JSON.stringify({ version: 1, items: [good()] }), { async upsertQueueFromBrain() { throw new Error('boom') } }, 'queue_failed'],
  ]) {
    const store = brainStore()
    const r = await run(gh(files(text)), store, q)
    assert.equal(r.ok, true)
    assert.deepEqual(store.finish.skipped, [{ path: QUEUE_PATH, reason }])
  }
})

test('without a queue argument or a queue file the sync behaves as before', async () => {
  let called = 0
  const q = { async upsertQueueFromBrain() { called++; return { upserted: 0, dropped: 0 } } }
  assert.equal((await run(gh(files(JSON.stringify({ version: 1, items: [good()] }))), brainStore(), undefined)).counts.queue_items, 0)
  assert.equal((await run(gh(files(undefined)), brainStore(), q)).ok, true)
  assert.equal(called, 0)
})
