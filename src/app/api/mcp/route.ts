import { NextResponse } from 'next/server'
import { serverSupabase } from '@/lib/data-store/server-client'
import { bearerFrom, handleMessage, tokenOk, type Ctx, type RpcResponse } from '@/lib/mcp/server'
import { challengeHeader, oauthAccessTokenOk } from '@/lib/mcp/oauth'

// Remote MCP endpoint for Mike's business brain. A single bearer-authenticated, stateless JSON-RPC 2.0 handler that
// Claude/ChatGPT/Gemini/Perplexity connect to as a remote (Streamable-HTTP) MCP server. Read tools read the Supabase data
// store (brain notes, competitor intel, recommendations, metrics, sync runs and the leads table); the write tools save
// memory, skills, files and queue answers into the automation tables. All through the server-only service-role client;
// no table or project is created here. Auth: see below; with neither credential configured every request is denied.
// Tokens are never logged or echoed. See docs/mcp-server.md and docs/mcp-connect.md.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

// Two ways in: the static MCP_AUTH_TOKEN bearer (unchanged), or an OAuth 2.1 access token issued by /api/oauth/token for
// this resource (src/lib/mcp/oauth.ts). A 401 carries the RFC 9728 challenge so OAuth clients can discover how to sign in.
function authorized(req: Request): { ok: boolean; presented: boolean } {
  const token = bearerFrom(req.headers.get('authorization'))
  const ok = tokenOk(token, process.env.MCP_AUTH_TOKEN) || oauthAccessTokenOk(token, process.env)
  return { ok, presented: !!token }
}

function unauthorized(presented: boolean): NextResponse {
  return NextResponse.json(
    { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } },
    { status: 401, headers: { 'WWW-Authenticate': challengeHeader(process.env, presented) } },
  )
}

export async function POST(req: Request): Promise<Response> {
  const auth = authorized(req)
  if (!auth.ok) return unauthorized(auth.presented)

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400 })
  }

  const ctx: Ctx = { getClient: () => serverSupabase(process.env) }

  try {
    if (Array.isArray(body)) {
      if (body.length === 0) {
        return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }, { status: 400 })
      }
      const settled = await Promise.all(body.map((m) => handleMessage(m, ctx)))
      const responses = settled.filter((r): r is RpcResponse => r !== null)
      if (responses.length === 0) return new Response(null, { status: 202 })
      return NextResponse.json(responses)
    }

    const res = await handleMessage(body, ctx)
    if (!res) return new Response(null, { status: 202 })
    return NextResponse.json(res)
  } catch {
    // Never leak internals: a thrown error becomes a generic JSON-RPC internal error.
    console.error('MCP REQUEST FAILED', { error: 'Unexpected error' })
    return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } }, { status: 500 })
  }
}

// MCP over Streamable HTTP uses POST for requests. This stateless server opens no server-to-client stream, so GET is
// not allowed; the body states where the client should POST instead.
export function GET(req?: Request): NextResponse {
  // Unauthenticated probes get the OAuth challenge too, so discovery works whichever method a client tries first.
  if (req) {
    const auth = authorized(req)
    if (!auth.ok) return unauthorized(auth.presented)
  }
  return NextResponse.json(
    { jsonrpc: '2.0', id: null, error: { code: -32601, message: 'Method Not Allowed: POST JSON-RPC to this endpoint' } },
    { status: 405, headers: { Allow: 'POST' } },
  )
}
