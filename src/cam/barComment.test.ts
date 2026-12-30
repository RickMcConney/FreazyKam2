import { describe, it, expect } from 'vitest'
import { barComment, barFrame, barMismatch, barOf, readBarComment, type JobBar } from './barComment'
import { DEFAULT_ROTARY, normalizeRotary, rotaryFrame, type RotaryStock } from './rotary'
import { MAX_GCODE_LINE } from './gcode'

const bar = (more: Partial<RotaryStock> = {}) => normalizeRotary({ ...DEFAULT_ROTARY, lengthMM: 112, sizeMM: 36, ...more })!
const told = (a: JobBar, b: JobBar | null) => barMismatch(a, b, String, 'mm')

describe('the bar in a program\'s head', () => {
  it('names the bar and its zero', () => {
    expect(barComment(barOf(bar()))).toBe('Rotary bar: ROUND DIA=36 LEN=112 AXIS=X ZERO=25 Z0=CENTRE MM')
  })
  it('reads back as it was written, in either comment style and among other lines', () => {
    for (const b of [bar(), bar({ shape: 'square', axis: 'y', zZero: 'surface', sizeMM: 38.1, zeroAt: 'tail' })])
      for (const wrap of [(s: string) => `(${s})`, (s: string) => `; ${s}`])
        expect(readBarComment(`(job)\r\n${wrap(barComment(barOf(b)))}\r\nG21\r\n`)).toEqual(barOf(b))
  })
  it('is not found in a program that has none, or names a bar of no size', () => {
    expect(readBarComment('(Stock: XMIN=0 XMAX=300 YMIN=0 YMAX=200 ZMIN=-18 ZMAX=0)\nG21')).toBeNull()
    expect(readBarComment('(Rotary bar: ROUND DIA=0 LEN=112 AXIS=X ZERO=25 Z0=CENTRE MM)')).toBeNull()
  })
  it('fits the line a controller takes', () => {
    expect(barComment(barOf(bar({ shape: 'square', sizeMM: 123.45, lengthMM: 1234.56, zeroInMM: 600.12, zZero: 'surface' }))).length + 2).toBeLessThanOrEqual(MAX_GCODE_LINE)
  })
  it('places the program as the project\'s own bar does, whichever way the machine\'s axes run', () => {
    for (const dir of ['right', 'up', 'left', 'down'] as const) for (const axis of ['x', 'y'] as const) for (const zeroAt of ['chuck', 'middle', 'tail'] as const)
      expect(barFrame(barOf(bar({ axis, zeroAt })), dir)).toEqual(rotaryFrame(bar({ axis, zeroAt }), dir))
  })
})

describe('a job for another bar than the open project\'s', () => {
  const job = barOf(bar())
  it('says nothing for the same bar, to the rounding of the comment', () => {
    expect(told(job, barOf(bar({ sizeMM: 36.004 })))).toBeNull()
  })
  it('names both bars', () => {
    const said = told(job, barOf(bar({ sizeMM: 50, lengthMM: 200 })))!
    expect(said).toContain('Ø36 × 112 mm'); expect(said).toContain('Ø50 × 200 mm'); expect(said).toContain('Probe Z')
  })
  it('tells a square bar from a round one of its size', () => {
    expect(told(job, barOf(bar({ shape: 'square' })))).toContain('36 square')
  })
  it('names both zeros when only those differ', () => {
    const said = told(job, barOf(bar({ zZero: 'surface' })))!
    expect(said).toContain('Z0 on the centreline'); expect(said).toContain('Z0 on the surface')
    expect(told(job, barOf(bar({ zeroInMM: 20 })))).toContain('30 mm from the chuck end')
    expect(told(job, barOf(bar({ axis: 'y' })))).toContain('Y0')
  })
  it('says so when the project has flat stock', () => {
    expect(told(job, null)).toContain('flat stock')
  })
})
