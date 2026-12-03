// Pull the human-readable wording out of source lines so the content lint judges what a visitor reads, not code.
// extractCopy(lines) -> string[] of fragments: quoted string literals that look like prose, JSX text between tags, and
// bare text lines inside JSX. Conservative: skips imports, comments, class names, paths and single tokens.

const PROSE = /[A-Za-z]{2,}/
const TAILWIND = /(?:^|\s)(?:flex|grid|block|inline|hidden|px-|py-|p-|m-|mx-|my-|mt-|mb-|text-|bg-|border|rounded|gap-|w-|h-|max-|min-|md:|lg:|sm:|xl:|hover:|focus:|font-|items-|justify-|space-|shadow|overflow|absolute|relative|fixed|sticky|top-|left-|right-|bottom-|z-|col-|row-|object-|underline|uppercase|leading-|tracking-)/
const SKIP_VALUE = /^(?:use client|use server|[\w:.[\]%#!/-]+)$/ // one token: class name, key, path, hex, mime

export function extractCopy(lines) {
  const out = []
  for (const line of lines) {
    const l = line.trim()
    if (!l || /^(?:import\b|export\s+\*|export\s+\{[^}]*\}\s+from\b)/.test(l) || l.startsWith('//') || l.startsWith('*') || l.startsWith('/*')) continue
    for (const m of l.matchAll(/(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
      const s = m[2]
      if (s.length < 3 || !PROSE.test(s)) continue
      if (SKIP_VALUE.test(s.trim())) continue
      if (TAILWIND.test(s) && !/[.!?,]/.test(s)) continue
      out.push(s)
    }
    for (const m of l.matchAll(/>([^<>{}]{3,})</g)) if (PROSE.test(m[1])) out.push(m[1].trim())
    const bare = /^[^<>{}=;"'`]*[A-Za-z]{2,}[^<>{}=;"'`]*$/.test(l) && /\s/.test(l)
    const codey = /^(?:return|const|let|var|if|else|for|while|case|default|type|interface|function|async|await|import|export|break|continue|throw|try|catch)\b/.test(l) || /^[\w.$-]+\s*[:(]/.test(l) || /[()[\]]$/.test(l)
    if (bare && !codey) out.push(l)
  }
  return out
}

export const words = (s) => String(s).toLowerCase().replace(/[^a-z0-9\s']/g, ' ').split(/\s+/).filter(Boolean)
