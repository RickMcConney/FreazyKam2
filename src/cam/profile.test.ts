import { describe, it, expect } from 'vitest'
import { generateProfile, polylinePassWithTabs, designPathAtT, nearestArcLen } from './profile'
import { arcLengths, toolRadiusAtHeight } from './geom'
import { signedArea } from './pathFlattener'
import type { Pt2 } from './pathFlattener'
import type { Tool } from '../store/toolStore'
import type { Tab } from '../store/tabStore'
import type { MotionSegment } from '../store/toolpathStore'
import type { ProfileParams } from './profile'
import { findRapidGouges } from '../sim/rapidGouge'
import type { SimSegment } from '../sim/gcodeParser'

const EM6: Tool = {
  id: 'em6', name: '6mm End Mill', type: 'endmill', diameterMM: 6, fluteCount: 2,
  rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25,
}
const V60: Tool = {
  id: 'v60', name: '60° V-Bit', type: 'vbit', diameterMM: 6.35, fluteCount: 2,
  rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 10, vbitAngleDeg: 60,
}
const BALL6: Tool = {
  id: 'b6', name: '6mm Ball Nose', type: 'ballnose', diameterMM: 6, fluteCount: 2,
  rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 20,
}

// A 40 mm square from (10,10) to (50,50). Deliberately a square and not a circle:
// fitCircle needs ≥ 8 points, so a 4-sided loop always takes the generic polygon
// branch. The circle fast path gets its own block below.
const SQ = 'M 10 10 L 50 10 L 50 50 L 10 50 Z'

const params = (over: Partial<ProfileParams> = {}): ProfileParams => ({
  side: 'outside', depthMM: 3, stepDownMM: 3, direction: 'climb', safeHeightMM: 5, ...over,
})

const cuts = (segs: MotionSegment[]) => segs.filter((s) => !s.rapid)

/** XY extent of the cutting moves — i.e. where the tool centre actually travels. */
function cutBox(segs: MotionSegment[]) {
  const c = cuts(segs)
  return {
    x0: Math.min(...c.map((s) => s.x)), x1: Math.max(...c.map((s) => s.x)),
    y0: Math.min(...c.map((s) => s.y)), y1: Math.max(...c.map((s) => s.y)),
  }
}

/** How far the toolpath stands outside the 40 mm design square, in mm. */
const standoff = (segs: MotionSegment[]) => cutBox(segs).x1 - 50

/** Signed area of the cut loop: > 0 is CCW, < 0 is CW (CNC Y-up). */
const loopArea = (segs: MotionSegment[]) =>
  signedArea(cuts(segs).map((s) => [s.x, s.y] as Pt2))

const tab = (over: Partial<Tab> = {}): Tab =>
  ({ id: 'tab1', pathId: 'p1', t: 0.5, lengthMM: 10, heightMM: 2, ...over }) as Tab

describe('designPathAtT', () => {
  // An L: 10 mm along X then 10 mm up Y, so t is half-way at the corner.
  const L: Pt2[][] = [[[0, 0], [10, 0], [10, 10]]]

  it('walks arc length, not point index', () => {
    expect(designPathAtT(L, 0)).toEqual([0, 0])
    expect(designPathAtT(L, 0.25)).toEqual([5, 0])
    expect(designPathAtT(L, 0.5)).toEqual([10, 0])
    expect(designPathAtT(L, 0.75)).toEqual([10, 5])
    expect(designPathAtT(L, 1)).toEqual([10, 10])
  })

  it('spans several subpaths as one continuous length', () => {
    const two: Pt2[][] = [[[0, 0], [10, 0]], [[100, 0], [110, 0]]]
    // Total 20 mm: t=0.25 is mid-way along the first, t=0.75 mid-way along the second.
    expect(designPathAtT(two, 0.25)).toEqual([5, 0])
    expect(designPathAtT(two, 0.75)).toEqual([105, 0])
  })

  it('returns null for a path with no length', () => {
    expect(designPathAtT([[[5, 5]]], 0.5)).toBeNull()
  })
})

describe('nearestArcLen', () => {
  const pts: Pt2[] = [[0, 0], [10, 0], [20, 0]]
  const { lens } = arcLengths(pts)

  it('projects a point off the line onto its arc length', () => {
    expect(nearestArcLen(pts, lens, 12, 4)).toBeCloseTo(12, 9)
  })

  it('clamps to the ends rather than extrapolating', () => {
    expect(nearestArcLen(pts, lens, -3, 0)).toBeCloseTo(0, 9)
    expect(nearestArcLen(pts, lens, 99, 0)).toBeCloseTo(20, 9)
  })
})

describe('polylinePassWithTabs', () => {
  const pts: Pt2[] = [[0, 0], [10, 0], [20, 0]]
  const { lens } = arcLengths(pts)

  it('emits one segment per point after the first when there are no tabs', () => {
    expect(polylinePassWithTabs(pts, -5, [], lens)).toEqual([
      { x: 10, y: 0, z: -5, rapid: false },
      { x: 20, y: 0, z: -5, rapid: false },
    ])
  })

  it('lifts to the tab height and comes back down, both as vertical moves', () => {
    const out = polylinePassWithTabs(pts, -5, [{ start: 8, end: 12, tabZ: -1 }], lens)
    // The doubled points at 8 and 12 are the Z moves: the tool climbs in place at
    // the start of the tab and plunges in place at the end, so the tab keeps its
    // square ends instead of being ramped through.
    expect(out).toEqual([
      { x: 8, y: 0, z: -5, rapid: false },
      { x: 8, y: 0, z: -1, rapid: false },
      { x: 10, y: 0, z: -1, rapid: false },
      { x: 12, y: 0, z: -1, rapid: false },
      { x: 12, y: 0, z: -5, rapid: false },
      { x: 20, y: 0, z: -5, rapid: false },
    ])
  })

  it('carries an interior vertex over the tab at tab height', () => {
    // The vertex at 10 falls inside 8…12 and must be emitted at tabZ, not at depth.
    const out = polylinePassWithTabs(pts, -5, [{ start: 8, end: 12, tabZ: -1 }], lens)
    expect(out.find((s) => s.x === 10)?.z).toBe(-1)
  })

  it('never cuts below full depth, whatever order the tabs arrive in', () => {
    const out = polylinePassWithTabs(
      pts, -5,
      [{ start: 14, end: 16, tabZ: -1 }, { start: 2, end: 4, tabZ: -1 }],
      lens,
    )
    expect(Math.min(...out.map((s) => s.z))).toBe(-5)
    // Sorted internally, so the path still runs monotonically along the line.
    expect(out.map((s) => s.x)).toEqual([...out.map((s) => s.x)].sort((a, b) => a - b))
  })

  it('ignores a zero-length or inverted range', () => {
    const out = polylinePassWithTabs(pts, -5, [{ start: 12, end: 8, tabZ: -1 }], lens)
    expect(out.every((s) => s.z === -5)).toBe(true)
  })
})

describe('generateProfile — which side of the line the tool runs', () => {
  it('puts an outside cut a tool radius clear of the design line', () => {
    expect(cutBox(generateProfile(SQ, EM6, params({ side: 'outside' }))))
      .toEqual({ x0: 7, x1: 53, y0: 7, y1: 53 })
  })

  it('puts an inside cut a tool radius within it', () => {
    expect(cutBox(generateProfile(SQ, EM6, params({ side: 'inside' }))))
      .toEqual({ x0: 13, x1: 47, y0: 13, y1: 47 })
  })

  it('runs a centerline cut straight down the line', () => {
    expect(cutBox(generateProfile(SQ, EM6, params({ side: 'centerline' }))))
      .toEqual({ x0: 10, x1: 50, y0: 10, y1: 50 })
  })
})

describe('generateProfile — the offset is the tool radius AT THE CUT SURFACE', () => {
  // The wall a tapered tool leaves is a cone or a ball, widest at the surface. So
  // the offset is the radius `depthMM` above the tip, which is what makes the
  // finished wall touch the design line at startZ. Offsetting by diameterMM/2
  // instead would cut a shallow V-groove a full 3.175 mm off the line.

  it('sizes a V-bit from its depth, not its nominal diameter', () => {
    // 60° included → 30° half angle → radius = depth·tan30.
    expect(standoff(generateProfile(SQ, V60, params({ depthMM: 1, stepDownMM: 1 }))))
      .toBeCloseTo(Math.tan(Math.PI / 6), 3)
    expect(standoff(generateProfile(SQ, V60, params({ depthMM: 2, stepDownMM: 2 }))))
      .toBeCloseTo(2 * Math.tan(Math.PI / 6), 3)
  })

  it('clamps a V-bit cutting past its full-diameter depth to the real radius', () => {
    expect(standoff(generateProfile(SQ, V60, params({ depthMM: 99, stepDownMM: 99 }))))
      .toBeCloseTo(6.35 / 2, 3)
  })

  it('sizes a ball nose off its sphere, and clamps past the equator', () => {
    // √(h(2R−h)) at h = 1 on a 3 mm radius ball.
    expect(standoff(generateProfile(SQ, BALL6, params({ depthMM: 1, stepDownMM: 1 }))))
      .toBeCloseTo(Math.sqrt(1 * (2 * 3 - 1)), 3)
    expect(standoff(generateProfile(SQ, BALL6, params({ depthMM: 9, stepDownMM: 9 }))))
      .toBeCloseTo(3, 3)
  })

  it('leaves an end mill unaffected by depth — a straight wall is a straight wall', () => {
    for (const depthMM of [0.5, 3, 20]) {
      expect(standoff(generateProfile(SQ, EM6, params({ depthMM, stepDownMM: depthMM }))))
        .toBeCloseTo(3, 9)
    }
  })
})

describe('generateProfile — stock allowance', () => {
  it('moves an outside cut further out, so the part comes out proud', () => {
    expect(standoff(generateProfile(SQ, EM6, params({ side: 'outside', allowanceMM: 1 }))))
      .toBeCloseTo(4, 9)
  })

  it('moves an inside cut further in, so the opening comes out small', () => {
    expect(cutBox(generateProfile(SQ, EM6, params({ side: 'inside', allowanceMM: 1 }))).x1)
      .toBeCloseTo(46, 9)
  })

  it('cuts past the line for a negative allowance', () => {
    expect(standoff(generateProfile(SQ, EM6, params({ side: 'outside', allowanceMM: -1 }))))
      .toBeCloseTo(2, 9)
  })

  it('ignores the allowance on a centerline cut, which has no side to leave it on', () => {
    expect(cutBox(generateProfile(SQ, EM6, params({ side: 'centerline', allowanceMM: 1 }))))
      .toEqual({ x0: 10, x1: 50, y0: 10, y1: 50 })
  })
})

describe('generateProfile — finishing pass', () => {
  // How far a cutting move on the 40 mm square stands outside it (negative: inside it).
  const off = (m: MotionSegment) => Math.max(Math.abs(m.x - 30), Math.abs(m.y - 30)) - 20
  // The cutting moves whose tool centre runs `standoff` off the square, as [z, count].
  const at = (segs: MotionSegment[], standoff: number) =>
    cuts(segs).filter((m) => Math.abs(off(m) - standoff) < 1e-6)

  it('keeps every depth pass the finishing stock further off the wall', () => {
    const segs = generateProfile(SQ, EM6, params({ depthMM: 6, stepDownMM: 2, finishPassMM: 0.5 }))
    // Tool radius 3 plus 0.5 of stock: the depth passes at −2, −4 and −6 all run 3.5 out.
    expect(new Set(at(segs, 3.5).map((m) => m.z))).toEqual(new Set([-2, -4, -6]))
  })

  it('then cuts the wall itself once, at full depth only, after every depth pass', () => {
    const segs = generateProfile(SQ, EM6, params({ depthMM: 6, stepDownMM: 2, finishPassMM: 0.5 }))
    const wall = at(segs, 3)
    expect(new Set(wall.map((m) => m.z))).toEqual(new Set([-6]))
    // Four sides of one lap, and nothing of the depth passes after it: only the blend off the
    // wall, back into the kerf, which ends where they ran.
    const after = cuts(segs.slice(segs.indexOf(wall[0])))
    const blend = after.filter((m) => Math.abs(off(m) - 3) >= 1e-6)
    const from = (m: MotionSegment) => Math.hypot(Math.max(Math.abs(m.x - 30) - 20, 0), Math.max(Math.abs(m.y - 30) - 20, 0))
    expect(blend.every((m) => m.z === -6 && from(m) > 3 - 0.01 && from(m) < 3.5 + 0.01)).toBe(true)
    expect(after.slice(-blend.length)).toEqual(blend)
  })

  it('finishes an inside cut from the inside: depth passes further in, the wall at a tool radius', () => {
    const segs = generateProfile(SQ, EM6, params({ side: 'inside', depthMM: 6, stepDownMM: 2, finishPassMM: 0.5 }))
    expect(new Set(at(segs, -3.5).map((m) => m.z))).toEqual(new Set([-2, -4, -6]))
    expect(new Set(at(segs, -3).map((m) => m.z))).toEqual(new Set([-6]))
  })

  it('finishes to the stock allowance, not to the line', () => {
    const segs = generateProfile(SQ, EM6, params({ depthMM: 6, stepDownMM: 2, allowanceMM: 1, finishPassMM: 0.5 }))
    expect(at(segs, 4.5).length).toBeGreaterThan(0)
    expect(new Set(at(segs, 4).map((m) => m.z))).toEqual(new Set([-6]))
  })

  it('goes round the wall a second time on a spring pass, without lifting between', () => {
    // Counted on one corner of the square, away from where the laps blend on and off.
    const corner = (segs: MotionSegment[]) => at(segs, 3).filter((m) => m.x < 30 && m.y > 30).length
    const one = corner(generateProfile(SQ, EM6, params({ depthMM: 6, stepDownMM: 2, finishPassMM: 0.5 })))
    const segs = generateProfile(SQ, EM6, params({ depthMM: 6, stepDownMM: 2, finishPassMM: 0.5, springPass: true }))
    const wall = at(segs, 3)
    expect(one).toBeGreaterThan(0)
    expect(corner(segs)).toBe(2 * one)
    const run = segs.slice(segs.indexOf(wall[0]), segs.indexOf(wall[wall.length - 1]) + 1)
    expect(run.some((m) => m.rapid)).toBe(false)
  })

  it('lifts over a tab on the finishing pass as the depth passes do', () => {
    const segs = generateProfile(SQ, EM6, params({ depthMM: 6, stepDownMM: 2, finishPassMM: 0.5 }), [tab({ heightMM: 2 })])
    // The finishing lap rides at −4 over the tab and is at −6 everywhere else.
    expect(new Set(at(segs, 3).map((m) => m.z))).toEqual(new Set([-4, -6]))
  })

  it('does nothing on a centerline cut, which has no wall to finish', () => {
    expect(generateProfile(SQ, EM6, params({ side: 'centerline', finishPassMM: 0.5, springPass: true })))
      .toEqual(generateProfile(SQ, EM6, params({ side: 'centerline' })))
  })

  it('says the finishing pass is what made the cut too big for a small inside shape', () => {
    // A 6.6 mm square: room for the 6 mm tool, not for the tool plus 0.5 mm a side.
    const small = 'M 0 0 L 6.6 0 L 6.6 6.6 L 0 6.6 Z'
    expect(() => generateProfile(small, EM6, params({ side: 'inside' }))).not.toThrow()
    expect(() => generateProfile(small, EM6, params({ side: 'inside', finishPassMM: 0.5 }))).toThrow(/finishing pass/)
  })
})

describe('generateProfile — climb vs conventional', () => {
  // With an M3 (CW) spindle, climb milling puts the material on the RIGHT of
  // travel. That makes an inside profile run CCW and an outside profile CW;
  // conventional is the reverse of each. This truth table is the whole rule, and
  // it has shipped inverted before — nothing else in the emitted path says which
  // way round the tool went.
  const area = (side: ProfileParams['side'], direction: ProfileParams['direction']) =>
    loopArea(generateProfile(SQ, EM6, params({ side, direction })))

  it('cuts an inside profile CCW on climb, CW on conventional', () => {
    expect(area('inside', 'climb')).toBeGreaterThan(0)
    expect(area('inside', 'conventional')).toBeLessThan(0)
  })

  it('cuts an outside profile CW on climb, CCW on conventional', () => {
    expect(area('outside', 'climb')).toBeLessThan(0)
    expect(area('outside', 'conventional')).toBeGreaterThan(0)
  })

  it('treats a centerline cut as the not-inside case, so climb runs it CW', () => {
    expect(area('centerline', 'climb')).toBeLessThan(0)
    expect(area('centerline', 'conventional')).toBeGreaterThan(0)
  })

  it('reverses direction without changing the geometry cut', () => {
    // Same loop, opposite winding — the offset must not move with the direction.
    expect(Math.abs(area('outside', 'climb'))).toBeCloseTo(Math.abs(area('outside', 'conventional')), 6)
  })
})

describe('generateProfile — depth passes', () => {
  it('steps down and lands exactly on the requested depth', () => {
    const z = [...new Set(cuts(generateProfile(SQ, EM6, params({ depthMM: 6, stepDownMM: 2 }))).map((s) => s.z))]
    expect(z.sort((a, b) => b - a)).toEqual([-2, -4, -6])
  })

  it('measures depth from the surface the cut starts on, not from stock top', () => {
    // Profiling in a 3 mm-deep pocket: 3 mm of cut ends at −6, not at −3.
    const z = cuts(generateProfile(SQ, EM6, params({ depthMM: 3, stepDownMM: 3, startZMM: -3 }))).map((s) => s.z)
    expect(Math.min(...z)).toBeCloseTo(-6, 9)
  })

  it('rapids across at the safe height and nowhere else', () => {
    const segs = generateProfile(SQ, EM6, params({ safeHeightMM: 12 }))
    expect(segs[0]).toMatchObject({ z: 12, rapid: true })
    expect(segs[segs.length - 1]).toMatchObject({ z: 12, rapid: true })
    // The one other rapid is straight down to where the plunge starts.
    expect(segs.filter((s) => s.rapid && s.z !== 12)).toEqual([{ ...segs[0], z: 2 }])
  })

  it('never emits a cutting move above the surface it starts from', () => {
    expect(cuts(generateProfile(SQ, EM6, params())).every((s) => s.z <= 0)).toBe(true)
  })
})

describe('generateProfile — holding tabs', () => {
  it('raises the tool to leave stock of the tab height under it', () => {
    const segs = generateProfile(SQ, EM6, params({ depthMM: 5, stepDownMM: 5 }), [tab({ heightMM: 2 })])
    // 5 mm deep with 2 mm of tab left standing → the tool rides at −3.
    expect(cuts(segs).some((s) => s.z === -3)).toBe(true)
    expect(cuts(segs).some((s) => s.z === -5)).toBe(true)
  })

  it('widens the tab by the tool diameter so the CUT tab is the length asked for', () => {
    // A straight 100 mm line, tab at the middle. The tool centre must lift half a
    // diameter early and drop half a diameter late, or the tool's own width eats
    // the ends of the tab it just left.
    const span = (lengthMM: number) => {
      const segs = generateProfile('M 0 0 L 100 0', EM6,
        params({ side: 'centerline', depthMM: 5, stepDownMM: 5 }), [tab({ lengthMM, heightMM: 2 })])
      const up = cuts(segs).filter((s) => s.z === -3).map((s) => s.x)
      return Math.max(...up) - Math.min(...up)
    }
    expect(span(10)).toBeCloseTo(10 + 6, 6)
    expect(span(20)).toBeCloseTo(20 + 6, 6)
  })

  it('stops lifting once the passes are shallower than the tab', () => {
    // A 2 mm tab in a 6 mm cut: the −2 pass is above the tab top, so it cuts
    // straight through; only the passes below it lift.
    const segs = generateProfile(SQ, EM6, params({ depthMM: 6, stepDownMM: 2 }), [tab({ heightMM: 2 })])
    const tabZ = -4
    expect(cuts(segs).filter((s) => s.z === tabZ).length).toBeGreaterThan(0)
    // Nothing rides at tab height during the first pass, which is already above it.
    expect(cuts(segs).some((s) => s.z === -2)).toBe(true)
  })
})

describe('generateProfile — the circle fast path', () => {
  const CIRCLE = 'M 50 20 A 30 30 0 1 0 50 80 A 30 30 0 1 0 50 20 Z'

  it('emits a true arc rather than a polygon', () => {
    const segs = generateProfile(CIRCLE, EM6, params({ side: 'outside' }))
    expect(segs.filter((s) => s.arc).length).toBe(1)
    expect(segs.length).toBeLessThan(10)
  })

  it('sets the arc direction from the same climb rule as a polygon', () => {
    const arcOf = (side: ProfileParams['side'], direction: ProfileParams['direction']) =>
      generateProfile(CIRCLE, EM6, params({ side, direction })).find((s) => s.arc)!.arc!
    expect(arcOf('outside', 'climb').cw).toBe(true)
    expect(arcOf('outside', 'conventional').cw).toBe(false)
    expect(arcOf('inside', 'climb').cw).toBe(false)
    expect(arcOf('inside', 'conventional').cw).toBe(true)
  })

  it('offsets the arc by the tool radius', () => {
    const out = generateProfile(CIRCLE, EM6, params({ side: 'outside' }))
    const arc = out.find((s) => s.arc)!
    expect(Math.hypot(arc.x - arc.arc!.cx, arc.y - arc.arc!.cy)).toBeCloseTo(33, 1)
    const ins = generateProfile(CIRCLE, EM6, params({ side: 'inside' }))
    const iarc = ins.find((s) => s.arc)!
    expect(Math.hypot(iarc.x - iarc.arc!.cx, iarc.y - iarc.arc!.cy)).toBeCloseTo(27, 1)
  })

  it('never takes a polygon for a circle because its VERTICES lie on one', () => {
    // A square whose corners are clusters of points on a circle of r = 26 about (30,30),
    // joined by straight sides that carry only their two ends. Every vertex is 26 from
    // the centre, so vertex statistics alone call it a circle — and the "circle" runs
    // 7.6 mm outside the straight sides. A rounded-corner square hole came out exactly so.
    const pts: [number, number][] = []
    for (const c of [45, 135, 225, 315]) for (let k = -5; k <= 5; k++) {
      const a = ((c + k * 0.4) * Math.PI) / 180
      pts.push([30 + 26 * Math.cos(a), 30 + 26 * Math.sin(a)])
    }
    const d = 'M ' + pts.map(([x, y]) => `${x.toFixed(4)} ${y.toFixed(4)}`).join(' L ') + ' Z'
    const segs = generateProfile(d, EM6, params({ side: 'centerline' }))
    expect(segs.some((s) => s.arc)).toBe(false)
    // The cut stays on the polygon — its corner clusters reach x = 49.02 — not on the
    // false circle, which would reach x = 56.
    expect(Math.max(...cuts(segs).map((s) => s.x))).toBeLessThan(49.1)
  })

  it('falls back to a polygon when tabs apply — an arc cannot carry a Z lift', () => {
    const segs = generateProfile(CIRCLE, EM6, params({ side: 'outside' }), [tab({ heightMM: 1 })])
    expect(segs.filter((s) => s.arc).length).toBe(0)
    expect(cuts(segs).some((s) => s.z === -2)).toBe(true)
  })
})

describe('generateProfile — a window whose path repeats a point', () => {
  it('cuts the window clean, with no notch where the point repeats', () => {
    // A gear's spoke window has one point written three times, 0.1 µm apart, on a
    // slanted edge. Split there, the repeat became a zero-area loop; offset alongside the
    // window, Clipper grew it into a square a tool radius across and carved it out of the
    // window's path — a 0.6 mm notch with two extra corners, material left standing and a
    // stop in the corner. (On a square's straight edge the grown square lines up with the
    // edge and hides; it takes a slanted one.)
    const clean = generateProfile('M 0 0 L 0 20 L 20 0 Z', EM6, params({ side: 'inside' }))
    const repeat = generateProfile('M 0 0 L 0 20 L 7.5 12.5 L 7.5001 12.4999 L 7.5001 12.4999 L 20 0 Z', EM6, params({ side: 'inside' }))
    const xy = (segs: MotionSegment[]) => cuts(segs).map((s) => [+s.x.toFixed(6), +s.y.toFixed(6), s.z])
    expect(xy(repeat)).toEqual(xy(clean))
  })
})

describe('generateProfile — open strokes', () => {
  const STROKE = 'M 0 0 L 10 0 L 10 10'

  it('cuts an open stroke start to end with no closing move', () => {
    const segs = generateProfile(STROKE, EM6, params({ side: 'centerline', depthMM: 2, stepDownMM: 2 }))
    expect(cuts(segs).map((s) => [s.x, s.y])).toEqual([[0, 0], [10, 0], [10, 10]])
  })

  it('keeps a two-point stroke, which is a letter stem', () => {
    const segs = generateProfile('M 0 0 L 0 10', EM6, params({ side: 'centerline', depthMM: 2, stepDownMM: 2 }))
    expect(cuts(segs).length).toBeGreaterThan(0)
  })

  it('refuses a sided cut on an open stroke, and names the cut that works', () => {
    // A stroke has no interior to be inside or outside of, so it is left out of
    // the offset. It used to be left out of everything else too: the op generated
    // cleanly, reported nothing, and simply never cut the stroke.
    for (const side of ['outside', 'inside'] as const) {
      expect(() => generateProfile(STROKE, EM6, params({ side })))
        .toThrow(`Path is open — an ${side} profile needs a closed shape. Use a centerline profile to cut along it.`)
    }
  })

  it('refuses a mixed path too, saying how much of it could not be offset', () => {
    // Silently cutting the closed half is the worse answer: what comes off the
    // machine is missing the strokes, and nothing said so.
    const mixed = 'M 0 0 L 10 0 L 10 10 Z M 20 0 L 30 0 L 30 10'
    expect(() => generateProfile(mixed, EM6, params({ side: 'outside' })))
      .toThrow(/1 of 2 subpaths are open and cannot be offset/)
  })

  it('still cuts a mixed path on the centerline, which needs no interior', () => {
    const mixed = 'M 0 0 L 10 0 L 10 10 Z M 20 0 L 30 0 L 30 10'
    const segs = generateProfile(mixed, EM6, params({ side: 'centerline' }))
    expect(cuts(segs).some((s) => s.x === 30)).toBe(true) // the open stroke
    expect(cuts(segs).some((s) => s.x === 10)).toBe(true) // the closed loop
  })
})

describe('generateProfile — start point and ramping', () => {
  it('starts the cut at the corner nearest startNear', () => {
    const startAt = (startNear: { x: number; y: number }) => {
      const c = cuts(generateProfile(SQ, EM6, params({ side: 'centerline', startNear })))
      return [c[0].x, c[0].y]
    }
    expect(startAt({ x: 10, y: 10 })).toEqual([10, 10])
    expect(startAt({ x: 50, y: 50 })).toEqual([50, 50])
  })

  it('ramps in at half feed and reaches full depth on every pass', () => {
    const segs = generateProfile(SQ, EM6, params({ depthMM: 6, stepDownMM: 3, rampIn: true }))
    // 12 ramp steps per pass, two passes.
    expect(segs.filter((s) => s.feedScale === 0.5).length).toBe(24)
    expect(Math.min(...segs.map((s) => s.z))).toBeCloseTo(-6, 9)
  })

  it('clears the ramp entry zone on the last pass', () => {
    // Without the cleanup pass the ramp leaves a wedge of stock at the entry.
    const flat = cuts(generateProfile(SQ, EM6, params({ depthMM: 3, stepDownMM: 3, rampIn: true })))
      .filter((s) => Math.abs(s.z - -3) < 1e-9)
    expect(flat.length).toBeGreaterThan(4)
  })
})

describe('a tab is held only on the loop it was placed on', () => {
  // Two separate 20 mm squares in ONE path, 80 mm apart, and one tab on the first. Every
  // offset loop used to take every tab at its own nearest point, so the far square was
  // held up as well, at whatever point of it lay closest to the tab.
  const TWO = 'M 0 0 L 20 0 L 20 20 L 0 20 Z M 100 0 L 120 0 L 120 20 L 100 20 Z'
  const deepest = -5
  const liftedFar = (segs: MotionSegment[]) =>
    cuts(segs).filter((s) => s.x > 90 && s.z > deepest + 1e-9 && s.z < 0).length

  for (const side of ['outside', 'inside'] as const) {
    it(`${side}: the other square is cut to full depth all the way round`, () => {
      const segs = generateProfile(TWO, EM6, params({ side, depthMM: 5, stepDownMM: 5 }), [tab({ t: 0.1, heightMM: 2 })])
      expect(liftedFar(segs)).toBe(0)
      // ...and the tab is still there on the square it was put on.
      expect(cuts(segs).some((s) => s.x < 30 && Math.abs(s.z - (deepest + 2)) < 1e-9)).toBe(true)
    })
  }

  it('with a finishing pass, the finishing loops follow the same rule', () => {
    const segs = generateProfile(TWO, EM6, params({ side: 'outside', depthMM: 5, stepDownMM: 5, finishPassMM: 0.5 }), [tab({ t: 0.1, heightMM: 2 })])
    expect(liftedFar(segs)).toBe(0)
  })
})

describe('ramp-in over a tab near the start', () => {
  // The ramp descends between two pass depths along the first stretch of the loop. A tab
  // within that stretch has to be ridden over like anywhere else on the pass, or the last
  // pass ramps straight through it and the part comes loose.
  // Every cutting move is sampled along its length, not just at its ends, so a straight
  // move that dips under the tab between two points is caught too.
  function minZUnderTab(segs: MotionSegment[], under: (x: number, y: number) => boolean): number {
    let minZ = Infinity
    for (let i = 1; i < segs.length; i++) {
      const a = segs[i - 1], b = segs[i]
      if (b.rapid) continue
      for (let k = 0; k <= 40; k++) {
        const t = k / 40
        const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t
        if (under(x, y)) minZ = Math.min(minZ, z)
      }
    }
    return minZ
  }

  it('closed loop: no move dips under the tab, whichever way round the loop runs', () => {
    // 6 mm cutter outside the 40 mm square: the cut path's corner is (7,7). A tab at
    // t = 0.95 sits on the design's left edge at (10,18), so on the cut path at (7,18),
    // 11 mm from the start corner — inside the 12 mm ramp. Its hold runs 5 + 3 mm either side.
    const t = tab({ t: 0.95, lengthMM: 10, heightMM: 3 })
    const tabZ = -12 + 3
    const under = (x: number, y: number) => Math.abs(x - 7) < 0.01 && Math.abs(y - 18) < 8 - 0.01
    for (const direction of ['climb', 'conventional'] as const) {
      const segs = generateProfile(SQ, EM6, params({
        depthMM: 12, stepDownMM: 3, rampIn: true, direction, startNear: { x: 7, y: 7 },
      }), [t])
      expect(minZUnderTab(segs, under)).toBeGreaterThanOrEqual(tabZ - 1e-9)
    }
  })

  it('open stroke: neither the ramp nor the cleanup back over it cuts through the tab', () => {
    // A 100 mm centerline stroke, tab centred 8 mm in, held 2 + 3 mm either side (3…13).
    // Three passes, so the last one runs forward and ramps down across the tab.
    const t = tab({ t: 0.08, lengthMM: 4, heightMM: 2 })
    const tabZ = -9 + 2
    const under = (x: number, y: number) => Math.abs(y) < 0.01 && x > 3 + 0.01 && x < 13 - 0.01
    const segs = generateProfile('M 0 0 L 100 0', EM6, params({
      side: 'centerline', depthMM: 9, stepDownMM: 3, rampIn: true,
    }), [t])
    expect(minZUnderTab(segs, under)).toBeGreaterThanOrEqual(tabZ - 1e-9)
  })

  it('open stroke: a tab whose hold runs off the END is not plunged into when a pass turns round there', () => {
    // Tab centred 97 mm along a 100 mm stroke, held 2 + 3 mm either side (92…102): the hold
    // covers the end, where every back-and-forth pass turns round. Plain and ramped.
    const t = tab({ t: 0.97, lengthMM: 4, heightMM: 2 })
    const tabZ = -12 + 2
    const under = (x: number, y: number) => Math.abs(y) < 0.01 && x > 92 + 0.01
    for (const rampIn of [false, true]) {
      const segs = generateProfile('M 0 0 L 100 0', EM6, params({
        side: 'centerline', depthMM: 12, stepDownMM: 3, rampIn,
      }), [t])
      expect(minZUnderTab(segs, under)).toBeGreaterThanOrEqual(tabZ - 1e-9)
    }
  })
})

describe('generateProfile — failure modes', () => {
  it('names the tool when an inside offset eats the whole shape', () => {
    expect(() => generateProfile('M 0 0 L 4 0 L 4 4 L 0 4 Z', EM6, params({ side: 'inside', depthMM: 1, stepDownMM: 1 })))
      .toThrow('Tool is larger than the shape')
  })

  it('names the allowance too when one is in play', () => {
    // "The tool is too big" is no longer the whole answer once stock is being left.
    expect(() => generateProfile('M 0 0 L 4 0 L 4 4 L 0 4 Z', EM6, params({ side: 'inside', depthMM: 1, stepDownMM: 1, allowanceMM: 1 })))
      .toThrow('Tool plus allowance is larger than the shape')
  })

  it('rejects a path with no geometry', () => {
    expect(() => generateProfile('', EM6, params())).toThrow('No geometry found in path')
  })
})

describe('a path with more vertices than a call can take as spread arguments', () => {
  // ~200k points: past the argument limit where `segs.push(...pass)` throws a RangeError.
  // A traced photo outline gets there; nothing about the geometry is unusual.
  const N = 200_000
  const zigzag = 'M 0 0 ' + Array.from({ length: N }, (_, i) =>
    `L ${((i + 1) * 0.001).toFixed(3)} ${i % 2 ? 0 : 0.5}`).join(' ')

  // A tab is what routes the passes through polylinePassWithTabs; without one they are
  // arc-fitted and pushed a move at a time, and never reach the spread.
  it('profiles a tabbed open stroke of 200k vertices, plain and ramped, without overflowing the stack', () => {
    for (const rampIn of [false, true]) {
      const segs = generateProfile(zigzag, EM6, params({ side: 'centerline', rampIn }), [tab()])
      expect(cuts(segs).length).toBeGreaterThan(N)
    }
  })
})

describe('tabs under a taper', () => {
  // The stored diameter is the 1 mm TIP. On the last pass the taper is ~1.6 mm in radius
  // at the tab's top, so a lift sized by the tip let its flank cut into both ends of the tab.
  const TAPER: Tool = {
    id: 'tp', name: 'Taper', type: 'taper', diameterMM: 1, fluteCount: 2, vbitAngleDeg: 15,
    rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 20,
  }

  it('lifts the tool clear by its radius at the tab\'s height, past each end', () => {
    const t = tab({ lengthMM: 10, heightMM: 4 })
    const segs = generateProfile(SQ, TAPER, params({ side: 'outside', depthMM: 6, stepDownMM: 6 }), [t])
    const tabZ = -6 + 4
    let lifted = 0
    for (let i = 1; i < segs.length; i++) {
      const a = segs[i - 1], b = segs[i]
      if (!b.rapid && Math.abs(a.z - tabZ) < 1e-9 && Math.abs(b.z - tabZ) < 1e-9) lifted += Math.hypot(b.x - a.x, b.y - a.y)
    }
    const r = toolRadiusAtHeight(TAPER, 4)
    expect(r).toBeGreaterThan(TAPER.diameterMM / 2 + 0.5)
    expect(lifted).toBeCloseTo(t.lengthMM + 2 * r, 1)
  })
})

describe('the first plunge, without a ramp', () => {
  const ROUND = 'M 40 20 A 20 20 0 1 1 0 20 A 20 20 0 1 1 40 20 Z'
  const shapes: Record<string, [string, ProfileParams['side']]> = {
    'a closed shape': [SQ, 'outside'], 'a circle': [ROUND, 'outside'], 'an open line': ['M 0 0 L 50 0', 'centerline'],
  }
  for (const [name, [d, side]] of Object.entries(shapes)) {
    it(`${name}: rapid to 2 mm over the stock, then feed`, () => {
      for (const startZMM of [0, -4]) {
        const segs = generateProfile(d, EM6, params({ side, depthMM: 4, stepDownMM: 2, startZMM }))
        expect(segs.slice(0, 3).map((s) => [s.z, s.rapid])).toEqual([[5, true], [2, true], [startZMM - 2, false]])
        // Straight down over one point: nothing to dogleg into.
        expect(new Set(segs.slice(0, 3).map((s) => `${s.x},${s.y}`)).size).toBe(1)
      }
    })

    it(`${name}: straight from a safe height already that low`, () => {
      const segs = generateProfile(d, EM6, params({ side, safeHeightMM: 2 }))
      expect(segs.slice(0, 2).map((s) => [s.z, s.rapid])).toEqual([[2, true], [-3, false]])
    })
  }
})

describe('open lines: there and back, or one way', () => {
  const LINE = 'M 10 30 L 110 30'
  const line = (over: Partial<ProfileParams> = {}, tabs?: Tab[]) =>
    generateProfile(LINE, EM6, params({ side: 'centerline', depthMM: 9, stepDownMM: 3, ...over }), tabs)
  const tabAt = (t: number, heightMM = 3): Tab => ({ id: 't', pathId: 'p', t, lengthMM: 4, heightMM } as Tab)
  /** The G0s that cut, in a board the line lies on. */
  const gouges = (segs: MotionSegment[]) => {
    let p = { x: 0, y: 0, z: 5 }
    const program = segs.map((s, lineIdx): SimSegment => {
      const seg = { x: s.x, y: s.y, z: s.z, prevX: p.x, prevY: p.y, prevZ: p.z, rapid: s.rapid, feedRateMmMin: 1000, lineIdx, durationS: 0, startTimeS: 0, toolStateIdx: 0 }
      p = s
      return seg
    })
    return findRapidGouges(program, [{ toolDiameterMM: 6, spindleRpm: 18000, fluteCount: 2 }], { widthMM: 120, heightMM: 60, thicknessMM: 9, orgX: 0, orgY: 0 })
  }
  /** Which way each full-length stretch runs. */
  const runs = (segs: MotionSegment[]) => segs.flatMap((s, i) => {
    const dx = i > 0 && !s.rapid ? s.x - segs[i - 1].x : 0
    return Math.abs(dx) > 50 ? [Math.sign(dx)] : []
  })

  it('Mixed is what an operation that says nothing gets', () => {
    for (const rampIn of [false, true]) for (const tabs of [undefined, [tabAt(0.5)]]) {
      expect(line({ rampIn, openDirection: 'mixed' }, tabs)).toEqual(line({ rampIn }, tabs))
    }
    expect(runs(line())).toEqual([1, -1, 1])
  })

  it('One way cuts every depth from the start, lifting to go back', () => {
    const segs = line({ openDirection: 'oneWay' })
    expect(runs(segs)).toEqual([1, 1, 1])
    expect(segs).toEqual([
      { x: 10, y: 30, z: 5, rapid: true }, { x: 10, y: 30, z: 2, rapid: true },
      { x: 10, y: 30, z: -3, rapid: false }, { x: 110, y: 30, z: -3, rapid: false },
      { x: 110, y: 30, z: 5, rapid: true }, { x: 10, y: 30, z: 5, rapid: true }, { x: 10, y: 30, z: 2, rapid: true }, { x: 10, y: 30, z: -2, rapid: true },
      { x: 10, y: 30, z: -6, rapid: false }, { x: 110, y: 30, z: -6, rapid: false },
      { x: 110, y: 30, z: 5, rapid: true }, { x: 10, y: 30, z: 5, rapid: true }, { x: 10, y: 30, z: 2, rapid: true }, { x: 10, y: 30, z: -5, rapid: true },
      { x: 10, y: 30, z: -9, rapid: false }, { x: 110, y: 30, z: -9, rapid: false },
      { x: 110, y: 30, z: 5, rapid: true },
    ])
  })

  it('is the same cut either way in a single pass', () => {
    for (const rampIn of [false, true]) {
      expect(line({ rampIn, stepDownMM: 9, openDirection: 'oneWay' })).toEqual(line({ rampIn, stepDownMM: 9 }))
    }
  })

  it('never rapids into stock: ramped or not, with a tab or its slope over the start', () => {
    for (const rampIn of [false, true]) for (const tabRampDeg of [0, 20]) for (const t of [undefined, 0.01, 0.06, 0.1, 0.5, 0.99]) {
      for (const safeHeightMM of [1, 5]) {
        // A high tab and shallow passes: several depths go by under its top.
        const segs = line({ rampIn, tabRampDeg, safeHeightMM, stepDownMM: 2, openDirection: 'oneWay', stockBottomZMM: -9 }, t === undefined ? undefined : [tabAt(t, 6)])
        expect(gouges(segs), JSON.stringify({ rampIn, tabRampDeg, t, safeHeightMM })).toEqual([])
      }
    }
  })

  it('goes back down no closer than 1 mm to what it cut there, a tab or a strip near the start too', () => {
    const near = (x: number) => ({ widthMM: 5, heightMM: 2, pathIds: [], lines: [{ id: 'b', x1: x, y1: 0, x2: x, y2: 60 }] })
    for (const rampIn of [false, true]) for (const rampDeg of [0, 20]) for (const stepDownMM of [0.8, 1, 1.5, 3]) {
      for (const x of [undefined, 10, 15, 16, 60]) for (const t of [undefined, 0.01, 0.06, 0.08]) {
        const segs = line({ rampIn, tabRampDeg: rampDeg, stripRampDeg: rampDeg, stepDownMM, openDirection: 'oneWay', stockBottomZMM: -9, bridges: x === undefined ? undefined : near(x) }, t === undefined ? undefined : [tabAt(t)])
        let cut = 0
        for (const s of segs) {
          if (s.x !== 10 || s.y !== 30) continue
          if (s.rapid && s.z < 0) expect(s.z - cut, JSON.stringify({ rampIn, rampDeg, stepDownMM, x, t })).toBeGreaterThanOrEqual(1 - 1e-9)
          if (!s.rapid) cut = Math.min(cut, s.z)
        }
      }
    }
  })

  it('leaves a tab standing wherever it is, the start included', () => {
    for (const rampIn of [false, true]) for (const t of [0.01, 0.06, 0.5]) {
      const under = (x: number) => Math.abs(x - (10 + 100 * t)) < 5 - 0.01
      const segs = line({ rampIn, openDirection: 'oneWay', stockBottomZMM: -9 }, [tabAt(t)])
      expect(Math.min(...segs.filter((s) => under(s.x)).map((s) => s.z)), `${rampIn} ${t}`).toBeGreaterThanOrEqual(-6 - 1e-9)
    }
  })

  it('says nothing about a closed shape', () => {
    expect(generateProfile(SQ, EM6, params({ openDirection: 'oneWay', depthMM: 6 }))).toEqual(generateProfile(SQ, EM6, params({ depthMM: 6 })))
  })
})
