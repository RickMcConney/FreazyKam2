// Puts the MCP server (mcp/) in one file for the app to carry, with the licences of what went
// into it. Run by the build scripts; mcp/ needs its `npm ci` first.

const esbuild = require('esbuild')
const fs = require('fs')
const path = require('path')

const mcp = path.join(__dirname, '..', 'mcp')
const out = path.join(__dirname, 'dist', 'mcp')

const { metafile } = esbuild.buildSync({
  entryPoints: [path.join(mcp, 'src', 'server.ts')],
  outfile: path.join(out, 'dist', 'server.mjs'),
  absWorkingDir: mcp,
  bundle: true, platform: 'node', format: 'esm', target: 'node20', metafile: true, logLevel: 'warning',
  // Some of its packages are CommonJS and call require, which an ES module does not have.
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
})

// The server reads its version from here.
const { name, version, license } = require(path.join(mcp, 'package.json'))
fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify({ name, version, license, type: 'module' }, null, 2))

const packages = [...new Set(Object.keys(metafile.inputs).flatMap((f) => /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(f)?.[1] ?? []))].sort()
const notices = packages.map((dir) => {
  const at = path.join(mcp, dir)
  const p = require(path.join(at, 'package.json'))
  const file = fs.readdirSync(at).find((f) => /^licen[cs]e/i.test(f))
  if (!file) throw new Error(`${p.name} has no licence file to pass on`)
  return `${p.name} ${p.version} (${p.license})\n\n${fs.readFileSync(path.join(at, file), 'utf8').trim()}`
})
fs.writeFileSync(path.join(out, 'LICENSES.txt'), `The FreazyKam MCP server includes these packages.\n\n${notices.join(`\n\n${'-'.repeat(72)}\n\n`)}\n`)
console.log(`MCP server ${version}, with ${packages.length} packages`)
