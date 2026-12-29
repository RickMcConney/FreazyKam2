// Picking an installed font. The browser's side is stubbed; the font files are real.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { useUIStore } from '../store/uiStore'
import * as store from './ownFontStore'
import { addSystemFont, hasSystemFonts, listSystemFonts, readSystemFont } from './systemFonts'

const RYE = readFileSync('public/fonts/rye-latin-400-normal.woff')
const font = (fullName: string, blob: Blob = new Blob([RYE])) =>
  ({ fullName, family: fullName, style: 'Regular', postscriptName: fullName, blob: async () => blob })
const said = () => useUIStore.getState().statusMessage?.text ?? ''

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('the fonts on this computer', () => {
  it('are not offered where the browser has no way to read them', () => {
    expect(hasSystemFonts()).toBe(false)
  })
  it('are listed by name, without the system\'s private ones', async () => {
    vi.stubGlobal('queryLocalFonts', async () => [font('Zapfino'), font('.SF NS'), font('Arial')])
    expect(hasSystemFonts()).toBe(true)
    expect((await listSystemFonts())!.map((f) => f.fullName)).toEqual(['Arial', 'Zapfino'])
  })
  it.each([['refuses', async () => { throw new Error('denied') }], ['gives an empty list', async () => []]])('says so when the browser %s', async (_, query) => {
    vi.stubGlobal('queryLocalFonts', query)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await listSystemFonts()).toBeNull()
    expect(said()).toMatch(/no access/)
  })
  it('one that is picked is kept as the user\'s own, by the name in it', async () => {
    const put = vi.spyOn(store, 'storeOwnFont').mockResolvedValue()
    expect(await addSystemFont(font('Rye'))).toBe('own:Rye Regular')
    expect(put.mock.calls[0][0]).toBe('Rye Regular')
  })
  it('one the app cannot draw with is refused by name', async () => {
    const put = vi.spyOn(store, 'storeOwnFont').mockResolvedValue()
    const bad = font('Emoji', new Blob(['nonsense']))
    expect(await readSystemFont(bad)).toBeNull()
    expect(await addSystemFont(bad)).toBeNull()
    expect(said()).toMatch(/Could not add Emoji/)
    expect(put).not.toHaveBeenCalled()
  })
})
