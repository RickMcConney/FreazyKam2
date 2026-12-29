// The fonts themselves: that every one listed is there, licensed, and draws; and what the loader
// does for the ones opentype.js or an even-odd fill would get wrong.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { areaD, areaPathsD, FillRule, unionD } from 'clipper2-ts'
import { AVAILABLE_FONTS, DEFAULT_FONT_FAMILY, fontDef } from './fontLibrary'
import { generateTextD, isFontLoaded, loadFont, missingLetters, textGlyphRuns } from './textGenerator'
import { flattenPath } from '../cam/pathFlattener'
import { toCP } from '../cam/clipperAdapters'
import { applyTransformStep, getMultiBBox } from '../canvas/selectionUtils'

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const fileOf = (url: string) => decodeURIComponent(url).replace(/^.*fonts\//, 'public/fonts/')
const outline = AVAILABLE_FONTS.filter((f) => f.url)
const text = (fontFamily: string, t: string, fontSize = 20) => ({ type: 'text' as const, x: 0, y: 0, text: t, fontSize, fontFamily })
const rings = (d: string) => flattenPath(d, 0.01).map(toCP)
const area = (d: string, rule: FillRule) => Math.abs(areaPathsD(unionD(rings(d), [], rule, 4)))

beforeAll(async () => {
  vi.stubGlobal('fetch', async (u: string) => new Response(readFileSync(fileOf(u))))
  await Promise.all(outline.map((f) => loadFont(f.family)))
})
afterAll(() => { vi.unstubAllGlobals() })

describe('every font in the list', () => {
  const licenses = readFileSync('public/fonts/LICENSES.txt', 'utf8')
  it.each(AVAILABLE_FONTS.map((f) => [f.family, f] as const))('%s is served by the app, with its licence', (_, f) => {
    const file = fileOf((f.url ?? f.svg)!)
    expect(existsSync(file)).toBe(true)
    expect(licenses).toContain(`\n${file.replace('public/fonts/', '')}\n`)
  })
  it.each(outline.map((f) => [f.family]))('%s draws every letter and digit, its capitals as tall as asked', (family) => {
    expect(isFontLoaded(family)).toBe(true)
    expect(missingLetters(family, LETTERS)).toEqual([])
    expect(textGlyphRuns(text(family, LETTERS))!.filter((g) => !g.d)).toEqual([])
    const h = getMultiBBox([generateTextD(text(family, 'H'))])!
    expect(h.maxY).toBeGreaterThan(19)
    expect(h.maxY).toBeLessThan(21)
  })
})

it.each(AVAILABLE_FONTS.filter((f) => f.category === 'Stencil').map((f) => [f.family]))('%s has no loose middle in any letter', (family) => {
  const loose = [...LETTERS, '&'].filter((ch) =>
    unionD(rings(generateTextD(text(family, ch, 100))), [], FillRule.NonZero, 4).some((r) => areaD(r) < -0.01))
  expect(loose).toEqual([])
})

describe('letters that run into each other', () => {
  it.each([['Pacifico'], ['Satisfy'], ['Lobster'], ['Dancing Script']])('%s comes out as one outline, with no holes where they overlap', (family) => {
    const loose = textGlyphRuns(text(family, 'Hamburg'))!
    const d = generateTextD(text(family, 'Hamburg'))
    expect(area(d, FillRule.EvenOdd)).toBeCloseTo(area(d, FillRule.NonZero), 2)
    expect(flattenPath(d, 0.01).length).toBeLessThan(loose.reduce((n, g) => n + flattenPath(g.d, 0.01).length, 0))
  })
  // From the code before letters were merged: what does not overlap must not move by a digit.
  // (Hershey's A and R do overlap: their serifs, by a third of a square millimetre.)
  it.each([
    ['Roboto', 'AVATAR Hamburg fi 0123 &', '884ed16bbba79abe'],
    ['Open Sans', 'AVATAR Hamburg fi 0123 &', 'fadd6f7cb838ea8e'],
    ['Roboto Mono', 'AVATAR Hamburg fi 0123 &', '0e0f5f0b168da432'],
    ['AV Hershey Simplex Light', 'AVATAR Hamburg fi 0123 &', 'c3c9b8b885e2dde3'],
    ['AV Hershey Complex Heavy', 'Hamburg fi 0123 &', '772c5dda7b76262d'],
  ])('%s is drawn exactly as before', (family, words, hash) => {
    const d = generateTextD({ ...text(family, words), x: 3, y: 4 })
    expect(createHash('sha256').update(d).digest('hex').slice(0, 16)).toBe(hash)
  })
})

describe('a font that is not here', () => {
  const path = (family: string) => ({ id: 'p', name: 'Text', d: 'M0,0 L10,0 L10,20 Z', visible: true, color: '#000', shapeParams: text(family, 'I') })
  it.each([['Nowhere Sans'], ['Times New Roman']])('%s: resizing scales the letters there are', (family) => {
    const r = applyTransformStep(path(family), { kind: 'scale', sx: 2, sy: 2, ax: 0, ay: 0 })
    expect(getMultiBBox([r.d])).toMatchObject({ width: 20, height: 40 })
    expect(r.shapeParams).toMatchObject({ fontFamily: family, fontSize: 40 })
  })
  it('a text in a font that was replaced is drawn in the one that took its place', () => {
    expect(fontDef('Times New Roman')?.family).toBe('Tinos')
    expect(generateTextD(text('Times New Roman', 'Ab'))).toBe(generateTextD(text('Tinos', 'Ab')))
    expect(generateTextD(text('Times New Roman', 'Ab'))).not.toBe(generateTextD(text(DEFAULT_FONT_FAMILY, 'Ab')))
  })
  it('Comic Sans text keeps the size it was drawn at, not the size it was asked for', () => {
    expect(getMultiBBox([generateTextD(text('Comic Sans MS', 'H'))])!.maxY).toBeCloseTo(20 * 1554 / 2257, 0)
  })
  it('letters a font lacks are named', () => {
    expect(missingLetters('Lato', 'Zażółć')).toEqual(['ż', 'ł', 'ć'])
  })
})
