'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { failMessage, postJson } from './api'

const btn = 'inline-flex min-h-11 items-center justify-center rounded-full px-5 text-sm font-bold disabled:opacity-60'
const primary = `${btn} bg-brand-ink text-white hover:bg-brand-ink-dark`
const outline = `${btn} border border-zinc-300 bg-white text-zinc-900 hover:bg-zinc-50`
const field = 'mt-1 block min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base font-normal'

function useAction() {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const run = async (url: string, payload: Record<string, unknown>, okText: string) => {
    setBusy(true)
    setMessage(null)
    const r = await postJson(url, payload)
    setBusy(false)
    if (r.ok) {
      setMessage({ kind: 'ok', text: okText })
      start(() => router.refresh())
    } else setMessage({ kind: 'error', text: failMessage(r) })
    return r
  }
  const note = message && (
    <p role="status" className={`mt-2 text-sm ${message.kind === 'ok' ? 'text-green-800' : 'text-red-800'}`}>{message.text}</p>
  )
  return { run, disabled: busy || pending, note }
}

// A question Mike answers once; every queue item waiting on it is released.
export function FactForm({ factKey, help, kind, locked, waiting }: { factKey: string; help: string; kind: 'text' | 'longtext' | 'yesno' | 'crew'; locked: boolean; waiting: number }) {
  const { run, disabled, note } = useAction()
  const [value, setValue] = useState('')
  const id = `fact-${factKey}`
  if (locked) return <p className="mt-2 text-sm text-zinc-700">This one is money or legal wording, so only the owner can answer it.</p>
  const submit = (v: string | boolean) => run('/api/dashboard/facts', { key: factKey, value: v }, 'Saved. The waiting changes will go out on their own.')
  return (
    <div className="mt-3">
      {kind === 'yesno' ? (
        <div className="flex flex-wrap gap-3">
          <button type="button" className={primary} disabled={disabled} onClick={() => submit(true)}>Yes</button>
          <button type="button" className={outline} disabled={disabled} onClick={() => submit(false)}>No</button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void submit(value) }}>
          <label htmlFor={id} className="text-sm font-bold">Your answer</label>
          {kind === 'text' ? (
            <input id={id} value={value} onChange={(e) => setValue(e.target.value)} maxLength={300} className={field} />
          ) : (
            <textarea id={id} value={value} onChange={(e) => setValue(e.target.value)} rows={kind === 'crew' ? 5 : 3} maxLength={1500} className={field} />
          )}
          <p className="mt-1 text-sm text-zinc-700">{help}</p>
          <button type="submit" className={`${primary} mt-3`} disabled={disabled || !value.trim()}>Save answer{waiting > 1 ? ` (releases ${waiting} changes)` : ''}</button>
        </form>
      )}
      {note}
    </div>
  )
}

export function DecisionButtons({ id, canDecide }: { id: string; canDecide: boolean }) {
  const { run, disabled, note } = useAction()
  if (!canDecide) return <p className="mt-2 text-sm text-zinc-700">Waiting for the owner to decide.</p>
  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-3">
        <button type="button" className={primary} disabled={disabled} onClick={() => run('/api/dashboard/queue', { action: 'decide', id, decision: 'yes' }, 'Yes recorded. It will be built and shipped automatically.')}>Yes, go ahead</button>
        <button type="button" className={outline} disabled={disabled} onClick={() => run('/api/dashboard/queue', { action: 'decide', id, decision: 'no' }, 'No recorded. It will not be built.')}>No</button>
      </div>
      {note}
    </div>
  )
}

export function UndoButton({ queueId, canUndo }: { queueId: string; canUndo: boolean }) {
  const { run, disabled, note } = useAction()
  const [confirm, setConfirm] = useState(false)
  if (!canUndo) return null
  return (
    <div className="mt-2">
      {!confirm ? (
        <button type="button" className={outline} onClick={() => setConfirm(true)}>Undo this change</button>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-bold">Put the site back the way it was?</span>
          <button type="button" className={primary} disabled={disabled} onClick={async () => { const r = await run('/api/dashboard/autoship', { action: 'undo', queue_id: queueId }, 'Undo started. The site reverts in a few minutes.'); if (r.ok) setConfirm(false) }}>Yes, undo</button>
          <button type="button" className={outline} onClick={() => setConfirm(false)}>Keep it</button>
        </div>
      )}
      {note}
    </div>
  )
}

export function RunNowButton() {
  const { run, disabled, note } = useAction()
  return (
    <div>
      <button type="button" className={outline} disabled={disabled} onClick={() => run('/api/dashboard/autoship', { action: 'run_now' }, 'Started. Check back in a few minutes.')}>Run the next change now</button>
      {note}
    </div>
  )
}

export function LeadTestButton({ id, isTest, canMark }: { id: string; isTest: boolean; canMark: boolean }) {
  const { run, disabled, note } = useAction()
  if (!canMark) return null
  return (
    <div>
      <button type="button" className={outline} disabled={disabled} onClick={() => run('/api/dashboard/leads', { id, is_test: !isTest }, isTest ? 'Back in the count.' : 'Marked as a test. It no longer counts.')}>{isTest ? 'Not a test' : 'Mark as test'}</button>
      {note}
    </div>
  )
}

export function SocialDraftActions({ id, hasErrors }: { id: string; hasErrors: boolean }) {
  const { run, disabled, note } = useAction()
  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-3">
        {!hasErrors && <button type="button" className={primary} disabled={disabled} onClick={() => run('/api/dashboard/social', { id, action: 'approve' }, 'Approved. It will post shortly.')}>Approve and post</button>}
        <button type="button" className={outline} disabled={disabled} onClick={() => run('/api/dashboard/social', { id, action: 'reject' }, 'Rejected.')}>Reject</button>
      </div>
      {note}
    </div>
  )
}
