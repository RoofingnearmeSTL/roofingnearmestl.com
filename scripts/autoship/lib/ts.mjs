// Loads a .ts source file from the repo (transpiled with the TypeScript compiler that is already a devDependency) so the
// scripts reuse the real code (content-lint, facts, stores) instead of a copy. Pure/local: only the modules listed in
// `external` (default: Supabase's client) and node: built-ins may be required; everything else must be a relative or @/ import.
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import ts from 'typescript'

const EXTS = ['', '.ts', '.tsx', '/index.ts']
const realRequire = createRequire(import.meta.url)

function resolveFile(base) {
  for (const ext of EXTS) {
    const p = base + ext
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p
  }
  return null
}

export function loadTs(file, { root = process.cwd(), external = ['@supabase/supabase-js'], mocks = {}, cache = new Map() } = {}) {
  function load(abs) {
    if (cache.has(abs)) return cache.get(abs).exports
    const code = ts.transpileModule(fs.readFileSync(abs, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText
    const mod = { exports: {} }
    cache.set(abs, mod)
    const fn = vm.runInThisContext('(function (exports, require, module, process) {' + code + '\n})', { filename: abs })
    const req = (name) => {
      if (Object.prototype.hasOwnProperty.call(mocks, name)) return mocks[name]
      if (name.startsWith('./') || name.startsWith('../')) {
        const f = resolveFile(path.resolve(path.dirname(abs), name))
        if (!f) throw new Error('Cannot resolve ' + name)
        return load(f)
      }
      if (name.startsWith('@/')) {
        const f = resolveFile(path.join(root, 'src', name.slice(2)))
        if (!f) throw new Error('Cannot resolve ' + name)
        return load(f)
      }
      if (name.startsWith('node:') || external.includes(name)) return realRequire(name)
      throw new Error('Unexpected import: ' + name)
    }
    fn(mod.exports, req, mod, process)
    return mod.exports
  }
  return load(path.isAbsolute(file) ? file : path.join(root, file))
}
