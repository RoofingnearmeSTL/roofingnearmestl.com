// Shared contract for every data connector (Google, Meta, Local Falcon, Ahrefs, BuiltWith, Apify, Firecrawl, Pleper,
// Perplexity, BrowserBase...). Rules (plan section 1):
//  - missing env => { ok: true, skipped: 'not_configured' }, never a throw;
//  - the network goes through the injectable `fetchImpl`, so tests use a mock and never touch a real service;
//  - errors are fixed, safe strings: never a key, token, response body or personal data.

import type { MetricRow } from '../data-store/automation-types'
export type { MetricRow }

export type ConnectorFile = {
  /** departments.slug, e.g. 'marketing-scrapes' */
  department: string
  title: string
  mime: string
  content: string | Uint8Array
  /** which connector produced it */
  source: string
  filename?: string
}

export type ConnectorResult = {
  ok: boolean
  skipped?: 'not_configured'
  metrics?: MetricRow[]
  files?: ConnectorFile[]
  error?: string
}

export type ConnectorContext = {
  env: Record<string, string | undefined>
  /** Inject a mock in tests; defaults to globalThis.fetch. */
  fetchImpl?: typeof fetch
  now?: () => Date
  /** Connector-specific options (date range, geo, urls ...). */
  params?: Record<string, unknown>
}

export type Connector = {
  name: string
  /** True when every env var the connector needs is set. */
  configured(env: Record<string, string | undefined>): boolean
  run(ctx: ConnectorContext): Promise<ConnectorResult>
}

export const NOT_CONFIGURED: ConnectorResult = { ok: true, skipped: 'not_configured' }

export function notConfigured(): ConnectorResult {
  return { ok: true, skipped: 'not_configured' }
}

/** True when every named env var is set to a non-blank value. */
export function envPresent(env: Record<string, string | undefined>, ...keys: string[]): boolean {
  return keys.every((k) => typeof env[k] === 'string' && env[k]!.trim() !== '')
}

/** Run a connector without ever throwing: not configured => skipped, any exception => { ok: false, error: '<name> failed' }. */
export async function runConnector(c: Connector, ctx: ConnectorContext): Promise<ConnectorResult> {
  if (!c.configured(ctx.env)) return notConfigured()
  try {
    return await c.run(ctx)
  } catch {
    return { ok: false, error: `${c.name} failed` }
  }
}

/** fetch with a timeout (default 15 s). Pass the connector's fetchImpl; the AbortSignal is added to `init`. */
export async function fetchWithTimeout(fetchImpl: typeof fetch | undefined, url: string, init: RequestInit = {}, ms = 15000): Promise<Response> {
  const f = fetchImpl ?? globalThis.fetch
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  try {
    return await f(url, { ...init, signal: ctrl.signal })
  } finally {
    clearTimeout(t)
  }
}
