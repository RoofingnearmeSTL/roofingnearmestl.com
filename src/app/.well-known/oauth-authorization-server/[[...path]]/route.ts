import { CORS_HEADERS, authorizationServerMetadata } from '@/lib/mcp/oauth'

// RFC 8414 authorization-server metadata (also served at the OpenID Connect discovery path, which MCP clients may try).
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function GET(): Response {
  return new Response(JSON.stringify(authorizationServerMetadata(process.env)), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300', ...CORS_HEADERS },
  })
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}
