import { describe, it, expect } from 'vitest'
import { carveBarOutline, programBarOutline } from './barCut'
import type { ToolSurface } from './rotaryField'
import type { MotionSegment } from '../store/toolpathStore'
import { runToEnd } from '../util/slices'

const flat = (R: number): ToolSurface => ({ R, f: new Float32Array(514) })
const BAR = { shape: 'round' as const, lengthMM: 100, sizeMM: 40 }
// The generators' layout: X and Y on the centreline, Z from the bar's outside.
const move = (u: number, r: number, a: number, more: Partial<MotionSegment> = {}, across = true): MotionSegment =>
  ({ x: across ? u : 20, y: across ? 20 : u, z: r - 20, a, rapid: false, ...more })
const at = (o: { duMM: number }, u: number) => Math.round(u / o.duMM)

describe('what a rotary toolpath takes off the bar, from the side', () => {
  for (const across of [true, false]) it(`is a groove as deep as the turn went and as wide as the tool, bar ${across ? 'across' : 'up'} the drawing`, () => {
    const segs = [move(50, 25, 0, { rapid: true }, across), move(50, 12, 0, {}, across), move(50, 12, 360, {}, across)]
    const o = runToEnd(carveBarOutline(segs, () => flat(3), BAR, across))
    for (const u of [48, 50, 52]) { expect(o.hi[at(o, u)]).toBeCloseTo(12, 1); expect(o.lo[at(o, u)]).toBeCloseTo(-12, 1) }
    for (const u of [46, 54]) { expect(o.hi[at(o, u)]).toBeCloseTo(20, 1); expect(o.lo[at(o, u)]).toBeCloseTo(-20, 1) }
  })
  it('is on the side of the drawing that was turned up to the tool', () => {
    // A at 90 has the lower side of the drawn bar under the tool.
    const o = runToEnd(carveBarOutline([move(50, 25, 90, { rapid: true }), move(50, 12, 90), move(60, 12, 90)], () => flat(8), BAR, true))
    // The round still stands beyond the tool's side, 8 mm off the centreline.
    expect(o.lo[at(o, 55)]).toBeCloseTo(-Math.sqrt(20 * 20 - 8 * 8), 1)
    expect(o.hi[at(o, 55)]).toBeCloseTo(20, 1)
  })
  it('is as wide as the tool that was changed to, and takes nothing for a rapid', () => {
    const segs = [move(20, 25, 0, { rapid: true }), move(20, 15, 0), move(20, 15, 360), move(70, 25, 360, { rapid: true, toolChange: 'small' }),
      move(70, 15, 360), move(70, 15, 720), move(90, 15, 720, { rapid: true })]
    const o = runToEnd(carveBarOutline(segs, (id) => flat(id === 'small' ? 1 : 5), BAR, true))
    expect(o.hi[at(o, 24)]).toBeCloseTo(15, 1)
    expect(o.hi[at(o, 73)]).toBeCloseTo(20, 1)
    expect(o.hi[at(o, 85)]).toBeCloseTo(20, 1)
  })
})

describe('the part a program off the card makes, from the side', () => {
  const HEAD = ['G21 G90', '(Tool: EM  dia 6.000mm  flutes:2)', 'M3 S10000']
  // Zero 10 mm from the chuck end. Z0 on the centreline of a 40 mm bar is 20 under its outside.
  const frame = (more = {}) => ({ bar: BAR, across: true, sweptMM: 20, zeroMM: 10, aSign: 1 as const, ...more })
  const groove = [...HEAD, 'G0 X40 Y0 Z25', 'G1 Z12 F300', 'G1 A360 F3000', 'G0 Z25', 'G0 X0', 'M30'].join('\n')

  it('is cut where the program goes from its zero, as deep as Z says from the centreline', () => {
    const o = programBarOutline({ gcode: groove, zOffMM: 20, xDir: 'right', rotary: frame() })
    expect(o.hi[at(o, 50)]).toBeCloseTo(12, 1); expect(o.lo[at(o, 50)]).toBeCloseTo(-12, 1)
    for (const u of [40, 60]) expect(o.hi[at(o, u)]).toBeCloseTo(20, 1)
  })
  it('is the same with Z0 on the surface', () => {
    const o = programBarOutline({ gcode: groove.replace(/Z25/g, 'Z5').replace('Z12', 'Z-8'), zOffMM: 0, xDir: 'right', rotary: frame() })
    expect(o.hi[at(o, 50)]).toBeCloseTo(12, 1)
  })
  it('is the same on a bar that lies along the machine\'s other axis', () => {
    const o = programBarOutline({ gcode: groove.replace('X40 Y0', 'X0 Y40').replace('G0 X0\n', 'G0 Y0\n'), zOffMM: 20, xDir: 'right', rotary: frame({ across: false }) })
    expect(o.hi[at(o, 50)]).toBeCloseTo(12, 1)
  })
  it('takes nothing for its rapids', () => {
    const o = programBarOutline({ gcode: [...HEAD, 'G0 X40 Y0 Z25', 'G0 Z5', 'G0 A360', 'G0 Z25'].join('\n'), zOffMM: 20, xDir: 'right', rotary: frame() })
    expect(o.hi[at(o, 50)]).toBeCloseTo(20, 1)
  })
})
