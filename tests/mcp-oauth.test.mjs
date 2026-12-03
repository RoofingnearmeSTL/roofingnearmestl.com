import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { loadTs } from './helpers/load-ts.mjs'

// OAuth 2.1 for the MCP endpoint. Everything is synthetic: fake secrets, no network, no database.
const ENV = { OAUTH_SIGNING_SECRET: 'test-signing-secret-0123456789', DASHBOARD_PASSWORD: 'owner-pass-test', MCP_AUTH_TOKEN: 'static-token' }
const ISS = 'https://www.roofingnearmestl.com'
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'
const oauth = loadTs('src/lib/mcp/oauth.ts')

const verifier = 'a'.repeat(50)
const challenge = createHash('sha256').update(verifier).digest('base64url')

function register(extra = {}, env = ENV) {
  const r = oauth.registerClient({ redirect_uris: [REDIRECT], client_name: 'Claude', ...extra }, env)
  assert.ok(r.ok, JSON.stringify(r))
  return r.response
}
const getter = (o) => (k) => o[k] ?? null
function authorize(client, over = {}) {
  return oauth.parseAuthorizeRequest(getter({
    client_id: client.client_id, redirect_uri: REDIRECT, response_type: 'code', code_challenge: challenge,
    code_challenge_method: 'S256', state: 'st', resource: ISS + '/api/mcp', ...over,
  }), ENV)
}
function fullFlow() {
  const client = register()
  const a = authorize(client)
  assert.ok(a.ok)
  const code = oauth.issueCode(a.params, ENV)
  const t = oauth.handleTokenRequest(getter({ grant_type: 'authorization_code', client_id: client.client_id, code, redirect_uri: REDIRECT, code_verifier: verifier }), null, ENV)
  assert.ok(t.ok, JSON.stringify(t))
  return { client, a, code, tokens: t.body }
}

test('metadata documents point at this server and require PKCE S256', () => {
  const prm = oauth.protectedResourceMetadata(ENV)
  assert.equal(prm.resource, ISS + '/api/mcp')
  assert.deepEqual(prm.authorization_servers, [ISS])
  const as = oauth.authorizationServerMetadata(ENV)
  assert.equal(as.issuer, ISS)
  assert.deepEqual(as.code_challenge_methods_supported, ['S256'])
  assert.equal(as.authorization_response_iss_parameter_supported, true)
  assert.ok(as.registration_endpoint.endsWith('/api/oauth/register'))
})

test('issuer comes from OAUTH_ISSUER_URL (validated), never from a request header', () => {
  assert.equal(oauth.issuerFrom({ OAUTH_ISSUER_URL: 'http://localhost:3000/' }), 'http://localhost:3000')
  assert.equal(oauth.issuerFrom({ OAUTH_ISSUER_URL: 'javascript:alert(1)' }), ISS)
})

test('registration validates redirect URIs', () => {
  for (const bad of [[], ['ftp://x.com/cb'], ['https://x.com/cb#f'], ['http://evil.com/cb'], ['myapp://cb'], ['https://u:p@x.com/cb'], 'x']) {
    const r = oauth.registerClient({ redirect_uris: bad }, ENV)
    assert.equal(r.ok, false)
  }
  assert.ok(oauth.registerClient({ redirect_uris: ['http://localhost:7777/oauth/callback'] }, ENV).ok)
  assert.ok(oauth.registerClient({ redirect_uris: ['http://127.0.0.1:7777/cb'] }, ENV).ok)
})

test('registration is closed when OAUTH_SIGNING_SECRET is unset or short', () => {
  assert.equal(oauth.registerClient({ redirect_uris: [REDIRECT] }, {}).ok, false)
  assert.equal(oauth.registerClient({ redirect_uris: [REDIRECT] }, { OAUTH_SIGNING_SECRET: 'short' }).ok, false)
})

test('client name is stripped of markup', () => {
  const c = register({ client_name: '<script>alert(1)</script>"Evil"' })
  assert.ok(!/[<>"]/.test(c.client_name))
})

test('authorize: unknown client or unregistered redirect_uri is fatal (no redirect)', () => {
  const c = register()
  assert.deepEqual(oauth.parseAuthorizeRequest(getter({ client_id: 'v1.x.y', redirect_uri: REDIRECT }), ENV).fatal, true)
  const r = authorize(c, { redirect_uri: 'https://evil.example.com/cb' })
  assert.equal(r.ok, false)
  assert.equal(r.fatal, true)
})

test('authorize: PKCE is mandatory and only S256', () => {
  const c = register()
  for (const over of [{ code_challenge: undefined }, { code_challenge_method: 'plain' }, { code_challenge: 'short' }]) {
    const r = authorize(c, over)
    assert.equal(r.ok, false)
    assert.equal(r.fatal, false)
    assert.equal(r.error, 'invalid_request')
  }
})

test('authorize: wrong resource is rejected with invalid_target; missing resource defaults to the MCP URL', () => {
  const c = register()
  assert.equal(authorize(c, { resource: 'https://other.example.com/mcp' }).error, 'invalid_target')
  const r = authorize(c, { resource: undefined })
  assert.ok(r.ok)
  assert.equal(r.params.resource, ISS + '/api/mcp')
})

test('full flow: code + PKCE gives an access token the MCP resource accepts', () => {
  const { tokens } = fullFlow()
  assert.equal(tokens.token_type, 'Bearer')
  assert.ok(oauth.oauthAccessTokenOk(tokens.access_token, ENV))
  assert.ok(tokens.refresh_token)
})

test('token: wrong verifier, wrong redirect_uri, expired code and other client all fail', () => {
  const client = register()
  const other = register()
  const a = authorize(client)
  const now = 1_800_000_000
  const code = oauth.issueCode(a.params, ENV, now)
  const base = { grant_type: 'authorization_code', client_id: client.client_id, code, redirect_uri: REDIRECT, code_verifier: verifier }
  assert.equal(oauth.handleTokenRequest(getter({ ...base, code_verifier: 'b'.repeat(50) }), null, ENV, now + 5).ok, false)
  assert.equal(oauth.handleTokenRequest(getter({ ...base, redirect_uri: 'https://claude.ai/other' }), null, ENV, now + 5).ok, false)
  assert.equal(oauth.handleTokenRequest(getter({ ...base, client_id: other.client_id }), null, ENV, now + 5).ok, false)
  assert.equal(oauth.handleTokenRequest(getter(base), null, ENV, now + 61).ok, false)
  assert.equal(oauth.handleTokenRequest(getter(base), null, ENV, now + 5).ok, true)
})

test('token: forged or tampered codes fail', () => {
  const { client, code } = fullFlow()
  const [v, body, sig] = code.split('.')
  const forged = [v, Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), exp: 9999999999 })).toString('base64url'), sig].join('.')
  const r = oauth.handleTokenRequest(getter({ grant_type: 'authorization_code', client_id: client.client_id, code: forged, redirect_uri: REDIRECT, code_verifier: verifier }), null, ENV)
  assert.equal(r.ok, false)
  const wrongKey = oauth.handleTokenRequest(getter({ grant_type: 'authorization_code', client_id: client.client_id, code, redirect_uri: REDIRECT, code_verifier: verifier }), null, { ...ENV, OAUTH_SIGNING_SECRET: 'another-secret-0123456789' })
  assert.equal(wrongKey.ok, false)
})

test('token types are not interchangeable (refresh token and code are not access tokens)', () => {
  const { tokens, code } = fullFlow()
  assert.equal(oauth.oauthAccessTokenOk(tokens.refresh_token, ENV), false)
  assert.equal(oauth.oauthAccessTokenOk(code, ENV), false)
})

test('access tokens expire after an hour and are audience-bound', () => {
  const { tokens } = fullFlow()
  const now = Math.floor(Date.now() / 1000)
  assert.equal(oauth.oauthAccessTokenOk(tokens.access_token, ENV, now + 3601), false)
  assert.equal(oauth.oauthAccessTokenOk(tokens.access_token, { ...ENV, OAUTH_ISSUER_URL: 'https://other.example.com' }), false)
  const wrongAud = oauth.signToken('at', { aud: 'https://other.example.com/api/mcp', scp: 'mcp', exp: now + 100 }, ENV.OAUTH_SIGNING_SECRET)
  assert.equal(oauth.oauthAccessTokenOk(wrongAud, ENV), false)
})

test('refresh token issues a new access token; wrong client is refused', () => {
  const { client, tokens } = fullFlow()
  const r = oauth.handleTokenRequest(getter({ grant_type: 'refresh_token', client_id: client.client_id, refresh_token: tokens.refresh_token }), null, ENV)
  assert.ok(r.ok)
  assert.ok(oauth.oauthAccessTokenOk(r.body.access_token, ENV))
  const other = register()
  assert.equal(oauth.handleTokenRequest(getter({ grant_type: 'refresh_token', client_id: other.client_id, refresh_token: tokens.refresh_token }), null, ENV).ok, false)
  assert.equal(oauth.handleTokenRequest(getter({ grant_type: 'refresh_token', client_id: client.client_id, refresh_token: tokens.access_token }), null, ENV).ok, false)
})

test('confidential client: secret required (body or Basic), wrong secret refused', () => {
  const c = register({ token_endpoint_auth_method: 'client_secret_post' })
  assert.ok(c.client_secret)
  const a = authorize(c)
  const code = oauth.issueCode(a.params, ENV)
  const base = { grant_type: 'authorization_code', client_id: c.client_id, code, redirect_uri: REDIRECT, code_verifier: verifier }
  assert.equal(oauth.handleTokenRequest(getter(base), null, ENV).ok, false)
  assert.equal(oauth.handleTokenRequest(getter({ ...base, client_secret: 'nope' }), null, ENV).ok, false)
  assert.ok(oauth.handleTokenRequest(getter({ ...base, client_secret: c.client_secret }), null, ENV).ok)
  const basic = 'Basic ' + Buffer.from(encodeURIComponent(c.client_id) + ':' + encodeURIComponent(c.client_secret)).toString('base64')
  assert.ok(oauth.handleTokenRequest(getter({ ...base, client_id: undefined }), basic, ENV).ok)
})

test('unsupported grant type is rejected', () => {
  const c = register()
  const r = oauth.handleTokenRequest(getter({ grant_type: 'client_credentials', client_id: c.client_id }), null, ENV)
  assert.equal(r.ok, false)
  assert.equal(r.error, 'unsupported_grant_type')
})

test('redirectWith adds code, state and iss', () => {
  const u = new URL(oauth.redirectWith(REDIRECT, { code: 'c', state: 's' }, ENV))
  assert.equal(u.searchParams.get('code'), 'c')
  assert.equal(u.searchParams.get('state'), 's')
  assert.equal(u.searchParams.get('iss'), ISS)
})

test('consent page escapes client-controlled text and carries no secret', () => {
  const c = oauth.loadClient(register({ client_name: 'A"B' }).client_id, ENV)
  const html = oauth.consentPage({ clientId: c.id, redirectUri: REDIRECT, state: '"><x>', codeChallenge: challenge, scope: 'mcp', resource: ISS + '/api/mcp' }, c)
  assert.ok(!html.includes('"><x>'))
  assert.ok(html.includes('claude.ai'))
  assert.ok(!html.includes(ENV.DASHBOARD_PASSWORD))
  assert.ok(!html.includes(ENV.OAUTH_SIGNING_SECRET))
})

test('password throttle locks an IP after 8 failures', () => {
  for (let i = 0; i < 8; i++) oauth.recordFailure('9.9.9.9', 1000)
  assert.equal(oauth.throttled('9.9.9.9', 2000), true)
  assert.equal(oauth.throttled('9.9.9.9', 1000 + 16 * 60 * 1000), false)
})

test('challenge header names the metadata URL; invalid_token only when a token was sent', () => {
  assert.match(oauth.challengeHeader(ENV, false), /^Bearer resource_metadata="https:\/\/www\.roofingnearmestl\.com\/\.well-known\/oauth-protected-resource\/api\/mcp"/)
  assert.ok(!oauth.challengeHeader(ENV, false).includes('invalid_token'))
  assert.ok(oauth.challengeHeader(ENV, true).includes('error="invalid_token"'))
})

// ---- route handlers (real Response objects, mocked next/server) ----
const nextMock = { 'next/server': { NextResponse: { json: (data, o) => ({ data, status: o?.status ?? 200, headers: o?.headers }) } } }

test('MCP route: static token still works, OAuth token works, junk gets 401 + resource_metadata', async () => {
  const { tokens } = fullFlow()
  const mod = loadTs('src/app/api/mcp/route.ts', {
    mocks: { ...nextMock, '@/lib/data-store/server-client': { serverSupabase: () => null } },
    env: ENV,
  })
  const mk = (auth) => ({ headers: { get: (k) => (k === 'authorization' ? auth : null) }, json: async () => ({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) })
  assert.equal((await mod.POST(mk('Bearer static-token'))).status, 200)
  assert.equal((await mod.POST(mk('Bearer ' + tokens.access_token))).status, 200)
  const none = await mod.POST(mk(null))
  assert.equal(none.status, 401)
  assert.match(none.headers['WWW-Authenticate'], /resource_metadata=/)
  assert.ok(!none.headers['WWW-Authenticate'].includes('invalid_token'))
  const bad = await mod.POST(mk('Bearer junk'))
  assert.equal(bad.status, 401)
  assert.ok(bad.headers['WWW-Authenticate'].includes('invalid_token'))
  const refresh = await mod.POST(mk('Bearer ' + tokens.refresh_token))
  assert.equal(refresh.status, 401)
})

test('MCP route: OAuth tokens are refused when OAUTH_SIGNING_SECRET is unset', async () => {
  const { tokens } = fullFlow()
  const mod = loadTs('src/app/api/mcp/route.ts', {
    mocks: { ...nextMock, '@/lib/data-store/server-client': { serverSupabase: () => null } },
    env: { MCP_AUTH_TOKEN: 'static-token' },
  })
  const r = await mod.POST({ headers: { get: (k) => (k === 'authorization' ? 'Bearer ' + tokens.access_token : null) }, json: async () => ({}) })
  assert.equal(r.status, 401)
})

test('register + token routes speak JSON with no-store and CORS; authorize route runs the consent flow', async () => {
  const reg = loadTs('src/app/api/oauth/register/route.ts', { env: ENV })
  const res = await reg.POST(new Request('https://x/api/oauth/register', { method: 'POST', body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: 'Claude' }) }))
  assert.equal(res.status, 201)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('access-control-allow-origin'), '*')
  const client = await res.json()
  const bad = await reg.POST(new Request('https://x/api/oauth/register', { method: 'POST', body: '{nope' }))
  assert.equal(bad.status, 400)

  const authz = loadTs('src/app/api/oauth/authorize/route.ts', { env: ENV })
  const qs = new URLSearchParams({ client_id: client.client_id, redirect_uri: REDIRECT, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'abc', resource: ISS + '/api/mcp' })
  const page = await authz.GET(new Request('https://x/api/oauth/authorize?' + qs))
  assert.equal(page.status, 200)
  assert.equal(page.headers.get('x-frame-options'), 'DENY')
  assert.ok((await page.text()).includes('type="password"'))

  const wrong = await authz.POST(new Request('https://x/a', { method: 'POST', body: new URLSearchParams({ ...Object.fromEntries(qs), password: 'wrong', decision: 'approve' }).toString() }))
  assert.equal(wrong.status, 401)
  const ok = await authz.POST(new Request('https://x/a', { method: 'POST', body: new URLSearchParams({ ...Object.fromEntries(qs), password: ENV.DASHBOARD_PASSWORD, decision: 'approve' }).toString() }))
  assert.equal(ok.status, 200)
  const text = await ok.text()
  const m = /href="([^"]+)"/.exec(text)
  const url = new URL(m[1].replace(/&amp;/g, '&'))
  assert.equal(url.origin + url.pathname, REDIRECT)
  assert.equal(url.searchParams.get('state'), 'abc')
  assert.equal(url.searchParams.get('iss'), ISS)

  const tok = loadTs('src/app/api/oauth/token/route.ts', { env: ENV })
  const tr = await tok.POST(new Request('https://x/t', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', client_id: client.client_id, code: url.searchParams.get('code'), redirect_uri: REDIRECT, code_verifier: verifier }).toString() }))
  assert.equal(tr.status, 200)
  assert.ok((await tr.json()).access_token)
})

test('authorize route: deny returns access_denied; closed when DASHBOARD_PASSWORD is unset', async () => {
  const reg = loadTs('src/app/api/oauth/register/route.ts', { env: ENV })
  const client = await (await reg.POST(new Request('https://x/r', { method: 'POST', body: JSON.stringify({ redirect_uris: [REDIRECT] }) }))).json()
  const body = { client_id: client.client_id, redirect_uri: REDIRECT, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 's' }
  const authz = loadTs('src/app/api/oauth/authorize/route.ts', { env: ENV })
  const d = await authz.POST(new Request('https://x/a', { method: 'POST', body: new URLSearchParams({ ...body, decision: 'deny' }).toString() }))
  assert.ok((await d.text()).includes('access_denied'))
  const closed = loadTs('src/app/api/oauth/authorize/route.ts', { env: { OAUTH_SIGNING_SECRET: ENV.OAUTH_SIGNING_SECRET } })
  assert.equal((await closed.GET(new Request('https://x/a?' + new URLSearchParams(body)))).status, 503)
})

test('authorize route is no open redirect: bad requests show an error page; only a Deny from our own page redirects', async () => {
  const reg = loadTs('src/app/api/oauth/register/route.ts', { env: ENV })
  const evil = 'https://attacker.example/'
  const client = await (await reg.POST(new Request('https://x/r', { method: 'POST', body: JSON.stringify({ redirect_uris: [evil] }) }))).json()
  const authz = loadTs('src/app/api/oauth/authorize/route.ts', { env: ENV })
  // a registered client + its own redirect_uri + a bad response_type: previously a 302 to the attacker's site
  const bad = await authz.GET(new Request('https://x/api/oauth/authorize?' + new URLSearchParams({ client_id: client.client_id, redirect_uri: evil, response_type: 'x' })))
  assert.equal(bad.status, 400)
  assert.equal(bad.headers.get('location'), null)
  const badText = await bad.text()
  assert.ok(!badText.includes('http-equiv="refresh"'))
  assert.ok(!badText.includes('attacker.example'))
  const badPost = await authz.POST(new Request('https://x/a', { method: 'POST', body: new URLSearchParams({ client_id: client.client_id, redirect_uri: evil, response_type: 'x' }).toString() }))
  assert.equal(badPost.status, 400)
  assert.ok(!(await badPost.text()).includes('http-equiv="refresh"'))
  // a Deny posted from another website: a page that names the destination and needs a click
  const body = { client_id: client.client_id, redirect_uri: evil, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 's', decision: 'deny' }
  const cross = await authz.POST(new Request('https://x/a', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site', origin: 'https://attacker.example' }, body: new URLSearchParams(body).toString() }))
  const crossText = await cross.text()
  assert.ok(!crossText.includes('http-equiv="refresh"'))
  assert.match(crossText, /attacker\.example/)
  assert.match(crossText, /access_denied/)
  // the owner pressing Deny on our consent page (same-origin form post) goes straight back
  const own = await authz.POST(new Request('https://x/a', { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' }, body: new URLSearchParams(body).toString() }))
  assert.match(await own.text(), /http-equiv="refresh"[^>]*access_denied/)
})

test('well-known routes serve JSON metadata with CORS', async () => {
  for (const [p, key] of [['oauth-protected-resource', 'resource'], ['oauth-authorization-server', 'issuer'], ['openid-configuration', 'issuer']]) {
    const m = loadTs(`src/app/.well-known/${p}/[[...path]]/route.ts`, { env: ENV })
    const r = m.GET()
    assert.equal(r.headers.get('access-control-allow-origin'), '*')
    assert.ok((await r.json())[key])
  }
})
