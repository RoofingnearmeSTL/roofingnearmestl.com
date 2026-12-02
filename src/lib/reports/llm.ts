import Anthropic from '@anthropic-ai/sdk'

// The one place the Monday report talks to Anthropic. Everything else takes an LlmClient, so tests use a stub and the
// report still builds (without the analysis) when no key is set. Models: claude-opus-5-5 for the analysis and its critic.

export const ANALYSIS_MODEL = 'claude-opus-5-5'

type Block = { type: string; text?: string }
export type LlmMessage = { stop_reason?: string | null; content?: Block[] }
type Req = Record<string, unknown>
export interface LlmClient {
  messages: { create(req: Req): Promise<LlmMessage> }
  beta: { messages: { create(req: Req): Promise<LlmMessage> } }
}

export function makeLlmClient(env: Record<string, string | undefined> = process.env): LlmClient | null {
  const apiKey = env.ANTHROPIC_API_KEY ?? env.VERCEL_ANTHROPIC_API_KEY
  if (!apiKey) return null
  return new Anthropic({ apiKey, timeout: 150_000, maxRetries: 1 }) as unknown as LlmClient
}

// One JSON-answer call: adaptive thinking, JSON-schema output, server-side refusal fallback. A 400/404 (option not accepted
// here) retries once on the plain endpoint. Returns the parsed object or throws a fixed-message Error.
export async function askJson(client: LlmClient, args: { system: string; user: string; schema: Record<string, unknown>; model?: string; effort?: 'medium' | 'high' }): Promise<unknown> {
  const base: Req = {
    model: args.model ?? ANALYSIS_MODEL,
    max_tokens: 16000,
    system: args.system,
    messages: [{ role: 'user', content: args.user }],
    thinking: { type: 'adaptive' },
    output_config: { effort: args.effort ?? 'high', format: { type: 'json_schema', schema: args.schema } },
  }
  let msg: LlmMessage
  try {
    msg = await client.beta.messages.create({ ...base, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
  } catch (e) {
    const status = (e as { status?: unknown })?.status
    if (status === 400 || status === 404) msg = await client.messages.create(base)
    else throw new Error('llm_request_failed')
  }
  if (msg.stop_reason === 'refusal') throw new Error('llm_refused')
  if (msg.stop_reason === 'max_tokens') throw new Error('llm_truncated')
  const text = (msg.content ?? []).find((b) => b.type === 'text')?.text
  if (typeof text !== 'string') throw new Error('llm_no_text')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('llm_bad_json')
  }
}
