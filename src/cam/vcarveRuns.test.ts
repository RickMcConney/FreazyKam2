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
    const out = joinVCarveRuns([{ segs: inside }], 1, 0, SAFE)
    expect(out.some((s) => Math.abs(s.y - 4) < 1e-9)).toBe(false)
    expect(plunges(out)).toBe(1)
  })

  it('finishes a stage before the next, though a run of the next starts where the tool stands', () => {
    const middle = runs([[10, 8, -3], [40, 8, -3]], [[40, 12, -3], [10, 12, -3]])
    const walls = runs([[40, 8, -3], [90, 8, -3]])
    const out = joinVCarveRuns([{ segs: middle, inOrder: true }, { segs: walls }], 1, 0, SAFE)
    const at = (x: number, y: number) => out.findIndex((s) => !s.rapid && Math.hypot(s.x - x, s.y - y) < 1e-9)
    expect(at(10, 12)).toBeGreaterThan(-1)
    expect(at(90, 8)).toBeGreaterThan(at(10, 12))
  })

  it('keeps one of two runs that cut the same', () => {
    const twice = runs(LAP, [[20, 5, -3], [20, 1, -2]], [[20, 1, -2], [20, 5, -3]])
    const out = joinVCarveRuns([{ segs: twice }], 1, 0, SAFE)
    expect(worstDiff(carve(out, 1), carve(twice, 1))).toBeLessThan(0.03)
    expect(out.filter((s) => Math.abs(s.y - 1) < 1e-9)).toHaveLength(1)
  })

  it('cuts a spur into a corner from the lap it leaves, out and back, without a lift', () => {
    const spurs = runs(LAP, [[45, 5, -3], [48, 2, 0]], [[20, 1, -2], [20, 5, -3]])
    const out = joinVCarveRuns([{ segs: spurs }], 1, 0, SAFE)
    expect(plunges(spurs)).toBe(3)
    expect(plunges(out)).toBe(1)
    expect(worstDiff(carve(out, 1), carve(spurs, 1))).toBeLessThan(0.03)
  })

  it('lifts where going straight across would cut what the carve leaves standing', () => {
    // The spur starts 4 mm from the lap, with a ridge between that nothing else cuts.
    const apart = runs(LAP, [[20, 1, -1], [24, 1, -1]])
    const out = joinVCarveRuns([{ segs: apart }], 1, 0, SAFE)
    expect(plunges(out)).toBe(2)
    expect(worstDiff(carve(out, 1), carve(apart, 1))).toBeLessThan(0.03)
  })

  it('leaves the same cut with a taper, whose tip is a ball', () => {
    const tan = Math.tan((15 * Math.PI) / 180)
    const spurs = runs(LAP, [[45, 5, -3], [46, 4, -1]], [[20, 4.2, -2], [20, 5, -3]], [[30, 5, -3], [30, 5.1, -2.5]])
    const out = joinVCarveRuns([{ segs: spurs }], tan, 0.5, SAFE)
    expect(plunges(out)).toBe(1)
    expect(worstDiff(carve(out, tan, 0.5), carve(spurs, tan, 0.5))).toBeLessThan(0.03)
  })

  it('keeps each move\'s own flags when it turns a run round', () => {
    const exact = runs(LAP, [[20, 1, -2], [20, 5, -3]])
    exact[exact.length - 2].exact = true
    const out = joinVCarveRuns([{ segs: exact }], 1, 0, SAFE)
    const i = out.findIndex((s) => Math.abs(s.y - 1) < 1e-9)
    expect(out[i].exact).toBe(true)       // out along the spur
    expect(out[i + 1].exact).toBe(true)   // and back
    expect(out.filter((s) => s.exact)).toHaveLength(2)
  })
})

// Strokes a little wider than two 4 mm walls, turning sharply: the floor is a broken thread
// down the middle of them, which is where the pecking came from.
const FRAME = 'M 4 4 L 52 8 L 56 50 L 8 54 Z M 14 15 L 16 43 L 45 40 L 42 17 Z'
const VB = (over: Partial<Tool> = {}): Tool => ({ id: 'v', name: 'V', type: 'vbit', diameterMM: 12.7, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 20, vbitAngleDeg: 90, ...over })
const EM = VB({ id: 'e', type: 'endmill', diameterMM: 2 })

describe('a V-bit on strokes just wider than its two walls', () => {
  // 12, 8 and 8 runs as the generator makes them. The floor is cleared before the walls and
  // no run crosses from one to the other, which costs the last case its fourth.
  it.each([[90, 4, 8], [60, 4, 6], [90, 2, 4]])('a %i° bit %i mm deep is cut in %i runs at most', async (angleDeg, maxDepthMM, most) => {
    const segs = await generateFlatVCarve(FRAME, EM, VB({ vbitAngleDeg: angleDeg }), {
      angleDeg, maxDepthMM, islandDs: [], stepDownMM: 2, stepoverPercent: 30, safeHeightMM: SAFE,
    }, 'vbit')
    expect(plunges(segs)).toBeLessThanOrEqual(most)
  })
})
