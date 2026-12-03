// Playwright smoke: opens public pages in a normal Chromium (no stealth, no CAPTCHA handling), reports uncaught page errors,
// failed first-party requests and sideways scrolling on a phone-sized screen. It never clicks a button, never fills a field,
// never submits a form and never calls /api/*.
import { SMOKE_PATHS } from './config.mjs'

export function filterErrors(list) {
  return list.filter((e) => !/googletagmanager|google-analytics|googleadservices|doubleclick|facebook|connect\.facebook|vercel-scripts|_vercel\/(?:insights|speed-insights)|botid/i.test(e))
}

export async function browserSmoke(base, { paths = SMOKE_PATHS, headers = {}, launch } = {}) {
  const errors = []
  const { chromium } = launch ? { chromium: { launch } } : await import('@playwright/test')
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 }, extraHTTPHeaders: headers })
    for (const p of paths) {
      const page = await context.newPage()
      const problems = []
      page.on('pageerror', (e) => problems.push(`${p}: page error: ${String(e?.message ?? e).slice(0, 100)}`))
      page.on('requestfailed', (r) => { if (r.url().startsWith(base) && !/\/api\//.test(r.url())) problems.push(`${p}: request failed: ${new URL(r.url()).pathname}`) })
      const res = await page.goto(new URL(p, base).toString(), { waitUntil: 'networkidle', timeout: 45000 })
      if (!res || res.status() !== 200) problems.push(`${p}: status ${res?.status() ?? 0}`)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      if (overflow > 2) problems.push(`${p}: sideways scroll on phone (${overflow}px)`)
      if (!(await page.locator('h1').first().isVisible().catch(() => false))) problems.push(`${p}: h1 not visible`)
      errors.push(...filterErrors(problems))
      await page.close()
    }
  } finally {
    await browser.close()
  }
  return { ok: errors.length === 0, errors }
}
