// Parse a unified diff (git diff / git diff --no-color -M) into per-file facts the gates use. Pure: text in, data out.
// Each file: { path, oldPath, status: added|deleted|modified|renamed, binary, added: string[], removed: string[], addedCount, removedCount, mode, bytes }
// (bytes: the new size of a binary file when the diff was made with --binary; null otherwise)
// A file the diff cannot describe (binary) is kept with binary: true and no lines.

const unquote = (s) => {
  const t = s.trim()
  if (t.startsWith('"') && t.endsWith('"')) {
    try { return JSON.parse(t) } catch { return t.slice(1, -1) }
  }
  return t
}
const stripPrefix = (p) => (p === '/dev/null' ? null : p.replace(/^[ab]\//, ''))

export function parseDiff(text) {
  const files = []
  let cur = null
  const lines = String(text ?? '').split('\n')
  let inHunk = false
  for (const raw of lines) {
    if (raw.startsWith('diff --git ')) {
      const m = /^diff --git (".*?"|\S+) (".*?"|\S+)$/.exec(raw)
      const a = m ? stripPrefix(unquote(m[1])) : null
      const b = m ? stripPrefix(unquote(m[2])) : null
      cur = { path: b ?? a ?? '', oldPath: a, status: 'modified', binary: false, added: [], removed: [], addedCount: 0, removedCount: 0, mode: null, bytes: null }
      files.push(cur)
      inHunk = false
      continue
    }
    if (!cur) continue
    if (!inHunk) {
      if (raw.startsWith('new file mode')) { cur.status = 'added'; cur.mode = raw.slice(14).trim() }
      else if (raw.startsWith('new mode ')) cur.mode = raw.slice(9).trim()
      else if (raw.startsWith('deleted file mode')) cur.status = 'deleted'
      else if (raw.startsWith('rename from ')) { cur.status = 'renamed'; cur.oldPath = unquote(raw.slice(12)) }
      else if (raw.startsWith('rename to ')) cur.path = unquote(raw.slice(10))
      else if (raw.startsWith('Binary files') || raw.startsWith('GIT binary patch')) cur.binary = true
      // a --binary patch states the new file's full size first as "literal <bytes>" (a "delta" gives no file size)
      else if (cur.binary && cur.bytes === null && /^(?:literal|delta) \d+$/.test(raw)) cur.bytes = raw.startsWith('literal ') ? Number(raw.slice(8)) : -1
      else if (raw.startsWith('--- ')) { const p = stripPrefix(unquote(raw.slice(4))); if (p === null && cur.status === 'modified') cur.status = 'added' }
      else if (raw.startsWith('+++ ')) { const p = stripPrefix(unquote(raw.slice(4))); if (p === null) cur.status = 'deleted'; else cur.path = p }
      else if (raw.startsWith('@@')) inHunk = true
      continue
    }
    if (raw.startsWith('@@')) continue
    if (raw.startsWith('+')) { cur.added.push(raw.slice(1)); cur.addedCount++ }
    else if (raw.startsWith('-')) { cur.removed.push(raw.slice(1)); cur.removedCount++ }
  }
  return files
}

export const totalChangedLines = (files) => files.reduce((n, f) => n + f.addedCount + f.removedCount, 0)

// The diff without the base85 data of binary patches (the critic reads text, not image bytes).
export function stripBinary(text) {
  const out = []
  let skipping = false
  for (const line of String(text ?? '').split('\n')) {
    if (line.startsWith('diff --git ')) skipping = false
    if (line.startsWith('GIT binary patch')) { out.push('(binary file contents not shown)'); skipping = true; continue }
    if (!skipping) out.push(line)
  }
  return out.join('\n')
}
