import { createSign } from 'node:crypto'
import { fetchWithTimeout } from '../types'

// Google auth for the data connectors. Two paths, both through the injectable fetch (tests use a mock):
//  - service account (GA4 Data API, Search Console): GOOGLE_SERVICE_ACCOUNT_JSON is the base64 of the key file; we sign a
//    short-lived RS256 JWT with node:crypto and swap it for an access token (OAuth 2.0 JWT bearer grant);
//  - Google Ads: OAuth refresh-token grant (GOOGLE_ADS_CLIENT_ID / SECRET / REFRESH_TOKEN).
// Errors are fixed strings: never the key, a token or a response body.

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const SCOPE_GA4 = 'https://www.googleapis.com/auth/analytics.readonly'
export const SCOPE_GSC = 'https://www.googleapis.com/auth/webmasters.readonly'

type Env = Record<string, string | undefined>
export type ServiceAccount = { client_email: string; private_key: string }

export function parseServiceAccount(env: Env): ServiceAccount | null {
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
  if (!raw) return null
  try {
    const text = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')
    const j = JSON.parse(text) as Record<string, unknown>
    if (typeof j.client_email === 'string' && typeof j.private_key === 'string') {
      return { client_email: j.client_email, private_key: j.private_key }
    }
  } catch {
    // fall through
  }
  return null
}

const b64url = (b: Buffer | string): string => Buffer.from(b).toString('base64url')

export function signServiceAccountJwt(sa: ServiceAccount, scope: string, nowSec: number): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope, aud: GOOGLE_TOKEN_URL, iat: nowSec, exp: nowSec + 3600 }))
  const signer = createSign('RSA-SHA256')
  signer.update(`${header}.${claims}`)
  return `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`
}

async function readToken(res: Response): Promise<string> {
  if (!res.ok) throw new Error('google auth failed')
  const j = (await res.json()) as { access_token?: unknown }
  if (typeof j.access_token !== 'string' || !j.access_token) throw new Error('google auth failed')
  return j.access_token
}

export async function getServiceAccountToken(env: Env, scope: string, fetchImpl?: typeof fetch, now: () => Date = () => new Date()): Promise<string> {
  const sa = parseServiceAccount(env)
  if (!sa) throw new Error('google auth failed')
  let assertion: string
  try {
    assertion = signServiceAccountJwt(sa, scope, Math.floor(now().getTime() / 1000))
  } catch {
    throw new Error('google auth failed')
  }
  const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
  const res = await fetchWithTimeout(fetchImpl, GOOGLE_TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body })
  return readToken(res)
}

export async function getAdsAccessToken(env: Env, fetchImpl?: typeof fetch): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: env.GOOGLE_ADS_CLIENT_ID ?? '',
    client_secret: env.GOOGLE_ADS_CLIENT_SECRET ?? '',
    refresh_token: env.GOOGLE_ADS_REFRESH_TOKEN ?? '',
  })
  const res = await fetchWithTimeout(fetchImpl, GOOGLE_TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body })
  return readToken(res)
}
