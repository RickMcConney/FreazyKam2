import { describe, it, expect } from 'vitest'
import { findCorners, relieveRing, reliefFor, reliefReachMM, RELIEF_CLEAR_MM, type ReliefParams } from './cornerRelief'
import { generatePocket } from './pocket'
import { generatePocketFinish } from './pocket/finish'
import { generateProfile, type ProfileParams } from './profile'
import { pointInPolygon } from './geom'
import { reconstructArcs } from './gcode'
import { ptSegDist, signedArea, type Pt2 } from './pathFlattener'
import type { Tool } from '../store/toolStore'
import type { MotionSegment } from '../store/toolpathStore'

const EM6: Tool = {
  id: 'em6', name: '6mm End Mill', type: 'endmill', diameterMM: 6, fluteCount: 2,
  rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25,
}
const EM3: Tool = { ...EM6, id: 'em3', name: '3mm End Mill', diameterMM: 3 }
const R = 3 + RELIEF_CLEAR_MM
const S2 = Math.SQRT1_2

const rectRing = (x: number, y: number, w: number, h: number): Pt2[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
const rectD = (x: number, y: number, w: number, h: number) => `M${x},${y} L${x + w},${y} L${x + w},${y + h} L${x},${y + h} Z`
// An L: a 60 × 40 plate with its top-right 30 × 20 taken out, so one reflex corner at (30, 20).
const L_D = 'M0,0 L60,0 L60,20 L30,20 L30,40 L0,40 Z'

const dogbone: ReliefParams = { style: 'dogbone', toolRadiusMM: 3 }

/** The nearest any cutting move comes to `p`: straight moves as segments, arcs sampled. */
function reach(segs: MotionSegment[], p: Pt2): number {
  const cut = segs.filter((s) => !s.rapid)
  let best = Infinity
  const toSeg = (ax: number, ay: number, bx: number, by: number) => {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy
    const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2))
    best = Math.min(best, Math.hypot(ax + dx * t - p[0], ay + dy * t - p[1]))
  }
  for (let i = 1; i < cut.length; i++) {
    const a = cut[i - 1], b = cut[i]
    if (!b.arc) { toSeg(a.x, a.y, b.x, b.y); continue }
    const { cx, cy, cw } = b.arc
    const r = Math.hypot(a.x - cx, a.y - cy)
    const a0 = Math.atan2(a.y - cy, a.x - cx)
    let sweep = Math.atan2(b.y - cy, b.x - cx) - a0
    if (cw && sweep > 0) sweep -= 2 * Math.PI
    if (!cw && sweep < 0) sweep += 2 * Math.PI
    if (Math.abs(sweep) < 1e-9) sweep = cw ? -2 * Math.PI : 2 * Math.PI
    let px = a.x, py = a.y
    for (let k = 1; k <= 64; k++) {
      const ang = a0 + (sweep * k) / 64
      const qx = cx + r * Math.cos(ang), qy = cy + r * Math.sin(ang)
      toSeg(px, py, qx, qy); px = qx; py = qy
    }
  }
  return best
}

/** How much of a corner the cut leaves: the tool's nearest approach to it, less its radius. */
const gap = (segs: MotionSegment[], corner: Pt2, r = 3) => reach(segs, corner) - r
const CORNERS: Pt2[] = [[0, 0], [40, 0], [40, 30], [0, 30]]

describe('findCorners', () => {
  it('finds the four corners of a rectangle on its inside and none on its outside', () => {
    const ring = rectRing(0, 0, 40, 30)
    expect(findCorners(ring, 1, 3)).toHaveLength(4)
    expect(findCorners(ring, -1, 3)).toHaveLength(0)
  })

  it('finds both corners at each end of a slot only a little wider than the tool', () => {
    expect(findCorners(rectRing(0, 0, 40, 7.2), 1, 3)).toHaveLength(4)
  })

  it('counts a rounded corner tighter than the tool as one corner, at the sharp corner it rounds', () => {
    const rounded = flattenRoundRect(0, 0, 40, 30, 1)
    const corners = findCorners(rounded, 1, 3)
    expect(corners).toHaveLength(4)
    const ats = corners.map((c) => c.at).sort((a, b) => a[0] - b[0] || a[1] - b[1])
    expect(ats[0][0]).toBeCloseTo(0, 3); expect(ats[0][1]).toBeCloseTo(0, 3)
  })

  it('leaves a rounded corner the tool can follow alone', () => {
    expect(findCorners(flattenRoundRect(0, 0, 40, 30, 8), 1, 3)).toHaveLength(0)
  })

  it('leaves a many-sided circle alone', () => {
    const circle: Pt2[] = Array.from({ length: 64 }, (_, i) => [20 * Math.cos((2 * Math.PI * i) / 64), 20 * Math.sin((2 * Math.PI * i) / 64)])
    expect(findCorners(circle, 1, 3)).toHaveLength(0)
  })
})

describe('relieveRing', () => {
  it('a dogbone on the inside bites into both walls at each corner', () => {
    const [out] = relieveRing(rectRing(0, 0, 40, 30), 'in', dogbone)
    expect(signedArea(out)).toBeGreaterThan(40 * 30)
    // Just outside the bottom wall and just outside the left one, beside the corner.
    expect(pointInPolygon(R * S2, -0.3, out)).toBe(true)
    expect(pointInPolygon(-0.3, R * S2, out)).toBe(true)
    // ...but never past the corner itself along its bisector.
    expect(pointInPolygon(-0.2, -0.2, out)).toBe(false)
  })

  it('keeps the winding it was given', () => {
    const cw = rectRing(0, 0, 40, 30).reverse()
    const [out] = relieveRing(cw, 'in', dogbone)
    expect(signedArea(out)).toBeLessThan(0)
  })

  it('a relief on the outside cuts into the material at the reflex corner only', () => {
    const L: Pt2[] = [[0, 0], [60, 0], [60, 20], [30, 20], [30, 40], [0, 40]]
    const [out] = relieveRing(L, 'out', dogbone)
    expect(signedArea(out)).toBeLessThan(signedArea(L))
    // The material just inside the reflex corner is gone; the convex corners are untouched.
    expect(pointInPolygon(30 - 0.3, 20 + R * S2, out)).toBe(false)
    expect(pointInPolygon(59.9, 0.1, out)).toBe(true)
  })

  it('a T-bone bites past the end of the shorter wall, along the longer one', () => {
    const [out] = relieveRing(rectRing(0, 0, 40, 10), 'in', { style: 'tbone', toolRadiusMM: 3 })
    // Bottom-left corner: the longer wall is the bottom one, so the bone runs along it and
    // bites below it, not into the left wall beyond the corner's own reach.
    expect(pointInPolygon(R, -R * 0.9, out)).toBe(true)
    expect(pointInPolygon(-0.5, R, out)).toBe(false)
  })

  it('a minimal dogbone stops short of the corner', () => {
    const [full] = relieveRing(rectRing(0, 0, 40, 30), 'in', dogbone)
    const [min] = relieveRing(rectRing(0, 0, 40, 30), 'in', { style: 'minimal', toolRadiusMM: 3, shortMM: 0.6 })
    expect(signedArea(min)).toBeLessThan(signedArea(full))
    expect(signedArea(min)).toBeGreaterThan(40 * 30)
    // The full bone bites about 0.9 mm into the bottom wall; the minimal one about half that.
    expect(pointInPolygon(2.3, -0.7, full)).toBe(true)
    expect(pointInPolygon(2.3, -0.7, min)).toBe(false)
  })

  it('reliefFor sizes a minimal dogbone from the tool', () => {
    expect(reliefFor({}, 3)).toBeUndefined()
    expect(reliefFor({ cornerRelief: 'minimal', reliefShortPct: 10 }, 3)).toEqual({ style: 'minimal', toolRadiusMM: 3, shortMM: 0.6 })
  })
})

const POCKET = {
  depthMM: 2, stepDownMM: 2, stepoverPercent: 40,
  direction: 'climb' as const, islandDs: [] as string[], rampIn: false, safeHeightMM: 5, angle: 0,
}

describe('pocket with corner relief', () => {
  for (const strategy of ['raster', 'contour', 'morph', 'adaptive', 'hybrid'] as const) {
    it(`${strategy}: the cut reaches every corner, and no further`, () => {
      const segs = generatePocket(rectD(0, 0, 40, 30), EM6, { ...POCKET, strategy, relief: dogbone })
      for (const c of CORNERS) { expect(gap(segs, c)).toBeLessThan(0.06); expect(gap(segs, c)).toBeGreaterThan(-0.02) }
    })
  }

  it('the bones survive the G-code writer\'s own arc fit and thinning', () => {
    for (const strategy of ['raster', 'contour', 'morph', 'adaptive', 'hybrid'] as const) {
      const segs = reconstructArcs(generatePocket(rectD(0, 0, 40, 30), EM6, { ...POCKET, strategy, relief: dogbone }))
      for (const c of CORNERS) expect(gap(segs, c), strategy).toBeLessThan(0.06)
    }
    const prof = reconstructArcs(generateProfile(rectD(0, 0, 40, 30), EM6, profile({ cornerRelief: 'dogbone' })))
    for (const c of CORNERS) expect(gap(prof, c), 'profile').toBeLessThan(0.06)
  })

  it('without relief nothing changes', () => {
    const a = generatePocket(rectD(0, 0, 40, 30), EM6, { ...POCKET, strategy: 'contour' })
    const b = generatePocket(rectD(0, 0, 40, 30), EM6, { ...POCKET, strategy: 'contour', relief: undefined })
    expect(b).toEqual(a)
    for (const c of CORNERS) expect(gap(a, c)).toBeGreaterThan(1)
  })

  it('relieves the reflex corners of an island from the outside', () => {
    // A 60 × 50 pocket round an L-shaped island; the island's reflex corner is at (35, 30).
    const island = 'M15,15 L45,15 L45,30 L35,30 L35,40 L15,40 Z'
    const segs = generatePocket(rectD(0, 0, 60, 50), EM6, { ...POCKET, strategy: 'contour', islandDs: [island], relief: dogbone })
    // The bone's centre: from (35, 30) out into the pocket along the bisector (+x, +y).
    expect(gap(segs, [35, 30])).toBeLessThan(0.06)
  })

  it('the finishing half cuts the bones, sized for its own tool', () => {
    const segs = generatePocketFinish(rectD(0, 0, 40, 30), EM3, EM6, {
      depthMM: 2, islandDs: [], wallStockMM: 0.3, floorStockMM: 0, floor: false, strategy: 'contour',
      stepDownMM: 2, stepoverPercent: 40, direction: 'climb', safeHeightMM: 5,
      relief: { style: 'dogbone', toolRadiusMM: 1.5 },
    })
    for (const c of CORNERS) expect(gap(segs, c, 1.5)).toBeLessThan(0.06)
  })
})

const profile = (over: Partial<ProfileParams>): ProfileParams => ({
  side: 'inside', depthMM: 3, stepDownMM: 3, direction: 'climb', safeHeightMM: 5, ...over,
})

describe('profile with corner relief', () => {
  it('inside: the cut reaches every corner', () => {
    const segs = generateProfile(rectD(0, 0, 40, 30), EM6, profile({ cornerRelief: 'dogbone' }))
    for (const c of CORNERS) expect(gap(segs, c)).toBeLessThan(0.06)
  })

  it('rounding the inside corners of the path does not round the bones away', () => {
    const segs = reconstructArcs(generateProfile(rectD(0, 0, 40, 30), EM6, profile({ cornerRelief: 'dogbone', cornerToleranceMM: 0.2 })))
    for (const c of CORNERS) expect(gap(segs, c)).toBeLessThan(0.06)
  })

  it('outside: the tool reaches into the reflex corner of an L', () => {
    const segs = generateProfile(L_D, EM6, profile({ side: 'outside', cornerRelief: 'dogbone' }))
    // From (30, 20) out of the part along the bisector, into the cut-away corner (+x, +y).
    expect(gap(segs, [30, 20])).toBeLessThan(0.06)
  })

  it('a minimal dogbone keeps the tool that much further from the corner', () => {
    const short = 0.6
    const segs = generateProfile(rectD(0, 0, 40, 30), EM6, profile({ cornerRelief: 'minimal', reliefShortPct: 10 }))
    for (const c of CORNERS) expect(gap(segs, c)).toBeCloseTo(short, 1)
  })

  it('centerline cuts and profiles without relief are unchanged', () => {
    const plain = generateProfile(rectD(0, 0, 40, 30), EM6, profile({}))
    expect(generateProfile(rectD(0, 0, 40, 30), EM6, profile({ cornerRelief: undefined }))).toEqual(plain)
    const centre = generateProfile(rectD(0, 0, 40, 30), EM6, profile({ side: 'centerline' }))
    expect(generateProfile(rectD(0, 0, 40, 30), EM6, profile({ side: 'centerline', cornerRelief: 'dogbone' }))).toEqual(centre)
  })

  it('tabs stay where they were put on the path as drawn', () => {
    const tabs = [{ id: 't', pathId: 'p', t: 0.1, lengthMM: 4, heightMM: 2 }]
    const lifted = (segs: MotionSegment[]) => segs.filter((s) => !s.rapid && s.z > -3 + 1e-6).map((s) => [Math.round(s.x), Math.round(s.y)])
    const plain = generateProfile(rectD(0, 0, 40, 30), EM6, profile({ stockBottomZMM: -3 }), tabs)
    const boned = generateProfile(rectD(0, 0, 40, 30), EM6, profile({ stockBottomZMM: -3, cornerRelief: 'dogbone' }), tabs)
    expect(lifted(boned)).toEqual(lifted(plain))
  })
})

function flattenRoundRect(x: number, y: number, w: number, h: number, r: number): Pt2[] {
  const out: Pt2[] = []
  const arc = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i <= 8; i++) {
      const a = a0 + (Math.PI / 2) * (i / 8)
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
    }
  }
  arc(x + w - r, y + r, -Math.PI / 2)
  arc(x + w - r, y + h - r, 0)
  arc(x + r, y + h - r, Math.PI / 2)
  arc(x + r, y + r, Math.PI)
  return out
}

describe('how far past the walls a bone reaches', () => {
  // A start height is read with it, so it may be a little over but never under.
  const poly = (...p: [number, number][]) => p
  const arc = (cx: number, cy: number, r: number, from: number, to: number): [number, number][] =>
    Array.from({ length: 25 }, (_, i) => { const a = from + ((to - from) * i) / 24; return [cx + r * Math.cos(a), cy + r * Math.sin(a)] })
  const H = Math.PI / 2
  const shapes: Record<string, [number, number][]> = {
    square: poly([0, 0], [60, 0], [60, 60], [0, 60]),
    'thin triangle': poly([0, 0], [80, 0], [0, 40]),
    'a corner past square': poly([0, 0], [60, 0], [80, 50], [0, 60]),
    'rounded just tighter than the tool': [...arc(57.1, 2.9, 2.9, -H, 0), ...arc(57.1, 57.1, 2.9, 0, H), ...arc(2.9, 57.1, 2.9, H, 2 * H), ...arc(2.9, 2.9, 2.9, 2 * H, 3 * H)],
  }
  const outside = (ring: [number, number][], [x, y]: number[]) =>
    pointInPolygon(x, y, ring) ? 0 : Math.min(...ring.map((a, i) => { const b = ring[(i + 1) % ring.length]; return ptSegDist(x, y, a[0], a[1], b[0], b[1]) }))

  for (const [name, ring] of Object.entries(shapes)) {
    for (const style of ['dogbone', 'minimal', 'tbone'] as const) {
      it(`${name}, ${style}: no less than the bone cut there, and not much more`, () => {
        const p: ReliefParams = { style, toolRadiusMM: 3, shortMM: 0.6 }
        const [cut] = relieveRing(ring, 'in', p)
        const real = Math.max(...cut.map((q) => outside(ring, q)))
        const said = reliefReachMM([ring], p)
        expect(real).toBeGreaterThan(0.2)
        expect(said).toBeGreaterThanOrEqual(real - 0.01)
        expect(said).toBeLessThan(real + 1.1)
      })
    }
  }

  it('is nothing where no corner gets one', () => {
    expect(reliefReachMM([arc(0, 0, 30, 0, 2 * Math.PI)], { style: 'dogbone', toolRadiusMM: 3 })).toBe(0)
    expect(reliefReachMM([shapes.square], undefined)).toBe(0)
  })
})
