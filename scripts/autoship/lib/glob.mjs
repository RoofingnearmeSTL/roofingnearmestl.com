// Tiny glob matcher for repo-relative paths: ** any depth, * one segment (no slash), ? one character.
const cache = new Map()
export function globToRegExp(glob) {
  if (cache.has(glob)) return cache.get(glob)
  let re = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?' } else re += '.*'
      } else re += '[^/]*'
    } else if (c === '?') re += '[^/]'
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  const out = new RegExp(`^${re}$`)
  cache.set(glob, out)
  return out
}
export const matchesAny = (p, globs) => globs.some((g) => globToRegExp(g).test(p))
