import { describe, it, expect } from 'vitest'
import { generateVCarve } from './vcarve'
import { generateFlatVCarve } from './inlay'
import { inDepthPasses, type DepthPasses } from './depthPasses'
import type { MotionSegment } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'

// Judged by carving the emitted moves into a height map, the way the machine runs them.

const VB: Tool = { id: 'vb', name: '60 V-bit', type: 'vbit', diameterMM: 12.7, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 20, vbitAngleDeg: 60 }
const TAN = Math.tan(Math.PI / 6)
const SAFE = 5
// Depth that varies along the cut, sharp corners, and a branching skeleton.
const L = 'M 0 0 L 40 0 L 40 8 L 12 12 L 8 30 L 0 30 Z'
const RES = 0.2, NX = 221, NY = 171, OFF = 2

/** Carve in order. `worstBite` is the most one run of the tool, from plunge to lift, took off
 *  at one spot — against the stock as it stood when the run began. Sampled finely: at 0.1 mm
 *  the tip's own samples leave 0.03 mm ridges that are not in the cut. */
function carve(segs: MotionSegment[], top = 0) {
  const map = new Float64Array(NX * NY).fill(top)
  let before = map.slice()
  let worstBite = 0, rapidInStock = 0
  let p = { x: 0, y: 0, z: SAFE }
  for (const s of segs) {
    if (s.rapid) before = map.slice()
    if (s.arc) throw new Error('this carver has no arcs')
    const n = Math.max(1, Math.ceil(Math.hypot(s.x - p.x, s.y - p.y) / 0.03))
    for (let k = 1; k <= n; k++) {
      const x = p.x + ((s.x - p.x) * k) / n, y = p.y + ((s.y - p.y) * k) / n, z = p.z + ((s.z - p.z) * k) / n
      if (z >= top) continue
      const R = (top - z) * TAN
      for (let j = Math.max(0, Math.ceil((y - R + OFF) / RES)); j <= Math.min(NY - 1, Math.floor((y + R + OFF) / RES)); j++)
        for (let i = Math.max(0, Math.ceil((x - R + OFF) / RES)); i <= Math.min(NX - 1, Math.floor((x + R + OFF) / RES)); i++) {
          const zz = z + Math.hypot(i * RES - OFF - x, j * RES - OFF - y) / TAN
          if (map[j * NX + i] <= zz) continue
          if (s.rapid) rapidInStock = Math.max(rapidInStock, map[j * NX + i] - zz)
          worstBite = Math.max(worstBite, before[j * NX + i] - zz)
          map[j * NX + i] = zz
        }
    }
    p = s
  }
  return { map, worstBite, rapidInStock }
}
const worstDiff = (a: Float64Array, b: Float64Array) => a.reduce((m, z, i) => Math.max(m, Math.abs(z - b[i])), 0)
const cutLength = (segs: MotionSegment[]) => segs.reduce((t, s, i) => i && !s.rapid ? t + Math.hypot(s.x - segs[i - 1].x, s.y - segs[i - 1].y) : t, 0)

const plain = (passes?: DepthPasses, startZMM = 0) =>
  generateVCarve(L, VB, { angleDeg: 60, maxDepthMM: 6 - startZMM, zStartMM: -startZMM, islandDs: [], safeHeightMM: SAFE, passes })
const flat = (passes?: DepthPasses, startZMM = 0) =>
  generateFlatVCarve(L, null, VB, { angleDeg: 60, maxDepthMM: 3, islandDs: [], stepDownMM: 3, stepoverPercent: 40, safeHeightMM: SAFE, startZMM, vFloorStepMM: 0.3, passes }, 'vbit')

describe.each([['a plain V-carve', plain], ['a V-carve whose V-bit clears its own floor', flat]] as const)('depth passes of %s', (_, gen) => {
  it('never take more than the step down at once, where one pass took the whole depth', async () => {
    expect(carve(await gen()).worstBite).toBeGreaterThan(2.5)
    expect(carve(await gen({ stepDownMM: 1 })).worstBite).toBeLessThan(1.05)
  })

  it('leave exactly the shape one pass leaves', async () => {
    const one = carve(await gen()).map
    for (const passes of [{ stepDownMM: 1 }, { finishMM: 0.3 }, { stepDownMM: 1.3, finishMM: 0.3 }])
      expect(worstDiff(carve(await gen(passes)).map, one)).toBeLessThan(0.02)
  })

  it('never move through stock at rapid speed', async () => {
    expect(carve(await gen({ stepDownMM: 1, finishMM: 0.3 })).rapidInStock).toBe(0)
  })

  it('end with the whole carve at size, which has only the finishing allowance left to take', async () => {
    const one = await gen()
    const segs = await gen({ stepDownMM: 1, finishMM: 0.3 })
    expect(segs.slice(-one.length)).toEqual(one)
    const rough = carve(segs.slice(0, -one.length)).map, done = carve(one).map
    expect(rough.reduce((m, z, i) => Math.max(m, z - done[i]), 0)).toBeLessThan(0.32)
    expect(rough.reduce((m, z) => Math.min(m, z), 0) - done.reduce((m, z) => Math.min(m, z), 0)).toBeGreaterThan(0.25)
  })

  it('are measured down from a pocket floor when the carve starts on one', async () => {
    const one = carve(await gen(undefined, -2), -2).map
    const stepped = carve(await gen({ stepDownMM: 1 }, -2), -2)
    expect(stepped.worstBite).toBeLessThan(1.05)
    expect(worstDiff(stepped.map, one)).toBeLessThan(0.02)
    // The first pass goes a full step below that floor, not below the stock's top.
    expect((await gen({ stepDownMM: 1 }, -2)).some((s) => Math.abs(s.z + 3) < 1e-6)).toBe(true)
  })

  it('change nothing when there are none', async () => {
    expect(await gen({ stepDownMM: 0, finishMM: 0 })).toEqual(await gen())
  })
})

describe('a later pass meeting a long stretch already at size', () => {
  // Deep, 30 mm of shallow neck, deep again.
  const at = (x: number, z: number, rapid = false): MotionSegment => ({ x, y: 10, z, rapid })
  const neck = [at(0, SAFE, true), at(0, -3), at(4, -3), at(5, -0.5), at(35, -0.5), at(36, -3), at(40, -3), at(40, SAFE, true)]

  it('lifts over it to the next deep part, straight up and straight down', () => {
    const segs = inDepthPasses(neck, { stepDownMM: 1 }, 0, SAFE)
    let feedOverNeck = 0
    segs.forEach((s, i) => {
      const p = segs[i - 1]
      if (!p) return
      if (Math.abs(s.x - p.x) > 20) { if (s.rapid) expect([p.z, s.z]).toEqual([SAFE, SAFE]); else feedOverNeck++ }
      if (s.rapid && p.z < SAFE) expect(s.x).toBe(p.x)
    })
    expect(feedOverNeck).toBe(1)
    expect(Math.min(...segs.map((s) => s.z))).toBe(-3)
  })
})

describe('depth passes of a plain V-carve', () => {
  it('do not run the shallow parts again once they are at size', async () => {
    const one = await plain()
    const passes = Math.ceil(-one.reduce((m, s) => Math.min(m, s.z), 0))
    expect(passes).toBeGreaterThan(3)
    expect(cutLength(await plain({ stepDownMM: 1 }))).toBeLessThan(cutLength(one) * passes * 0.9)
  })
})
