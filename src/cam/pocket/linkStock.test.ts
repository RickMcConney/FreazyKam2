// A pocket's stay-down links and lifted entries never move into stock the pass has not cut.
// Judged the way the simulator judges a rapid (sim/rapidGouge.ts): every `travel` and
// `rapid` move is run through the carve as a G0 would be, with the pocket's cuts before it.
import { describe, it, expect } from 'vitest'
import { generatePocket, type PocketParams } from '../pocket'
import { SweptArea } from './shared'
import { ptSegDistSq } from '../geom'
import { findRapidGouges } from '../../sim/rapidGouge'
import type { SimSegment } from '../../sim/gcodeParser'
import type { MotionSegment } from '../../store/toolpathStore'
import type { Tool } from '../../store/toolStore'
import type { Pt2 } from '../pathFlattener'

const TOOL: Tool = {
  id: 't1', name: 'em6', type: 'endmill', diameterMM: 6, fluteCount: 2,
  rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25,
}
const params = (over: Partial<PocketParams> = {}): PocketParams => ({
  strategy: 'raster', depthMM: 3, stepDownMM: 3, stepoverPercent: 25,
  direction: 'climb', islandDs: [], angle: 0, rampIn: false, safeHeightMM: 5,
  ...over,
} as PocketParams)

// Motion as the simulator sees it once written with links as G0: a travel move IS a rapid.
function asProgram(segs: MotionSegment[]): SimSegment[] {
  const out: SimSegment[] = []
  let p = { x: 0, y: 0, z: 5 }
  for (const s of segs) {
    out.push({ x: s.x, y: s.y, z: s.z, prevX: p.x, prevY: p.y, prevZ: p.z, rapid: !!(s.rapid || s.travel),
      feedRateMmMin: 1000, lineIdx: out.length, durationS: 0, startTimeS: 0, toolStateIdx: 0 })
    p = s
  }
  return out
}
const STOCK = { widthMM: 200, heightMM: 140, thicknessMM: 10, orgX: 0, orgY: 0 }
const hits = (segs: MotionSegment[]) =>
  findRapidGouges(asProgram(segs), [{ toolDiameterMM: 6, spindleRpm: 18000, fluteCount: 2 }], STOCK)

// An ellipse with two elliptical islands — the shape of scratch/ovals.fkam, where both
// faults were found — as polygons.
const ellipse = (cx: number, cy: number, rx: number, ry: number, n = 96) =>
  'M ' + Array.from({ length: n }, (_, k) => {
    const a = (k / n) * 2 * Math.PI
    return `${(cx + rx * Math.cos(a)).toFixed(4)} ${(cy + ry * Math.sin(a)).toFixed(4)}`
  }).join(' L ') + ' Z'
const OVAL = ellipse(100, 70, 90, 60)
const ISLANDS = [ellipse(70, 70, 18, 28), ellipse(135, 60, 20, 14)]

describe('a pocket never moves into stock it has not cut, except at feed', () => {
  it('rides a raster link only over cut ground, then cuts the rest of the way into the row', () => {
    for (const angle of [0, 30, 140]) {
      for (const stepoverPercent of [25, 60, 90]) {
        const segs = generatePocket(OVAL, TOOL, params({ angle, stepoverPercent, islandDs: ISLANDS }))
        expect(`${angle}deg ${stepoverPercent}%: ${hits(segs).length}`).toBe(`${angle}deg ${stepoverPercent}%: 0`)
      }
    }
  })

  it('enters a finishing ring from safe height without rapiding down beside the stock the roughing left', { timeout: 30000 }, () => {
    // Every strategy hands its finishing rings to the same entry, and before the fix every
    // one of them hit it somewhere in this sweep (raster at 140°, contour and morph at
    // every angle) — a G0 straight down to the floor, beside a wall the roughing had not
    // reached. The same at the stepdown ovals.fkam uses, a hair over the depth.
    for (const strategy of ['raster', 'contour', 'morph'] as const) {
      for (const angle of [0, 140]) {
        for (const stepoverPercent of [25, 45]) {
          const segs = generatePocket(OVAL, TOOL, params({
            strategy, angle, stepoverPercent, islandDs: ISLANDS, rampIn: true, stepDownMM: 3.025, safeHeightMM: 3,
          }))
          const label = `${strategy} ${angle}deg ${stepoverPercent}%`
          expect(`${label}: ${hits(segs).length}`).toBe(`${label}: 0`)
        }
      }
    }
  })
})

describe('a link from ring to ring never drags the cutter over finished floor', () => {
  const R = TOOL.diameterMM / 2
  /** The longest stretch of one cutting move, in mm, over ground the cuts before it had
   *  cleared under the WHOLE tool — ACROSS their lines. The far side of a hair-thin ring comes
   *  back along its own line (within 0.3 mm of it all the way), which marks nothing new. */
  const longestDrag = (segs: MotionSegment[]) => {
    const area = new SweptArea(-5, -5, 205, 145, 0.15)
    const cut: [Pt2, Pt2][] = []
    const offLine = (a: Pt2, b: Pt2) => Array.from({ length: 21 }, (_, k) => {
      const x = a[0] + ((b[0] - a[0]) * k) / 20, y = a[1] + ((b[1] - a[1]) * k) / 20
      return Math.sqrt(cut.reduce((m, [p, q]) => Math.min(m, ptSegDistSq(x, y, p[0], p[1], q[0], q[1])), Infinity))
    }).some((gap) => gap > 0.3)
    let worst = 0
    for (let i = 1; i < segs.length; i++) {
      const a = segs[i - 1], b = segs[i]
      if (b.rapid || b.travel || a.z !== b.z) continue
      const from: Pt2 = [a.x, a.y], to: Pt2 = [b.x, b.y], len = Math.hypot(b.x - a.x, b.y - a.y)
      const t = area.clearedFraction(from, to, R)
      if (t * len > worst && offLine(from, to)) worst = t * len
      area.add(from, to, R)
      cut.push([from, to])
    }
    return worst
  }
  // Three arms meeting: the rings split into branches, so the cut comes back across floor.
  const ARMS = 'M 80 10 L 120 10 L 120 60 L 170 100 L 145 130 L 100 92 L 55 130 L 30 100 L 80 60 Z'

  it('a contour pocket lifts over it, and still never rides into stock', { timeout: 30000 }, () => {
    for (const [name, d, islandDs] of [['arms', ARMS, []], ['ovals', OVAL, ISLANDS]] as [string, string, string[]][]) {
      for (const stepoverPercent of [20, 30, 45]) {
        const segs = generatePocket(d, TOOL, params({ strategy: 'contour', stepoverPercent, islandDs }))
        const label = `${name} ${stepoverPercent}%`
        // A slanting step onto the NEXT ring starts out over cleared floor, so not zero:
        // 4.5 mm at most here, against 12–19 mm dragged by the ovals before links rode.
        expect(longestDrag(segs), label).toBeLessThan(TOOL.diameterMM)
        expect(`${label}: ${hits(segs).length}`).toBe(`${label}: 0`)
      }
    }
  })
})

describe('a ride back along the ring just cut stays down', () => {
  it('a square contour pocket lifts only to go back to the middle for the next level (zhops)', () => {
    // A 95 × 85 mm square, 1/8" end mill, 40%, 6 mm in three levels: the project where it was
    // seen. Each level's ring nearest the bottom-left corner ends just short of it; aimed two
    // diameters downstream, the next ring's entry was round the corner, the link ran back down
    // the groove just cut, and it lifted 0.5 mm and re-plunged — once per level.
    const tool: Tool = { ...TOOL, id: 'em3', diameterMM: 3.175 }
    const segs = generatePocket('M 70 120 L 165 120 L 165 205 L 70 205 Z', tool, params({
      strategy: 'contour', stepoverPercent: 40, depthMM: 6, stepDownMM: 2,
    }))
    const lifts = segs.filter((s, i) => i > 0 && s.travel && s.z > segs[i - 1].z + 1e-6)
    // Two: the hops from the wall back to the middle, down to level 2 and to level 3.
    expect(lifts.length).toBe(2)
  })
})

describe('the hop from one depth level to the next', () => {
  it('rides over the floor the level above cut, never into stock, in every strategy', { timeout: 60000 }, () => {
    // Between levels the tool micro-lifts over the floor just cut instead of retracting
    // (generatePocket's linkLevel). Written as G0, that hop must not touch stock.
    for (const strategy of ['raster', 'contour', 'morph', 'adaptive', 'hybrid'] as const) {
      for (const rampIn of [false, true]) {
        const segs = generatePocket(OVAL, TOOL, params({ strategy, islandDs: ISLANDS, rampIn, depthMM: 6, stepDownMM: 2, stepoverPercent: 45 }))
        const label = `${strategy} ${rampIn ? 'ramp' : 'plunge'}`
        expect(`${label}: ${hits(segs).length}`).toBe(`${label}: 0`)
      }
    }
  })
})

describe('SweptArea — the ground a pass has cleared', () => {
  it('marks exactly the cells within the tool radius of a move, at any angle', () => {
    const cell = 0.25, r = 3
    const moves: [Pt2, Pt2][] = [[[10, 10], [40, 10]], [[12, 30], [12, 5]], [[5, 5], [37, 23.3]], [[30, 30], [30.001, 30]], [[20, 20], [20, 20]]]
    for (const [a, b] of moves) {
      const area = new SweptArea(0, 0, 50, 40, cell)
      area.add(a, b, r)
      const cells = (area as unknown as { cells: Uint8Array; nx: number }).cells
      const nx = (area as unknown as { nx: number }).nx
      let wrong = 0
      for (let k = 0; k < cells.length; k++) {
        const x = (k % nx) * cell, y = Math.floor(k / nx) * cell
        const d2 = ptSegDistSq(x, y, a[0], a[1], b[0], b[1])
        // Cells a hair either side of the rim may go either way in floating point.
        if (Math.abs(Math.sqrt(d2) - r) < 1e-9) continue
        if ((d2 <= r * r ? 1 : 0) !== cells[k]) wrong++
      }
      expect(`${a}→${b}: ${wrong}`).toBe(`${a}→${b}: 0`)
    }
  })

  it('reads a link as clear back down a cut row, and stops it where uncut ground begins', () => {
    const area = new SweptArea(0, 0, 100, 40, 0.3)
    area.add([10, 20], [80, 20], 3)
    expect(area.clearedFraction([80, 20], [10, 20], 3)).toBe(1)
    // A link that turns off the row at x = 40 is clear up to about there and no further.
    // A link turning straight off the row leaves cut ground within a fraction of a radius.
    expect(area.clearedFraction([40, 20], [40, 35], 3) * 15).toBeLessThan(1)
  })
})

describe('a ball nose never rapids down onto the ridges its passes left', () => {
  const BALL: Tool = { ...TOOL, id: 'ball', type: 'ballnose' }
  const D = 'M 20 20 L 120 20 L 120 90 L 20 90 Z'
  // The check slims the tool by 1.5 cells, so a ridge is only seen on a fine grid.
  const ballHits = (segs: MotionSegment[]) =>
    findRapidGouges(asProgram(segs), [{ toolDiameterMM: 6, toolBallNose: true, spindleRpm: 18000, fluteCount: 2 }], STOCK, 0.15)

  it('a fine pocket started on a coarse one\'s floor enters without hitting a ridge, in every strategy', { timeout: 60000 }, () => {
    for (const strategy of ['raster', 'contour', 'hybrid'] as const) {
      const coarse = generatePocket(D, BALL, params({ strategy, stepoverPercent: 50, rampIn: true, depthMM: 3, stepDownMM: 3 }))
      const fine = generatePocket(D, BALL, params({ strategy, stepoverPercent: 15, rampIn: true, depthMM: 1, stepDownMM: 1, startZMM: -3 }))
      expect(`${strategy}: ${ballHits([...coarse, ...fine]).length}`).toBe(`${strategy}: 0`)
      // The last millimetre onto the floor is fed, wherever on it the tool comes down.
      fine.forEach((s, i) => {
        if (s.rapid && i > 0 && s.z < fine[i - 1].z) expect(s.z).toBeGreaterThanOrEqual(-3 + 1 - 1e-9)
      })
    }
  })

  it('an end mill\'s floor is flat, and its entries are left as they were', () => {
    const segs = generatePocket(D, TOOL, params({ strategy: 'contour', rampIn: true, depthMM: 1, stepDownMM: 1, startZMM: -3 }))
    expect(segs.some((s, i) => s.rapid && i > 0 && s.z === -3 && segs[i - 1].z > -3)).toBe(true)
  })
})
