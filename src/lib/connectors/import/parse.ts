// Parsing helpers for Mike's manual exports: text decoding (UTF-8 with or without BOM, UTF-16 with or without BOM),
// delimited parsing with quotes, and number cleanup. Pure functions; nothing here touches a network or a database.

export function decodeText(bytes: Uint8Array): string {
  const b = Buffer.from(bytes)
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le')
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) {
    const sw = Buffer.from(b.subarray(2))
    sw.swap16()
    return sw.toString('utf16le')
  }
  if (b.length >= 4 && b[1] === 0 && b[3] === 0) return b.toString('utf16le') // UTF-16LE without a BOM
  let t = b.toString('utf8')
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1)
  return t
}

export function detectDelimiter(headerLine: string): string {
  const tabs = (headerLine.match(/\t/g) ?? []).length
  const commas = (headerLine.match(/,/g) ?? []).length
  return tabs > commas ? '\t' : ','
}

// RFC 4180-style parser: quoted fields, doubled quotes, newlines inside quotes. Returns rows of cells.
export function parseDelimited(text: string, delim: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++ } else q = false
      } else cell += c
    } else if (c === '"') q = true
    else if (c === delim) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''
      rows.push(row); row = []
    } else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.filter((r) => r.some((x) => x.trim() !== ''))
}

// "4,268" -> 4268, "21.59%" -> 0.2159, "$1.5" -> 1.5, " --" / "" / "n/a" -> null.
export function parseNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null
  let t = raw.trim()
  if (t === '' || /^-+$/.test(t) || /^n\/?a$/i.test(t)) return null
  const pct = t.endsWith('%')
  t = t.replace(/[%$,\s]/g, '')
  if (!/^-?\d*\.?\d+(e[-+]?\d+)?$/i.test(t)) return null
  const n = Number(t)
  if (!Number.isFinite(n)) return null
  return pct ? Math.round(n * 100000) / 10000000 : n
}

export function snake(s: string): string {
  return s.replace(/%/g, ' pct ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase().slice(0, 60)
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

// "November 16, 2026 - November 28, 2026" -> { start, end } (YYYY-MM-DD) or null.
export function parseDateRange(line: string): { start: string; end: string } | null {
  const re = /([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/g
  const found: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(line))) {
    const mi = MONTHS.indexOf(m[1].toLowerCase())
    if (mi >= 0) found.push(`${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`)
  }
  return found.length >= 2 ? { start: found[0], end: found[1] } : null
}

export function validIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}
