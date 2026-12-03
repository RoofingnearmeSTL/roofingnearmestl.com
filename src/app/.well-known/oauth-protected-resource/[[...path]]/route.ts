import { CORS_HEADERS, protectedResourceMetadata } from '@/lib/mcp/oauth'

// RFC 9728 protected-resource metadata. Served at /.well-known/oauth-protected-resource and with the resource path
// appended (/.well-known/oauth-protected-resource/api/mcp), which is where MCP clients look first.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export function GET(): Response {
  return new Response(JSON.stringify(protectedResourceMetadata(process.env)), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300', ...CORS_HEADERS },
  })
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}
