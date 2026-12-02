import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// OAuth 2.1 authorization server + protected-resource helpers for the MCP endpoint (/api/mcp). Pure logic only: the
// route handlers under src/app/.well-known and src/app/api/oauth are thin wrappers around this module.
//
// Follows the MCP authorization spec (modelcontextprotocol.io/specification/draft/basic/authorization):
//   - RFC 9728 protected-resource metadata + RFC 8414 authorization-server metadata
//   - RFC 7591 dynamic client registration (public clients; confidential clients get a derived secret)
//   - authorization code + PKCE (S256 only), RFC 8707 `resource` binding, RFC 9207 `iss` on redirects
//   - 401 + `WWW-Authenticate: Bearer resource_metadata=...` on the MCP endpoint
//
// Everything is STATELESS: client ids, authorization codes, access tokens and refresh tokens are HMAC-SHA256 signed
// values (`v1.<payload>.<mac>`), keyed by OAUTH_SIGNING_SECRET with a separate derived key per token type so one type
// can never be replayed as another. There is no database. Consequences, by design:
//   - Authorization codes expire after 60 seconds but cannot be marked single-use (no server state to burn them in).
//   - Tokens cannot be revoked one by one; rotating OAUTH_SIGNING_SECRET revokes every client, token and code at once.
// The owner consents by typing DASHBOARD_PASSWORD on our own consent page. Nothing here ever logs a secret.

export const DEFAULT_ISSUER = 'https://www.roofingnearmestl.com'
export const MCP_PATH = '/api/mcp'
export const SUPPORTED_SCOPE = 'mcp'
export const CODE_TTL_S = 60
export const ACCESS_TTL_S = 60 * 60
export const REFRESH_TTL_S = 60 * 60 * 24 * 30

export type TokenType = 'cid' | 'code' | 'at' | 'rt'
export type Env = Record<string, string | undefined>

// ---------- base64url + signing ----------

const b64u = (buf: Buffer | string): string => Buffer.from(buf).toString('base64url')

function keyFor(secret: string, type: TokenType): Buffer {
  return createHmac('sha256', secret).update('rnm-mcp-oauth-v1:' + type).digest()
}

function mac(secret: string, type: TokenType, body: string): Buffer {
  return createHmac('sha256', keyFor(secret, type)).update(body).digest()
}

export function signToken(type: TokenType, payload: Record<string, unknown>, secret: string): string {
  const body = b64u(JSON.stringify({ ...payload, t: type }))
  return `v1.${body}.${b64u(mac(secret, type, body))}`
}

// Returns the payload when the signature is valid, the type matches and (if present) `exp` has not passed.
export function verifyToken(
  type: TokenType,
  token: unknown,
  secret: string | undefined,
  nowS: number = Math.floor(Date.now() / 1000),
): Record<string, unknown> | null {
  if (!secret || typeof token !== 'string' || token.length > 4096) return null
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== 'v1') return null
  const given = Buffer.from(parts[2], 'base64url')
  const want = mac(secret, type, parts[1])
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null
  let payload: unknown
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!payload || typeof payload !== 'object') return null
  const p = payload as Record<string, unknown>
  if (p.t !== type) return null
  if (typeof p.exp === 'number' && p.exp <= nowS) return null
  return p
}

// Constant-time string compare that hides length (SHA-256 digests first).
export function safeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || b.length === 0) return false
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())
}

// ---------- issuer / resource ----------

// Canonical origin of this deployment. Not derived from the request Host header, so a spoofed Host can never poison the
// metadata or the token audience. Override with OAUTH_ISSUER_URL for local testing or a preview domain.
export function issuerFrom(env: Env): string {
  const raw = (env.OAUTH_ISSUER_URL ?? '').trim().replace(/\/+$/, '')
  if (raw && /^https?:\/\/[^\s/]+$/i.test(raw)) return raw
  return DEFAULT_ISSUER
}

export const resourceFrom = (env: Env): string => issuerFrom(env) + MCP_PATH
export const protectedResourceMetadataUrl = (env: Env): string => `${issuerFrom(env)}/.well-known/oauth-protected-resource${MCP_PATH}`

export function oauthConfigured(env: Env): boolean {
  return !!env.OAUTH_SIGNING_SECRET && env.OAUTH_SIGNING_SECRET.length >= 16
}

export function protectedResourceMetadata(env: Env): Record<string, unknown> {
  return {
    resource: resourceFrom(env),
    authorization_servers: [issuerFrom(env)],
    scopes_supported: [SUPPORTED_SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'RoofingnearmeSTL business brain',
  }
}

export function authorizationServerMetadata(env: Env): Record<string, unknown> {
  const iss = issuerFrom(env)
  return {
    issuer: iss,
    authorization_endpoint: `${iss}/api/oauth/authorize`,
    token_endpoint: `${iss}/api/oauth/token`,
    registration_endpoint: `${iss}/api/oauth/register`,
    scopes_supported: [SUPPORTED_SCOPE],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    code_challenge_methods_supported: ['S256'],
    authorization_response_iss_parameter_supported: true,
  }
}

// ---------- redirect URI + client registration ----------

// https anywhere, or http on a loopback host (CLI clients such as Gemini CLI listen on http://localhost:<port>). No
// fragments, no credentials in the URL, no custom schemes (they invite open-redirect style abuse).
export function validRedirectUri(uri: unknown): uri is string {
  if (typeof uri !== 'string' || uri.length === 0 || uri.length > 300) return false
  let u: URL
  try {
    u = new URL(uri)
  } catch {
    return false
  }
  if (u.hash || u.username || u.password) return false
  if (uri.includes('#')) return false
  if (u.protocol === 'https:') return true
  if (u.protocol === 'http:') return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]'
  return false
}

export type ClientInfo = { redirectUris: string[]; name: string; authMethod: 'none' | 'client_secret_post' | 'client_secret_basic'; id: string }

const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'] as const

function cleanName(v: unknown): string {
  const s = typeof v === 'string' ? v : ''
  // Strip control chars and markup-ish characters: the name is shown on the consent page.
  return s.replace(/[\u0000-\u001f\u007f<>"'`&]/g, '').trim().slice(0, 80) || 'Unnamed app'
}

export type RegistrationResult =
  | { ok: true; response: Record<string, unknown> }
  | { ok: false; error: string; description: string }

export function registerClient(body: unknown, env: Env, nowS: number = Math.floor(Date.now() / 1000)): RegistrationResult {
  const secret = env.OAUTH_SIGNING_SECRET
  if (!oauthConfigured(env) || !secret) return { ok: false, error: 'server_error', description: 'OAuth is not configured on this server' }
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null
  if (!b) return { ok: false, error: 'invalid_client_metadata', description: 'JSON object body required' }
  const uris = b.redirect_uris
  if (!Array.isArray(uris) || uris.length < 1 || uris.length > 5 || !uris.every(validRedirectUri)) {
    return { ok: false, error: 'invalid_redirect_uri', description: 'redirect_uris must be 1-5 https (or http loopback) URLs without fragments' }
  }
  const method = b.token_endpoint_auth_method === undefined ? 'none' : b.token_endpoint_auth_method
  if (typeof method !== 'string' || !(AUTH_METHODS as readonly string[]).includes(method)) {
    return { ok: false, error: 'invalid_client_metadata', description: 'unsupported token_endpoint_auth_method' }
  }
  if (Array.isArray(b.grant_types) && !b.grant_types.every((g) => g === 'authorization_code' || g === 'refresh_token')) {
    return { ok: false, error: 'invalid_client_metadata', description: 'only authorization_code and refresh_token grants are supported' }
  }
  if (Array.isArray(b.response_types) && !b.response_types.every((r) => r === 'code')) {
    return { ok: false, error: 'invalid_client_metadata', description: 'only the code response type is supported' }
  }
  const name = cleanName(b.client_name)
  const clientId = signToken('cid', { ru: uris, cn: name, am: method, iat: nowS, n: b64u(randomBytes(6)) }, secret)
  const response: Record<string, unknown> = {
    client_id: clientId,
    client_id_issued_at: nowS,
    client_name: name,
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: method,
    scope: SUPPORTED_SCOPE,
  }
  if (method !== 'none') {
    response.client_secret = clientSecretFor(clientId, secret)
    response.client_secret_expires_at = 0
  }
  return { ok: true, response }
}

function clientSecretFor(clientId: string, secret: string): string {
  return b64u(createHmac('sha256', keyFor(secret, 'cid')).update('client-secret:' + clientId).digest())
}

export function loadClient(clientId: unknown, env: Env): ClientInfo | null {
  const p = verifyToken('cid', clientId, env.OAUTH_SIGNING_SECRET)
  if (!p || typeof clientId !== 'string') return null
  const ru = p.ru
  if (!Array.isArray(ru) || !ru.every((u) => typeof u === 'string')) return null
  const am = (AUTH_METHODS as readonly string[]).includes(p.am as string) ? (p.am as ClientInfo['authMethod']) : 'none'
  return { redirectUris: ru as string[], name: typeof p.cn === 'string' ? p.cn : 'Unnamed app', authMethod: am, id: clientId }
}

// ---------- authorization request ----------

export type AuthzParams = {
  clientId: string
  redirectUri: string
  state: string
  codeChallenge: string
  scope: string
  resource: string
}

export type AuthzParse =
  // `fatal`: client or redirect_uri is unusable, so we must NOT redirect: show an error page.
  | { ok: false; fatal: true; message: string }
  // Non-fatal: redirect back to the (verified) redirect_uri with this error.
  | { ok: false; fatal: false; redirectUri: string; state: string; error: string; description: string }
  | { ok: true; params: AuthzParams; client: ClientInfo }

const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/

export function parseAuthorizeRequest(get: (k: string) => string | null | undefined, env: Env): AuthzParse {
  const client = loadClient(get('client_id'), env)
  if (!client) return { ok: false, fatal: true, message: 'Unknown or invalid client_id. Remove and re-add the connector in your AI app.' }
  const redirectUri = get('redirect_uri') ?? ''
  if (!client.redirectUris.includes(redirectUri)) return { ok: false, fatal: true, message: 'redirect_uri does not match the registered client.' }
  const state = (get('state') ?? '').slice(0, 512)
  const fail = (error: string, description: string): AuthzParse => ({ ok: false, fatal: false, redirectUri, state, error, description })

  if (get('response_type') !== 'code') return fail('unsupported_response_type', 'response_type must be code')
  const challenge = get('code_challenge') ?? ''
  if (!PKCE_CHALLENGE.test(challenge)) return fail('invalid_request', 'code_challenge (S256) is required')
  if (get('code_challenge_method') !== 'S256') return fail('invalid_request', 'code_challenge_method must be S256')
  const resource = get('resource')
  const mcp = resourceFrom(env)
  if (resource && resource !== mcp && resource !== issuerFrom(env)) return fail('invalid_target', 'resource must be ' + mcp)

  return {
    ok: true,
    client,
    params: { clientId: client.id, redirectUri, state, codeChallenge: challenge, scope: SUPPORTED_SCOPE, resource: mcp },
  }
}

export function issueCode(p: AuthzParams, env: Env, nowS: number = Math.floor(Date.now() / 1000)): string {
  return signToken(
    'code',
    { cid: p.clientId, ru: p.redirectUri, cc: p.codeChallenge, res: p.resource, scp: p.scope, exp: nowS + CODE_TTL_S, n: b64u(randomBytes(9)) },
    env.OAUTH_SIGNING_SECRET ?? '',
  )
}

// Build the redirect back to the client: code (or error), state and the RFC 9207 `iss` parameter.
export function redirectWith(redirectUri: string, params: Record<string, string>, env: Env): string {
  const u = new URL(redirectUri)
  for (const [k, v] of Object.entries(params)) if (v !== '') u.searchParams.set(k, v)
  u.searchParams.set('iss', issuerFrom(env))
  return u.toString()
}

// ---------- token endpoint ----------

export type TokenResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; status: number; error: string; description: string; basicChallenge?: boolean }

function mintTokens(clientId: string, scope: string, resource: string, env: Env, nowS: number): Record<string, unknown> {
  const secret = env.OAUTH_SIGNING_SECRET ?? ''
  return {
    access_token: signToken('at', { cid: clientId, aud: resource, scp: scope, iat: nowS, exp: nowS + ACCESS_TTL_S }, secret),
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_S,
    refresh_token: signToken('rt', { cid: clientId, aud: resource, scp: scope, iat: nowS, exp: nowS + REFRESH_TTL_S }, secret),
    scope,
  }
}

function parseBasic(header: string | null | undefined): { id: string; secret: string } | null {
  const m = /^Basic\s+(.+)$/i.exec(header ?? '')
  if (!m) return null
  const raw = Buffer.from(m[1], 'base64').toString('utf8')
  const i = raw.indexOf(':')
  if (i < 0) return null
  try {
    return { id: decodeURIComponent(raw.slice(0, i)), secret: decodeURIComponent(raw.slice(i + 1)) }
  } catch {
    return null
  }
}

export function handleTokenRequest(
  form: (k: string) => string | null | undefined,
  authorizationHeader: string | null | undefined,
  env: Env,
  nowS: number = Math.floor(Date.now() / 1000),
): TokenResult {
  const secret = env.OAUTH_SIGNING_SECRET
  if (!oauthConfigured(env) || !secret) return { ok: false, status: 503, error: 'server_error', description: 'OAuth is not configured' }

  const basic = parseBasic(authorizationHeader)
  const clientId = basic?.id ?? form('client_id') ?? ''
  const client = loadClient(clientId, env)
  if (!client) return { ok: false, status: 401, error: 'invalid_client', description: 'unknown client' }
  if (client.authMethod !== 'none') {
    const given = basic?.secret ?? form('client_secret') ?? ''
    if (!safeEqual(given, clientSecretFor(client.id, secret))) {
      return { ok: false, status: 401, error: 'invalid_client', description: 'bad client credentials', basicChallenge: !!basic }
    }
  }

  const resource = form('resource')
  const mcp = resourceFrom(env)
  if (resource && resource !== mcp && resource !== issuerFrom(env)) return { ok: false, status: 400, error: 'invalid_target', description: 'resource must be ' + mcp }

  const grant = form('grant_type')
  if (grant === 'authorization_code') {
    const code = verifyToken('code', form('code'), secret, nowS)
    if (!code || code.cid !== client.id) return { ok: false, status: 400, error: 'invalid_grant', description: 'code is invalid or expired' }
    if (code.ru !== form('redirect_uri')) return { ok: false, status: 400, error: 'invalid_grant', description: 'redirect_uri mismatch' }
    const verifier = form('code_verifier') ?? ''
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return { ok: false, status: 400, error: 'invalid_grant', description: 'code_verifier missing or malformed' }
    const computed = b64u(createHash('sha256').update(verifier).digest())
    if (typeof code.cc !== 'string' || !safeEqual(computed, code.cc)) return { ok: false, status: 400, error: 'invalid_grant', description: 'PKCE verification failed' }
    return { ok: true, body: mintTokens(client.id, String(code.scp ?? SUPPORTED_SCOPE), String(code.res ?? mcp), env, nowS) }
  }
  if (grant === 'refresh_token') {
    const rt = verifyToken('rt', form('refresh_token'), secret, nowS)
    if (!rt || rt.cid !== client.id) return { ok: false, status: 400, error: 'invalid_grant', description: 'refresh token is invalid or expired' }
    return { ok: true, body: mintTokens(client.id, String(rt.scp ?? SUPPORTED_SCOPE), String(rt.aud ?? mcp), env, nowS) }
  }
  return { ok: false, status: 400, error: 'unsupported_grant_type', description: 'use authorization_code or refresh_token' }
}

// ---------- resource server (MCP endpoint) ----------

// True when `token` is an access token issued by this server for this MCP resource (audience-bound, per RFC 8707).
export function oauthAccessTokenOk(token: string | null | undefined, env: Env, nowS: number = Math.floor(Date.now() / 1000)): boolean {
  if (!token) return false
  const p = verifyToken('at', token, env.OAUTH_SIGNING_SECRET, nowS)
  if (!p) return false
  if (p.aud !== resourceFrom(env)) return false
  return typeof p.scp === 'string' && p.scp.split(' ').includes(SUPPORTED_SCOPE)
}

// The RFC 9728 / RFC 6750 challenge. `invalid_token` is only added when a token WAS presented but rejected.
export function challengeHeader(env: Env, tokenPresented: boolean): string {
  const parts = [`resource_metadata="${protectedResourceMetadataUrl(env)}"`, `scope="${SUPPORTED_SCOPE}"`]
  if (tokenPresented) parts.unshift('error="invalid_token"')
  return 'Bearer ' + parts.join(', ')
}

// ---------- consent page ----------

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

const PAGE_CSS =
  'body{font-family:system-ui,sans-serif;background:#f6f7f9;color:#14181f;margin:0;display:grid;place-items:center;min-height:100vh}' +
  'main{background:#fff;max-width:26rem;width:calc(100% - 2rem);padding:1.5rem;border-radius:12px;box-shadow:0 1px 8px #0002}' +
  'h1{font-size:1.2rem;margin:0 0 .75rem}p{line-height:1.45}.who{background:#eef2f7;padding:.6rem .8rem;border-radius:8px;word-break:break-all}' +
  'input[type=password]{width:100%;box-sizing:border-box;font-size:1rem;padding:.6rem;margin:.25rem 0 1rem;border:1px solid #9aa4b2;border-radius:8px}' +
  'button{font-size:1rem;padding:.6rem 1rem;border-radius:8px;border:0;cursor:pointer}.ok{background:#14532d;color:#fff}.no{background:#e5e7eb;margin-left:.5rem}.err{color:#b42318}'

export function pageHtml(title: string, bodyHtml: string, extraHead = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>${extraHead}<style>${PAGE_CSS}</style></head><body><main>${bodyHtml}</main></body></html>`
}

export function consentPage(p: AuthzParams, client: ClientInfo, error?: string): string {
  const host = new URL(p.redirectUri).host
  const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${esc(value)}">`
  return pageHtml(
    'Connect to your business brain',
    `<h1>Connect an AI app to your business brain</h1>` +
      `<p>This app is asking to read and use the RoofingnearmeSTL business brain (notes, leads, queue and reports):</p>` +
      `<p class="who"><strong>${esc(client.name)}</strong><br>returns to ${esc(host)}</p>` +
      `<p>Only approve apps you just set up yourself. Enter the owner dashboard password to approve.</p>` +
      (error ? `<p class="err" role="alert">${esc(error)}</p>` : '') +
      `<form method="post" action="/api/oauth/authorize">` +
      hidden('client_id', p.clientId) + hidden('redirect_uri', p.redirectUri) + hidden('state', p.state) +
      hidden('code_challenge', p.codeChallenge) + hidden('code_challenge_method', 'S256') + hidden('response_type', 'code') + hidden('resource', p.resource) +
      `<label for="pw">Dashboard password</label><input id="pw" type="password" name="password" autocomplete="current-password" required autofocus>` +
      `<button class="ok" type="submit" name="decision" value="approve">Approve</button>` +
      `<button class="no" type="submit" name="decision" value="deny" formnovalidate>Deny</button>` +
      `</form>`,
  )
}

// A 200 page that sends the browser on to the client with a meta refresh + link. A plain 302 after the POST would be
// blocked by the site-wide `form-action 'self'` CSP in next.config.ts (Chrome checks redirects of form submissions).
export function redirectPage(url: string, title = 'Connected', message = 'Approved. Returning you to the app...'): string {
  return pageHtml(
    title,
    `<h1>${esc(title)}</h1><p>${esc(message)}</p><p><a href="${esc(url)}">Continue</a> if nothing happens.</p>`,
    `<meta http-equiv="refresh" content="0;url=${esc(url)}">`,
  )
}

// A "go back" page that needs a click and names where it goes. Used when sending the browser to the app's address would
// happen without the owner's own action (the address belongs to a client anyone can register): never an open redirect.
export function returnPage(url: string, heading: string, message: string): string {
  let host = ''
  try { host = new URL(url).host } catch { host = '' }
  return pageHtml(
    heading,
    `<h1>${esc(heading)}</h1><p>${esc(message)}</p>` + (host ? `<p>The app that asked is at <strong>${esc(host)}</strong>. Only continue if you started this.</p><p><a href="${esc(url)}" rel="noreferrer">Return to ${esc(host)}</a></p>` : ''),
  )
}

export function errorPage(message: string): string {
  return pageHtml('Cannot connect', `<h1>Cannot connect</h1><p class="err">${esc(message)}</p>`)
}

// ---------- failed-password throttle ----------

// Best effort, per server instance (serverless instances do not share memory): after 8 wrong passwords from one IP in
// 15 minutes, further attempts are refused. The consent step also always sleeps on failure to slow guessing.
const FAILS = new Map<string, { n: number; since: number }>()
const WINDOW_MS = 15 * 60 * 1000
const MAX_FAILS = 8

export function throttled(ip: string, now: number = Date.now()): boolean {
  const f = FAILS.get(ip)
  if (!f) return false
  if (now - f.since > WINDOW_MS) {
    FAILS.delete(ip)
    return false
  }
  return f.n >= MAX_FAILS
}

export function recordFailure(ip: string, now: number = Date.now()): void {
  const f = FAILS.get(ip)
  if (!f || now - f.since > WINDOW_MS) FAILS.set(ip, { n: 1, since: now })
  else f.n += 1
  if (FAILS.size > 5000) FAILS.clear()
}

export function resetFailures(ip: string): void {
  FAILS.delete(ip)
}

// ---------- CORS for the public OAuth endpoints (no cookies are ever used, so * is safe) ----------

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
  'Access-Control-Max-Age': '86400',
}
