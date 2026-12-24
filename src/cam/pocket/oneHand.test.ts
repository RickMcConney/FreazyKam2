// A raster's rows cut one way (issue #54). Judged by carving the emitted motion on a grid and
// asking which side of the tool the wood it took was on, as adaptive.test.ts does: nothing in the
// geometry or the coverage shows the hand.
import { describe, it, expect } from 'vitest'
import { generatePocket, type PocketParams } from '../pocket'
import { generatePocketFinish } from './finish'
import { findRapidGouges } from '../../sim/rapidGouge'
import type { SimSegment } from '../../sim/gcodeParser'
import type { MotionSegment } from '../../store/toolpathStore'
import type { Tool } from '../../store/toolStore'

const TOOL: Tool = { id: 't', name: 'em6', type: 'endmill', diameterMM: 6, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }
const poly = (p: number[][]) => `M ${p.map((q) => q.join(' ')).join(' L ')} Z`
const RECT = poly([[10, 10], [110, 10], [110, 70], [10, 70]])
const ISLAND = poly([[45, 30], [75, 30], [75, 50], [45, 50]])
const PLUS = poly([[50, 10], [80, 10], [80, 40], [110, 40], [110, 70], [80, 70], [80, 100], [50, 100], [50, 70], [20, 70], [20, 40], [50, 40]])
const Z = -3
const pocket = (d: string, over: Partial<PocketParams> = {}) => generatePocket(d, TOOL, {
  strategy: 'raster', depthMM: 3, stepDownMM: 3, stepoverPercent: 35, direction: 'climb', islandDs: [], angle: 0, autoAngle: false, rampIn: true, safeHeightMM: 5, ...over,
})

// The grid stands off the drawn lines (OFF): on them, rounding decides which side a cell is.
const CELL = 0.5, N = 240, R = 3, OFF = 0.17
/** Share of the cutting length with the wood on the right (climb), on the left, and the floor cleared. */
function carve(segs: MotionSegment[]) {
  const cut = new Uint8Array(N * N)
  let right = 0, left = 0, total = 0, lifts = 0
  let p = { x: 0, y: 0, z: 5 }
  for (const s of segs) {
    const len = Math.hypot(s.x - p.x, s.y - p.y)
    if (s.rapid && s.z >= 5 && p.z < 5) lifts++
    if (!s.rapid && !s.travel) {
      const atDepth = s.z === Z && p.z === Z && len > 1e-6
      const n = Math.max(1, Math.ceil(len / CELL))
      for (let k = 1; k <= n; k++) {
        const x = p.x + ((s.x - p.x) * k) / n, y = p.y + ((s.y - p.y) * k) / n
        let r = 0, l = 0
        for (let j = Math.max(0, Math.floor((y - R) / CELL) - 1); j <= (y + R) / CELL; j++) for (let i = Math.max(0, Math.floor((x - R) / CELL) - 1); i <= (x + R) / CELL; i++) {
          const dx = i * CELL + OFF - x, dy = j * CELL + OFF - y
          if (dx * dx + dy * dy > R * R || cut[j * N + i]) continue
          cut[j * N + i] = 1
          if (dx * (s.y - p.y) - dy * (s.x - p.x) > 0) r++; else l++
        }
        if (!atDepth || r + l === 0) continue
        total += len / n
        if (r > 3 * l) right += len / n
        else if (l > 3 * r) left += len / n
      }
    }
    p = s
  }
  return { climb: right / total, conventional: left / total, lifts, floor: cut.reduce((a, b) => a + b, 0) }
}
function rapidHits(segs: MotionSegment[]) {
  let p = { x: 0, y: 0, z: 5 }
  const prog = segs.map((s, i) => {
    const o = { x: s.x, y: s.y, z: s.z, prevX: p.x, prevY: p.y, prevZ: p.z, rapid: !!(s.rapid || s.travel), feedRateMmMin: 1000, lineIdx: i, durationS: 0, startTimeS: 0, toolStateIdx: 0 }
    p = s
    return o as SimSegment
  })
  return findRapidGouges(prog, [{ toolDiameterMM: 6, spindleRpm: 18000, fluteCount: 2 }], { widthMM: 120, heightMM: 120, thicknessMM: 10, orgX: 0, orgY: 0 }).length
}

describe('a raster fill with its rows set to one hand', () => {
  for (const [name, d, islandDs] of [['a rectangle', RECT, []], ['one with an island', RECT, [ISLAND]], ['a plus', PLUS, []]] as [string, string, string[]][]) {
    for (const strategy of ['raster', 'hybrid'] as const) for (const angle of [0, 30]) {
      it(`cuts ${name} with ${strategy} at ${angle}° that way only, and as much of the floor as the zigzag`, () => {
        const run = (hand: 'climb' | 'conventional') => carve(pocket(d, { strategy, angle, islandDs, direction: hand, fillDirection: hand }))
        const mixed = carve(pocket(d, { strategy, angle, islandDs }))
        expect(Math.min(mixed.climb, mixed.conventional)).toBeGreaterThan(0.2)
        const climb = run('climb'), conv = run('conventional')
        // The rest is slot, wood on both sides: the opening row, and Auto's first ring round an island.
        expect(climb.climb).toBeGreaterThan(0.8)
        expect(climb.conventional).toBeLessThan(0.02)
        expect(conv.conventional).toBeGreaterThan(0.8)
        expect(conv.climb).toBeLessThan(0.02)
        for (const c of [climb, conv]) expect(Math.abs(c.floor - mixed.floor) / mixed.floor).toBeLessThan(0.002)
      })
    }
  }

  it('goes back over the row it has just cut, so an open pocket lifts no more than the zigzag', () => {
    expect(carve(pocket(RECT, { fillDirection: 'climb' })).lifts).toBe(carve(pocket(RECT)).lifts)
  })
  it('steps across from the nearest point of that row, so sloping sides need no lifts either', () => {
    // So flat that each climb row starts further along than the last by more than the tool may step.
    const WEDGE = poly([[5, 10], [115, 10], [5, 26]])
    expect(carve(pocket(WEDGE, { fillDirection: 'climb' })).lifts).toBe(carve(pocket(WEDGE)).lifts)
  })
  it('finishes one side of an island before the other, not both sides row by row', () => {
    // Nine rows cross the island: a lift or two for each, taken strictly in order.
    expect(carve(pocket(RECT, { islandDs: [ISLAND], fillDirection: 'climb' })).lifts).toBeLessThanOrEqual(4)
  })
  it('never rides or rapids into stock', () => {
    for (const strategy of ['raster', 'hybrid'] as const) for (const angle of [0, 30, 140]) for (const fillDirection of ['climb', 'conventional'] as const) {
      expect(rapidHits(pocket(RECT, { strategy, angle, islandDs: [ISLAND], fillDirection })), `${strategy} ${angle} ${fillDirection}`).toBe(0)
    }
  })
  it('leaves the walls and the rings to Direction', () => {
    // The wall lap comes last: which way round it goes, by the area it encloses.
    const lap = (over: Partial<PocketParams>) => {
      const p = pocket(RECT, over).filter((m) => !m.rapid && !m.travel).slice(-5)
      return Math.sign(p.reduce((a, m, i) => { const n = p[(i + 1) % p.length]; return a + m.x * n.y - n.x * m.y }, 0))
    }
    expect([lap({}), lap({ fillDirection: 'conventional' }), lap({ direction: 'conventional', fillDirection: 'climb' })]).toEqual([1, 1, -1])
    expect(carve(pocket(RECT, { strategy: 'contour', fillDirection: 'conventional' })).climb).toBeGreaterThan(0.85)
  })
  it('is the zigzag when mixed, move for move', () => {
    expect(pocket(RECT, { islandDs: [ISLAND], fillDirection: 'mixed' })).toEqual(pocket(RECT, { islandDs: [ISLAND] }))
  })
  it('reaches the floor a finishing tool goes over', () => {
    const floor = (fillDirection?: 'climb') => generatePocketFinish(RECT, TOOL, TOOL, {
      depthMM: 3, islandDs: [], wallStockMM: 0, floorStockMM: 0.5, floor: true, walls: false, strategy: 'raster', stepDownMM: 3, stepoverPercent: 35, direction: 'climb', fillDirection, rampIn: true, safeHeightMM: 5,
    })
    expect(carve(floor()).conventional).toBeGreaterThan(0.3)
    expect(carve(floor('climb')).conventional).toBeLessThan(0.02)
  })
})
