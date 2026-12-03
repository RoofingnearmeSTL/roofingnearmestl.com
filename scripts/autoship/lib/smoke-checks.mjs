// Pure checks on a fetched page, shared by the preview gate and the post-release watch. A smoke test never submits a form,
// never calls /api/lead, and only reads public pages.
import { SMOKE_PATHS } from '../config.mjs'

const PHONE_OK = ['3142027663', '6186125192']
const digits = (s) => s.replace(/\D/g, '')

export function checkPage({ path, status, html }) {
  const errors = []
  if (status !== 200) errors.push(`${path}: status ${status}`)
  if (typeof html !== 'string' || html.length < 500) { errors.push(`${path}: page too small`); return errors }
  if (!/<title>[^<]{3,}<\/title>/i.test(html)) errors.push(`${path}: no title`)
  if (!/<h1[\s>]/i.test(html)) errors.push(`${path}: no h1`)
  if (/Application error|Internal Server Error|This page could not be found|__next_error__/i.test(html)) errors.push(`${path}: error page content`)
  if (/noindex/i.test((html.match(/<meta[^>]+name=["']robots["'][^>]*>/i) ?? [''])[0])) errors.push(`${path}: noindex`)
  // Illinois pages: exterior only
  if (/-il(?:$|\/)/.test(path) || /illinois/i.test(path)) {
    // only <main>: site-wide header/footer links to the Missouri services are not an Illinois offer
    const main = /<main[\s>][\s\S]*?<\/main>/i.exec(html)?.[0] ?? ''
    const text = main.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
    if (/\broof(?:ing)?\s+(?:replacement|repair|estimate|quote|inspection)|free\s+roof|new\s+roof|\breroof/i.test(text)) errors.push(`${path}: roofing wording on an Illinois page`)
  }
  for (const m of html.matchAll(/href=["']tel:([^"']+)["']/gi)) {
    if (!PHONE_OK.includes(digits(m[1]).slice(-10))) errors.push(`${path}: unknown phone link`)
  }
  return errors
}

export async function smokeSite(base, { paths = SMOKE_PATHS, fetchImpl = fetch, headers = {} } = {}) {
  const errors = []
  const results = []
  for (const p of paths) {
    try {
      const res = await fetchImpl(new URL(p, base).toString(), { headers: { 'user-agent': 'autoship-smoke', ...headers }, redirect: 'follow' })
      const html = await res.text()
      const e = checkPage({ path: p, status: res.status, html })
      results.push({ path: p, status: res.status, ok: e.length === 0 })
      errors.push(...e)
    } catch (e) {
      errors.push(`${p}: fetch failed (${String(e?.message ?? e).slice(0, 80)})`)
      results.push({ path: p, status: 0, ok: false })
    }
  }
  return { ok: errors.length === 0, errors, results }
}
