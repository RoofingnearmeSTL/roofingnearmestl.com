'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

// Owner-only upload card for manual exports (GA4 CSV, Google Ads / Keyword Planner, Meta CSV, Local Falcon CSV, Ahrefs TSV)
// before the API keys exist. Posts multipart/form-data to /api/dashboard/import with the x-cockpit header the route checks
// (src/lib/cockpit/auth.ts). Name, email, phone and address columns are dropped on the server before anything is stored.

type FileReport = { name: string; ok: boolean; kind?: string; rows: number; dropped_columns: string[]; error?: string }

const btn = 'inline-flex min-h-11 items-center justify-center rounded-full bg-brand-ink px-5 text-sm font-bold text-white hover:bg-brand-ink-dark disabled:opacity-60'
const field = 'mt-1 block min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-base font-normal'

export default function ImportUpload() {
  const router = useRouter()
  const [files, setFiles] = useState<File[]>([])
  const [date, setDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [report, setReport] = useState<{ upserted: number; files: FileReport[] } | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (files.length === 0) return
    setBusy(true)
    setError(null)
    setReport(null)
    const form = new FormData()
    for (const f of files.slice(0, 10)) form.append('file', f)
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) form.append('date', date)
    try {
      const res = await fetch('/api/dashboard/import', { method: 'POST', headers: { 'x-cockpit': '1' }, body: form, credentials: 'same-origin' })
      const body = (await res.json().catch(() => ({}))) as { upserted?: number; files?: FileReport[]; error?: string; setup?: string }
      if (res.status === 403 && body.error === 'owner_only') setError('Only the owner can upload exports.')
      else if (res.status === 503) setError('The database is not set up yet.')
      else if (Array.isArray(body.files)) {
        setReport({ upserted: Number(body.upserted ?? 0), files: body.files })
        router.refresh()
      } else setError(body.error === 'no file' ? 'Choose a file first.' : 'The upload did not work. Try again.')
    } catch {
      setError('Could not reach the server. Check your connection and try again.')
    }
    setBusy(false)
  }

  return (
    <form onSubmit={submit} className="rounded-xl border border-zinc-200 bg-white p-4" aria-label="Upload a report export">
      <h3 className="text-lg font-black">Upload a report export</h3>
      <p className="mt-1 text-sm text-zinc-700">GA4, Google Ads, Keyword Planner, Meta, Local Falcon (CSV) or Ahrefs (TSV). Up to 10 files, 5 MB each. Columns with names, emails, phones or addresses are dropped before anything is saved.</p>
      <label htmlFor="import-files" className="mt-3 block text-sm font-bold">Export files</label>
      <input id="import-files" type="file" multiple accept=".csv,.tsv,text/csv,text/tab-separated-values" className={field}
        onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
      <label htmlFor="import-date" className="mt-3 block text-sm font-bold">Date (only if the export has none inside)</label>
      <input id="import-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} />
      <button type="submit" className={`${btn} mt-3`} disabled={busy || files.length === 0}>{busy ? 'Uploading...' : 'Upload'}</button>
      {error && <p role="alert" className="mt-2 text-sm text-red-800">{error}</p>}
      {report && (
        <div role="status" className="mt-3 text-sm">
          <p className="font-bold">{report.upserted} rows saved.</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {report.files.map((f, i) => (
              <li key={i} className={f.ok ? 'text-zinc-800' : 'text-red-800'}>
                {f.name}: {f.ok ? `${f.kind ?? 'export'}, ${f.rows} rows` : `not imported (${f.error ?? 'unknown format'})`}
                {f.dropped_columns.length > 0 && <> · dropped columns: {f.dropped_columns.join(', ')}</>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  )
}
