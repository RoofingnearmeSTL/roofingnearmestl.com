import {
  consentPage, errorPage, issueCode, oauthConfigured, parseAuthorizeRequest, recordFailure, redirectPage, redirectWith,
  resetFailures, safeEqual, throttled,
} from '@/lib/mcp/oauth'

// OAuth 2.1 authorization endpoint. GET shows the owner consent page; POST checks the owner dashboard password
// (DASHBOARD_PASSWORD) and, on approval, sends the browser back to the client with a short-lived signed code.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const HTML_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
}

const html = (body: string, status = 200): Response => new Response(body, { status, headers: HTML_HEADERS })

function clientIp(req: Request): string {
  return (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || (req.headers.get('x-real-ip') ?? 'unknown')
}

export async function GET(req: Request): Promise<Response> {
  const env = process.env
  if (!oauthConfigured(env) || !env.DASHBOARD_PASSWORD) return html(errorPage('Connecting AI apps is not set up on this site yet.'), 503)
  const q = new URL(req.url).searchParams
  const parsed = parseAuthorizeRequest((k) => q.get(k), env)
  if (!parsed.ok && parsed.fatal) return html(errorPage(parsed.message), 400)
  if (!parsed.ok) {
    const url = redirectWith(parsed.redirectUri, { error: parsed.error, error_description: parsed.description, state: parsed.state }, env)
    return new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': 'no-store' } })
  }
  return html(consentPage(parsed.params, parsed.client))
}

export async function POST(req: Request): Promise<Response> {
  const env = process.env
  if (!oauthConfigured(env) || !env.DASHBOARD_PASSWORD) return html(errorPage('Connecting AI apps is not set up on this site yet.'), 503)
  let form: URLSearchParams
  try {
    form = new URLSearchParams(await req.text())
  } catch {
    return html(errorPage('Bad request.'), 400)
  }
  const parsed = parseAuthorizeRequest((k) => form.get(k), env)
  if (!parsed.ok && parsed.fatal) return html(errorPage(parsed.message), 400)
  if (!parsed.ok) return html(redirectPage(redirectWith(parsed.redirectUri, { error: parsed.error, state: parsed.state }, env)))

  if (form.get('decision') === 'deny') {
    return html(redirectPage(redirectWith(parsed.params.redirectUri, { error: 'access_denied', state: parsed.params.state }, env)))
  }

  const ip = clientIp(req)
  if (throttled(ip)) return html(consentPage(parsed.params, parsed.client, 'Too many wrong passwords. Try again in 15 minutes.'), 429)
  if (!safeEqual(form.get('password'), env.DASHBOARD_PASSWORD)) {
    recordFailure(ip)
    await new Promise((r) => setTimeout(r, 1000))
    return html(consentPage(parsed.params, parsed.client, 'That password is not right.'), 401)
  }
  resetFailures(ip)
  const code = issueCode(parsed.params, env)
  return html(redirectPage(redirectWith(parsed.params.redirectUri, { code, state: parsed.params.state }, env)))
}
