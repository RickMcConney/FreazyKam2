import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import { AVAILABLE_FONTS } from './fontLibrary'
import { buildPreviewSVG } from './fontPreview'
import { getFont, loadFont } from './textGenerator'

const fonts = AVAILABLE_FONTS.filter((f) => f.url)
beforeAll(async () => {
  vi.stubGlobal('fetch', async (u: string) => new Response(readFileSync(decodeURIComponent(u).replace(/^.*fonts\//, 'public/fonts/'))))
  await Promise.all(fonts.map((f) => loadFont(f.family)))
})
afterAll(() => { vi.unstubAllGlobals() })

describe('the preview in the font list', () => {
  // One bad number and the browser drops the rest of the path: "Hello" in Big Shoulders Stencil showed "He".
  it.each(fonts.map((f) => [f.family]))('%s previews every letter, with no coordinate that is not a number', (family) => {
    for (const text of ['Hello', 'AaBbCc', 'The quick brown fox', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0123456789']) {
      const svg = buildPreviewSVG(getFont(family), text, false)
      expect(svg).toContain('<path')
      expect(svg).not.toMatch(/NaN|undefined|Infinity/)
    }
  })
})
