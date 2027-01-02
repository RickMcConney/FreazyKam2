// The finishing pass blends on and off the wall from the kerf the depth passes cut (cam/finishLap).
import { describe, it, expect } from 'vitest'
import { generateProfile, type ProfileParams } from './profile'
import { generateSharedLineProfile } from './sharedLineProfile'
import { LAP_OVERLAP_MM } from './finishLap'
import { ptSegDistSq, pointInPolygon } from './geom'
import { flattenPath } from './pathFlattener'
import type { Tool } from '../store/toolStore'
import type { Tab } from '../store/tabStore'
import type { MotionSegment } from '../store/toolpathStore'

const EM6: Tool = { id: 'em6', name: '6mm End Mill', type: 'endmill', diameterMM: 6, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }
const DEPTH = 6, F = 0.3
const params = (over: Partial<ProfileParams> = {}): ProfileParams => ({ side: 'outside', depthMM: DEPTH, stepDownMM: 2, direction: 'climb', safeHeightMM: 5, finishPassMM: F, stockBottomZMM: -DEPTH, ...over })
const circle = (r: number) => `M ${r} 0 A ${r} ${r} 0 1 1 ${-r} 0 A ${r} ${r} 0 1 1 ${r} 0 Z`
const SHAPES: Record<string, string> = {
  square: 'M 10 10 L 50 10 L 50 50 L 10 50 Z',
  circle: circle(25),
  L: 'M 0 0 L 60 0 L 60 25 L 25 25 L 25 60 L 0 60 Z',
  curved: 'M 0 0 C 30 -25 60 25 90 0 L 90 45 C 60 70 30 20 0 45 Z',
}

type Pt = [number, number]
/** The moves as short straight pieces at one Z each, arcs walked round. */
function walk(segs: MotionSegment[]) {
  const out: { a: Pt; b: Pt; z0: number; z1: number; rapid: boolean }[] = []
  for (let i = 1; i < segs.length; i++) {
    const p = segs[i - 1], s = segs[i]
    if (!s.arc) { out.push({ a: [p.x, p.y], b: [s.x, s.y], z0: p.z, z1: s.z, rapid: s.rapid }); continue }
    const { cx, cy, cw } = s.arc, r = Math.hypot(p.x - cx, p.y - cy)
    const a0 = Math.atan2(p.y - cy, p.x - cx)
    let sweep = Math.atan2(s.y - cy, s.x - cx) - a0
    if (cw) { if (sweep >= -1e-9) sweep -= 2 * Math.PI } else if (sweep <= 1e-9) sweep += 2 * Math.PI
    const n = Math.max(2, Math.ceil(Math.abs(sweep) * r / 0.2))
    let a: Pt = [p.x, p.y]
    for (let k = 1; k <= n; k++) {
      const t = a0 + sweep * k / n, b: Pt = [cx + r * Math.cos(t), cy + r * Math.sin(t)]
      out.push({ a, b, z0: p.z + (s.z - p.z) * (k - 1) / n, z1: p.z + (s.z - p.z) * k / n, rapid: false }); a = b
    }
  }
  return out
}
/** How far (x, y) stands off the drawn line. */
const offOf = (d: string) => {
  const rings = flattenPath(d, 0.002) as Pt[][]
  return (x: number, y: number) => Math.sqrt(Math.min(...rings.flatMap((r) => r.slice(1).map((q, i) => ptSegDistSq(x, y, r[i][0], r[i][1], q[0], q[1])))))
}
/** The last run from a rapid to a rapid: the finishing lap. */
function lastRun(segs: MotionSegment[]) {
  let end = segs.length - 1
  while (!segs[end].rapid) end--
  let start = end - 1
  while (!segs[start].rapid) start--
  return segs.slice(start, end + 1)
}

describe('the finishing lap', () => {
  for (const [name, d] of Object.entries(SHAPES)) for (const side of ['outside', 'inside'] as const) for (const direction of ['climb', 'conventional'] as const) {
    it(`goes down and up beside the wall, and stays between it and the depth passes: ${name}, ${side}, ${direction}`, () => {
      const segs = generateProfile(d, EM6, params({ side, direction }))
      const lap = lastRun(segs), off = offOf(d)
      const first = lap[1], last = lap[lap.length - 2]
      expect(first.z).toBe(-DEPTH)
      expect(off(first.x, first.y)).toBeCloseTo(3 + F, 1)
      expect(off(last.x, last.y)).toBeCloseTo(3 + F, 1)
      for (const m of walk(lap.slice(1, -1))) {
        const x = (m.a[0] + m.b[0]) / 2, y = (m.a[1] + m.b[1]) / 2
        // Flattening and arc fitting are the tenth the writer allows itself everywhere.
        expect(off(x, y)).toBeGreaterThan(3 - 0.1)
        expect(off(x, y)).toBeLessThan(3 + F + 0.1)
      }
      // The blends themselves: not a hundredth nearer than the wall.
      for (const s of lap.filter((q) => q.exact)) expect(off(s.x, s.y)).toBeGreaterThan(3 - 0.02)
    })

    it(`cuts all of the wall the lap used to: ${name}, ${side}, ${direction}`, () => {
      const segs = generateProfile(d, EM6, params({ side, direction }))
      const on = walk(lastRun(segs)).filter((m) => !m.rapid && m.z0 === -DEPTH && m.z1 === -DEPTH)
      // The wall is where a cut with no finishing stock runs.
      const wall = walk(generateProfile(d, EM6, params({ side, direction, stepDownMM: DEPTH, finishPassMM: 0 }))).filter((m) => !m.rapid && m.z0 === -DEPTH && m.z1 === -DEPTH)
      for (const m of wall) expect(on.some((q) => ptSegDistSq(m.b[0], m.b[1], q.a[0], q.a[1], q.b[0], q.b[1]) < 0.06 ** 2)).toBe(true)
    })
  }

  it('turns the same way round as the depth passes, and runs a little past its own start', () => {
    const segs = generateProfile(SHAPES.square, EM6, params())
    const lap = lastRun(segs)
    // Between the blend on and the blend off, which are the exact moves.
    const first = lap.findIndex((s, i) => s.exact && !lap[i + 1].exact)
    const last = lap.findIndex((s, i) => i > first && !s.exact && lap[i + 1].exact)
    let length = 0
    for (const m of walk(lap.slice(first, last + 1))) length += Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1])
    expect(length).toBeCloseTo(160 + 2 * Math.PI * 3 + LAP_OVERLAP_MM, 0)
    const area = (s: MotionSegment[]) => Math.sign(walk(s).filter((m) => !m.rapid).reduce((a, m) => a + m.a[0] * m.b[1] - m.b[0] * m.a[1], 0))
    expect(area(lap)).toBe(area(segs.slice(0, segs.length - lap.length)))
  })

  it('keeps a tab, blending on and off clear of it, square or ramped', () => {
    for (const tabRampDeg of [0, 30]) for (const t of [0, 0.02, 0.3, 0.5, 0.6, 0.98]) {
      const tab = { id: 't', pathId: 'p', t, lengthMM: 8, heightMM: 3 } as Tab
      const segs = generateProfile(SHAPES.square, EM6, params({ tabRampDeg }), [tab])
      const at = t * 160, p: Pt = at < 40 ? [10 + at, 10] : at < 80 ? [50, at - 30] : at < 120 ? [130 - at, 50] : [10, 170 - at]
      for (const m of walk(segs)) {
        if (Math.min(m.z0, m.z1) > -DEPTH + 3 - 1e-6) continue
        // Below the tab's top the cutter stays its own radius clear of the tab's 8 mm, on that side
        // of the square. (A tab at a corner runs on round it, where this does not measure.)
        if (t !== 0.3 && t !== 0.6) continue
        const [u, v] = p[1] === 10 || p[1] === 50 ? [0, 1] : [1, 0]
        if (Math.max(Math.abs(m.a[v] - p[v]), Math.abs(m.b[v] - p[v])) > 5) continue
        const a = m.a[u] - p[u], b = m.b[u] - p[u]
        expect(a * b > 0 ? Math.min(Math.abs(a), Math.abs(b)) : 0, `tab at ${t}, ramp ${tabRampDeg}`).toBeGreaterThan(4 + 3 - 0.01)
      }
      const lap = lastRun(segs)
      expect(lap[1].z).toBe(-DEPTH)
      expect(offOf(SHAPES.square)(lap[1].x, lap[1].y)).toBeCloseTo(3 + F, 6)
    }
  })

  it('goes down and comes up only where a depth pass has been at full depth, wherever the tabs are', () => {
    const check = (segs: MotionSegment[], why: string) => {
      for (let i = 1; i < segs.length - 1; i++) {
        if (!segs[i + 1].exact || segs[i].exact || segs[i].z !== -DEPTH || segs[i - 1].z <= -DEPTH) continue
        const lapEnd = segs.findIndex((s, k) => k > i && s.rapid)
        const before = walk(segs.slice(0, i - 1)).filter((q) => !q.rapid && q.z0 === -DEPTH && q.z1 === -DEPTH)
        for (const p of [segs[i], segs[lapEnd - 1]]) {
          const d = Math.sqrt(Math.min(...before.map((q) => ptSegDistSq(p.x, p.y, q.a[0], q.a[1], q.b[0], q.b[1]))))
          expect(d, why).toBeLessThan(0.06)
        }
        laps++
      }
    }
    let laps = 0
    for (const d of Object.values(SHAPES)) for (const side of ['outside', 'inside'] as const) for (const tabRampDeg of [0, 30]) {
      for (let k = 0; k < 24; k++) {
        const tabs = [k / 24, (k / 24 + 0.37) % 1].map((t, i) => ({ id: `t${i}`, pathId: 'p', t, lengthMM: 8, heightMM: 3 }) as Tab)
        check(generateProfile(d, EM6, params({ side, tabRampDeg }), tabs), `${d} ${side} ${tabRampDeg} ${k}`)
      }
    }
    // Two parts on one shared line, the tab of the one holding up the lap of the other too.
    const sq = (x: number) => `M ${x} 0 L ${x + 40} 0 L ${x + 40} 40 L ${x} 40 Z`
    for (let k = 0; k < 24; k++) {
      const tab = { id: 't', pathId: 'a', t: k / 24, lengthMM: 8, heightMM: 3 } as Tab
      check(generateSharedLineProfile([{ d: sq(0), tabs: [tab] }, { d: sq(46 + 2 * F) }], EM6, params(), { rapidMmMin: 5000, accelMmS2: 500, junctionDeviationMM: 0.02 }).segments, `shared ${k}`)
    }
    expect(laps).toBeGreaterThan(200)
  })

  it('goes round twice on a spring pass, with one way on and one way off', () => {
    const one = lastRun(generateProfile(SHAPES.square, EM6, params()))
    const two = lastRun(generateProfile(SHAPES.square, EM6, params({ springPass: true })))
    const len = (s: MotionSegment[]) => walk(s).filter((m) => !m.rapid).reduce((n, m) => n + Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]), 0)
    expect(len(two) - len(one)).toBeCloseTo(160 + 2 * Math.PI * 3, 0)
    expect(two.filter((s) => s.exact)).toHaveLength(one.filter((s) => s.exact).length)
  })

  it('is cut as it always was where there is no room: a hole little bigger than the cutter', () => {
    const d = circle(4)
    const lap = lastRun(generateProfile(d, EM6, params({ side: 'inside' })))
    expect(lap.some((s) => s.exact)).toBe(false)
    expect(offOf(d)(lap[1].x, lap[1].y)).toBeCloseTo(3, 1)
  })

  it('is cut as it always was with tabs all the way round', () => {
    const tabs = Array.from({ length: 16 }, (_, k) => ({ id: `t${k}`, pathId: 'p', t: k / 16, lengthMM: 6, heightMM: 3 }) as Tab)
    expect(lastRun(generateProfile(SHAPES.square, EM6, params(), tabs)).some((s) => s.exact)).toBe(false)
  })

  it('keeps a circle in true arcs', () => {
    const lap = lastRun(generateProfile(SHAPES.circle, EM6, params()))
    expect(lap.filter((s) => s.arc)).toHaveLength(2)
  })

  it('starts close to where the tool comes from', () => {
    const lap = lastRun(generateProfile(SHAPES.square, EM6, params({ startNear: { x: 57, y: 30 } })))
    expect(Math.hypot(lap[0].x - 57, lap[0].y - 30)).toBeLessThan(12)
  })

  it('needs no ramp: the kerf it goes down in is empty', () => {
    const lap = lastRun(generateProfile(SHAPES.square, EM6, params({ rampIn: true })))
    expect(new Set(lap.slice(1, -1).map((s) => s.z))).toEqual(new Set([-DEPTH]))
  })

  it('changes nothing without a finishing pass', () => {
    expect(generateProfile(SHAPES.square, EM6, params({ finishPassMM: 0 })).some((s) => s.exact)).toBe(false)
  })

  it('does the same for the laps of Optimize Path, each between its own wall and the shared kerf', () => {
    const sq = (x: number) => `M ${x} 0 L ${x + 40} 0 L ${x + 40} 40 L ${x} 40 Z`
    const parts = [0, 40 + 6 + 2 * F].map((x, i) => ({ id: `p${i}`, name: `p${i}`, d: sq(x) }))
    const { segments, sharedLengthMM } = generateSharedLineProfile(parts, EM6, params(), { rapidMmMin: 5000, accelMmS2: 500, junctionDeviationMM: 0.02 })
    expect(sharedLengthMM).toBeGreaterThan(30)
    const lap = lastRun(segments)
    expect(lap.some((s) => s.exact)).toBe(true)
    for (const m of walk(segments)) {
      if (m.rapid || Math.min(m.z0, m.z1) > -1e-6) continue
      for (const p of parts) {
        expect(pointInPolygon(m.b[0], m.b[1], flattenPath(p.d, 0.01)[0])).toBe(false)
        expect(offOf(p.d)(m.b[0], m.b[1])).toBeGreaterThan(3 - 1e-6)
      }
    }
  })
})
