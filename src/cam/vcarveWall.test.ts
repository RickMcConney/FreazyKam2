import { describe, it, expect } from 'vitest'
import { generateFlatVCarve } from './inlay'
import { flattenPath, ptSegDist } from './pathFlattener'
import type { MotionSegment } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'

// THE WALL OF A FLAT-BOTTOMED V-CARVE IS ONE PASS (cam/vcarveWall). Every lift and re-entry on the
// finished edge is a chance of a mark, and the sharp points are where it shows: the old order
// lapped the whole wall first and came back for the points at the end. Judged here from the
// G-code's point of view — which moves touch the drawn outline, measured by these tests and not
// by the code under test — so a change in how the wall is found cannot pass by redefining it.

const EM: Tool = { id: 'em', name: '2 mm EM', type: 'endmill', diameterMM: 2, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }
const VB: Tool = { id: 'vb', name: '60 V-bit', type: 'vbit', diameterMM: 12.7, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 20, vbitAngleDeg: 60 }
const TAN = Math.tan(Math.PI / 6)
const SAFE = 5
// A bar 6 mm wide with a sharp point at each end — the border's arrowheads, simplified.
const TIPS: [number, number][] = [[70, 3], [-10, 3]]
const BAR = 'M 0 0 L 60 0 L 70 3 L 60 6 L 0 6 L -10 3 Z'
const ring = flattenPath(BAR, 0.01)[0]
const P = { angleDeg: 60, maxDepthMM: 2, islandDs: [], stepDownMM: 2, stepoverPercent: 40, safeHeightMM: SAFE }

const distToOutline = (x: number, y: number) =>
  ring.reduce((m, a, i) => { const b = ring[(i + 1) % ring.length]; return Math.min(m, ptSegDist(x, y, a[0], a[1], b[0], b[1])) }, Infinity)
/** A move forms the wall where the cone, at its depth, reaches the outline at both ends. */
const formsWallOf = (dist: (x: number, y: number) => number) => (a: MotionSegment, b: MotionSegment) =>
  !b.rapid && !a.rapid && [a, b].every((p) => p.z < 0 && Math.abs(dist(p.x, p.y) + p.z * TAN) < 0.03)
const formsWall = formsWallOf(distToOutline)
/** The run (counted from 0) each move is in: a new one starts at every plunge. */
const runOf = (segs: MotionSegment[]) => { let r = -1; return segs.map((s, i) => (i > 0 && !s.rapid && segs[i - 1].rapid ? ++r : r)) }

describe('the wall of a flat-bottomed V-carve', () => {
  it('is cut in one pass, down once and up once, after every run that only clears', async () => {
    const segs = await generateFlatVCarve(BAR, EM, VB, P, 'vbit')
    const runs = runOf(segs)
    const wallRuns = new Set(segs.flatMap((s, i) => (i > 0 && formsWall(segs[i - 1], s) ? [runs[i]] : [])))
    expect(segs.filter((s, i) => i > 0 && formsWall(segs[i - 1], s)).length).toBeGreaterThan(20)
    expect(wallRuns.size).toBe(1)
    // It is the last run: every run before it only clears.
    expect([...wallRuns][0]).toBe(Math.max(...runs))
  })

  it('runs up into each sharp point as it passes it, not after going all the way round', async () => {
    const segs = await generateFlatVCarve(BAR, EM, VB, P, 'vbit')
    for (const [tx, ty] of TIPS) {
      const k = segs.findIndex((s) => !s.rapid && Math.hypot(s.x - tx, s.y - ty) < 0.05 && s.z > -0.05)
      expect(k).toBeGreaterThan(0)
      // From the moment the wall pass first comes within 12 mm of the point, how far the tool
      // goes before it reaches the tip: the way up the spur, not a lap of the bar (~150 mm).
      const wallFrom = segs.findIndex((s, i) => i > 0 && formsWall(segs[i - 1], s) && Math.hypot(s.x - tx, s.y - ty) < 12)
      let travelled = 0
      for (let i = wallFrom + 1; i <= k; i++) travelled += Math.hypot(segs[i].x - segs[i - 1].x, segs[i].y - segs[i - 1].y)
      expect(wallFrom).toBeGreaterThan(0)
      expect(travelled).toBeLessThan(30)
    }
  })

  it('with Step Down, adds no lift of its own: each pass stays down along what an earlier pass finished', async () => {
    // Two squares joined by a channel 1 mm wide, under 0.9 mm deep: once the passes go below it,
    // the channel is finished, and the wall's way from one square to the other runs along it.
    const DUMBBELL = 'M 0 0 L 10 0 L 10 4.5 L 20 4.5 L 20 0 L 30 0 L 30 10 L 20 10 L 20 5.5 L 10 5.5 L 10 10 L 0 10 Z'
    const plunges = (segs: MotionSegment[]) => segs.filter((s, i) => i > 0 && !s.rapid && segs[i - 1].rapid).length
    const once = await generateFlatVCarve(DUMBBELL, EM, VB, { ...P, safeHeightMM: 1 }, 'vbit')
    const stepped = await generateFlatVCarve(DUMBBELL, EM, VB, { ...P, safeHeightMM: 1, passes: { stepDownMM: 0.5 } }, 'vbit')
    // Four levels of 0.5 mm: the one-pass carve is one run, entered once a level.
    expect(plunges(once)).toBe(1)
    expect(plunges(stepped)).toBe(4)
  })

  it('is one pass round a curved wall too: measured against the outline the carve was cut from', async () => {
    // A heart of arcs and lines (a user's). The lap round its lobes follows the outline as the
    // generators flatten it (0.05 mm); measured against the true curve, every other point stood
    // 0.03–0.05 mm off the wall and the lap fell to the clearing in pieces — its wall in 4 runs.
    const HEART = 'M265,393.7006 A55.6497,55.6497,0,0,0,343.7006,393.7006 A55.6497,55.6497,0,0,0,343.7006,315 L265,236.2994 L186.2994,315 A55.6497,55.6497,0,0,0,186.2994,393.7006 A55.6497,55.6497,0,0,0,265,393.7006 Z'
    const segs = await generateFlatVCarve(HEART, EM, VB, P, 'vbit')
    const cr = flattenPath(HEART, 0.05)[0]
    const dist = (x: number, y: number) => cr.reduce((m, a, i) => { const b = cr[(i + 1) % cr.length]; return Math.min(m, ptSegDist(x, y, a[0], a[1], b[0], b[1])) }, Infinity)
    const runs = runOf(segs), onWall = formsWallOf(dist)
    const wallRuns = new Set(segs.flatMap((s, i) => (i > 0 && onWall(segs[i - 1], s) ? [runs[i]] : [])))
    expect(segs.filter((s, i) => i > 0 && onWall(segs[i - 1], s)).length).toBeGreaterThan(20)
    expect(wallRuns.size).toBe(1)
    expect([...wallRuns][0]).toBe(Math.max(...runs))
  })

  it('stays one pass where a sharp corner is rounded off a little and the floor lap cuts inside it', async () => {
    // The same bar with its four square corners rounded at 0.4 mm — under the V-bit's half-width,
    // so the lap rounds them off inside and the spur into each starts a little away from it.
    const R = 0.4
    const arc = (cx: number, cy: number, a0: number) => Array.from({ length: 7 }, (_, i) => {
      const a = ((a0 + i * 15) * Math.PI) / 180
      return `${(cx + R * Math.cos(a)).toFixed(4)} ${(cy + R * Math.sin(a)).toFixed(4)}`
    })
    const box = 'M ' + [...arc(40 - R, R, -90), ...arc(40 - R, 12 - R, 0), ...arc(R, 12 - R, 90), ...arc(R, R, 180)].join(' L ') + ' Z'
    const segs = await generateFlatVCarve(box, EM, VB, P, 'vbit')
    const br = flattenPath(box, 0.01)[0]
    const dist = (x: number, y: number) => br.reduce((m, a, i) => { const b = br[(i + 1) % br.length]; return Math.min(m, ptSegDist(x, y, a[0], a[1], b[0], b[1])) }, Infinity)
    const runs = runOf(segs), onWall = formsWallOf(dist)
    const wallRuns = new Set(segs.flatMap((s, i) => (i > 0 && onWall(segs[i - 1], s) ? [runs[i]] : [])))
    expect(segs.filter((s, i) => i > 0 && onWall(segs[i - 1], s)).length).toBeGreaterThan(20)
    expect(wallRuns.size).toBe(1)
  })
})
