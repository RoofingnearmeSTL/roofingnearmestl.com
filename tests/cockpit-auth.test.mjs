import test from 'node:test'
import assert from 'node:assert/strict'
import { loadTs } from './helpers/load-ts.mjs'
import { checkRole } from '../src/lib/dashboard-auth.ts'

const OWNER = 'owner-password-long-enough'
const STAFF = 'staff-password-long-enough'
const basic = (pw) => 'Basic ' + Buffer.from('u:' + pw).toString('base64')

test('checkRole: owner and staff passwords map to their roles', () => {
  assert.deepEqual(checkRole(basic(OWNER), OWNER, STAFF), { result: 'ok', role: 'owner' })
  assert.deepEqual(checkRole(basic(STAFF), OWNER, STAFF), { result: 'ok', role: 'staff' })
  assert.deepEqual(checkRole(basic('nope-nope-nope-nope'), OWNER, STAFF), { result: 'unauthorized', role: null })
  assert.deepEqual(checkRole(null, OWNER, STAFF), { result: 'unauthorized', role: null })
})

test('checkRole: closed unless the owner password is configured; weak or duplicate staff password is ignored', () => {
  assert.equal(checkRole(basic(STAFF), undefined, STAFF).result, 'not_configured')
  assert.equal(checkRole(basic(STAFF), '', STAFF).result, 'not_configured')
  assert.equal(checkRole(basic('short'), OWNER, 'short').result, 'unauthorized')
  assert.equal(checkRole(basic(STAFF), OWNER, undefined).result, 'unauthorized')
  // same password for both: the owner role always wins
  assert.equal(checkRole(basic(OWNER), OWNER, OWNER).role, 'owner')
})

function loadProxy(env) {
  class Resp {
    constructor(body, init = {}) { this.body = body; this.status = init.status ?? 200; this.headers = new Map(Object.entries(init.headers ?? {})); this.init = init }
    static next(init) { const r = new Resp(null, { status: 200 }); r.forwarded = init?.request?.headers; return r }
    static redirect(url) { const r = new Resp(null, { status: 307 }); r.location = url; return r }
  }
  return loadTs('src/proxy.ts', { mocks: { 'next/server': { NextResponse: Resp } }, env }).proxy
}
const req = (auth, extra = {}, path = '/dashboard/cockpit') => {
  const h = new Headers({ ...(auth ? { authorization: auth } : {}), ...extra })
  return { headers: h, nextUrl: { pathname: path, clone() { return { pathname: path } } } }
}

test('proxy: forwards the verified role and replaces any role header the client sent', () => {
  const proxy = loadProxy({ DASHBOARD_PASSWORD: OWNER, DASHBOARD_STAFF_PASSWORD: STAFF })
  const staff = proxy(req(basic(STAFF), { 'x-dashboard-role': 'owner' }))
  assert.equal(staff.status, 200)
  assert.equal(staff.forwarded.get('x-dashboard-role'), 'staff')
  const owner = proxy(req(basic(OWNER)))
  assert.equal(owner.forwarded.get('x-dashboard-role'), 'owner')
  assert.equal(proxy(req(basic('nope-nope-nope-nope'), { 'x-dashboard-role': 'owner' })).status, 401)
  assert.equal(proxy(req(null)).status, 401)
})

test('proxy: staff visiting /dashboard land on the cockpit, owner does not', () => {
  const proxy = loadProxy({ DASHBOARD_PASSWORD: OWNER, DASHBOARD_STAFF_PASSWORD: STAFF })
  const staff = proxy(req(basic(STAFF), {}, '/dashboard'))
  assert.equal(staff.status, 307)
  assert.equal(staff.location.pathname, '/dashboard/cockpit')
  assert.equal(proxy(req(basic(OWNER), {}, '/dashboard')).status, 200)
})

const { guard, roleOf, OWNER_ONLY_FACTS } = loadTs('src/lib/cockpit/auth.ts')
const env = { DASHBOARD_PASSWORD: OWNER, DASHBOARD_STAFF_PASSWORD: STAFF }
const post = (auth, headers = {}) => new Request('http://localhost/api/dashboard/x', { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json', 'x-cockpit': '1', ...headers }, body: '{}' })

test('guard: no password is 401; roles come from the Authorization header only', async () => {
  const none = guard(new Request('http://localhost/api/dashboard/x'), {}, env)
  assert.equal(none.ok, false)
  assert.equal(none.response.status, 401)
  // a spoofed role header changes nothing
  assert.equal(roleOf(new Request('http://localhost/x', { headers: { authorization: basic(STAFF), 'x-dashboard-role': 'owner' } }), env), 'staff')
})

test('guard: writes need the cockpit header, JSON and a same-origin fetch', () => {
  assert.equal(guard(post(basic(OWNER)), { write: true }, env).ok, true)
  const noHeader = guard(post(basic(OWNER), { 'x-cockpit': '' }), { write: true }, env)
  assert.equal(noHeader.response.status, 403)
  const form = guard(post(basic(OWNER), { 'content-type': 'text/plain' }), { write: true }, env)
  assert.equal(form.response.status, 415)
  const cross = guard(post(basic(OWNER), { 'sec-fetch-site': 'cross-site' }), { write: true }, env)
  assert.equal(cross.response.status, 403)
  assert.equal(guard(post(basic(OWNER), { 'sec-fetch-site': 'same-origin' }), { write: true }, env).ok, true)
})

test('guard: owner-only actions refuse staff', () => {
  const staff = guard(post(basic(STAFF)), { write: true, ownerOnly: true }, env)
  assert.equal(staff.ok, false)
  assert.equal(staff.response.status, 403)
  assert.equal(guard(post(basic(OWNER)), { write: true, ownerOnly: true }, env).ok, true)
  assert.ok(OWNER_ONLY_FACTS.includes('financing_terms') && OWNER_ONLY_FACTS.includes('claim_denied_page_approved'))
})

const { toolsForRole, toolGuard } = loadTs('src/lib/cockpit/chat-tools.ts')
test('chat tools: staff lose queue_decide and money/legal fact answers', () => {
  const all = [{ name: 'queue_list' }, { name: 'queue_decide' }, { name: 'queue_answer_fact' }]
  assert.deepEqual(toolsForRole('staff', all).map((t) => t.name), ['queue_list', 'queue_answer_fact'])
  assert.equal(toolsForRole('owner', all).length, 3)
  assert.match(toolGuard('staff', 'queue_decide', { id: 'CR-001' }), /owner/i)
  assert.match(toolGuard('staff', 'queue_answer_fact', { key: 'financing_terms', value: 'x' }), /owner/i)
  assert.equal(toolGuard('staff', 'queue_answer_fact', { key: 'crew', value: 'x' }), null)
  assert.equal(toolGuard('owner', 'queue_decide', { id: 'CR-001' }), null)
})
