import { envPresent, type Connector, type ConnectorResult } from './types'
import { asArray, asRecord, http, httpError, isoDay, str } from '../competitor/http'

// Perplexity Agent API with the web_search tool: sourced answers to market-research questions.
// Docs: https://docs.perplexity.ai/api-reference/agent-post  POST https://api.perplexity.ai/v1/agent, Bearer auth,
// body {effort:'fast', input, tools:[{type:'web_search', max_results}]}; answer output[] has a search_results item and a
// message item with output_text + url_citation annotations.
// NOTE: the older Sonar chat-completions endpoint (/v1/sonar) is documented as ending 2026-09-27, so it is NOT used.
// The answer is web text = untrusted data: it is stored as a research file only, never executed or fed to the autoship
// critic. Env: PERPLEXITY_API_KEY. Params: questions (string[]).

export const PERPLEXITY_URL = 'https://api.perplexity.ai/v1/agent'

export type Answer = { question: string; text: string; sources: { title: string; url: string }[] }

export function parseAnswer(question: string, json: unknown): Answer {
  const output = asArray(asRecord(json).output)
  let text = ''
  const sources = new Map<string, string>()
  for (const item of output) {
    const it = asRecord(item)
    if (it.type === 'search_results') {
      for (const r of asArray(it.results)) {
        const rr = asRecord(r)
        if (str(rr.url)) sources.set(str(rr.url, 500), str(rr.title, 200))
      }
    }
    if (it.type === 'message') {
      for (const part of asArray(it.content)) {
        const p = asRecord(part)
        if (p.type === 'output_text') {
          text += str(p.text, 20_000)
          for (const a of asArray(p.annotations)) {
            const ar = asRecord(a)
            if (str(ar.url)) sources.set(str(ar.url, 500), str(ar.title, 200))
          }
        }
      }
    }
  }
  return { question, text: text.slice(0, 20_000), sources: [...sources].map(([url, title]) => ({ title, url })).slice(0, 25) }
}

export const perplexityConnector: Connector = {
  name: 'perplexity',
  configured: (env) => envPresent(env, 'PERPLEXITY_API_KEY'),
  async run(ctx): Promise<ConnectorResult> {
    const questions = ((ctx.params?.questions as string[] | undefined) ?? []).map((q) => String(q).slice(0, 500)).filter(Boolean).slice(0, 8)
    const today = isoDay((ctx.now ?? (() => new Date()))())
    const answers: Answer[] = []
    for (const q of questions) {
      const res = await http(
        ctx.fetchImpl,
        PERPLEXITY_URL,
        { method: 'POST', headers: { authorization: `Bearer ${ctx.env.PERPLEXITY_API_KEY!.trim()}`, 'content-type': 'application/json' }, body: JSON.stringify({ effort: 'fast', input: q, tools: [{ type: 'web_search', max_results: 8 }] }) },
        60_000,
      )
      if (!res.ok) return { ok: false, error: httpError('perplexity', res.status) }
      answers.push(parseAnswer(q, res.json))
    }
    return {
      ok: true,
      metrics: [{ metric_date: today, source: 'perplexity', metric: 'questions_answered', dimension: '', value: answers.length }],
      files: answers.length ? [{ department: 'marketing-research', title: `Perplexity market research (${today})`, mime: 'application/json', content: JSON.stringify(answers), source: 'perplexity', filename: 'perplexity-research.json' }] : [],
    }
  },
}
