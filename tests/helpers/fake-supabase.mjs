// In-memory stand-in for the Supabase client (tables + Storage). No network. Supports the query methods the
// automation stores use: select/insert/upsert/update/delete + eq/neq/in/is/gte/lte/contains/order/limit/range.
// fake.calls records every operation ({ table, op, payload, filters, onConflict }) so tests can assert payload columns.
const DEFAULTS = { brain_memory: { archived: false }, brain_skills: { archived: false } } // column defaults the real database applies
export function fakeSupabase({ tables = {}, fail = null, storageError = null } = {}) {
  const data = new Map(Object.entries(tables).map(([k, v]) => [k, v.map((r) => ({ ...r }))]))
  const calls = []
  const storageCalls = []
  const rowsOf = (t) => { if (!data.has(t)) data.set(t, []); return data.get(t) }

  function from(table) {
    const rec = { table, op: 'select', payload: null, filters: [], onConflict: null, orders: [], limit: null, wantRows: false }
    calls.push(rec)
    const match = (r) => rec.filters.every(([k, c, v]) => {
      const x = r[c]
      if (k === 'eq') return x === v
      if (k === 'neq') return x !== v
      if (k === 'in') return v.includes(x)
      if (k === 'is') return (x ?? null) === v
      if (k === 'gte') return x >= v
      if (k === 'lte') return x != null && x <= v
      if (k === 'contains') return Array.isArray(x) && v.every((i) => x.includes(i))
      return true
    })
    const run = () => {
      const f = fail && fail(rec)
      if (f) return { data: null, error: f }
      const rows = rowsOf(table)
      if (rec.op === 'select') {
        let out = rows.filter(match).map((r) => ({ ...r }))
        for (const [c, asc] of [...rec.orders].reverse()) out.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1))
        if (rec.limit != null) out = out.slice(0, rec.limit)
        return { data: out, error: null }
      }
      if (rec.op === 'insert') {
        const list = (Array.isArray(rec.payload) ? rec.payload : [rec.payload]).map((r) => ({ id: `id-${rows.length + 1}`, ...(DEFAULTS[table] ?? {}), ...r }))
        rows.push(...list)
        return { data: rec.wantRows ? list.map((r) => ({ ...r })) : null, error: null }
      }
      if (rec.op === 'upsert') {
        const keys = (rec.onConflict ?? 'id').split(',')
        const out = []
        for (const p of Array.isArray(rec.payload) ? rec.payload : [rec.payload]) {
          const i = rows.findIndex((r) => keys.every((k) => r[k] === p[k]))
          if (i >= 0) { rows[i] = { ...rows[i], ...p }; out.push({ ...rows[i] }) } else { const n = { ...(DEFAULTS[table] ?? {}), ...p }; rows.push(n); out.push({ ...n }) }
        }
        return { data: rec.wantRows ? out : null, error: null }
      }
      if (rec.op === 'update') {
        const hit = rows.filter(match)
        hit.forEach((r) => Object.assign(r, rec.payload))
        return { data: rec.wantRows ? hit.map((r) => ({ ...r })) : null, error: null }
      }
      if (rec.op === 'delete') {
        const keep = rows.filter((r) => !match(r))
        data.set(table, keep)
        return { data: null, error: null }
      }
      return { data: null, error: null }
    }
    const b = {
      select() { if (rec.op !== 'select') rec.wantRows = true; return b },
      insert(p) { rec.op = 'insert'; rec.payload = p; return b },
      upsert(p, o) { rec.op = 'upsert'; rec.payload = p; rec.onConflict = o?.onConflict ?? null; return b },
      update(p) { rec.op = 'update'; rec.payload = p; return b },
      delete() { rec.op = 'delete'; return b },
      eq(c, v) { rec.filters.push(['eq', c, v]); return b },
      neq(c, v) { rec.filters.push(['neq', c, v]); return b },
      in(c, v) { rec.filters.push(['in', c, v]); return b },
      is(c, v) { rec.filters.push(['is', c, v]); return b },
      gte(c, v) { rec.filters.push(['gte', c, v]); return b },
      lte(c, v) { rec.filters.push(['lte', c, v]); return b },
      contains(c, v) { rec.filters.push(['contains', c, v]); return b },
      order(c, o) { rec.orders.push([c, o?.ascending !== false]); return b },
      limit(n) { rec.limit = n; return b },
      range(a, z) { rec.limit = z - a + 1; return b },
      then(res, rej) { return Promise.resolve(run()).then(res, rej) },
    }
    return b
  }

  const storage = {
    from(bucket) {
      return {
        async upload(path, body, opts) { storageCalls.push({ op: 'upload', bucket, path, bytes: body.byteLength, opts }); return storageError ? { data: null, error: storageError } : { data: { path }, error: null } },
        async remove(paths) { storageCalls.push({ op: 'remove', bucket, paths }); return { data: [], error: null } },
        async createSignedUrl(path, secs) { storageCalls.push({ op: 'sign', bucket, path, secs }); return { data: { signedUrl: `https://signed.example.com/${bucket}/${path}?t=1` }, error: null } },
      }
    },
  }
  return { from, storage, calls, storageCalls, table: (t) => rowsOf(t) }
}
