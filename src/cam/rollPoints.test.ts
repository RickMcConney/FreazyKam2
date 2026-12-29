import { describe, it, expect } from 'vitest'
import { rollRoundPoints, comesWithin } from './rollPoints'
import { cutPathsOf, generateProfile, offsetClosedSubpaths, distToPolyline, type ProfileParams } from './profile'
import { generateSharedLineProfile } from './sharedLineProfile'
import { flattenPath, type Pt2 } from './pathFlattener'
import type { MotionSegment } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'

const R = 3
const tool: Tool = {
  id: 't', name: 't', type: 'endmill', diameterMM: 2 * R, fluteCount: 2, rpm: 18000,
  xyFeedMmMin: 2000, zFeedMmMin: 400, maxDepthMM: 30,
}
const rates = { rapidMmMin: 3000, accelMmS2: 200, junctionDeviationMM: 0.01 }
const params: ProfileParams = { side: 'outside', depthMM: 6, stepDownMM: 6, direction: 'climb', safeHeightMM: 5 }
const D = (r: Pt2[]) => `M ${r.map((p) => p.join(' ')).join(' L ')} Z`

// A narrow triangle standing on its point, and a wall one cutter's width below the point.
const POINT: Pt2[] = [[0, 0], [25, 80], [-25, 80]]
// So narrow that the mitre is past its limit and comes out cut off square, with two corners.
const NEEDLE: Pt2[] = [[0, 0], [8, 80], [-8, 80]]
const WALL: Pt2[] = [[-60, -30], [60, -30], [60, -2 * R], [-60, -2 * R]]

/** The nearest the cutter's centre comes to `ring` while cutting, arcs followed. */
function nearest(segs: MotionSegment[], ring: Pt2[]): number {
  let best = Infinity
  for (let i = 1; i < segs.length; i++) {
    const a = segs[i - 1], b = segs[i]
    if (b.rapid || b.z >= 0) continue
    const pts: Pt2[] = [[b.x, b.y]]
    if (b.arc) {
      const { cx, cy } = b.arc
      const r = Math.hypot(b.x - cx, b.y - cy), a0 = Math.atan2(a.y - cy, a.x - cx)
      let sw = Math.atan2(b.y - cy, b.x - cx) - a0
      if (b.arc.cw ? sw > 0 : sw < 0) sw += b.arc.cw ? -2 * Math.PI : 2 * Math.PI
      for (let k = 1; k < 40; k++) pts.push([cx + r * Math.cos(a0 + (sw * k) / 40), cy + r * Math.sin(a0 + (sw * k) / 40)])
    } else for (let k = 1; k < 40; k++) pts.push([a.x + ((b.x - a.x) * k) / 40, a.y + ((b.y - a.y) * k) / 40])
    for (const p of pts) best = Math.min(best, distToPolyline(p, ring, true))
  }
  return best
}

describe('rolling round a sharp point', () => {
  it('keeps the whole path one offset from the part, where a mitre swings far out', () => {
    const far = (rings: Pt2[][]) => Math.max(...rings.flat().map((p) => distToPolyline(p, POINT, true)))
    expect(far(offsetClosedSubpaths([POINT], R))).toBeGreaterThan(2 * R)
    expect(far(cutPathsOf([POINT], R))).toBeCloseTo(R, 4)
    expect(Math.max(...cutPathsOf([NEEDLE], R).flat().map((p) => distToPolyline(p, NEEDLE, true)))).toBeCloseTo(R, 4)
  })

  it('a rounded rectangle, which has no sharp point, keeps its path to the last digit', () => {
    const rr = flattenPath('M5,0 L45,0 A5,5,0,0,1,50,5 L50,25 A5,5,0,0,1,45,30 L5,30 A5,5,0,0,1,0,25 L0,5 A5,5,0,0,1,5,0 Z', 0.05)
    expect(cutPathsOf(rr, R)).toEqual(offsetClosedSubpaths(rr, R))
  })

  it('an inside corner of an outside cut stays as it is', () => {
    const L: Pt2[] = [[0, 0], [40, 0], [40, 20], [20, 20], [20, 40], [0, 40]]
    expect(cutPathsOf([L], R)[0].some((p) => Math.hypot(p[0] - 23, p[1] - 23) < 1e-6)).toBe(true)
  })

  it('an inside profile is not touched', () => {
    expect(cutPathsOf([POINT], -R)).toEqual(offsetClosedSubpaths([POINT], -R))
  })

  it('takes only the corners asked for', () => {
    const ring = offsetClosedSubpaths([WALL], R)
    const { rings, complete } = rollRoundPoints(ring, [WALL], R, (c) => c.some((p) => p[0] > 0 && p[1] > -10))
    expect(complete).toBe(true)
    const has = (x: number, y: number) => rings[0].some((p) => Math.hypot(p[0] - x, p[1] - y) < 1e-6)
    expect([has(63, -3), has(-63, -3), has(63, -33), has(-63, -33)]).toEqual([false, true, true, true])
  })

  it('two parts of one path whose cuts meet at the point still get a path that touches neither', () => {
    const wall = WALL.map(([x, y]): Pt2 => [x, y + 2])
    for (const p of cutPathsOf([POINT, wall], R).flat()) {
      const d = Math.min(distToPolyline(p, POINT, true), distToPolyline(p, wall, true))
      expect(d).toBeGreaterThan(R - 0.005)
      expect(d).toBeLessThan(R + 0.05)
    }
  })
})

describe('a sharp point one cutter from its neighbour', () => {
  it('the point\'s own profile leaves the neighbour alone, and the point itself', () => {
    for (const finishPassMM of [0, 0.3]) {
      const segs = generateProfile(D(POINT), tool, { ...params, finishPassMM })
      expect(nearest(segs, POINT)).toBeGreaterThan(R - 0.02)
      if (!finishPassMM) expect(nearest(segs, WALL)).toBeGreaterThan(R - 0.02)
    }
  })

  it('Optimize Path leaves it alone too, and keeps the corners that are in nobody\'s way', () => {
    const { segments } = generateSharedLineProfile([{ d: D(POINT) }, { d: D(WALL) }], tool, params, rates)
    expect(nearest(segments, WALL)).toBeGreaterThan(R - 0.02)
    expect(nearest(segments, POINT)).toBeGreaterThan(R - 0.02)
    expect(segments.some((s) => !s.rapid && Math.hypot(s.x - 63, s.y + 33) < 1e-6)).toBe(true)
  })
})

describe('comesWithin', () => {
  it('sees a line that passes near, one that crosses, and one that is clear', () => {
    expect(comesWithin([[0, -3], [10, -3]], [WALL], 3.1)).toBe(true)
    expect(comesWithin([[0, 100], [0, -100]], [WALL], 0.01)).toBe(true)
    expect(comesWithin([[0, -3], [10, -3]], [WALL], 2.9)).toBe(false)
  })
})
