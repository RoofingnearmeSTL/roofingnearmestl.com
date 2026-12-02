import { envPresent, fetchWithTimeout } from '../types'
import { getAdsAccessToken } from './auth'

// Thin Google Ads REST client (searchStream for reads, :mutate for writes). Pinned API version: v26 (released Oct 2026,
// sunsets Nov 2027; v23 sunsets Feb 2027). Env: GOOGLE_ADS_DEVELOPER_TOKEN, GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET,
// GOOGLE_ADS_REFRESH_TOKEN, GOOGLE_ADS_CUSTOMER_ID (+ optional GOOGLE_ADS_LOGIN_CUSTOMER_ID for a manager account).
// Errors are fixed strings with an HTTP status only: Google error bodies can echo account details.

export const ADS_API_VERSION = 'v26'
export const ADS_BASE = `https://googleads.googleapis.com/${ADS_API_VERSION}`

type Env = Record<string, string | undefined>

export const ADS_REQUIRED_ENV = ['GOOGLE_ADS_DEVELOPER_TOKEN', 'GOOGLE_ADS_CLIENT_ID', 'GOOGLE_ADS_CLIENT_SECRET', 'GOOGLE_ADS_REFRESH_TOKEN', 'GOOGLE_ADS_CUSTOMER_ID']

export const adsConfigured = (env: Env): boolean => envPresent(env, ...ADS_REQUIRED_ENV)

export const digitsOnly = (s: string | undefined): string => (s ?? '').replace(/\D/g, '')

export function customerId(env: Env): string {
  const id = digitsOnly(env.GOOGLE_ADS_CUSTOMER_ID)
  if (!/^\d{6,12}$/.test(id)) throw new Error('ads customer id invalid')
  return id
}

export function adsHeaders(env: Env, token: string): Record<string, string> {
  const h: Record<string, string> = {
    authorization: `Bearer ${token}`,
    'developer-token': env.GOOGLE_ADS_DEVELOPER_TOKEN ?? '',
    'content-type': 'application/json',
  }
  const login = digitsOnly(env.GOOGLE_ADS_LOGIN_CUSTOMER_ID)
  if (login) h['login-customer-id'] = login
  return h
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
  if (!res.ok) throw new Error(`google ads http ${res.status}`)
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
