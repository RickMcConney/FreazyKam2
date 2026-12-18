import { describe, it, expect } from 'vitest'
import { joinVCarveRuns } from './vcarveRuns'
import { generateFlatVCarve } from './inlay'
import { vProfileHeightMM, vRadiusAtHeightMM } from './geom'
import type { MotionSegment } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'

const SAFE = 5
const at = (x: number, y: number, z: number, rapid = false): MotionSegment => ({ x, y, z, rapid })
/** Runs as a generator emits them: rapid in, plunge, cut, lift. */
const runs = (...rs: [number, number, number][][]) => rs.flatMap((r) => {
  const a = r[0], b = r[r.length - 1]
  return [at(a[0], a[1], SAFE, true), ...r.map(([x, y, z]) => at(x, y, z)), at(b[0], b[1], SAFE, true)]
})
const plunges = (segs: MotionSegment[]) => segs.filter((s, i) => !s.rapid && (i === 0 || segs[i - 1].rapid)).length

/** The surface the moves leave on a grid, every position of the cutter stamped. */
function carve(segs: MotionSegment[], tan: number, tipR = 0) {
  const R = 0.2, N = 320, O = -2
  const h = new Float64Array(N * N)
  let a = segs[0]
  for (const q of segs) {
    const n = Math.max(1, Math.ceil(Math.hypot(q.x - a.x, q.y - a.y) / 0.04))
    for (let k = 0; k <= n; k++) {
      const x = a.x + ((q.x - a.x) * k) / n, y = a.y + ((q.y - a.y) * k) / n, z = a.z + ((q.z - a.z) * k) / n
      if (z >= 0) continue
      const r = vRadiusAtHeightMM(-z, tan, tipR)
      for (let j = Math.max(0, Math.ceil((y - r - O) / R)); j <= Math.min(N - 1, (y + r - O) / R); j++)
        for (let i = Math.max(0, Math.ceil((x - r - O) / R)); i <= Math.min(N - 1, (x + r - O) / R); i++)
          h[j * N + i] = Math.min(h[j * N + i], z + vProfileHeightMM(Math.hypot(O + i * R - x, O + j * R - y), tan, tipR))
    }
    a = q
  }
  return h
}
const worstDiff = (a: Float64Array, b: Float64Array) => a.reduce((m, z, i) => Math.max(m, Math.abs(z - b[i])), 0)

// A lap of a floor 3 mm down.
const LAP: [number, number, number][] = [[5, 5, -3], [45, 5, -3], [45, 45, -3], [5, 45, -3], [5, 5, -3]]

describe('joining the runs of a V-carve', () => {
  it('drops a run whose cut another already makes', () => {
    const inside = runs(LAP, [[20, 5, -3], [20, 4, -2]])
    const out = joinVCarveRuns(inside, 1, 0, SAFE, [])
    expect(out.some((s) => Math.abs(s.y - 4) < 1e-9)).toBe(false)
    expect(plunges(out)).toBe(1)
  })

  // A bar 10 mm wide, its walls at y = 0 and y = 10: a line down its middle 5 mm from both,
  // a lap at each wall's foot 2 mm in from it.
  const BAR = [[[0, 0], [60, 0], [60, 10], [0, 10]]] as [number, number][][]
  const MIDDLE: [number, number, number][] = [[10, 5, -2], [50, 5, -2]]
  const FEET: [number, number, number][][] = [[[10, 2, -2], [50, 2, -2]], [[50, 8, -2], [10, 8, -2]]]
  const firstAt = (out: MotionSegment[], y: number) => out.findIndex((s) => !s.rapid && Math.abs(s.y - y) < 1e-9)

  it('cuts the middle of a bar before the walls beside it, whatever order it was made in', () => {
    const out = joinVCarveRuns(runs(...FEET, MIDDLE), 1, 0, SAFE, BAR)
    expect(firstAt(out, 5)).toBeGreaterThan(-1)
    expect(firstAt(out, 2)).toBeGreaterThan(firstAt(out, 5))
    expect(firstAt(out, 8)).toBeGreaterThan(firstAt(out, 5))
  })

  it('makes a wall wait only for the ground beside it: a lap clears each patch as it reaches it, not every patch first', () => {
    // A lap 2 mm in from the wall of a long bar, and a patch 5 mm in at each end of it.
    const LONG = [[[0, 0], [200, 0], [200, 20], [0, 20]]] as [number, number][][]
    const lap: [number, number, number][] = [[10, 2, -2], [190, 2, -2]]
    const nearEnd: [number, number, number][] = [[11, 5, -2], [15, 5, -2]]
    const farEnd: [number, number, number][] = [[185, 5, -2], [189, 5, -2]]
    const out = joinVCarveRuns(runs(lap, nearEnd, farEnd), 1, 0, SAFE, LONG)
    const cutAt = (x0: number, x1: number, y: number) => out.findIndex((s) => !s.rapid && s.y === y && s.x >= x0 && s.x <= x1)
    const firstPatch = Math.min(cutAt(11, 15, 5), cutAt(185, 189, 5)), secondPatch = Math.max(cutAt(11, 15, 5), cutAt(185, 189, 5))
    // Some of the lap is cut between the two patches...
    expect(out.slice(firstPatch, secondPatch).some((s) => !s.rapid && s.y === 2 && s.x > 40 && s.x < 160)).toBe(true)
    // ...and each patch before the stretch of lap beside it.
    expect(cutAt(11, 15, 5)).toBeLessThan(cutAt(10, 17, 2))
    expect(cutAt(185, 189, 5)).toBeLessThan(cutAt(183, 190, 2))
  })

  it('keeps one of two runs that cut the same', () => {
    const twice = runs(LAP, [[20, 5, -3], [20, 1, -2]], [[20, 1, -2], [20, 5, -3]])
    const out = joinVCarveRuns(twice, 1, 0, SAFE, [])
    expect(worstDiff(carve(out, 1), carve(twice, 1))).toBeLessThan(0.03)
    expect(out.filter((s) => Math.abs(s.y - 1) < 1e-9)).toHaveLength(1)
  })

  it('cuts a spur into a corner from the lap it leaves, out and back, without a lift', () => {
    const spurs = runs(LAP, [[45, 5, -3], [48, 2, 0]], [[20, 1, -2], [20, 5, -3]])
    const out = joinVCarveRuns(spurs, 1, 0, SAFE, [])
    expect(plunges(spurs)).toBe(3)
    expect(plunges(out)).toBe(1)
    expect(worstDiff(carve(out, 1), carve(spurs, 1))).toBeLessThan(0.03)
  })

  it('lifts where going straight across would cut what the carve leaves standing', () => {
    // The spur starts 4 mm from the lap, with a ridge between that nothing else cuts.
    const apart = runs(LAP, [[20, 1, -1], [24, 1, -1]])
    const out = joinVCarveRuns(apart, 1, 0, SAFE, [])
    expect(plunges(out)).toBe(2)
    expect(worstDiff(carve(out, 1), carve(apart, 1))).toBeLessThan(0.03)
  })

  it('leaves the same cut with a taper, whose tip is a ball', () => {
    const tan = Math.tan((15 * Math.PI) / 180)
    const spurs = runs(LAP, [[45, 5, -3], [46, 4, -1]], [[20, 4.2, -2], [20, 5, -3]], [[30, 5, -3], [30, 5.1, -2.5]])
    const out = joinVCarveRuns(spurs, tan, 0.5, SAFE, [])
    expect(plunges(out)).toBe(1)
    expect(worstDiff(carve(out, tan, 0.5), carve(spurs, tan, 0.5))).toBeLessThan(0.03)
  })

  it('keeps each move\'s own flags when it turns a run round', () => {
    const exact = runs(LAP, [[20, 1, -2], [20, 5, -3]])
    exact[exact.length - 2].exact = true
    const out = joinVCarveRuns(exact, 1, 0, SAFE, [])
    const i = out.findIndex((s) => Math.abs(s.y - 1) < 1e-9)
    expect(out[i].exact).toBe(true)       // out along the spur, turned round
    // No other move took the flag: not the link onto the spur, nor the lap's own moves.
    expect(out.filter((s) => s.exact).every((s) => s.x === 20 && s.y >= 1 && s.y <= 5)).toBe(true)
  })
})

// Strokes a little wider than two 4 mm walls, turning sharply: the floor is a broken thread
// down the middle of them, which is where the pecking came from.
const FRAME = 'M 4 4 L 52 8 L 56 50 L 8 54 Z M 14 15 L 16 43 L 45 40 L 42 17 Z'
const VB = (over: Partial<Tool> = {}): Tool => ({ id: 'v', name: 'V', type: 'vbit', diameterMM: 12.7, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 20, vbitAngleDeg: 90, ...over })
const EM = VB({ id: 'e', type: 'endmill', diameterMM: 2 })

describe('a V-bit on strokes just wider than its two walls', () => {
  // 12, 8 and 8 runs as the generator makes them. A wall waits for the floor beside it, which
  // costs the last case a fifth: a corner's spur can only be cut once the lap has gone by on both
  // sides of it, and by then the tool is past reach of it.
  it.each([[90, 4, 8], [60, 4, 6], [90, 2, 5]])('a %i° bit %i mm deep is cut in %i runs at most', async (angleDeg, maxDepthMM, most) => {
    const segs = await generateFlatVCarve(FRAME, EM, VB({ vbitAngleDeg: angleDeg }), {
      angleDeg, maxDepthMM, islandDs: [], stepDownMM: 2, stepoverPercent: 30, safeHeightMM: SAFE,
    }, 'vbit')
    expect(plunges(segs)).toBeLessThanOrEqual(most)
  })
})
