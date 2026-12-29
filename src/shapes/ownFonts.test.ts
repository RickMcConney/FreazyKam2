// Which files are taken as a font, and what a text does whose own font is not here. Storing them is
// IndexedDB, which node has none of.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { allFonts, fontDef, fontLabel, ownFontFamily, setOwnFonts } from './fontLibrary'
import { checkFontFile } from './ownFonts'
import { forgetFont, generateTextD, isFontLoaded, loadFont } from './textGenerator'
import * as store from './ownFontStore'

const bytesOf = (path: string) => new Uint8Array(readFileSync(path)).buffer
const ascii = (s: string) => new TextEncoder().encode(s.padEnd(64, '\0')).buffer as ArrayBuffer
const RYE = 'public/fonts/rye-latin-400-normal.woff'

afterEach(() => { vi.restoreAllMocks(); setOwnFonts([]) })

describe('a font file', () => {
  it('goes by the name in it, not the file\'s', () => {
    expect(checkFontFile(bytesOf('public/fonts/Roboto-Regular.ttf'), 'x.ttf')).toBe('Roboto Regular')
  })
  it.each([
    ['WOFF2', ascii('wOF2'), /WOFF2/], ['a collection', ascii('ttcf'), /several fonts/],
    ['no font', ascii('hello'), /cannot read/], ['an empty file', new ArrayBuffer(0), /cannot read/],
    ['a font cut short', bytesOf(RYE).slice(0, 3000), /cannot read|no letters/],
    ['one too large', new ArrayBuffer(10 * 1024 * 1024 + 1), /10 MB/],
  ])('%s is refused, saying why', (_, bytes, why) => {
    expect(() => checkFontFile(bytes, 'x.ttf')).toThrow(why)
  })
})

describe('a text in one of the user\'s own fonts', () => {
  const family = ownFontFamily('My Rye')
  const d = () => generateTextD({ type: 'text', x: 0, y: 0, text: 'Rye', fontSize: 10, fontFamily: family })

  it('is drawn in it once it is read from the store, and not when it is deleted', async () => {
    vi.spyOn(store, 'listOwnFonts').mockImplementation(async () => setOwnFonts([family]))
    vi.spyOn(store, 'readOwnFont').mockResolvedValue(bytesOf(RYE))
    await loadFont(family)
    expect(isFontLoaded(family)).toBe(true)
    expect(d()).not.toBe('')
    expect(allFonts()[0]).toMatchObject({ family, label: 'My Rye', category: 'My fonts' })
    setOwnFonts([]); forgetFont(family)
    expect(isFontLoaded(family)).toBe(false)
  })
  it('names the font when it is not here, without the prefix', async () => {
    await loadFont(family)
    expect(fontDef(family)).toBeUndefined()
    expect(fontLabel(family)).toBe('My Rye')
  })
})
