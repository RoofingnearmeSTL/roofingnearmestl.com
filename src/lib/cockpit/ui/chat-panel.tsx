'use client'

import { useEffect, useRef, useState } from 'react'

type Msg = { role: 'user' | 'assistant'; content: string }
type Tool = { name: string; state: 'start' | 'done' | 'error' }

const STARTERS = ['What needs me today?', 'Summarize this week in plain words.', 'What did the site ship lately?', 'Remember this as a skill: ']

const TOOL_LABEL = (name: string) => name.replace(/_/g, ' ')

export default function ChatPanel({ department, departmentName }: { department: string; departmentName: string }) {
  const [messages, setMessages] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [tools, setTools] = useState<Tool[]>([])
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const endRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'nearest' }) }, [messages, tools])
  useEffect(() => () => abort.current?.abort(), [])

  async function send(text: string) {
    const content = text.trim()
    if (!content || busy) return
    const next: Msg[] = [...messages, { role: 'user', content }]
    setMessages([...next, { role: 'assistant', content: '' }])
    setInput('')
    setBusy(true)
    setError(null)
    setTools([])
    const ctl = new AbortController()
    abort.current = ctl
    try {
      const res = await fetch('/api/dashboard/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-cockpit': '1' },
        body: JSON.stringify({ messages: next, department }),
        signal: ctl.signal,
        credentials: 'same-origin',
      })
      if (!res.ok || !res.body) {
        let code = ''
        try { code = String(((await res.json()) as { error?: unknown }).error ?? '') } catch { /* no body */ }
        setError(code === 'not_configured' ? 'The assistant is not set up yet: add the Anthropic key (ANTHROPIC_API_KEY) in Vercel.' : code === 'rate_limited' ? 'Too many messages. Wait a few minutes.' : 'The assistant could not answer right now.')
        setMessages(next)
        return
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        let nl: number
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim()
          buf = buf.slice(nl + 1)
          if (!line) continue
          let ev: { type?: string; text?: string; name?: string; state?: Tool['state']; message?: string }
          try { ev = JSON.parse(line) } catch { continue }
          if (ev.type === 'text' && ev.text) {
            setMessages((m) => { const copy = m.slice(); const last = copy[copy.length - 1]; copy[copy.length - 1] = { ...last, content: last.content + ev.text }; return copy })
          } else if (ev.type === 'tool' && ev.name && ev.state) {
            setTools((t) => (ev.state === 'start' ? [...t, { name: ev.name as string, state: 'start' }] : t.map((x) => (x.name === ev.name && x.state === 'start' ? { ...x, state: ev.state as Tool['state'] } : x))))
          } else if (ev.type === 'error' && ev.message) setError(ev.message)
        }
      }
    } catch {
      if (!ctl.signal.aborted) setError('The connection dropped. Try again.')
    } finally {
      setBusy(false)
      abort.current = null
    }
  }

  return (
    <div className="rounded-xl border border-zinc-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 px-4 py-3">
        <p className="text-sm font-bold">Ask about {departmentName.toLowerCase()}</p>
        <div className="flex gap-2">
          {busy && <button type="button" onClick={() => abort.current?.abort()} className="min-h-11 rounded-full border border-zinc-300 px-4 text-sm font-bold">Stop</button>}
          {messages.length > 0 && !busy && <button type="button" onClick={() => { setMessages([]); setTools([]); setError(null) }} className="min-h-11 rounded-full border border-zinc-300 px-4 text-sm font-bold">New chat</button>}
        </div>
      </div>
      <div className="max-h-[28rem] min-h-40 space-y-3 overflow-y-auto px-4 py-3" aria-live="polite" aria-busy={busy}>
        {messages.length === 0 && (
          <div>
            <p className="text-sm text-zinc-700">The assistant already knows your business notes, facts and the work queue. Try:</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {STARTERS.map((s) => (
                <button key={s} type="button" onClick={() => (s.endsWith(': ') ? setInput(s) : void send(s))} className="min-h-11 rounded-full border border-zinc-300 bg-white px-4 text-left text-sm font-bold text-brand-ink hover:bg-brand-light">{s.replace(/: $/, '...')}</button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'ml-auto max-w-[90%] rounded-2xl bg-brand-ink px-4 py-2 text-white' : 'mr-auto max-w-[95%] rounded-2xl bg-zinc-100 px-4 py-2 text-zinc-900'}>
            <p className="whitespace-pre-wrap break-words text-base leading-relaxed">{m.content || (busy && i === messages.length - 1 ? 'Thinking...' : '')}</p>
          </div>
        ))}
        {tools.length > 0 && (
          <ul className="flex flex-wrap gap-2 text-xs text-zinc-700">
            {tools.map((t, i) => <li key={i} className="rounded-full bg-zinc-100 px-3 py-1">{t.state === 'start' ? 'Working: ' : t.state === 'done' ? 'Used: ' : 'Problem with: '}{TOOL_LABEL(t.name)}</li>)}
          </ul>
        )}
        {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
        <div ref={endRef} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void send(input) }} className="border-t border-zinc-200 p-3">
        <label htmlFor="cockpit-chat-input" className="sr-only">Message</label>
        <textarea
          id="cockpit-chat-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(input) } }}
          rows={2}
          maxLength={6000}
          placeholder="Ask a question or tell it what to remember"
          className="block min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base"
        />
        <div className="mt-2 flex justify-end">
          <button type="submit" disabled={busy || !input.trim()} className="min-h-11 rounded-full bg-brand-ink px-6 font-bold text-white hover:bg-brand-ink-dark disabled:opacity-60">Send</button>
        </div>
      </form>
    </div>
  )
}
