// SERVING FROM A SUBFOLDER — a GitHub project page such as user.github.io/Repo/.
//
// The site is written for the root of a domain: its pages link to /app/, /docs/ and
// /help/, and load /site.css and /favicon.svg. Vite puts `base` in front of what it
// bundles itself, but not in front of plain links, nor in the pages docsPlugin renders or
// the files copied from public/. With a base other than '/', this puts it there: every
// root-absolute href/src in the HTML the build writes, and the page addresses in the
// search indexes. The CNAME is left out too: it names the domain the root build is for.
// With base '/' it does nothing at all.

import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { Plugin } from 'vite'

export function subpathPlugin(base: string): Plugin {
  const rest = base.replace(/^\/|\/$/g, '')
  const esc = rest.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // A root-absolute address not already under the base, and not protocol-relative.
  const attr = new RegExp(`\\b(href|src|action|data-search-index)="/(?!/|${esc}/)`, 'g')
  const json = new RegExp(`"u":"/(?!${esc}/)`, 'g')
  const fix = (name: string, text: string) =>
    name.endsWith('.html') ? text.replace(attr, `$1="${base}`)
      : name.endsWith('search-index.json') ? text.replace(json, `"u":"${base}`)
        : text
  let outDir = 'dist'
  return {
    name: 'freazykam-subpath',
    apply: 'build',
    enforce: 'post',
    configResolved(c) { outDir = c.build.outDir },
    generateBundle(_, bundle) {
      if (base === '/') return
      for (const f of Object.values(bundle)) {
        if (f.type === 'asset' && (f.fileName.endsWith('.html') || f.fileName.endsWith('search-index.json'))) {
          const text = typeof f.source === 'string' ? f.source : new TextDecoder().decode(f.source)
          f.source = fix(f.fileName, text)
        }
      }
    },
    // What public/ copies in is not in the bundle: its pages are fixed on disk.
    closeBundle() {
      if (base === '/') return
      rmSync(join(outDir, 'CNAME'), { force: true })
      for (const name of readdirSync(outDir)) {
        const p = join(outDir, name)
        if (name.endsWith('.html') && existsSync(p) && statSync(p).isFile()) writeFileSync(p, fix(name, readFileSync(p, 'utf8')))
      }
    },
  }
}
