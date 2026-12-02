// Publish to website (JB-002): validation rules, metadata stripping, the publish flow and the public read side.
// Fake database and storage only. All data is synthetic.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'
import { fakeSupabase } from './helpers/fake-supabase.mjs'

const cache = new Map()
const pub = loadTs('src/lib/proof-package/publish.ts', { cache })
const run = loadTs('src/lib/proof-package/publish-run.ts', { cache })
const pubr = loadTs('src/lib/proof-package/public.ts', { cache })

const seg = (marker, payload) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255, ...payload]
const ascii = (s) => [...s].map((c) => c.charCodeAt(0))
// A tiny JPEG shaped file: JFIF + EXIF (with a fake GPS string) + XMP + comment + tables + scan.
const jpeg = ({ meta = true } = {}) => new Uint8Array([
  0xff, 0xd8,
  ...seg(0xe0, ascii('JFIF\0\x01\x01\0\0\x01\0\x01\0\0')),
  ...(meta ? seg(0xe1, [...ascii('Exif\0\0'), ...ascii('GPSLatitude 38.5'), 1, 2, 3]) : []),
  ...(meta ? seg(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<x/>')) : []),
  ...(meta ? seg(0xfe, ascii('shot at 12 Main St')) : []),
  ...seg(0xdb, new Array(65).fill(7)),
  ...seg(0xda, [1, 1, 0, 0, 63, 0]),
  10, 20, 0xff, 0x00, 30, 0xff, 0xd9,
])
const text = (b) => String.fromCharCode(...b)
const slug = 'siding-and-gutters-ab12cd'
const photo = (n = 1, over = {}) => ({ path: `${slug}/${n}-0a1b2c3d.jpg`, caption: 'The back of the house', stage: 'After', ...over })
const good = (over = {}) => ({ slug, title: 'Siding and gutters on a two-story home', state: 'METRO', service: 'Siding, gutters & fascia', summary: 'Old beige siding replaced with dark gray siding.', permission_confirmed: true, permission_note: 'text message', photos: [photo()], ...over })
const errs = (over, opts) => { const r = pub.validatePublish(good(over), opts); assert.equal(r.ok, false); return r.errors.join(' | ') }

test('metadata stripping removes EXIF, XMP and comments but keeps the image', () => {
  const src = jpeg()
  assert.equal(pub.hasJpegMetadata(src), true)
  const out = pub.stripJpegMetadata(src)
  assert.ok(out)
  assert.equal(pub.hasJpegMetadata(out), false)
  const t = text(out)
  assert.ok(!t.includes('Exif') && !t.includes('GPSLatitude') && !t.includes('xap') && !t.includes('Main St'))
  assert.ok(t.includes('JFIF'))
  // image data and closing marker are untouched
  assert.deepEqual([...out.slice(-9)], [...src.slice(-9)])
  assert.deepEqual([...pub.stripJpegMetadata(jpeg({ meta: false }))], [...jpeg({ meta: false })])
})

test('metadata stripping refuses things that are not a readable JPEG', () => {
  assert.equal(pub.stripJpegMetadata(new Uint8Array([1, 2, 3, 4, 5])), null)
  assert.equal(pub.stripJpegMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff])), null)
  assert.equal(pub.stripJpegMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), null)
  assert.equal(pub.decodeJpegDataUrl('data:image/png;base64,AAAA'), null)
  assert.deepEqual([...pub.decodeJpegDataUrl('data:image/jpeg;base64,/9j/')], [0xff, 0xd8, 0xff])
})

test('a good submission passes', () => {
  const r = pub.validatePublish(good())
  assert.equal(r.ok, true)
  assert.equal(r.clean.state, 'METRO')
})

test('nothing publishes without the homeowner permission box (strictly true)', () => {
  assert.match(errs({ permission_confirmed: false }), /homeowner said yes/)
  assert.match(errs({ permission_confirmed: 'true' }), /homeowner said yes/)
  assert.match(errs({ permission_confirmed: undefined }), /homeowner said yes/)
})

test('Illinois and Metro can never show roofing; Missouri can', () => {
  assert.match(errs({ state: 'IL', service: 'Roof replacement' }), /Roofing jobs can only|only siding/)
  assert.match(errs({ state: 'METRO', service: 'Roof repair' }), /Roofing jobs can only|only siding/)
  assert.match(errs({ state: 'IL', summary: 'We replaced the roof too.' }), /roofing words are not allowed/)
  assert.equal(pub.validatePublish(good({ state: 'MO', service: 'Roof replacement', summary: 'Hail damage, full tear-off.' })).ok, true)
  assert.deepEqual([...pub.servicesFor('IL')].filter((s) => /roof/i.test(s)), [])
  assert.ok(pub.servicesFor('MO').includes('Roof replacement'))
})

test('no addresses, phones, emails, links or GPS in any text', () => {
  assert.match(errs({ summary: 'Done at 123 Maple Street last week' }), /street address/)
  assert.match(errs({ title: 'Job at 45 N Oak Ave' }), /street address/)
  assert.match(errs({ summary: 'Call 314-555-0123' }), /phone number/)
  assert.match(errs({ summary: 'mail owner@example.com' }), /email/)
  assert.match(errs({ summary: 'see https://example.com/x' }), /web link/)
  assert.match(errs({ summary: 'at 38.62731, -90.19940' }), /GPS/)
  assert.match(errs({ photos: [photo(1, { caption: 'Front door at 7 Elm Court' })] }), /Photo 1 caption has a street address/)
  assert.equal(pub.validatePublish(good({ summary: 'We hung 22 squares of siding and 80 feet of gutter.' })).ok, true)
})

test('towns, prices, offers and competitor names are rejected', () => {
  assert.match(errs({ summary: 'A lovely home in Ballwin' }, { towns: ['Ballwin', 'St. Louis'] }), /names a town \(Ballwin\)/)
  assert.equal(pub.validatePublish(good({ summary: 'A home in St. Louis' }), { towns: ['St. Louis'] }).ok, true)
  assert.match(errs({ summary: 'Only $9,000 for the job' }), /prices are not shown/)
  assert.match(errs({ summary: 'Senior discount applied' }), /offers and discounts/)
  assert.match(errs({ summary: 'Better than John Beal' }), /other companies/)
})

test('photo rules: count, stage, path inside this project', () => {
  assert.match(errs({ photos: [] }), /at least one photo/)
  assert.match(errs({ photos: [photo(1, { stage: 'Later' })] }), /Before, During or After/)
  assert.match(errs({ photos: [photo(1, { path: 'other-slug-111111/1-0a1b2c3d.jpg' })] }), /not uploaded correctly/)
  assert.match(errs({ photos: [photo(1, { path: `${slug}/../x.jpg` })] }), /not uploaded correctly/)
  assert.match(errs({ photos: Array.from({ length: 25 }, (_, i) => photo(i + 1)) }), /at most 24/)
  assert.match(errs({}, { reservedSlugs: [slug] }), /page name is not valid/)
})

test('slugs come from the title, never an address or file name', () => {
  const s = pub.makeSlug('Siding & Gutters: two-story home!', 'MO', () => 'ab12cdzz')
  assert.equal(s, 'siding-and-gutters-two-story-home-ab12cd')
  assert.match(pub.makeSlug('', 'IL', () => '000001'), /^illinois-project-000001$/)
  assert.ok(pub.SLUG_RE.test(pub.makeSlug('x'.repeat(200), 'MO', () => 'abcdef')))
  assert.match(pub.photoPath(slug, 3, 'deadbeef99'), /^siding-and-gutters-ab12cd\/3-deadbeef\.jpg$/)
  assert.ok(pub.PHOTO_PATH_RE.test(pub.photoPath(slug, 3, 'deadbeef')))
})

function withStorage(c) {
  const files = new Map()
  const base = c.storage.from.bind(c.storage)
  c.storage.from = (bucket) => ({
    ...base(bucket),
    async upload(path, body, opts) { files.set(path, body); c.storageCalls.push({ op: 'upload', bucket, path, bytes: body.byteLength, opts }); return { data: { path }, error: null } },
    async list(prefix) { return { data: [...files.keys()].filter((k) => k.startsWith(`${prefix}/`)).map((k) => ({ name: k.slice(prefix.length + 1) })), error: null } },
    async download(path) { return files.has(path) ? { data: new Blob([files.get(path)]), error: null } : { data: null, error: { message: 'x' } } },
  })
  return files
}

test('storeProjectPhoto strips metadata before it stores, and refuses bad input', async () => {
  const c = fakeSupabase()
  const files = withStorage(c)
  const r = await run.storeProjectPhoto(c, slug, 1, jpeg(), 'a1b2c3d4')
  assert.equal(r.ok, true)
  assert.equal(r.path, `${slug}/1-a1b2c3d4.jpg`)
  const stored = files.get(r.path)
  assert.equal(pub.hasJpegMetadata(stored), false)
  assert.ok(!text(stored).includes('GPSLatitude'))
  assert.equal(c.storageCalls[0].bucket, 'site-projects')
  assert.equal((await run.storeProjectPhoto(c, slug, 1, new Uint8Array([1, 2, 3, 4]), 'a1b2c3d4')).reason, 'not_jpeg')
  assert.equal((await run.storeProjectPhoto(c, 'Bad Slug', 1, jpeg(), 'a1b2c3d4')).reason, 'bad_slug')
  assert.equal((await run.storeProjectPhoto(c, slug, 1, new Uint8Array(5_000_000), 'a1b2c3d4')).reason, 'too_large')
  assert.equal((await run.storeProjectPhoto(c, slug, 1, jpeg(), 'a1b2c3d4', [slug])).reason, 'bad_slug')
})

test('publishFromUpload saves, records permission, publishes; the public read side shows it', async () => {
  const c = fakeSupabase()
  withStorage(c)
  const up = await run.storeProjectPhoto(c, slug, 1, jpeg(), '0a1b2c3d')
  assert.equal(up.ok, true)
  const out = await run.publishFromUpload(c, good({ photos: [photo(1)] }))
  assert.deepEqual(out, { ok: true, slug, url: `/projects/${slug}` })
  const row = c.table('site_projects')[0]
  assert.equal(row.published, true)
  assert.equal(row.permission_confirmed, true)
  assert.equal(row.state, 'METRO')
  const list = await pubr.loadPublishedProjects(c)
  assert.equal(list.length, 1)
  assert.equal(list[0].cover.src, `/projects/${slug}/photo/0`)
  assert.equal(list[0].stateLabel, 'St. Louis Metro')
  assert.ok(!('permission_note' in list[0]))
  assert.equal((await pubr.loadPublishedProject(c, slug)).title, good().title)
  assert.equal(await pubr.loadPublishedProject(c, 'nope'), null)
  assert.equal(await pubr.loadPublishedProject(null, slug), null)
})

test('publishFromUpload does nothing when a photo never uploaded, permission is missing, or the page is already live', async () => {
  const c = fakeSupabase()
  withStorage(c)
  const missing = await run.publishFromUpload(c, good())
  assert.equal(missing.ok, false)
  assert.match(missing.errors[0], /did not finish uploading/)
  assert.equal(c.table('site_projects').length, 0)
  await run.storeProjectPhoto(c, slug, 1, jpeg(), '0a1b2c3d')
  const noPerm = await run.publishFromUpload(c, good({ permission_confirmed: false }))
  assert.equal(noPerm.ok, false)
  assert.equal(c.table('site_projects').length, 0)
  assert.equal((await run.publishFromUpload(c, good())).ok, true)
  const again = await run.publishFromUpload(c, good())
  assert.equal(again.ok, false)
  assert.match(again.errors[0], /already published/)
})

test('taking a job down unpublishes it and it disappears from the public list', async () => {
  const c = fakeSupabase()
  withStorage(c)
  await run.storeProjectPhoto(c, slug, 1, jpeg(), '0a1b2c3d')
  await run.publishFromUpload(c, good())
  assert.equal(await run.takeDown(c, slug), true)
  assert.equal((await pubr.loadPublishedProjects(c)).length, 0)
  assert.equal(await run.takeDown(c, 'missing-slug'), false)
})

test('filters follow the service', () => {
  assert.deepEqual(pubr.filtersForService('Roof replacement'), ['Roofing'])
  assert.deepEqual(pubr.filtersForService('Siding, gutters & fascia'), ['Siding', 'Gutters', 'Soffit & Fascia'])
})
