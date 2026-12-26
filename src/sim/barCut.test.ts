import { describe, it, expect } from 'vitest'
import { carveBarOutline } from './barCut'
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
