import { describe, it, expect } from 'vitest'
import { generateVCarve, __setContainmentPruning } from './vcarve'
import { generateFlatVCarve, generateInlayFemale, generateInlayMale } from './inlay'
import { estimateMinutes } from './sharedLineProfile'
import { flattenPath } from './pathFlattener'
import { CURVED_REGION_D } from './vcarveSpurs.fixture'
import type { MotionSegment } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'

// JSPoly's near-tangent filter stops the medial-axis branch toward each vertex of a gently
// curving wall PART WAY, so the V-bit drove out along a stub and back at every chord vertex —
// ticks along every curve on the canvas, a plunge out and back on the machine, cutting
// nothing the main line had not cut. Pruned by disc containment (vcarve.ts), which must
// remove the ticks and must not cost the carve any depth.

const VB: Tool = { id: 'v', name: '60 V', type: 'vbit', diameterMM: 3.175, fluteCount: 2, rpm: 18000, xyFeedMmMin: 2000, zFeedMmMin: 400, maxDepthMM: 10, vbitAngleDeg: 60 }
const EM: Tool = { id: 'em', name: '1/8 EM', type: 'endmill', diameterMM: 3.175, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }
const D = 2
const TAN = Math.tan(Math.PI / 6)

/** Cutting moves that turn straight back on themselves above the floor: a stub out and back. */
function shallowReversals(segs: MotionSegment[]): number {
  let n = 0
  for (let i = 1; i + 1 < segs.length; i++) {
    const a = segs[i - 1], b = segs[i], c = segs[i + 1]
    if (a.rapid || b.rapid || c.rapid) continue
    const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy)
    if (lu < 1e-6 || lv < 1e-6) continue
    if ((ux * vx + uy * vy) / (lu * lv) < -0.9 && b.z > -D + 0.05) n++
  }
  return n
}

/** The surface a toolpath carves with a 60° V-bit, on a grid over the region. */
function carve(segs: MotionSegment[]): Float64Array {
  const RES = 0.1
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const [x, y] of flattenPath(CURVED_REGION_D, 0.05)[0]) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y) }
  const nx = Math.ceil((maxX - minX) / RES) + 1, ny = Math.ceil((maxY - minY) / RES) + 1
  const h = new Float64Array(nx * ny)
  const stamp = (cx: number, cy: number, z: number) => {
    if (z >= 0) return
    const ri = Math.ceil(-z * TAN / RES)
    const ci = Math.round((cx - minX) / RES), cj = Math.round((cy - minY) / RES)
    for (let j = Math.max(0, cj - ri); j <= Math.min(ny - 1, cj + ri); j++)
      for (let i = Math.max(0, ci - ri); i <= Math.min(nx - 1, ci + ri); i++) {
        const zz = z + Math.hypot(minX + i * RES - cx, minY + j * RES - cy) / TAN
        if (zz < h[j * nx + i]) h[j * nx + i] = zz
      }
  }
  for (let k = 1; k < segs.length; k++) {
    const a = segs[k - 1], c = segs[k]
    if (c.rapid) continue
    const n = Math.max(1, Math.ceil(Math.hypot(c.x - a.x, c.y - a.y) / (RES / 2)))
    for (let t = 0; t <= n; t++) stamp(a.x + (c.x - a.x) * t / n, a.y + (c.y - a.y) * t / n, a.z + (c.z - a.z) * t / n)
  }
  return h
}

/** Lower `h` (carve()'s grid) by a flat end mill following `segs`. */
function carveFlatInto(h: Float64Array, segs: MotionSegment[]): Float64Array {
  const RES = 0.1, R = EM.diameterMM / 2
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const [x, y] of flattenPath(CURVED_REGION_D, 0.05)[0]) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y) }
  const nx = Math.ceil((maxX - minX) / RES) + 1, ny = Math.ceil((maxY - minY) / RES) + 1
  for (let k = 1; k < segs.length; k++) {
    const a = segs[k - 1], c = segs[k]
    if (c.rapid || c.toolChange) continue
    const n = Math.max(1, Math.ceil(Math.hypot(c.x - a.x, c.y - a.y) / (RES / 2)))
    for (let t = 0; t <= n; t++) {
      const cx = a.x + (c.x - a.x) * t / n, cy = a.y + (c.y - a.y) * t / n, z = a.z + (c.z - a.z) * t / n
      if (z >= 0) continue
      const ci = Math.round((cx - minX) / RES), cj = Math.round((cy - minY) / RES), ri = Math.ceil(R / RES)
      for (let j = Math.max(0, cj - ri); j <= Math.min(ny - 1, cj + ri); j++)
        for (let i = Math.max(0, ci - ri); i <= Math.min(nx - 1, ci + ri); i++)
          if (Math.hypot(minX + i * RES - cx, minY + j * RES - cy) <= R && z < h[j * nx + i]) h[j * nx + i] = z
    }
  }
  return h
}

/** How much shallower `after` leaves any point than `before` did. */
function worstLoss(before: Float64Array, after: Float64Array): number {
  let worst = 0
  for (let i = 0; i < before.length; i++) worst = Math.max(worst, after[i] - before[i])
  return worst
}

/** Sharp turns (over 120°) between two moves at least 1 mm long, NEITHER of them a raster row
 *  (rows run along X at angle 0): a row's turnaround is legitimate, and so is the sub-mm link
 *  from one finishing ring onto the next; a contour doubling back on itself is not. */
function contourHairpins(segs: MotionSegment[]): number {
  let n = 0
  for (let i = 1; i + 1 < segs.length; i++) {
    const a = segs[i - 1], b = segs[i], c = segs[i + 1]
    if (a.rapid || b.rapid || c.rapid || a.z !== b.z || b.z !== c.z) continue
    const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy)
    if (lu < 1 || lv < 1 || Math.abs(uy) < 1e-6 || Math.abs(vy) < 1e-6) continue
    if ((ux * vx + uy * vy) / (lu * lv) < -0.5) n++
  }
  return n
}

describe('a V-carve of a region with chorded curves', () => {
  it('the flat-bottomed V-carve floor clear never doubles back on itself round the grown island', async () => {
    const segs = await generateFlatVCarve(CURVED_REGION_D, EM, VB,
      { angleDeg: 60, maxDepthMM: D, islandDs: [], stepDownMM: 1.5, stepoverPercent: 30, rampIn: true, safeHeightMM: 6 }, 'endmill')
    expect(contourHairpins(segs)).toBe(0)
  })

  it('the flat-bottomed V-carve wall has no stub out and back at the chord vertices', async () => {
    const segs = await generateFlatVCarve(CURVED_REGION_D, EM, VB,
      { angleDeg: 60, maxDepthMM: D, islandDs: [], stepDownMM: 1.5, stepoverPercent: 30, rampIn: true, safeHeightMM: 6 }, 'vbit')
    expect(shallowReversals(segs)).toBe(0)
  })

  it('pruning the stubs moves no wall more than 0.015 mm, plain or flat-bottomed (both tools)', async () => {
    const plain = () => generateVCarve(CURVED_REGION_D, VB, { angleDeg: 60, maxDepthMM: D, islandDs: [] })
    const FP = { angleDeg: 60, maxDepthMM: D, islandDs: [], stepDownMM: 1.5, stepoverPercent: 30, rampIn: true, safeHeightMM: 6 }
    // The flat-bottomed carve's floor and outline lap are the END MILL's floor and the V-bit's
    // lap together — a stub's junction sits on that outline — so it is judged as cut by both.
    const flat = async () => {
      const h = carve(await generateFlatVCarve(CURVED_REGION_D, EM, VB, FP, 'vbit'))
      return carveFlatInto(h, await generateFlatVCarve(CURVED_REGION_D, EM, VB, FP, 'endmill'))
    }
    try {
      __setContainmentPruning(false)
      const [plainBefore, flatBefore] = [carve(await plain()), await flat()]
      __setContainmentPruning(true)
      const [plainAfter, flatAfter] = [carve(await plain()), await flat()]
      // Depth lost, as a wall position: a 60° wall rises 1/tan 30° = 1.73 mm per mm, so
      // 0.015 mm on the wall is 0.026 mm of depth. The containment tolerance is 0.01 mm;
      // on the flat-bottomed carve the stub's junction is on the floor outline and the lap
      // there runs within a few µm of it, which is the rest. (The capR mutation in vcarve.ts
      // loses 1.16 mm here.)
      const wallMM = (dz: number) => dz * TAN
      expect(wallMM(worstLoss(plainBefore, plainAfter))).toBeLessThan(0.015)
      expect(wallMM(worstLoss(flatBefore, flatAfter))).toBeLessThan(0.015)
    } finally {
      __setContainmentPruning(true)
    }
  }, 20_000)

  it('clears its floor with CONTOUR on Auto, the quicker of the two on a band round a shape', async () => {
    const run = (floorStrategy: 'auto' | 'raster' | 'contour') => generateFlatVCarve(CURVED_REGION_D, EM, VB,
      { angleDeg: 60, maxDepthMM: D, islandDs: [], stepDownMM: 1.5, stepoverPercent: 30, rampIn: true, safeHeightMM: 6, floorStrategy }, 'endmill')
    const [auto, raster, contour] = await Promise.all([run('auto'), run('raster'), run('contour')])
    const minutes = (s: MotionSegment[]) => estimateMinutes(s, { x: s[0].x, y: s[0].y, z: 6 }, EM, 5000)
    expect(minutes(contour)).toBeLessThan(minutes(raster))
    expect(auto).toEqual(contour)
  })

  it('the flat-bottomed V-bit cuts the floor outline once — the wall carve leaves it to the outline lap', async () => {
    const vb = await generateFlatVCarve(CURVED_REGION_D, EM, VB,
      { angleDeg: 60, maxDepthMM: D, islandDs: [], stepDownMM: 1.5, stepoverPercent: 30, rampIn: true, safeHeightMM: 6 }, 'vbit')
    // Floor-depth cutting, piece by piece (a piece runs between rapids): how much of it lies
    // within 0.02 mm of an EARLIER piece. The V-bit's floor loops are 0.15 mm apart, so only
    // a line cut twice comes that close.
    const pieces: [number, number, number, number][][] = [[]]
    for (let i = 1; i < vb.length; i++) {
      const a = vb[i - 1], b = vb[i]
      if (b.rapid) { if (pieces[pieces.length - 1].length) pieces.push([]); continue }
      if (Math.abs(a.z + D) < 1e-6 && Math.abs(b.z + D) < 1e-6) pieces[pieces.length - 1].push([a.x, a.y, b.x, b.y])
    }
    const near = (x: number, y: number, earlier: [number, number, number, number][]) => earlier.some(([ax, ay, bx, by]) => {
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy
      const t = L2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0
      return Math.hypot(x - ax - t * dx, y - ay - t * dy) < 0.02
    })
    let total = 0, twice = 0
    const before: [number, number, number, number][] = []
    for (const piece of pieces) {
      for (const [ax, ay, bx, by] of piece) {
        const L = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(L / 0.2))
        for (let t = 0; t < n; t++) {
          total += L / n
          if (near(ax + (bx - ax) * (t + 0.5) / n, ay + (by - ay) * (t + 0.5) / n, before)) twice += L / n
        }
      }
      before.push(...piece)
    }
    expect(twice / total).toBeLessThan(0.05)
  })

  it('a female inlay socket clears its floor the same way: contour on Auto here, raster when unset', async () => {
    const run = (floorStrategy?: 'auto' | 'raster' | 'contour') => generateInlayFemale(CURVED_REGION_D, EM, VB,
      { angleDeg: 60, pocketDepthMM: D, stepDownMM: 1.5, stepoverPercent: 30, glueLineMM: 0.2, clearanceMM: 0.1, islandDs: [], rampIn: true, safeHeightMM: 6, floorStrategy })
    const [auto, contour, raster, unset] = await Promise.all([run('auto'), run('contour'), run('raster'), run()])
    expect(auto.endmillSegs).toEqual(contour.endmillSegs)
    expect(unset.endmillSegs).toEqual(raster.endmillSegs)
    expect(contour.endmillSegs).not.toEqual(raster.endmillSegs)
    // The V-bit's half does not depend on how the floor was cleared.
    expect(auto.vbitSegs).toEqual(raster.vbitSegs)
  })

  it('the male plug and a flat-walled socket clear their pockets by the same setting: contour on Auto here, raster when unset', async () => {
    const P = { angleDeg: 60, pocketDepthMM: D, stepDownMM: 1.5, stepoverPercent: 30, glueLineMM: 0.2, clearanceMM: 0.1, islandDs: [], rampIn: true, safeHeightMM: 6 }
    const male = (floorStrategy?: 'auto' | 'raster' | 'contour') => generateInlayMale(CURVED_REGION_D, EM, VB, { ...P, floorStrategy })
    const flatWalled = (floorStrategy?: 'auto' | 'raster' | 'contour') => generateInlayFemale(CURVED_REGION_D, EM, null, { ...P, floorStrategy })
    for (const half of [male, flatWalled]) {
      const [auto, contour, raster, unset] = await Promise.all([half('auto'), half('contour'), half('raster'), half()])
      expect(auto.endmillSegs).toEqual(contour.endmillSegs)
      expect(unset.endmillSegs).toEqual(raster.endmillSegs)
      expect(contour.endmillSegs).not.toEqual(raster.endmillSegs)
    }
  })
})
