import { CORS_HEADERS, registerClient } from '@/lib/mcp/oauth'

// RFC 7591 dynamic client registration. Stateless: the client_id is a signed value that carries the redirect URIs, so
// nothing is stored. Registering grants no access; the owner still has to approve on the consent page.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const JSON_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Pragma: 'no-cache', ...CORS_HEADERS }

export async function POST(req: Request): Promise<Response> {
  let text = ''
  try {
    text = await req.text()
  } catch {
    text = ''
  }
  let body: unknown = null
  if (text.length <= 8192) {
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
  }
  const r = registerClient(body, process.env)
  if (!r.ok) {
    const status = r.error === 'server_error' ? 503 : 400
    return new Response(JSON.stringify({ error: r.error, error_description: r.description }), { status, headers: JSON_HEADERS })
  }
  return new Response(JSON.stringify(r.response), { status: 201, headers: JSON_HEADERS })
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}
