import { describe, it, expect } from 'vitest'
import { generateFlatVCarve, generateInlayFemale } from './inlay'
import { generateVCarve } from './vcarve'
import { LETTER_G } from './letterG.fixture'
import { flattenPath, ptSegDist } from './pathFlattener'
import type { MotionSegment } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'

// A V-carve with a FLAT BOTTOM (cam/inlay generateFlatVCarve): an end mill clears the floor
// of whatever is wider than the V-bit reaches at Max Depth, and the V-bit cuts the walls.
// Judged by carving both halves into a height map and comparing it with the shape the cut
// is meant to leave — depth = min(D, distance to the nearest wall / tan(θ/2)) — because a
// toolpath that leaves a ridge or cuts a groove looks entirely reasonable on the canvas.

const EM: Tool = { id: 'em', name: '1/8 EM', type: 'endmill', diameterMM: 3.175, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }
const VB: Tool = { id: 'vb', name: '60 V-bit', type: 'vbit', diameterMM: 12.7, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 20, vbitAngleDeg: 60 }
const TAN = Math.tan(Math.PI / 6)
const D = 3
const W = 50, H = 30, CX = 25, CY = 15, IR = 5
const OUTER = `M 0 0 L ${W} 0 L ${W} ${H} L 0 ${H} Z`
const ISLAND = 'M ' + Array.from({ length: 72 }, (_, i) => {
  const a = (-2 * Math.PI * i) / 72
  return `${(CX + IR * Math.cos(a)).toFixed(4)} ${(CY + IR * Math.sin(a)).toFixed(4)}`
}).join(' L ') + ' Z'
const P = { angleDeg: 60, maxDepthMM: D, islandDs: [ISLAND], stepDownMM: 1.5, stepoverPercent: 40, rampIn: true, safeHeightMM: 5 }

const RES = 0.2
const NX = Math.round(W / RES) + 1, NY = Math.round(H / RES) + 1

/** Lower a height map by every cutting move, sampled along its length (arcs chorded). */
function carve(h: Float64Array, segs: MotionSegment[], tool: Tool) {
  const stamp = (x: number, y: number, z: number) => {
    if (z >= 0) return
    // A cone cuts nothing past where it leaves the surface.
    const R = tool.type === 'endmill' ? tool.diameterMM / 2 : Math.min(tool.diameterMM / 2, -z * TAN)
    for (let j = Math.max(0, Math.floor((y - R) / RES)); j <= Math.min(NY - 1, Math.ceil((y + R) / RES)); j++)
      for (let i = Math.max(0, Math.floor((x - R) / RES)); i <= Math.min(NX - 1, Math.ceil((x + R) / RES)); i++) {
        const d = Math.hypot(i * RES - x, j * RES - y)
        if (d > R) continue
        const zz = tool.type === 'endmill' ? z : z + d / TAN
        if (zz < h[j * NX + i]) h[j * NX + i] = zz
      }
  }
  let px = 0, py = 0, pz = 5
  for (const s of segs) {
    if (s.toolChange) continue
    if (!s.rapid) {
      const pts: [number, number, number][] = []
      if (s.arc) {
        const a0 = Math.atan2(py - s.arc.cy, px - s.arc.cx), r = Math.hypot(px - s.arc.cx, py - s.arc.cy)
        let sw = Math.atan2(s.y - s.arc.cy, s.x - s.arc.cx) - a0
        if (s.arc.cw ? sw >= 0 : sw <= 0) sw += s.arc.cw ? -2 * Math.PI : 2 * Math.PI
        const n = Math.max(2, Math.ceil((Math.abs(sw) * r) / 0.1))
        for (let k = 0; k <= n; k++) pts.push([s.arc.cx + r * Math.cos(a0 + (sw * k) / n), s.arc.cy + r * Math.sin(a0 + (sw * k) / n), pz + ((s.z - pz) * k) / n])
      } else {
        const n = Math.max(1, Math.ceil(Math.hypot(s.x - px, s.y - py, s.z - pz) / 0.05))
        for (let k = 0; k <= n; k++) pts.push([px + ((s.x - px) * k) / n, py + ((s.y - py) * k) / n, pz + ((s.z - pz) * k) / n])
      }
      for (const [x, y, z] of pts) stamp(x, y, z)
    }
    px = s.x; py = s.y; pz = s.z
  }
}

/** The surface the carve should leave, at a point. */
function ideal(x: number, y: number): number {
  const toIsland = Math.hypot(x - CX, y - CY) - IR
  if (toIsland < 0) return 0
  return -Math.min(D, Math.min(x, W - x, y, H - y, toIsland) / TAN)
}

/** Worst depth cut below the ideal, and the share of the area left standing above it. */
function score(segsByTool: [MotionSegment[], Tool][]) {
  const h = new Float64Array(NX * NY)
  for (const [segs, tool] of segsByTool) carve(h, segs, tool)
  let overcut = 0, uncut = 0
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const e = ideal(i * RES, j * RES), v = h[j * NX + i]
    overcut = Math.max(overcut, e - v)
    if (v > e + 0.15) uncut++
  }
  return { overcut, uncutShare: uncut / (NX * NY) }
}

describe('a V-carve with a flat bottom cleared by an end mill', () => {
  it('leaves the shape a V-bit and a flat floor should — walls at the bit angle, floor at Max Depth, the island standing', async () => {
    const em = await generateFlatVCarve(OUTER, EM, VB, P, 'endmill')
    const vb = await generateFlatVCarve(OUTER, EM, VB, P, 'vbit')
    expect(em.length).toBeGreaterThan(0)
    expect(vb.length).toBeGreaterThan(0)
    const { overcut, uncutShare } = score([[em, EM], [vb, VB]])
    expect(overcut).toBeLessThan(0.05)
    expect(uncutShare).toBeLessThan(0.002)
  })

  it.each(['raster', 'contour', 'auto'] as const)('clears the same floor whichever way the end mill runs it: %s', async (floorStrategy) => {
    const em = await generateFlatVCarve(OUTER, EM, VB, { ...P, floorStrategy }, 'endmill')
    const vb = await generateFlatVCarve(OUTER, EM, VB, { ...P, floorStrategy }, 'vbit')
    const { overcut, uncutShare } = score([[em, EM], [vb, VB]])
    expect(overcut).toBeLessThan(0.05)
    expect(uncutShare).toBeLessThan(0.002)
  })

  it('enters the end mill on a ramp when Ramp In is on, and plunges straight down when it is off', async () => {
    // A straight plunge: a feed move that drops into the stock with no XY travel. A drop at
    // the end of a `travel` hop is back onto floor the pass has already cleared (the link
    // rides half a millimetre over it) — not an entry, and a pocket makes it ramp or not.
    const plunges = (segs: MotionSegment[]) => segs.filter((s, i) => i > 0 && !s.rapid && s.z < -1e-6
      && s.z < segs[i - 1].z - 1e-6 && Math.hypot(s.x - segs[i - 1].x, s.y - segs[i - 1].y) < 1e-9
      && !segs[i - 1].travel).length
    const ramped = await generateFlatVCarve(OUTER, EM, VB, { ...P, rampIn: true }, 'endmill')
    const plunged = await generateFlatVCarve(OUTER, EM, VB, { ...P, rampIn: false }, 'endmill')
    expect(plunges(ramped)).toBe(0)
    expect(plunges(plunged)).toBeGreaterThan(0)
  })

  it('is needed: a plain V-carve capped at the same depth leaves most of a wide shape standing', async () => {
    const plain = await generateVCarve(OUTER, VB, { angleDeg: 60, maxDepthMM: D, islandDs: [ISLAND], safeHeightMM: 5 })
    expect(score([[plain, VB]]).uncutShare).toBeGreaterThan(0.5)
  })

  it('never cuts below the floor with either tool', async () => {
    for (const only of ['endmill', 'vbit'] as const)
      for (const s of await generateFlatVCarve(OUTER, EM, VB, P, only)) expect(s.z).toBeGreaterThanOrEqual(-D - 1e-6)
  })

  it('gives the end mill nothing — not an error — where the shape is too narrow for a floor', async () => {
    const strip = 'M 0 0 L 40 0 L 40 3 L 0 3 Z'
    expect(await generateFlatVCarve(strip, EM, VB, { ...P, islandDs: [] }, 'endmill')).toEqual([])
    expect((await generateFlatVCarve(strip, EM, VB, { ...P, islandDs: [] }, 'vbit')).length).toBeGreaterThan(0)
  })

  it('carves its depth below the surface it starts on, keeping moves at safe height there', async () => {
    const at0 = await generateFlatVCarve(OUTER, EM, VB, P, 'endmill')
    const at2 = await generateFlatVCarve(OUTER, EM, VB, { ...P, startZMM: -2 }, 'endmill')
    expect(at2.length).toBe(at0.length)
    at0.forEach((s, i) => expect(at2[i].z).toBeCloseTo(s.z >= 5 - 1e-9 ? s.z : s.z - 2, 9))
  })

  it('refuses an open path', async () => {
    await expect(generateFlatVCarve('M 0 0 L 0 40 L 40 40 L 40 0', EM, VB, { ...P, islandDs: [] }, 'vbit')).rejects.toThrow(/open/)
  })
})

// A band narrower than the end mill plus two wall half-widths: at 2 mm a 60° bit's walls take
// 1.15 mm each side of a 5 mm band, and the 2.7 mm floor between them is too narrow for a
// 3.175 mm end mill — so the V-bit clears all of it, in loops. Those loops are the options.
describe('the V-bit floor clearing of a flat-bottomed V-carve', () => {
  const BAND = 'M 0 0 L 40 0 L 40 5 L 0 5 Z'
  const BP = { angleDeg: 60, maxDepthMM: 2, islandDs: [], stepDownMM: 2, stepoverPercent: 40, rampIn: true, safeHeightMM: 5 }
  const cutLength = (segs: MotionSegment[]) => {
    let L = 0
    for (let i = 1; i < segs.length; i++) if (!segs[i].rapid) L += Math.hypot(segs[i].x - segs[i - 1].x, segs[i].y - segs[i - 1].y)
    return L
  }

  it('skipped, laps the walls at the floor and leaves the floor between them uncleared', async () => {
    const cleared = await generateFlatVCarve(BAND, EM, VB, BP, 'vbit')
    const skipped = await generateFlatVCarve(BAND, EM, VB, { ...BP, skipVFloor: true }, 'vbit')
    expect(await generateFlatVCarve(BAND, EM, VB, BP, 'endmill')).toHaveLength(0)
    // The lap: the tip at the floor, a half-width in from the long walls.
    const hw = 2 * TAN
    const onLap = skipped.filter((s) => !s.rapid && Math.abs(s.z + 2) < 1e-6 && (Math.abs(s.y - hw) < 0.01 || Math.abs(s.y - (5 - hw)) < 0.01))
    expect(onLap.length).toBeGreaterThan(0)
    expect(Math.min(...skipped.map((s) => s.z))).toBeGreaterThanOrEqual(-2 - 1e-6)
    // Nothing cut at the floor's middle, which the clearing loops run along (away from the
    // band's ends, where the lap itself turns across it).
    const atMiddle = (segs: MotionSegment[]) => segs.some((s, i) => {
      const p = segs[i - 1]
      return !!p && !s.rapid && Math.abs(s.z + 2) < 1e-6 && Math.abs(p.z + 2) < 1e-6
        && Math.abs(s.y - 2.5) < 0.3 && Math.abs(p.y - 2.5) < 0.3 && Math.min(s.x, p.x) < 30 && Math.max(s.x, p.x) > 10
    })
    expect(atMiddle(cleared)).toBe(true)
    expect(atMiddle(skipped)).toBe(false)
    expect(cutLength(skipped)).toBeLessThan(cutLength(cleared) / 2)
  })

  it('cleared, spaces its loops by the V-bit stepover — twice the step, about half the loops', async () => {
    const fine = cutLength(await generateFlatVCarve(BAND, EM, VB, { ...BP, vFloorStepMM: 0.15 }, 'vbit'))
    const coarse = cutLength(await generateFlatVCarve(BAND, EM, VB, { ...BP, vFloorStepMM: 0.3 }, 'vbit'))
    expect(coarse).toBeLessThan(fine * 0.7)
    expect(coarse).toBeGreaterThan(fine * 0.3)
  })
})

// "Same V-bit" as the clearing tool: no end mill, so the bit's loops take the whole floor.
describe('a V-carve whose V-bit clears the floor itself', () => {
  const step = 0.15

  it('leaves the same flat-bottomed shape with no end mill at all, the island standing', async () => {
    const vb = await generateFlatVCarve(OUTER, null, VB, { ...P, vFloorStepMM: step }, 'vbit')
    const { overcut, uncutShare } = score([[vb, VB]])
    expect(overcut).toBeLessThan(0.05)
    expect(uncutShare).toBeLessThan(0.005)
  })

  it('clears the floor even if told to skip what an end mill would miss — there is no end mill', async () => {
    const vb = await generateFlatVCarve(OUTER, null, VB, { ...P, vFloorStepMM: step, skipVFloor: true }, 'vbit')
    expect(score([[vb, VB]]).uncutShare).toBeLessThan(0.005)
  })

  it('never feeds or rapids below the surface across the island', async () => {
    const vb = await generateFlatVCarve(OUTER, null, VB, { ...P, vFloorStepMM: step }, 'vbit')
    const reach = IR + D * TAN - 0.02
    for (let i = 1; i < vb.length; i++) {
      const a = vb[i - 1], b = vb[i]
      if (a.z > -D + 1e-6 || b.z > -D + 1e-6) continue
      const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2
      const t = L2 ? Math.max(0, Math.min(1, ((CX - a.x) * (b.x - a.x) + (CY - a.y) * (b.y - a.y)) / L2)) : 0
      expect(Math.hypot(a.x + t * (b.x - a.x) - CX, a.y + t * (b.y - a.y) - CY)).toBeGreaterThan(reach)
    }
  })

  it('clears a wide floor to its middle at the finest step', async () => {
    const S = 60, sq = `M 0 0 L ${S} 0 L ${S} ${S} L 0 ${S} Z`
    const vb = await generateFlatVCarve(sq, null, VB, { ...P, maxDepthMM: 2, islandDs: [], vFloorStepMM: 0.05 }, 'vbit')
    expect(Math.min(...vb.filter((s) => !s.rapid).map((s) => Math.hypot(s.x - S / 2, s.y - S / 2)))).toBeLessThan(0.2)
  })

  it('clears from the middle out, so each wall is formed after the floor beside it is open', async () => {
    const vb = await generateFlatVCarve(OUTER, null, VB, { ...P, vFloorStepMM: step }, 'vbit')
    const hw = D * TAN
    const fromWall = (s: MotionSegment) => Math.min(s.x, W - s.x, s.y, H - s.y, Math.hypot(s.x - CX, s.y - CY) - IR)
    const cuts = vb.filter((s) => !s.rapid && s.z < 0)
    // No floor a few loops in from a wall is cut after the wall beside it — beside meaning
    // close enough that the two cuts overlap.
    const wall = cuts.map((s, i) => ({ s, i })).filter(({ s }) => fromWall(s) < hw + 0.02)
    const inside = cuts.map((s, i) => ({ s, i })).filter(({ s }) => fromWall(s) > hw + 3 * step)
    expect(wall.length).toBeGreaterThan(0)
    let late = 0
    for (const f of inside) if (wall.some((w) => w.i < f.i && Math.hypot(w.s.x - f.s.x, w.s.y - f.s.y) < hw)) late++
    expect(late).toBe(0)
    // And outward all the way: the floor's middle is cut before the loop beside the wall.
    const deepest = cuts.findIndex((s) => fromWall(s) > 4.5)
    expect(deepest).toBeGreaterThanOrEqual(0)
    expect(deepest).toBeLessThan(cuts.findIndex((s) => fromWall(s) < hw + 1.5 * step))
  })

  it('gives the end mill nothing to do', async () => {
    expect(await generateFlatVCarve(OUTER, null, VB, P, 'endmill')).toEqual([])
  })
})

describe('the end mill on a stroke only a little wider than it', () => {
  // A 3.3 mm wide C, 270° round, carved 1 mm deep: its floor is 2.15 mm wide, so the 2 mm end
  // mill's is a thin loop, out along one side of the stroke and back along the other. Begun
  // anywhere but an end, the stroke is swept three times. Turned so that the loop's first vertex
  // as Clipper lists it is near the middle of the stroke (19.9 mm from an end, unfixed).
  const C = 'M -6.6500 11.5181 L -7.2437 11.1543 L -7.8175 10.7599 L -8.3700 10.3360 L -8.8994 9.8838 L -9.4045 9.4045 L -9.8838 8.8994 L -10.3360 8.3700 L -10.7599 7.8175 L -11.1543 7.2437 L -11.5181 6.6500 L -11.8504 6.0381 L -12.1502 5.4096 L -12.4166 4.7663 L -12.6491 4.1099 L -12.8468 3.4423 L -13.0094 2.7652 L -13.1363 2.0806 L -13.2271 1.3902 L -13.2818 0.6961 L -13.3000 0.0000 L -13.2818 -0.6961 L -13.2271 -1.3902 L -13.1363 -2.0806 L -13.0094 -2.7652 L -12.8468 -3.4423 L -12.6491 -4.1099 L -12.4166 -4.7663 L -12.1502 -5.4096 L -11.8504 -6.0381 L -11.5181 -6.6500 L -11.1543 -7.2437 L -10.7599 -7.8175 L -10.3360 -8.3700 L -9.8838 -8.8994 L -9.4045 -9.4045 L -8.8994 -9.8838 L -8.3700 -10.3360 L -7.8175 -10.7599 L -7.2437 -11.1543 L -6.6500 -11.5181 L -6.0381 -11.8504 L -5.4096 -12.1502 L -4.7663 -12.4166 L -4.1099 -12.6491 L -3.4423 -12.8468 L -2.7652 -13.0094 L -2.0806 -13.1363 L -1.3902 -13.2271 L -0.6961 -13.2818 L -0.0000 -13.3000 L 0.6961 -13.2818 L 1.3902 -13.2271 L 2.0806 -13.1363 L 2.7652 -13.0094 L 3.4423 -12.8468 L 4.1099 -12.6491 L 4.7663 -12.4166 L 5.4096 -12.1502 L 6.0381 -11.8504 L 6.6500 -11.5181 L 7.2437 -11.1543 L 7.8175 -10.7599 L 8.3700 -10.3360 L 8.8994 -9.8838 L 9.4045 -9.4045 L 9.8838 -8.8994 L 10.3360 -8.3700 L 10.7599 -7.8175 L 11.1543 -7.2437 L 11.5181 -6.6500 L 11.8504 -6.0381 L 12.1502 -5.4096 L 12.4166 -4.7663 L 12.6491 -4.1099 L 12.8468 -3.4423 L 13.0094 -2.7652 L 13.1363 -2.0806 L 13.2271 -1.3902 L 13.2818 -0.6961 L 13.3000 -0.0000 L 13.2818 0.6961 L 13.2271 1.3902 L 13.1363 2.0806 L 13.0094 2.7652 L 12.8468 3.4423 L 12.6491 4.1099 L 12.4166 4.7663 L 12.1502 5.4096 L 11.8504 6.0381 L 11.5181 6.6500 L 8.6603 5.0000 L 8.9101 4.5399 L 9.1355 4.0674 L 9.3358 3.5837 L 9.5106 3.0902 L 9.6593 2.5882 L 9.7815 2.0791 L 9.8769 1.5643 L 9.9452 1.0453 L 9.9863 0.5234 L 10.0000 -0.0000 L 9.9863 -0.5234 L 9.9452 -1.0453 L 9.8769 -1.5643 L 9.7815 -2.0791 L 9.6593 -2.5882 L 9.5106 -3.0902 L 9.3358 -3.5837 L 9.1355 -4.0674 L 8.9101 -4.5399 L 8.6603 -5.0000 L 8.3867 -5.4464 L 8.0902 -5.8779 L 7.7715 -6.2932 L 7.4314 -6.6913 L 7.0711 -7.0711 L 6.6913 -7.4314 L 6.2932 -7.7715 L 5.8779 -8.0902 L 5.4464 -8.3867 L 5.0000 -8.6603 L 4.5399 -8.9101 L 4.0674 -9.1355 L 3.5837 -9.3358 L 3.0902 -9.5106 L 2.5882 -9.6593 L 2.0791 -9.7815 L 1.5643 -9.8769 L 1.0453 -9.9452 L 0.5234 -9.9863 L -0.0000 -10.0000 L -0.5234 -9.9863 L -1.0453 -9.9452 L -1.5643 -9.8769 L -2.0791 -9.7815 L -2.5882 -9.6593 L -3.0902 -9.5106 L -3.5837 -9.3358 L -4.0674 -9.1355 L -4.5399 -8.9101 L -5.0000 -8.6603 L -5.4464 -8.3867 L -5.8779 -8.0902 L -6.2932 -7.7715 L -6.6913 -7.4314 L -7.0711 -7.0711 L -7.4314 -6.6913 L -7.7715 -6.2932 L -8.0902 -5.8779 L -8.3867 -5.4464 L -8.6603 -5.0000 L -8.9101 -4.5399 L -9.1355 -4.0674 L -9.3358 -3.5837 L -9.5106 -3.0902 L -9.6593 -2.5882 L -9.7815 -2.0791 L -9.8769 -1.5643 L -9.9452 -1.0453 L -9.9863 -0.5234 L -10.0000 0.0000 L -9.9863 0.5234 L -9.9452 1.0453 L -9.8769 1.5643 L -9.7815 2.0791 L -9.6593 2.5882 L -9.5106 3.0902 L -9.3358 3.5837 L -9.1355 4.0674 L -8.9101 4.5399 L -8.6603 5.0000 L -8.3867 5.4464 L -8.0902 5.8779 L -7.7715 6.2932 L -7.4314 6.6913 L -7.0711 7.0711 L -6.6913 7.4314 L -6.2932 7.7715 L -5.8779 8.0902 L -5.4464 8.3867 L -5.0000 8.6603 Z'
  const ENDS: [number, number][] = [[-5.825,10.089], [10.089,5.825]]
  it('goes in at an end of the stroke, so it is cut out and back without retracing it', async () => {
    const segs = await generateFlatVCarve(C, { ...EM, diameterMM: 2 }, VB,
      { angleDeg: 60, maxDepthMM: 1, islandDs: [], stepDownMM: 1, stepoverPercent: 40, rampIn: true, safeHeightMM: 5, floorStrategy: 'auto' }, 'endmill')
    // One ring: it goes into the stock once.
    expect(segs.filter((s, i) => i > 0 && !s.rapid && segs[i - 1].rapid).length).toBe(1)
    // Where the entry reaches full depth: within a few millimetres of one of the stroke's ends.
    const down = segs.find((s) => !s.rapid && s.z <= -1 + 1e-6)!
    const toEnd = Math.min(...ENDS.map(([x, y]) => Math.hypot(down.x - x, down.y - y)))
    expect(toEnd).toBeLessThan(3)
  })

  // Lifts to safe height: three levels of 0.35 mm.
  const retracts = (segs: MotionSegment[]) => segs.filter((s, i) => i > 0 && s.rapid && s.z >= 5 - 1e-9 && !segs[i - 1].rapid).length
  const cut = (d: string, floorStrategy: 'contour' | 'raster') => generateFlatVCarve(d, { ...EM, diameterMM: 2 }, VB,
    { angleDeg: 60, maxDepthMM: 1, islandDs: [], stepDownMM: 0.35, stepoverPercent: 40, rampIn: true, safeHeightMM: 5, floorStrategy }, 'endmill')

  it('steps down its ring without lifting between levels', async () => {
    // Up once, at the end: each level goes on from where the one above ended on the same ring.
    expect(retracts(await cut(C, 'contour'))).toBe(1)
  })

  it('cuts each separate ring to full depth before the next: one lift per ring, not per level', async () => {
    // Two bars joined by a neck the floor does not reach: two thin rings, no fill between them.
    const BARS = 'M 0 0 L 20 0 L 20 1.15 L 24 1.15 L 24 0 L 44 0 L 44 3.3 L 24 3.3 L 24 2.15 L 20 2.15 L 20 3.3 L 0 3.3 Z'
    expect(retracts(await cut(BARS, 'contour'))).toBe(2)
  })

  it('steps from a raster row onto the wall ring where the row ends on it, on a real G: two lifts a level at most', async () => {
    // Its rows end ON the curved limit the wall ring follows, and the straight move onto the ring
    // failed the travel test by the microns its polygon's chords stray past that limit (9 lifts).
    const segs = await generateFlatVCarve(LETTER_G, { ...EM, diameterMM: 3.175 }, VB,
      { angleDeg: 60, maxDepthMM: 2.5, islandDs: [], stepDownMM: 0.9, stepoverPercent: 40, rampIn: true, safeHeightMM: 5, floorStrategy: 'raster' }, 'endmill')
    expect(retracts(segs)).toBeLessThanOrEqual(6)
  })

  it('rasters the curved stroke without lifting between its rows: once a level at most', async () => {
    // The rows are short chords across the bend; the straight hop between two row ends leaves
    // the floor on the inside of it, so the hop follows the wall ring instead (30 lifts before).
    expect(retracts(await cut(C, 'raster'))).toBeLessThanOrEqual(3)
  })
})

describe('a V-bit clearing its own floor, at corners tighter than its wall band', () => {
  const VB90: Tool = { ...VB, vbitAngleDeg: 90 }
  const R = 2.4
  // 40 × 30 with 2.4 mm corners, chorded as a traced region is.
  const rounded = 'M ' + [[40 - R, R, -90], [40 - R, 30 - R, 0], [R, 30 - R, 90], [R, R, 180]].flatMap(([cx, cy, a0]) =>
    Array.from({ length: 7 }, (_, i) => {
      const a = ((a0 + i * 15) * Math.PI) / 180
      return `${(cx + R * Math.cos(a)).toFixed(4)} ${(cy + R * Math.sin(a)).toFixed(4)}`
    })).join(' L ') + ' Z'
  const run = (d: string) => generateFlatVCarve(d, null, VB90,
    { angleDeg: 90, maxDepthMM: 2, islandDs: [], stepDownMM: 2, stepoverPercent: 30, safeHeightMM: 5, vFloorStepMM: 0.15 }, 'vbit')
  const plunges = (segs: MotionSegment[]) => segs.filter((s, i) => i > 0 && !s.rapid && segs[i - 1].rapid).length

  it('goes down once, for the floor lap and the floor loops joined, never at each rounded corner', async () => {
    expect(flattenPath(rounded, 0.05)).toHaveLength(1)
    expect(plunges(await run(rounded))).toBe(1)
  })

  // The inlay's socket is the same carve with its runs as made — not joined (vcarveRuns), which
  // would tidy the stubs away and hide that the band carve had gone back to making them.
  it('is carved without a stub at any rounded corner to begin with', async () => {
    const { vbitSegs } = await generateInlayFemale(rounded, EM, VB90,
      { angleDeg: 90, pocketDepthMM: 2, stepDownMM: 2, stepoverPercent: 30, glueLineMM: 0, clearanceMM: 0, islandDs: [], safeHeightMM: 5, vFloorStepMM: 0.15 })
    // The floor lap and the loops where the end mill can't reach. A stub a corner makes it 11.
    expect(plunges(vbitSegs)).toBe(5)
  })

  it('still runs up into every sharp corner, which the floor lap cannot form', async () => {
    const segs = await run('M 0 0 L 40 0 L 40 30 L 0 30 Z')
    for (const [x, y] of [[0, 0], [40, 0], [40, 30], [0, 30]])
      expect(segs.some((s) => !s.rapid && Math.hypot(s.x - x, s.y - y) < 0.05 && s.z > -0.05)).toBe(true)
  })
})

describe('a symmetric shape cleared by the V-bit alone', () => {
  // A rotor: a hexagon of three long and three short sides round a three-armed island, so three
  // like lobes, each with a wide middle and a pocket in either corner.
  const turn = (r: number, deg: number): [number, number] => [60 + r * Math.cos((deg * Math.PI) / 180), 60 + r * Math.sin((deg * Math.PI) / 180)]
  const toD = (p: [number, number][]) => `M ${p.map((q) => q.join(' ')).join(' L ')} Z`
  const ROTOR = toD([0, 120, 240].flatMap((a) => [turn(34, a - 13), turn(34, a + 13)]))
  const ARMS = toD([0, 120, 240].flatMap((a) => [turn(26, a - 7), turn(26, a + 7), turn(9, a + 60)]))
  const rings = [ROTOR, ARMS].map((d) => d.slice(2, -2).split(' L ').map((q) => q.split(' ').map(Number) as [number, number]))
  const fromWall = (x: number, y: number) => Math.min(...rings.flatMap((r) => r.map((a, i) => { const b = r[(i + 1) % r.length]; return ptSegDist(x, y, a[0], a[1], b[0], b[1]) })))
  const lobeOf = (x: number, y: number) => Math.floor((((Math.atan2(y - 60, x - 60) * 180) / Math.PI + 360) % 360) / 120)
  const lobes = async () => {
    const vb = await generateFlatVCarve(ROTOR, null, VB, { ...P, maxDepthMM: 2, islandDs: [ARMS], vFloorStepMM: 0.4 }, 'vbit')
    return [0, 1, 2].map((k) => {
      const cuts = vb.filter((s) => !s.rapid && s.z <= -2 + 1e-6 && lobeOf(s.x, s.y) === k)
      const deep = cuts.map((s) => fromWall(s.x, s.y))
      return { starts: deep[0], widest: Math.max(...deep), lifts: vb.filter((s, i) => s.rapid && i > 0 && !vb[i - 1].rapid && lobeOf(s.x, s.y) === k).length }
    })
  }

  it('begins every lobe in its widest middle, never in a pocket beside the wall', async () => {
    for (const l of await lobes()) expect(l.starts).toBeGreaterThan(0.85 * l.widest)
  })
  it('goes down into a second middle from above, not along a slot from the first', async () => {
    // Two squares with a waist between them that a straight move fits through: a middle in each, 40 mm apart.
    const BONE = toD([[0, 0], [20, 0], [24, 2], [36, 2], [40, 0], [60, 0], [60, 20], [40, 20], [36, 18], [24, 18], [20, 20], [0, 20]])
    const vb = await generateFlatVCarve(BONE, null, VB, { ...P, maxDepthMM: 2, islandDs: [], vFloorStepMM: 0.4 }, 'vbit')
    const inMiddle = (s: MotionSegment) => (s.x < 22 ? 0 : s.x > 38 ? 1 : -1)
    for (const k of [0, 1]) {
      const first = vb.findIndex((s) => !s.rapid && s.z <= -2 + 1e-6 && inMiddle(s) === k)
      expect(first).toBeGreaterThan(0)
      expect(vb[first - 1].rapid, `middle ${k}`).toBe(true)
    }
  })
  it('never ploughs from one middle to another at depth: whichever ground a long move crosses is open', async () => {
    const vb = await generateFlatVCarve(ROTOR, null, VB, { ...P, maxDepthMM: 2, islandDs: [ARMS], vFloorStepMM: 0.4 }, 'vbit')
    const cut: [number, number][] = []
    let slots = 0
    for (let i = 1; i < vb.length; i++) {
      const a = vb[i - 1], b = vb[i], len = Math.hypot(b.x - a.x, b.y - a.y)
      if (b.rapid || a.z > -2 + 1e-6 || b.z > -2 + 1e-6) continue
      const pts = Array.from({ length: Math.ceil(len / 0.5) }, (_, k): [number, number] => [a.x + ((b.x - a.x) * k * 0.5) / len, a.y + ((b.y - a.y) * k * 0.5) / len])
      // A loop runs along the walls, all of it as far from them; a slot between middles does not.
      const far = pts.map(([x, y]) => fromWall(x, y)), solid = pts.filter(([x, y]) => !cut.some(([u, v]) => Math.hypot(u - x, v - y) < 0.6)).length
      if (len > 6 && Math.max(...far) - Math.min(...far) > 1 && solid > pts.length / 2) slots++
      cut.push(...pts)
    }
    expect(slots).toBe(0)
  })
})
