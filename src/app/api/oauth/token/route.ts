import { CORS_HEADERS, handleTokenRequest } from '@/lib/mcp/oauth'

// OAuth 2.1 token endpoint: authorization_code (PKCE S256 required) and refresh_token grants.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const BASE = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Pragma: 'no-cache', ...CORS_HEADERS }

export async function POST(req: Request): Promise<Response> {
  const ct = req.headers.get('content-type') ?? ''
  let get: (k: string) => string | null | undefined = () => null
  try {
    if (ct.includes('application/json')) {
      const j = (await req.json()) as Record<string, unknown>
      get = (k) => (typeof j?.[k] === 'string' ? (j[k] as string) : null)
    } else {
      const p = new URLSearchParams(await req.text())
      get = (k) => p.get(k)
    }
  } catch {
    return new Response(JSON.stringify({ error: 'invalid_request' }), { status: 400, headers: BASE })
  }
  const r = handleTokenRequest(get, req.headers.get('authorization'), process.env)
  if (!r.ok) {
    const headers: Record<string, string> = { ...BASE }
    if (r.basicChallenge) headers['WWW-Authenticate'] = 'Basic'
    return new Response(JSON.stringify({ error: r.error, error_description: r.description }), { status: r.status, headers })
  }
  return new Response(JSON.stringify(r.body), { status: 200, headers: BASE })
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}
