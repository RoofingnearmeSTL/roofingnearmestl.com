// Supabase access for the TRUSTED autoship jobs only (pick, record, facts-sync; never the job where the model edits code).
// Uses the same store modules the site uses (src/lib/data-store/*), loaded from the checked-out main branch.
import path from 'node:path'
import { createRequire } from 'node:module'
import { loadTs } from './ts.mjs'

export function dbClient(env = process.env) {
  const url = env.AUTOSHIP_SUPABASE_URL
  const key = env.AUTOSHIP_SUPABASE_SERVICE_KEY
  if (!url || !key) return null
  const require = createRequire(import.meta.url)
  const { createClient } = require('@supabase/supabase-js')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
}

export function stores(root = process.cwd()) {
  const cache = new Map()
  const load = (f) => loadTs(path.join(root, 'src/lib/data-store', f), { root, cache })
  return { queue: load('queue-store.ts'), facts: load('facts-store.ts'), autoship: load('autoship-store.ts') }
}
