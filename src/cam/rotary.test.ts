import { describe, it, expect } from 'vitest'
import { DEFAULT_ROTARY, fitMargins, normalizeRotary, rotaryBox, rotaryFrame, rotarySweptRadiusMM, rotaryZOffsetMM, rotaryZeroMM, workOriginXY, wrongStock, type RotaryStock } from './rotary'
import { opsAffectedByStockChange } from './stockDependents'
import type { AnyOperation } from '../store/toolpathStore'

const FLAT = { widthMM: 300, heightMM: 200, thicknessMM: 18, origin: 'bottom-left', zOrigin: 'top' } as const
const bar = (over: Partial<RotaryStock> = {}): RotaryStock => ({ ...DEFAULT_ROTARY, flat: { ...FLAT }, ...over })

describe('rotary stock on the drawing', () => {
  it('lies along the machine axis it is on, whichever way that axis runs on the drawing', () => {
    expect(rotaryBox(bar(), 'right')).toMatchObject({ widthMM: 200, heightMM: 50, thicknessMM: 50, origin: 'mid-left' })
    expect(rotaryBox(bar({ axis: 'y' }), 'right')).toMatchObject({ widthMM: 50, heightMM: 200, origin: 'bottom-center' })
    expect(rotaryBox(bar(), 'up')).toMatchObject({ widthMM: 50, heightMM: 200 })
  })
  it('puts the work zero on the centreline, clear of what is held', () => {
    expect(rotaryZeroMM(bar())).toBe(25)
    expect(rotaryZeroMM(bar({ zeroAt: 'tail' }))).toBe(175)
    expect(rotaryZeroMM(bar({ zeroAt: 'tail', tailstock: false }))).toBe(200)
    expect(rotaryZeroMM(bar({ zeroInMM: 5000 }))).toBe(100)
    expect(workOriginXY('mid-left', 200, 50, bar())).toEqual({ x: 25, y: 25 })
    expect(workOriginXY('bottom-left', 300, 200, null)).toEqual({ x: 0, y: 0 })
  })
  it('sweeps its corners when it is square, and states Z from the centreline or the surface', () => {
    expect(rotarySweptRadiusMM(bar())).toBe(25)
    expect(rotarySweptRadiusMM(bar({ shape: 'square' }))).toBeCloseTo(35.355, 3)
    expect(rotaryZOffsetMM(bar())).toBe(25)
    expect(rotaryZOffsetMM(bar({ zZero: 'surface' }))).toBe(0)
    expect(rotaryZOffsetMM(bar({ shape: 'square', zZero: 'surface' }))).toBeCloseTo(10.355, 3)
  })
  it('counts A back where the machine axis runs from the tail to the chuck', () => {
    expect(rotaryFrame(bar(), 'right')).toMatchObject({ across: true, aSign: 1, zeroMM: 25, sweptMM: 25 })
    expect(rotaryFrame(bar(), 'left').aSign).toBe(-1)
  })
})

describe('a rotary stock read back', () => {
  it('is made whole, bad values and missing ones taking their defaults', () => {
    expect(normalizeRotary({ shape: 'hexagon', lengthMM: -4, sizeMM: 'x', axis: 'y' })).toMatchObject({ shape: 'round', lengthMM: 200, sizeMM: 50, axis: 'y', tailstock: true, flat: { widthMM: 300 } })
    expect(normalizeRotary(null)).toBeNull()
  })
  it('never holds more than nine tenths of the bar', () => {
    const f = fitMargins(bar({ lengthMM: 20, chuckMM: 30, tailMM: 10 }))
    expect(f.chuckMM + f.tailMM).toBeCloseTo(18)
    expect(f.chuckMM / f.tailMM).toBeCloseTo(3)
  })
})

describe('what suits which stock', () => {
  it('keeps a board\'s cuts off a bar and a bar\'s off a board, and leaves drawing alone', () => {
    expect(wrongStock('pocket', true)).toMatch(/flat stock/)
    expect(wrongStock('rotary3d', false)).toMatch(/rotary stock/)
    for (const f of ['pocket', 'offset']) expect(wrongStock(f, false)).toBeNull()
    for (const f of ['rotary3d', 'revolve', 'offset']) expect(wrongStock(f, true)).toBeNull()
  })
  it('makes a carve again for another bar, but not for another work zero', () => {
    const op = { type: 'rotary3d' } as AnyOperation
    const dims = (rotary: RotaryStock) => ({ widthMM: 1, heightMM: 1, thicknessMM: 1, origin: 'mid-left', rotary })
    const again = (to: RotaryStock) => opsAffectedByStockChange([op], dims(bar()), dims(to)).length
    expect([bar({ sizeMM: 60 }), bar({ shape: 'square' }), bar({ tailstock: false })].map(again)).toEqual([1, 1, 1])
    expect([bar({ zeroAt: 'middle' }), bar({ zZero: 'surface' }), bar({ zeroInMM: 3 })].map(again)).toEqual([0, 0, 0])
  })
})
