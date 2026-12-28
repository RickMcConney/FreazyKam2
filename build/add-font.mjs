// Adds fonts to the Text tool's library: node build/add-font.mjs <fontsource id>[:weight] …
//
// Run by hand, by a developer, and its output is committed. The app and the site build never
// fetch a font from anywhere but the app's own origin, so nobody's browser reports to a font host.
// It downloads the Fontsource package from npm, copies the Latin WOFF to public/fonts/ and puts
// its licence in public/fonts/LICENSES.txt. List the font in src/shapes/fontLibrary.ts afterwards.
//
// Version 5 of the packages: version 6 has only WOFF2, which opentype.js cannot read.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = fileURLToPath(new URL('../public/fonts/', import.meta.url))
const LICENSES = join(OUT, 'LICENSES.txt')
const RULE = '\n' + '='.repeat(78) + '\n\n'

// One section per font file, headed by its name; adding a font again replaces its section.
const [intro, ...old] = existsSync(LICENSES)
  ? readFileSync(LICENSES, 'utf8').split(RULE)
  : ['Fonts served with FreazyKam, for its Text tool. Each is under the licence below it.\n']
const sections = new Map(old.map((s) => [s.split('\n', 1)[0], s]))

for (const arg of process.argv.slice(2)) {
  const [id, weight = '400'] = arg.split(':')
  if (!/^[a-z0-9-]+$/.test(id) || !/^\d{3}$/.test(weight)) throw new Error(`Not a font id: ${arg}`)
  const dir = mkdtempSync(join(tmpdir(), 'add-font-'))
  try {
    const tgz = execFileSync('npm', ['pack', `@fontsource/${id}@5`, '--silent', '--pack-destination', dir], { encoding: 'utf8' }).trim()
    execFileSync('tar', ['-xzf', join(dir, tgz), '-C', dir])
    const pkg = join(dir, 'package')
    const file = `${id}-latin-${weight}-normal.woff`
    copyFileSync(join(pkg, 'files', file), join(OUT, file))
    sections.set(file, `${file}\n\n${readFileSync(join(pkg, 'LICENSE'), 'utf8').trim()}\n`)
    console.log(file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
writeFileSync(LICENSES, [intro, ...[...sections].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, s]) => s)].join(RULE))
