import { toolGuard, toolsForRole, type ToolInfo } from './chat-tools'
import type { DashboardRole } from '../dashboard-auth'

// The streaming chat loop. Talks to the Anthropic Messages API through an injected client (the route passes the SDK's
// `client.beta.messages`), runs the MCP tools the model asks for, and reports progress through `emit`.
// Pure of HTTP and of the database so tests drive it with a fake client.

export const CHAT_MODEL = 'claude-sonnet-5-5'
export const MAX_TURNS = 8
export const MAX_TOKENS = 8000
const TOOL_RESULT_CAP = 20_000

export type ChatTurn = { role: 'user' | 'assistant'; content: string }
export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; state: 'start' | 'done' | 'error' }
  | { type: 'error'; message: string }
  | { type: 'done' }

type Block = { type: string; id?: string; name?: string; input?: unknown; text?: string }
type FinalMessage = { content: Block[]; stop_reason: string | null }
type StreamEvent = { type: string; delta?: { type?: string; text?: string } }
export type MessageStream = AsyncIterable<StreamEvent> & { finalMessage(): Promise<FinalMessage> }
export type ChatClient = { stream(params: Record<string, unknown>, options?: { signal?: AbortSignal }): MessageStream }
export type ToolRunner = (name: string, input: Record<string, unknown>) => Promise<{ text: string; isError: boolean }>

export type ChatOptions = {
  client: ChatClient
  role: DashboardRole
  system: { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }[]
  history: ChatTurn[]
  tools: ToolInfo[]
  runTool: ToolRunner
  emit: (e: ChatEvent) => void
  signal?: AbortSignal
  model?: string
  maxTurns?: number
}

export async function runChat(o: ChatOptions): Promise<void> {
  const tools = toolsForRole(o.role, o.tools).map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }))
  const messages: { role: string; content: unknown }[] = o.history.map((h) => ({ role: h.role, content: h.content }))
  const maxTurns = o.maxTurns ?? MAX_TURNS
  try {
    for (let turn = 0; turn < maxTurns; turn++) {
      const stream = o.client.stream(
        {
          model: o.model ?? CHAT_MODEL,
          max_tokens: MAX_TOKENS,
          system: o.system,
          tools,
          messages,
          // Sonnet 5.5: no temperature/budget_tokens/forced tool_choice. Thinking runs adaptive on its own.
          output_config: { effort: 'medium' },
          // If the safety classifiers decline a request the API retries it on the fallback model inside the same call.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        },
        { signal: o.signal },
      )
      for await (const ev of stream) {
        if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) o.emit({ type: 'text', text: ev.delta.text })
      }
      const msg = await stream.finalMessage()
      if (msg.stop_reason === 'refusal') {
        o.emit({ type: 'error', message: 'The assistant could not help with that request.' })
        return
      }
      // Keep the whole assistant turn (thinking blocks included) exactly as returned for the next request.
      messages.push({ role: 'assistant', content: msg.content })
      const uses = msg.content.filter((b) => b.type === 'tool_use' && b.id && b.name)
      if (msg.stop_reason !== 'tool_use' || uses.length === 0) {
        if (msg.stop_reason === 'max_tokens') o.emit({ type: 'error', message: 'The answer was cut off because it was too long. Ask for a shorter version.' })
        o.emit({ type: 'done' })
        return
      }
      // Run the tool calls together and answer all of them in one user message.
      const results = await Promise.all(
        uses.map(async (u) => {
          const name = u.name as string
          const input = u.input && typeof u.input === 'object' && !Array.isArray(u.input) ? (u.input as Record<string, unknown>) : {}
          o.emit({ type: 'tool', name, state: 'start' })
          const blocked = toolGuard(o.role, name, input)
          if (blocked) {
            o.emit({ type: 'tool', name, state: 'error' })
            return { type: 'tool_result', tool_use_id: u.id, content: blocked, is_error: true }
          }
          try {
            const r = await o.runTool(name, input)
            o.emit({ type: 'tool', name, state: r.isError ? 'error' : 'done' })
            return { type: 'tool_result', tool_use_id: u.id, content: r.text.slice(0, TOOL_RESULT_CAP), ...(r.isError ? { is_error: true } : {}) }
          } catch {
            o.emit({ type: 'tool', name, state: 'error' })
            return { type: 'tool_result', tool_use_id: u.id, content: 'The tool failed.', is_error: true }
          }
        }),
      )
      messages.push({ role: 'user', content: results })
    }
    o.emit({ type: 'error', message: 'That took too many steps. Try a smaller question.' })
  } catch (e) {
    if (o.signal?.aborted) return
    const status = e && typeof e === 'object' && 'status' in e ? Number((e as { status: unknown }).status) : 0
    o.emit({ type: 'error', message: status === 429 ? 'The assistant is busy. Try again in a minute.' : 'The assistant could not answer right now.' })
  }
}

// Validate and trim the history the browser sends: only user/assistant text, 24 turns, 6000 characters each, last is the user.
export function cleanHistory(raw: unknown): ChatTurn[] | null {
  if (!Array.isArray(raw)) return null
  const out: ChatTurn[] = []
  for (const m of raw.slice(-24)) {
    if (!m || typeof m !== 'object') return null
    const { role, content } = m as { role?: unknown; content?: unknown }
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') return null
    const text = content.trim().slice(0, 6000)
    if (text) out.push({ role, content: text })
  }
  while (out.length && out[0].role !== 'user') out.shift()
  if (!out.length || out[out.length - 1].role !== 'user') return null
  return out
}
