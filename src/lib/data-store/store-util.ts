import type { SupabaseClient } from '@supabase/supabase-js'
import { MissingTableError, StoreError, isMissingTable, safeCode } from './errors'

// Shared helpers for the automation stores. Same error rules as brain-store.ts: only fixed, safe strings leave the server.

export const nowIso = (): string => new Date().toISOString()

// Throw MissingTableError for an absent table, StoreError (safe code only) for anything else; no-op without an error.
export function check(op: string, error: { code?: unknown } | null | undefined): void {
  if (!error) return
  if (isMissingTable(error)) throw new MissingTableError()
  throw new StoreError(op, safeCode(error.code))
}

export function chunks<T>(a: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n))
  return out
}

export function clampInt(v: unknown, def: number, min: number, max: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

export const cap = (s: unknown, n: number): string => (typeof s === 'string' ? s.trim().slice(0, n) : '')
export const capOrNull = (s: unknown, n: number): string | null => {
  const t = cap(s, n)
  return t === '' ? null : t
}

export const strList = (v: unknown, maxItems: number, maxLen: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, maxItems).map((x) => x.trim().slice(0, maxLen)) : []

export type Client = SupabaseClient
