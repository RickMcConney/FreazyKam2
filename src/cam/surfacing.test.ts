import { describe, it, expect } from 'vitest'
import { generateSurface } from './surfacing'
import type { SurfaceParams } from './surfacing'
import { ptSegDistSq } from './geom'
import type { Tool } from '../store/toolStore'
import type { MotionSegment } from '../store/toolpathStore'

const EM6: Tool = {
  id: 'em6', name: '6mm End Mill', type: 'endmill', diameterMM: 6, fluteCount: 2,
  rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25,
}
const BALL6: Tool = { ...EM6, id: 'b6', name: '6mm Ball Nose', type: 'ballnose' }
const V60: Tool = { ...EM6, id: 'v60', name: '60° V-Bit', type: 'vbit', vbitAngleDeg: 60 }
const DRILL3: Tool = { ...EM6, id: 'd3', name: '3mm Drill', type: 'drill', diameterMM: 3 }

const params = (over: Partial<SurfaceParams> = {}): SurfaceParams => ({
  widthMM: 100, heightMM: 50, depthMM: 1, stepDownMM: 1,
  stepoverPercent: 50, passAngleDeg: 0, safeHeightMM: 5, ...over,
})

const cuts = (segs: MotionSegment[]) => segs.filter((s) => !s.rapid)

/**
 * The stock a tool of `radius` actually sweeps, tested on a grid.
 *
 * Only `rapid: false` moves at cut depth count — the stepover links between
 * scanlines among them, since they are fed through stock like any other cut.
 *
 * Returns the worst uncovered sample, or null when the whole stock is swept.
 */
function uncoveredPoint(
  segs: MotionSegment[], widthMM: number, heightMM: number, radius: number, step = 1,
): [number, number] | null {
  const cutting: [number, number, number, number][] = []
  for (let i = 1; i < segs.length; i++) {
    const a = segs[i - 1], b = segs[i]
    if (!b.rapid && b.z < 0 && a.z === b.z) cutting.push([a.x, a.y, b.x, b.y])
  }
  const r2 = radius * radius + 1e-9
  for (let y = 0; y <= heightMM; y += step) {
    for (let x = 0; x <= widthMM; x += step) {
      if (!cutting.some(([ax, ay, bx, by]) => ptSegDistSq(x, y, ax, ay, bx, by) <= r2)) return [x, y]
    }
  }
  return null
}

describe('generateSurface — what it refuses', () => {
  it('takes an end mill or a ball nose and nothing else', () => {
    // Surfacing wants a flat or spherical bottom sweeping a plane. A V-bit's
    // width depends on its depth and a drill does not cut sideways at all.
    expect(() => generateSurface(EM6, params())).not.toThrow()
    expect(() => generateSurface(BALL6, params())).not.toThrow()
    expect(() => generateSurface(V60, params())).toThrow('Surfacing requires an end mill or ball nose tool')
    expect(() => generateSurface(DRILL3, params())).toThrow('Surfacing requires an end mill or ball nose tool')
  })

  it('refuses a stepover that would never finish', () => {
    // stepover = diameter × percent/100, so 0% is an infinite loop, not a fine pass.
    expect(() => generateSurface(EM6, params({ stepoverPercent: 0 }))).toThrow('Stepover too small')
  })
})

describe('generateSurface — the raster', () => {
  it('spaces the scanlines by the stepover, with only the last one short', () => {
    // 50 mm at 3 mm steps: 0…48 on the step, then 50 to reach the edge. Short is
    // the only direction the final gap may err — long leaves stock standing.
    const ys = [...new Set(cuts(generateSurface(EM6, params())).filter((s) => s.z < 0).map((s) => s.y))]
    expect(ys[0]).toBe(0)
    expect(ys[ys.length - 1]).toBeCloseTo(50, 9)
    for (let i = 1; i < ys.length - 1; i++) expect(ys[i] - ys[i - 1]).toBeCloseTo(3, 9)
    expect(ys[ys.length - 1] - ys[ys.length - 2]).toBeLessThanOrEqual(3 + 1e-9)
  })

  it('zigzags, so each pass starts where the last one finished', () => {
    const passes = cuts(generateSurface(EM6, params())).filter((s) => s.z < 0)
    // Each scanline is a link onto its start then the pass itself, so the pass
    // ends alternate between the two edges of the stock.
    expect(passes.slice(0, 6).map((s) => s.x)).toEqual([0, 100, 100, 0, 0, 100])
  })

  it('feeds each stepover at cut depth — never a rapid into stock, never a lift', () => {
    // The link runs into the next row's start, which no pass has cut yet, so it
    // must be a G1. And the tool never climbs to safe height mid-level.
    for (const passAngleDeg of [0, 30, 90]) {
      const segs = generateSurface(EM6, params({ passAngleDeg }))
      expect(segs.filter((s) => s.rapid && s.z < 0)).toHaveLength(0)
      const atDepth = segs.filter((s) => s.z < 0)
      // One plunge per level, then nothing leaves the level until its retract.
      for (let i = 1; i < atDepth.length; i++) expect(atDepth[i].z).toBe(atDepth[0].z)
    }
    // No link is longer than a stepover: a link is any at-depth move across rows.
    const segs = generateSurface(EM6, params())
    for (let i = 1; i < segs.length; i++) {
      const a = segs[i - 1], b = segs[i]
      if (a.z < 0 && b.z < 0 && a.y !== b.y) expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThanOrEqual(3 + 1e-9)
    }
  })

  it('enters and leaves at safe height', () => {
    const segs = generateSurface(EM6, params({ safeHeightMM: 12 }))
    expect(segs[0]).toEqual({ x: 0, y: 0, z: 12, rapid: true })
    expect(segs[segs.length - 1]).toMatchObject({ z: 12, rapid: true })
  })

  it('re-rasters at every depth level, retracting between them', () => {
    const segs = generateSurface(EM6, params({ depthMM: 3, stepDownMM: 1 }))
    const levels = [...new Set(cuts(segs).map((s) => s.z))]
    expect(levels.sort((a, b) => b - a)).toEqual([-1, -2, -3])
    // The opening move to the stock corner, then an entry and a retract per level.
    expect(segs.filter((s) => s.rapid && s.z === 5)).toHaveLength(1 + 2 * 3)
  })
})

describe('generateSurface — direction', () => {
  // The rows (rapid: false, at depth, along a scanline) with the way each was run.
  function rows(segs: MotionSegment[]) {
    const out: { a: MotionSegment; b: MotionSegment }[] = []
    for (let i = 1; i < segs.length; i++) {
      const a = segs[i - 1], b = segs[i]
      if (!b.rapid && b.z < 0 && a.z === b.z && Math.hypot(b.x - a.x, b.y - a.y) > 10) out.push({ a, b })
    }
    return out
  }
  /** Which side of each row the NEXT row lies on — the stock still to cut. +1 right, -1 left. */
  function stockSides(segs: MotionSegment[]): number[] {
    const r = rows(segs)
    const sides: number[] = []
    for (let i = 0; i + 1 < r.length; i++) {
      if (r[i].a.z !== r[i + 1].a.z) continue // the last row of a level
      const dx = r[i].b.x - r[i].a.x, dy = r[i].b.y - r[i].a.y
      const ox = r[i + 1].a.x - r[i].a.x, oy = r[i + 1].a.y - r[i].a.y
      sides.push(Math.sign(dx * oy - dy * ox) < 0 ? 1 : -1) // cross < 0: the offset is to the right
    }
    return sides
  }

  it('climb keeps the uncut stock on the right of every pass, at any angle', () => {
    // The rule every other cut follows for an M3 spindle (cam/spindleHand.ts).
    for (const passAngleDeg of [0, 30, 90, 135]) {
      const sides = stockSides(generateSurface(EM6, params({ passAngleDeg, depthMM: 2, stepDownMM: 1, direction: 'climb' })))
      expect(sides.length).toBeGreaterThan(10)
      expect(sides.every((s) => s === 1), `${passAngleDeg}°`).toBe(true)
    }
  })

  it('conventional keeps it on the left of every pass', () => {
    for (const passAngleDeg of [0, 30, 90, 135]) {
      const sides = stockSides(generateSurface(EM6, params({ passAngleDeg, direction: 'conventional' })))
      expect(sides.every((s) => s === -1), `${passAngleDeg}°`).toBe(true)
    }
  })

  it('mixed is the zigzag, move for move the same as a surface with no direction set', () => {
    // An op saved before the setting existed has none, and must regenerate exactly as it did.
    for (const passAngleDeg of [0, 30, 90]) {
      const p = params({ passAngleDeg, depthMM: 3, stepDownMM: 1 })
      expect(generateSurface(EM6, { ...p, direction: 'mixed' })).toEqual(generateSurface(EM6, p))
    }
    expect(new Set(stockSides(generateSurface(EM6, params()))).size).toBe(2)
  })

  it('a one-hand pass lifts between rows and is fed back down — never fed back across at depth', () => {
    const segs = generateSurface(EM6, params({ direction: 'climb' }))
    for (let i = 1; i < segs.length; i++) {
      const a = segs[i - 1], b = segs[i]
      // Any move at depth runs along a scanline: there are no links across rows.
      if (a.z < 0 && b.z < 0) expect(b.y).toBeCloseTo(a.y, 9)
    }
    expect(segs.filter((s) => s.rapid && s.z < 0)).toHaveLength(0)
  })

  it('goes back over the first level at safe height, and over a later one just above the face the level above left', () => {
    // The first level is the raw slab, whose high spots stand an unknown height over Z0. A
    // later one is over a face the level above cut flat, so 1 mm over it is enough.
    const segs = generateSurface(EM6, params({ depthMM: 3, stepDownMM: 1, safeHeightMM: 5, direction: 'climb' }))
    const crossings: number[] = []
    for (let i = 1; i < segs.length; i++) {
      const a = segs[i - 1], b = segs[i]
      if (a.rapid && b.rapid && a.z === b.z && (a.x !== b.x || a.y !== b.y)) crossings.push(b.z)
    }
    const heights = [...new Set(crossings)].sort((x, y) => x - y)
    expect(heights).toEqual([-1, 0, 5]) // over level 3 at -1, over level 2 at 0, over level 1 at safe height
  })

  it('still sweeps the whole stock cutting one way', () => {
    for (const direction of ['climb', 'conventional'] as const) {
      for (const passAngleDeg of [0, 45, 90]) {
        expect(uncoveredPoint(generateSurface(EM6, params({ passAngleDeg, direction })), 100, 50, 3, 0.5)).toBeNull()
      }
    }
  })
})

describe('generateSurface — pass angle', () => {
  it('keeps every move inside the stock at any angle', () => {
    // The scanlines are struck in a rotated frame and clipped back to the stock
    // rectangle; a clip that misses puts the cutter off the edge of the table.
    for (const passAngleDeg of [0, 30, 45, 90, 135, 180, -30]) {
      const segs = generateSurface(EM6, params({ passAngleDeg }))
      for (const s of segs) {
        expect(s.x).toBeGreaterThanOrEqual(-1e-6)
        expect(s.x).toBeLessThanOrEqual(100 + 1e-6)
        expect(s.y).toBeGreaterThanOrEqual(-1e-6)
        expect(s.y).toBeLessThanOrEqual(50 + 1e-6)
      }
    }
  })

  it('drops a scanline that misses the stock instead of emitting a stray move', () => {
    // A rotated raster's corner scanlines can fall outside the rectangle
    // entirely; clipScanline returns null and they must vanish, not clamp to an
    // edge and cut a line that was never asked for.
    const segs = generateSurface(EM6, params({ passAngleDeg: 45 }))
    expect(cuts(segs).length).toBeGreaterThan(0)
    expect(segs.every((s) => Number.isFinite(s.x) && Number.isFinite(s.y))).toBe(true)
  })

  it('runs the scanlines along the angle asked for', () => {
    // At 90° the passes run up the Y axis, so it is X that steps over.
    const at90 = cuts(generateSurface(EM6, params({ passAngleDeg: 90 }))).filter((s) => s.z < 0)
    const xs = [...new Set(at90.map((s) => +s.x.toFixed(6)))]
    expect(xs.length).toBeGreaterThan(10)
    expect([...new Set(at90.map((s) => +s.y.toFixed(6)))].sort((a, b) => a - b)).toEqual([0, 50])
  })
})

describe('generateSurface — coverage', () => {
  it('sweeps the whole stock at 50% stepover, at every angle', () => {
    for (const passAngleDeg of [0, 45, 90, 30]) {
      const segs = generateSurface(EM6, params({ passAngleDeg }))
      expect(uncoveredPoint(segs, 100, 50, 3)).toBeNull()
    }
  })

  it('sweeps a stock whose height is not a whole number of stepovers', () => {
    for (const heightMM of [47, 50.5, 53, 61]) {
      const segs = generateSurface(EM6, params({ heightMM }))
      expect(uncoveredPoint(segs, 100, heightMM, 3, 0.5)).toBeNull()
    }
  })

  it('reaches the far edge at any stepover, by putting the last scanline on it', () => {
    // 100 × 52 at 80% used to leave 1 mm standing along the top: the last scanline
    // sat at the last whole stepover (48) and the cutter only reaches its own
    // radius (3) past a pass. The stepping loop now stops SHORT of the edge and the
    // final scanline is placed on it, so the short step only ever overlaps.
    for (const stepoverPercent of [40, 50, 60, 80, 100]) {
      for (const heightMM of [50, 52, 53, 61.5]) {
        const segs = generateSurface(EM6, params({ heightMM, stepoverPercent }))
        const ys = [...new Set(cuts(segs).filter((s) => s.z < 0).map((s) => s.y))]
        expect(Math.max(...ys)).toBeCloseTo(heightMM, 9)
        expect(uncoveredPoint(segs, 100, heightMM, 3, 0.5),
          `${heightMM}mm at ${stepoverPercent}%`).toBeNull()
      }
    }
  })

  it('adds no scanline when the height already divides evenly', () => {
    // 48 mm at 3 mm steps ends exactly on the edge — the extra line would be a
    // duplicate pass over ground already cut.
    const ys = [...new Set(cuts(generateSurface(EM6, params({ heightMM: 48 }))).filter((s) => s.z < 0).map((s) => s.y))]
    expect(ys).toEqual([0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42, 45, 48])
  })

  it('cuts one pass for a stock shorter than a single stepover', () => {
    const ys = [...new Set(cuts(generateSurface(EM6, params({ heightMM: 2 }))).filter((s) => s.z < 0).map((s) => s.y))]
    expect(ys).toEqual([0, 2])
  })

  it('still covers the stock at 100% stepover when the height divides evenly', () => {
    // The leftover is about the remainder, not about the percentage on its own.
    expect(uncoveredPoint(generateSurface(EM6, params({ heightMM: 48, stepoverPercent: 100 })), 100, 48, 3, 0.5))
      .toBeNull()
  })
})
