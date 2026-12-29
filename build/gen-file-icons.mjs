// Makes the Mac (.icns) and Windows (.ico) icons of .fkam and .fkset files from the SVGs in
// desktop/resources. electron-builder finds them there by name; Linux uses the SVGs themselves.
// Run it after changing an SVG, from the repo root, on a Mac (for iconutil) with Chrome:
//   node build/gen-file-icons.mjs
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'

const dir = 'desktop/resources'
const ICO = [16, 24, 32, 48, 64, 128, 256]
const ICNS = [16, 32, 128, 256, 512] // each at 1x and 2x

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } })
const tmp = mkdtempSync(join(tmpdir(), 'file-icons-'))

for (const name of ['fkam', 'fkset']) {
  const src = `data:image/svg+xml;base64,${readFileSync(join(dir, `${name}.svg`)).toString('base64')}`
  const png = new Map()
  for (const size of new Set([...ICO, ...ICNS.flatMap((s) => [s, s * 2])])) {
    await page.setContent(`<body style="margin:0"><img src="${src}" style="display:block;width:${size}px;height:${size}px">`)
    png.set(size, await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }))
  }

  const set = join(tmp, `${name}.iconset`)
  mkdirSync(set)
  for (const s of ICNS) {
    writeFileSync(join(set, `icon_${s}x${s}.png`), png.get(s))
    writeFileSync(join(set, `icon_${s}x${s}@2x.png`), png.get(s * 2))
  }
  execFileSync('iconutil', ['-c', 'icns', set, '-o', join(dir, `${name}.icns`)])

  // An .ico is a 6-byte header, 16 bytes per picture, then the PNGs. A size of 256 is written as 0.
  const head = Buffer.alloc(6 + 16 * ICO.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(ICO.length, 4)
  let at = head.length
  ICO.forEach((size, i) => {
    const o = 6 + 16 * i
    head[o] = head[o + 1] = size % 256
    head.writeUInt16LE(1, o + 4)
    head.writeUInt16LE(32, o + 6)
    head.writeUInt32LE(png.get(size).length, o + 8)
    head.writeUInt32LE(at, o + 12)
    at += png.get(size).length
  })
  writeFileSync(join(dir, `${name}.ico`), Buffer.concat([head, ...ICO.map((s) => png.get(s))]))
}

await browser.close()
rmSync(tmp, { recursive: true })
