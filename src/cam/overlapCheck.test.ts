// Overlaps that are mistakes are reported, and the ones that are meant are not: a check that
// flags every pocket inside a part is one nobody reads.
import { describe, it, expect } from 'vitest'
import { cutsIntoParts, repeatedCuts } from './overlapCheck'
import type { AnyOperation, MotionSegment } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'

const tool = (over: Partial<Tool> = {}): Tool => ({
  id: 'em', name: 'Endmill 6', type: 'endmill', diameterMM: 6, fluteCount: 2,
  rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25, ...over,
})
const tools = { em: tool(), v90: tool({ id: 'v90', type: 'vbit', vbitAngleDeg: 90, diameterMM: 20 }) }

type R = [x0: number, y0: number, x1: number, y1: number]
const rectD = ([x0, y0, x1, y1]: R) => `M${x0},${y0} L${x1},${y0} L${x1},${y1} L${x0},${y1} Z`
const path = (id: string, ...rs: R[]) => ({ id, name: id, d: rs.map(rectD).join(' ') })

/** Down and once round a rectangle grown by `out`, starting at corner `from`. */
function lap([x0, y0, x1, y1]: R, out: number, z = -5, from = 0): MotionSegment[] {
  const c = [[x0 - out, y0 - out], [x1 + out, y0 - out], [x1 + out, y1 + out], [x0 - out, y1 + out]]
  const at = (k: number) => c[(k + from) % 4]
  return [
    { x: at(0)[0], y: at(0)[1], z: 5, rapid: true },
    ...[0, 1, 2, 3, 4].map((k) => ({ x: at(k)[0], y: at(k)[1], z, rapid: false })),
    { x: at(0)[0], y: at(0)[1], z: 5, rapid: true },
  ]
}
let seq = 0
const op = (pathId: string, segments: MotionSegment[], over: Record<string, unknown> = {}) => ({
  id: `op${++seq}`, name: `Cut ${pathId}`, type: 'profile', side: 'outside', toolId: 'em', status: 'done',
  visible: true, color: '#fff', pathId, depthMM: 5, stepDownMM: 5, direction: 'climb', rampIn: false, segments, ...over,
} as unknown as AnyOperation)
/** An outside cut round a rectangle with the 6 mm end mill. */
const round = (id: string, r: R, over: Record<string, unknown> = {}) => op(id, lap(r, 3), over)

const A: R = [0, 0, 40, 40]
const beside = (gap: number): R => [40 + gap, 0, 80 + gap, 40]

describe('a cut round one part that runs into another', () => {
  const check = (b: R, over: Record<string, unknown> = {}) =>
    cutsIntoParts([round('A', A), round('B', b, over)], [path('A', A), path('B', b)], tools)

  it('is reported once for the pair, with how far in it goes', () => {
    const hits = check(beside(4))
    expect(hits).toHaveLength(1)
    expect(hits[0].depthMM).toBeCloseTo(2, 3)
    expect([hits[0].byName, hits[0].intoName].sort()).toEqual(['A', 'B'])
  })

  it('is not reported for parts exactly one cutter apart, or further', () => {
    expect(check(beside(6))).toEqual([])
    expect(check(beside(20))).toEqual([])
  })

  it('forgives the few hundredths a flattened or fitted curve moves an edge, and no more', () => {
    expect(check(beside(5.95))).toEqual([])
    expect(check(beside(5.8))).toHaveLength(1)
  })

  it('is reported for two parts drawn over each other', () => {
    expect(check([20, 20, 60, 60])).toHaveLength(1)
  })

  it('is not reported when one of the two cuts is hidden', () => {
    expect(check(beside(4), { visible: false })).toEqual([])
  })

  it('is not reported for a shape drawn wholly on a part, whose cut is meant to go into it', () => {
    expect(check([10, 10, 30, 30])).toEqual([])
  })

  it('is not reported for a pocket or an inside cut, which stay inside their own shape', () => {
    const hole: R = [30, 10, 60, 30]
    for (const over of [{ type: 'pocket' }, { side: 'inside' }, { side: 'centerline' }]) {
      expect(cutsIntoParts([round('A', A), op('H', lap(hole, -3), over)], [path('A', A), path('H', hole)], tools)).toEqual([])
    }
  })

  it('is reported for a part nested too tightly in the hole of another, and not with room round it', () => {
    const frame = path('Frame', [0, 0, 100, 100], [20, 20, 80, 80])
    const nested = (r: R) => cutsIntoParts([round('Frame', [0, 0, 100, 100]), round('In', r)], [frame, path('In', r)], tools)
    expect(nested([24, 30, 70, 70]).map((h) => h.intoName)).toEqual(['Frame'])
    expect(nested([30, 30, 70, 70])).toEqual([])
  })

  it('counts only cutting moves: a rapid or a stay-down link over a part takes nothing', () => {
    const b = beside(30)
    const over = [...lap(b, 3), { x: 20, y: 20, z: 5, rapid: true }, { x: 90, y: 20, z: -5, rapid: false, travel: true }]
    expect(cutsIntoParts([round('A', A), op('B', over)], [path('A', A), path('B', b)], tools)).toEqual([])
  })

  it('follows an arc move round its bulge, not across its chord', () => {
    // A half circle of radius 20 from (50, 0) to (50, 40) bulging left to x = 30: into A by 10 + 3.
    const segs: MotionSegment[] = [{ x: 50, y: 0, z: -5, rapid: true }, { x: 50, y: 40, z: -5, rapid: false, arc: { cx: 50, cy: 20, cw: true } }]
    const b = beside(30)
    expect(cutsIntoParts([round('A', A), op('B', segs)], [path('A', A), path('B', b)], tools)[0].depthMM).toBeCloseTo(13, 1)
  })

  it('judges a V-bit by its width at the top of the stock, where it is widest', () => {
    // 90 degrees, 5 mm deep: 5 mm either side of its centre.
    const cuts = (gap: number) => cutsIntoParts([round('A', A), op('B', lap(beside(gap), 5), { toolId: 'v90' })], [path('A', A), path('B', beside(gap))], tools)
    expect(cuts(8)[0].depthMM).toBeCloseTo(2, 2)
    expect(cuts(10)).toEqual([])
  })

  it('is found between two parts of one Optimize Path operation', () => {
    const b = beside(4)
    const sheet = op('A', [...lap(A, 3), ...lap(b, 3)], { sharedLines: true, pathIds: ['B'] })
    expect(cutsIntoParts([sheet], [path('A', A), path('B', b)], tools)).toHaveLength(1)
    const apart = beside(6)
    const ok = op('A', [...lap(A, 3), ...lap(apart, 3)], { sharedLines: true, pathIds: ['B'] })
    expect(cutsIntoParts([ok], [path('A', A), path('B', apart)], tools)).toEqual([])
  })
})

describe('the same cut made twice', () => {
  it('is found wherever each copy starts', () => {
    const a = round('A', A), copy = op('A copy', lap(A, 3, -5, 2))
    expect(repeatedCuts([a, copy])).toEqual([[a, copy]])
  })

  it('is not found where the tool, the depth, the size, the place or the kind differs, or one is hidden', () => {
    const a = round('A', A)
    for (const other of [
      op('A', lap(A, 3), { toolId: 'v90' }), op('A', lap(A, 3, -8)), op('A', lap(A, 3.5)),
      op('B', lap([1, 0, 41, 40], 3)), op('A', lap(A, 3), { type: 'trochoidal' }), op('A', lap(A, 3), { visible: false }),
    ]) expect(repeatedCuts([a, other])).toEqual([])
  })
})
