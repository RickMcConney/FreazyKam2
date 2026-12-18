// A V-carve must never leave the shape it carves. JSPoly, handed an outline that touches
// itself once rounded, invents skeleton points instead of failing — see medialAxis in vcarve.ts.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { jspoly } from './lib/jspoly.js'
import { generateFlatVCarve } from './inlay'
import { generateVCarve, __soundSegments } from './vcarve'
import type { Tool } from '../store/toolStore'

const base = { fluteCount: 2, rpm: 18000, xyFeedMmMin: 2000, zFeedMmMin: 400, maxDepthMM: 20 }
const VBIT: Tool = { ...base, id: 'v', name: 'V', type: 'vbit', diameterMM: 6.35, vbitAngleDeg: 60 }
const MILL: Tool = { ...base, id: 'e', name: 'E', type: 'endmill', diameterMM: 3.175 }

// The "1" of a real logo, at the very spot on the stock where its V-carve cut a straight line
// 257 mm out, 2.5 mm deep, off the side of the board. 0.01 mm either way and it did not.
const ONE = 'M54.0967,207.2424 L54.2326,207.4263 L54.3845,207.6017 L54.5524,207.7686 L54.7363,207.9271 L54.9362,208.0771 L55.152,208.2186 L55.3839,208.3517 L55.6317,208.4763 L62.5237,210.7637 L62.7946,210.8558 L63.0654,210.9217 L63.3363,210.9611 L63.6072,210.9743 L63.9383,210.9597 L64.2543,210.916 L64.5552,210.8431 L64.8412,210.7411 L65.112,210.6098 L65.3678,210.4495 L65.6086,210.26 L65.8343,210.0413 L66.0459,209.809 L66.2293,209.5635 L66.3845,209.3049 L66.5115,209.0331 L66.6102,208.7481 L66.6808,208.45 L66.7231,208.1387 L66.7372,207.8142 L66.7372,165.9803 L66.7226,165.6624 L66.6789,165.3558 L66.606,165.0604 L66.5039,164.7764 L66.3727,164.5037 L66.2124,164.2422 L66.0229,163.9921 L65.8042,163.7532 L65.5719,163.5416 L65.3264,163.3582 L65.0678,163.203 L64.796,163.076 L64.511,162.9773 L64.2129,162.9067 L63.9016,162.8644 L63.5771,162.8503 L63.2592,162.8644 L62.9526,162.9067 L62.6573,162.9773 L62.3732,163.076 L62.1005,163.203 L61.8391,163.3582 L61.5889,163.5416 L61.35,163.7532 L61.1384,163.9921 L60.955,164.2422 L60.7998,164.5037 L60.6728,164.7764 L60.5741,165.0604 L60.5035,165.3558 L60.4612,165.6624 L60.4471,165.9803 L60.4471,203.4502 L59.5216,203.1267 L58.551,202.758 L58.0657,202.6 L57.603,202.4872 L57.1628,202.4195 L56.7452,202.3969 L56.4137,202.4105 L56.0962,202.4514 L55.7929,202.5196 L55.5037,202.6151 L55.2286,202.7378 L54.9676,202.8878 L54.7208,203.0651 L54.488,203.2697 L54.2834,203.5025 L54.1061,203.7493 L53.9561,204.0103 L53.8334,204.2854 L53.7379,204.5746 L53.6697,204.8779 L53.6288,205.1954 L53.6152,205.5269 L53.6227,205.7644 L53.6453,205.9953 L53.6829,206.2196 L53.7356,206.4373 L53.8033,206.6485 L53.886,206.853 L53.9838,207.051 Z'

type P = { x: number; y: number; radius: number }
const seg = (a: [number, number, number], b: [number, number, number]) => {
  const p = ([x, y, radius]: [number, number, number]): P => ({ x, y, radius })
  return { point0: p(a), point1: p(b) }
}

describe('a V-carve stays inside its shape', () => {
  afterEach(() => vi.restoreAllMocks())

  it('carves the logo "1" that used to run off the stock without leaving its outline', async () => {
    const segs = await generateFlatVCarve(ONE, MILL, VBIT, {
      angleDeg: 60, maxDepthMM: 2.5, islandDs: [], stepDownMM: 1.5875, stepoverPercent: 40, vFloorStepMM: 0.5,
    }, 'vbit')
    const xs = segs.map((s) => s.x), ys = segs.map((s) => s.y)
    expect(Math.min(...xs)).toBeGreaterThan(53.61)
    expect(Math.max(...xs)).toBeLessThan(66.74)
    expect(Math.min(...ys)).toBeGreaterThan(162.84)
    expect(Math.max(...ys)).toBeLessThan(210.98)
  })

  it('never hands JSPoly a speck of a hole, which rounds into lines lying over each other', async () => {
    const spy = vi.spyOn(jspoly, 'construct_medial_axis')
    await generateVCarve('M0,0 L40,0 L40,20 L0,20 Z M10,10 L10.004,10.004 L10.008,10 Z M20,8 L20,12 L24,12 L24,8 Z', VBIT, {
      angleDeg: 60, maxDepthMM: 2.5, islandDs: [],
    })
    expect(spy.mock.calls.map((c) => (c[1] as unknown[]).length)).toEqual([1])
  })

  it('tries again, and cuts no stray, when the skeleton that comes back leaves the shape', async () => {
    const real = jspoly.construct_medial_axis
    const want = await generateVCarve('M0,0 L40,0 L40,20 L0,20 Z', VBIT, { angleDeg: 60, maxDepthMM: 2.5, islandDs: [] })
    let calls = 0
    vi.spyOn(jspoly, 'construct_medial_axis').mockImplementation((...a: Parameters<typeof real>) => {
      const out = real.apply(jspoly, a)
      return calls++ === 0 ? [...out, seg([2000, 1000, 1000], [-20000, 1000, 20000])] : out
    })
    const got = await generateVCarve('M0,0 L40,0 L40,20 L0,20 Z', VBIT, { angleDeg: 60, maxDepthMM: 2.5, islandDs: [] })
    expect(calls).toBe(2)
    expect(got.length).toBe(want.length)
    expect(Math.min(...got.map((s) => s.x))).toBeGreaterThan(-0.01)
  })
})

describe('checking a skeleton against its walls', () => {
  const square = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }]
  const check = (s: ReturnType<typeof seg>, holes: { x: number; y: number }[][] = []) => __soundSegments([s], square, holes).length === 1

  it('keeps a segment running out to a corner, where its clearance is nothing', () => {
    expect(check(seg([0, 0, 0], [500, 500, 500]))).toBe(true)
  })
  it('refuses one that crosses a wall, from the middle or from the wall itself', () => {
    expect(check(seg([500, 500, 500], [-9000, 500, 9000]))).toBe(false)
    expect(check(seg([0, 500, 0], [-9000, 500, 9000]))).toBe(false)
  })
  it('refuses one that claims more room than it has', () => {
    expect(check(seg([300, 500, 400], [500, 500, 500]))).toBe(false)
  })
  it('refuses one that crosses nothing but is outside, or in a hole', () => {
    expect(check(seg([-500, 500, 500], [-700, 500, 700]))).toBe(false)
    const hole = [{ x: 200, y: 200 }, { x: 800, y: 200 }, { x: 800, y: 800 }, { x: 200, y: 800 }]
    expect(check(seg([490, 500, 290], [500, 500, 300]), [hole])).toBe(false)
  })
})
