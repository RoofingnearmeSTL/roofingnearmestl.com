// The privacy policy must keep describing what the site shares (src/app/privacy/page.tsx header). This fails when a
// sharing module exists and the page no longer mentions it.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const page = fs.readFileSync(path.join(root, 'src/app/privacy/page.tsx'), 'utf8')
const exists = (p) => fs.existsSync(path.join(root, p))
const text = page.replace(/&apos;/g, "'").replace(/\s+/g, ' ')

test('privacy policy: Meta Conversions API from the server (hashed contact data, IP, browser details)', () => {
  if (!exists('src/lib/meta-capi.ts')) return
  assert.match(text, /\bMeta\b/)
  assert.match(text, /sent from our server/i)
  assert.match(text, /email, phone number, first and last name and ZIP code/i)
  assert.match(text, /scrambled code|hash/i)
  assert.match(text, /IP address/i)
  assert.match(text, /browser/i)
})

test('privacy policy: Google enhanced conversions get the hashed name and ZIP too', () => {
  if (!exists('src/lib/lead-conversion.ts')) return
  assert.match(text, /Google and Meta know that a request was sent/i)
  assert.match(text, /name and ZIP code/i)
})

test('privacy policy: Meta Lead Ads are listed as a source of requests', () => {
  if (!exists('src/app/api/meta/leads/route.ts')) return
  assert.match(text, /Meta Lead Ads/)
})
