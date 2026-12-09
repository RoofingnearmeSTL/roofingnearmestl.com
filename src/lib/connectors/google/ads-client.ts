import { envPresent, fetchWithTimeout } from '../types'
import { getAdsAccessToken } from './auth'

// Thin Google Ads REST client (searchStream for reads, :mutate for writes). Pinned API version: v26 (released Oct 2026,
// sunsets Nov 2027; v23 sunsets Feb 2027). Env: GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET, GOOGLE_ADS_REFRESH_TOKEN,
// GOOGLE_ADS_CUSTOMER_ID (+ optional GOOGLE_ADS_LOGIN_CUSTOMER_ID for a manager account, and optional
// GOOGLE_ADS_DEVELOPER_TOKEN for an account that still has one).
// Errors are fixed strings: the HTTP status plus Google's own error code names (adsErrorCodes). Never the message text
// or the rest of the body, which can echo account details.

export const ADS_API_VERSION = 'v26'
export const ADS_BASE = `https://googleads.googleapis.com/${ADS_API_VERSION}`

type Env = Record<string, string | undefined>

// Google retired developer tokens on Sept 9 2026: API access now belongs to the Google Cloud project behind the OAuth
// client, so the token is no longer required. One that is set is still sent, unless it is only a filler word.
export const ADS_REQUIRED_ENV = ['GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_REFRESH_TOKEN', 'GOOGLE_ADS_CUSTOMER_ID']

export const adsConfigured = (env: Env): boolean => envPresent(env, ...ADS_REQUIRED_ENV)

export const digitsOnly = (s: string | undefined): string => (s ?? '').replace(/\D/g, '')

export function customerId(env: Env): string {
  const id = digitsOnly(env.GOOGLE_ADS_CUSTOMER_ID)
  if (!/^\d{6,12}$/.test(id)) throw new Error('ads customer id invalid')
  return id
}

const FILLER_TOKENS = new Set(['unused', 'none', 'null', 'na', 'n/a', 'placeholder', 'todo', 'tbd', 'x', '-'])

/** The developer token to send, or '' when none is set or the value is a filler typed in to satisfy the old requirement. */
export function realDeveloperToken(env: Env): string {
  const token = (env.GOOGLE_ADS_DEVELOPER_TOKEN ?? '').trim()
  return FILLER_TOKENS.has(token.toLowerCase()) ? '' : token
}

export function adsHeaders(env: Env, token: string): Record<string, string> {
  const h: Record<string, string> = {
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
  }
  const developerToken = realDeveloperToken(env)
  if (developerToken) h['developer-token'] = developerToken
  const login = digitsOnly(env.GOOGLE_ADS_LOGIN_CUSTOMER_ID)
  if (login) h['login-customer-id'] = login
  return h
}

const CODE_NAME = /^[A-Z][A-Z0-9_]{2,60}$/

// Why Google refused, as its fixed code names only (e.g. "PERMISSION_DENIED, USER_PERMISSION_DENIED"). The names come
// from Google's published enums, so they say what to fix without carrying anything about the account.
export async function adsErrorCodes(res: Response): Promise<string> {
  let body: unknown
  try {
    body = await res.json()
  } catch {
    return ''
  }
  const first = Array.isArray(body) ? body[0] : body
  const error = (first as { error?: { status?: unknown; details?: unknown } } | null)?.error
  const names: unknown[] = [error?.status]
  for (const detail of Array.isArray(error?.details) ? error.details : []) {
    for (const item of Array.isArray((detail as { errors?: unknown })?.errors) ? (detail as { errors: unknown[] }).errors : []) {
      const code = (item as { errorCode?: unknown })?.errorCode
      if (code && typeof code === 'object') names.push(...Object.values(code))
    }
  }
  const safe = names.filter((n): n is string => typeof n === 'string' && CODE_NAME.test(n))
  return [...new Set(safe)].slice(0, 4).join(', ')
}

export async function adsHttpError(label: string, res: Response): Promise<string> {
  const codes = await adsErrorCodes(res)
  return codes ? `${label} http ${res.status} (${codes})` : `${label} http ${res.status}`
}

export type AdsSession = { env: Env; token: string; fetchImpl?: typeof fetch }

export async function openAdsSession(env: Env, fetchImpl?: typeof fetch): Promise<AdsSession> {
  return { env, token: await getAdsAccessToken(env, fetchImpl), fetchImpl }
}

async function adsPost(s: AdsSession, path: string, body: unknown): Promise<unknown> {
  const res = await fetchWithTimeout(s.fetchImpl, `${ADS_BASE}/customers/${customerId(s.env)}${path}`, {
    method: 'POST',
    headers: adsHeaders(s.env, s.token),
    body: JSON.stringify(body),
  }, 30000)
  if (!res.ok) throw new Error(await adsHttpError('google ads', res))
  return res.json()
}

// GAQL read. searchStream returns an array of batches: [{ results: [...] }, ...]; flattened here.
export async function adsQuery<T = Record<string, unknown>>(s: AdsSession, query: string): Promise<T[]> {
  const data = await adsPost(s, '/googleAds:searchStream', { query })
  const batches = Array.isArray(data) ? data : [data]
  return batches.flatMap((b) => ((b as { results?: T[] }).results ?? []))
}

// Mutate one resource type, e.g. adsMutate(s, 'campaignCriteria', ops). `validateOnly` asks Google to check without applying.
export async function adsMutate(s: AdsSession, resource: string, operations: unknown[], validateOnly = false): Promise<unknown> {
  return adsPost(s, `/${resource}:mutate`, { operations, validateOnly })
}

export async function adsCall(s: AdsSession, path: string, body: unknown): Promise<unknown> {
  return adsPost(s, path, body)
}
