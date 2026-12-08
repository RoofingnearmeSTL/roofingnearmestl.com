import Anthropic from '@anthropic-ai/sdk'
import { serverSupabase } from '@/lib/data-store/server-client'
import { contextPack } from '@/lib/data-store/memory-store'
import { callTool, toolList } from '@/lib/mcp/server'
import { guard, jsonResponse } from '@/lib/cockpit/auth'
import { getDepartment } from '@/lib/cockpit/departments'
import { cleanHistory, runChat, type ChatClient, type ChatEvent } from '@/lib/cockpit/chat'
import { dynamicSystem, STATIC_SYSTEM } from '@/lib/cockpit/prompt'
import { allow } from '@/lib/cockpit/rate-limit'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

const MAX_BODY = 60_000

// POST /api/dashboard/chat  { messages: [{role, content}], department? }  ->  application/x-ndjson stream of ChatEvent lines.
// Signed-in owner or staff only. The business context pack is loaded and injected here, not by the browser.
export async function POST(req: Request) {
  const g = guard(req, { write: true })
  if (!g.ok) return g.response
  const apiKey = (process.env.ANTHROPIC_API_KEY ?? process.env.VERCEL_ANTHROPIC_API_KEY ?? '').trim()
  if (!apiKey) return jsonResponse({ error: 'not_configured', hint: 'Add ANTHROPIC_API_KEY in Vercel, then redeploy.' }, 503)
  if (!allow(`chat:${g.role}`, 30, 10 * 60_000)) return jsonResponse({ error: 'rate_limited' }, 429)

  let body: Record<string, unknown> | null = null
  try {
    const text = await req.text()
    if (text.length > MAX_BODY) return jsonResponse({ error: 'too_large' }, 413)
    const v = JSON.parse(text)
    body = v && typeof v === 'object' ? (v as Record<string, unknown>) : null
  } catch {
    body = null
  }
  const history = cleanHistory(body?.messages)
  if (!history) return jsonResponse({ error: 'bad_request' }, 400)
  const department = getDepartment(body?.department)

  const db = serverSupabase(process.env)
  const ctx = { getClient: () => db }
  // Context pack: prefer the MCP tool (it may add saved skills etc.), fall back to the store, then to nothing.
  let contextMarkdown = ''
  try {
    const out = await callTool('context_pack', {}, ctx)
    if (out && !('__unknownTool' in out) && !out.isError) {
      const parsed = JSON.parse(out.content[0]?.text ?? 'null') as { markdown?: unknown } | null
      if (parsed && typeof parsed.markdown === 'string') contextMarkdown = parsed.markdown
    }
  } catch {
    contextMarkdown = ''
  }
  if (!contextMarkdown && db) {
    try {
      contextMarkdown = (await contextPack(db)).markdown
    } catch {
      contextMarkdown = ''
    }
  }

  const sdk = new Anthropic({ apiKey })
  const client: ChatClient = { stream: (params, options) => sdk.beta.messages.stream(params as never, options) as unknown as ReturnType<ChatClient['stream']> }
  const runTool = async (name: string, input: Record<string, unknown>) => {
    const out = await callTool(name, input, ctx)
    if ('__unknownTool' in out) return { text: 'Unknown tool.', isError: true }
    // Text parts only: a document a tool returns (roof_report_build) is not passed back into the chat.
    return { text: out.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n'), isError: out.isError === true }
  }

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: ChatEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(e) + '\n'))
        } catch {
          // The browser went away; nothing to send to.
        }
      }
      try {
        await runChat({
          client,
          role: g.role,
          system: [
            { type: 'text', text: STATIC_SYSTEM, cache_control: { type: 'ephemeral' } },
            { type: 'text', text: dynamicSystem({ role: g.role, department, contextMarkdown }) },
          ],
          history,
          tools: toolList(),
          runTool,
          emit,
          signal: req.signal,
        })
      } finally {
        try {
          controller.close()
        } catch {
          // already closed
        }
      }
    },
  })
  return new Response(stream, {
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'private, no-store, no-transform', 'x-robots-tag': 'noindex, nofollow' },
  })
}
