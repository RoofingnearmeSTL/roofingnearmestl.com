import type { SupabaseClient } from '@supabase/supabase-js'
import { MissingTableError, StoreError } from '../data-store/errors'
import { serverSupabase } from '../data-store/server-client'
import { jsonResponse } from './auth'

// Shared plumbing for the cockpit routes: gets the database client and turns store failures into fixed JSON answers
// (never an error body or query text).
export async function withDb(fn: (db: SupabaseClient) => Promise<Response>): Promise<Response> {
  const db = serverSupabase(process.env)
  if (!db) return jsonResponse({ error: 'not_set_up', reason: 'supabase' }, 503)
  try {
    return await fn(db)
  } catch (e) {
    if (e instanceof MissingTableError) return jsonResponse({ error: 'tables_not_set_up' }, 503)
    if (e instanceof StoreError) return jsonResponse({ error: 'query_failed' }, 500)
    return jsonResponse({ error: 'unexpected' }, 500)
  }
}
