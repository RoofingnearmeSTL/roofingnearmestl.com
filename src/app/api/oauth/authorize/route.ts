import {
  consentPage, errorPage, issueCode, issuerFrom, oauthConfigured, parseAuthorizeRequest, recordFailure, redirectPage, redirectWith,
  resetFailures, returnPage, safeEqual, throttled,
} from '@/lib/mcp/oauth'

// OAuth 2.1 authorization endpoint. GET shows the owner consent page; POST checks the owner dashboard password
// (DASHBOARD_PASSWORD) and, on approval, sends the browser back to the client with a short-lived signed code.
// No open redirect (RFC 9700 section 4.11.2): anyone can register a client with any https redirect_uri, so the browser is
// sent there automatically only after the owner acted on our own consent page (approve with the password, or Deny on a
// same-origin form). A bad request shows an error page; a Deny that did not come from our page needs a click.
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
  if (!parsed.ok) return html(errorPage(`The app sent a request this site cannot accept (${parsed.error}: ${parsed.description}). Remove and re-add the connector in your AI app.`), 400)
  return html(consentPage(parsed.params, parsed.client))
}

// Did this form post come from our own consent page? Browsers send Sec-Fetch-Site (and Origin) on form posts.
function fromOurPage(req: Request, env: Record<string, string | undefined>): boolean {
  const site = req.headers.get('sec-fetch-site')
  if (site) return site === 'same-origin'
  const origin = req.headers.get('origin')
  if (!origin) return false
  try {
    return new URL(origin).origin === new URL(issuerFrom(env)).origin || new URL(origin).origin === new URL(req.url).origin
  } catch {
    return false
  }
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
  if (!parsed.ok) return html(errorPage(`The app sent a request this site cannot accept (${parsed.error}). Remove and re-add the connector in your AI app.`), 400)

  if (form.get('decision') === 'deny') {
    const back = redirectWith(parsed.params.redirectUri, { error: 'access_denied', state: parsed.params.state }, env)
    if (fromOurPage(req, env)) return html(redirectPage(back, 'Not connected', 'Access denied. Returning you to the app...'))
    return html(returnPage(back, 'Not connected', 'Access was denied, so nothing was shared.'))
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
