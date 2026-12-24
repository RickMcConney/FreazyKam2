// A pocket cut with two tools: the clearing half leaves stock on the walls (and floor), the
// finishing half takes it off, with the corners the first tool could not reach. Both halves are
// carved together, as the machine would, and compared with the shape drawn.
import { describe, it, expect, beforeEach } from 'vitest'
import { auditGcode, regionFromPaths, auditSummary, AUDIT_POST } from '../../sim/toolpathAudit'
import { findRapidGouges } from '../../sim/rapidGouge'
import { generateGcode } from '../gcode'
import { useWorkpieceStore } from '../../store/workpieceStore'
import { generatePocket } from '../pocket'
import { generatePocketFinish, type PocketFinishParams } from './finish'
import { takeNotes } from '../notes'
import type { Pt2 } from '../pathFlattener'
import type { AnyOperation, MotionSegment } from '../../store/toolpathStore'
import type { Tool } from '../../store/toolStore'

const base = { fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }
const mill = (diameterMM: number): Tool => ({ ...base, id: `em${diameterMM}`, name: `em${diameterMM}`, type: 'endmill', diameterMM })
const BIG = mill(8), SMALL = mill(3)
const ball = (diameterMM: number): Tool => ({ ...mill(diameterMM), id: `bn${diameterMM}`, type: 'ballnose' })
const bull = (diameterMM: number, cornerRadiusMM: number): Tool => ({ ...mill(diameterMM), id: `bull${diameterMM}`, type: 'bullnose', cornerRadiusMM })
const toD = (pts: Pt2[]) => `M ${pts.map((p) => p.join(' ')).join(' L ')} Z`
const oval = (cx: number, cy: number, rx: number, ry: number, n = 96) =>
  toD(Array.from({ length: n }, (_, k) => [cx + rx * Math.cos((k / n) * 2 * Math.PI), cy + ry * Math.sin((k / n) * 2 * Math.PI)]))
const BOX = toD([[20, 20], [100, 20], [100, 80], [20, 80]])
const STAR = toD(Array.from({ length: 10 }, (_, i) => {
  const a = (i * Math.PI) / 5 + Math.PI / 2, d = i % 2 ? 22 : 50
  return [80 + d * Math.cos(a), 70 + d * Math.sin(a)] as Pt2
}))
// Two rooms joined by a passage 20 mm long and `w` wide.
const ROOMS = (w: number) => toD([[20, 20], [60, 20], [60, 50 - w / 2], [80, 50 - w / 2], [80, 20], [120, 20],
  [120, 80], [80, 80], [80, 50 + w / 2], [60, 50 + w / 2], [60, 80], [20, 80]])

const DEPTH = 6, WALL = 0.3
const finishParams = (over: Partial<PocketFinishParams> = {}): PocketFinishParams => ({
  depthMM: DEPTH, islandDs: [], wallStockMM: WALL, floorStockMM: 0.3, floor: false, strategy: 'hybrid',
  stepDownMM: 2, stepoverPercent: 30, direction: 'climb', rampIn: true, safeHeightMM: 5, ...over,
})
function both(d: string, clearTool: Tool, tool: Tool, over: Partial<PocketFinishParams> = {}) {
  const p = finishParams(over)
  let clear: MotionSegment[] = []
  try {
    clear = generatePocket(d, clearTool, {
      strategy: 'hybrid', depthMM: DEPTH - (p.floor ? p.floorStockMM : 0), stepDownMM: 3, stepoverPercent: 40, direction: 'climb',
      islandDs: p.islandDs, angle: 0, rampIn: true, safeHeightMM: 5, finishAllowanceMM: (p.finishAllowanceMM ?? 0) + p.wallStockMM,
    })
  } catch { /* nowhere the big tool fits */ }
  takeNotes()
  return { clear, finish: generatePocketFinish(d, tool, clearTool, p) }
}
const opOf = (segments: MotionSegment[], tool: Tool) => ({
  id: tool.id + segments.length, name: tool.name, type: 'pocket', toolId: tool.id, pathId: 'p', depthMM: DEPTH, stepDownMM: 2,
  direction: 'climb', rampIn: true, status: 'done', segments, color: '#fff', visible: true,
}) as unknown as AnyOperation
function carve(d: string, clearTool: Tool, tool: Tool, over: Partial<PocketFinishParams> = {}) {
  const { clear, finish } = both(d, clearTool, tool, over)
  const ops = [...(clear.length ? [opOf(clear, clearTool)] : []), opOf(finish, tool)]
  const gcode = generateGcode(ops, { [clearTool.id]: clearTool, [tool.id]: tool }, 'audit', AUDIT_POST)
  return auditGcode(gcode, [{ id: 'x', name: 'x', type: 'pocket', region: regionFromPaths(d, over.islandDs ?? []), depthMM: DEPTH, toolRadiusMM: tool.diameterMM / 2 }],
    200, 140, 12, finish.length)
}
const crossesPassage = (segs: MotionSegment[], z: number) => segs.some((s, i) => {
  const q = segs[i - 1]
  return !!q && !s.rapid && !s.travel && Math.abs(s.z - z) < 1e-6 && Math.abs(q.z - z) < 1e-6 && Math.min(s.x, q.x) < 71 && Math.max(s.x, q.x) > 69
})

beforeEach(() => {
  takeNotes()
  useWorkpieceStore.setState({
    widthMM: 200, heightMM: 140, thicknessMM: 12, origin: 'bottom-left', zOrigin: 'top',
    spindleType: 'vfd', autoFeedEnabled: false, maxFeedMmMin: 0,
  })
})

describe('a pocket cleared with one tool and finished with another', () => {
  const ISLANDS = [oval(60, 70, 12, 20), oval(120, 65, 14, 10)]
  const CASES: [string, string, string[]][] = [
    ['box', BOX, []], ['star', STAR, []], ['oval with islands', oval(90, 70, 70, 50), ISLANDS], ['rooms, wide passage', ROOMS(14), []],
    ['rooms, passage the clearing tool cannot enter', ROOMS(6), []], ['rooms, passage the finishing tool only just fits', ROOMS(3.4), []],
  ]
  for (const [name, d, islandDs] of CASES) for (const floor of [false, true]) {
    it(`leaves nothing the finishing tool can reach, and cuts nothing else: ${name}, ${floor ? 'floor too' : 'walls only'}`, { timeout: 60000 }, () => {
      const a = carve(d, BIG, SMALL, { islandDs, floor })
      expect(a.warnings, auditSummary(a)).toEqual([])
      expect(a.uncut + a.shallow, auditSummary(a)).toBeLessThanOrEqual(40)
      expect(a.gouged, auditSummary(a)).toBeLessThanOrEqual(20)
    })
  }

  it('cuts the whole pocket itself where the clearing tool does not fit at all', () => {
    const slot = toD([[20, 20], [60, 20], [60, 26], [20, 26]])
    expect(both(slot, BIG, SMALL).clear).toEqual([])
    const a = carve(slot, BIG, SMALL)
    expect(a.uncut + a.shallow, auditSummary(a)).toBeLessThanOrEqual(20)
  })

  it('works down into the corners at its own step-down, never at full depth at once', () => {
    const { finish } = both(BOX, BIG, SMALL)
    const depths = [...new Set(finish.filter((s) => !s.rapid && !s.travel && s.x < 23 && s.y < 23 && [-2, -4, -6].includes(+s.z.toFixed(3))).map((s) => +s.z.toFixed(3)))]
    expect(depths).toEqual([-2, -4, -6])
  })

  it('goes over the floor only when asked', () => {
    const middle = (segs: MotionSegment[]) => segs.some((s, i) => !!i && !s.rapid && !s.travel
      && Math.abs((s.x + segs[i - 1].x) / 2 - 60) < 25 && Math.abs((s.y + segs[i - 1].y) / 2 - 50) < 15)
    expect(middle(both(BOX, BIG, SMALL).finish)).toBe(false)
    expect(middle(both(BOX, BIG, SMALL, { floor: true }).finish)).toBe(true)
    expect(Math.min(...both(BOX, BIG, SMALL, { floor: true }).clear.map((s) => s.z))).toBeCloseTo(-5.7, 6)
  })

  // Its rounded tip leaves the foot of the wall round, which the same tool cannot square off: read
  // as stock left there, it was gone round four times a level, cutting air.
  for (const [name, tool] of [['an end mill', SMALL], ['a ball nose', ball(3)], ['a bull nose', bull(3, 0.5)]] as const) it(`with the same tool is one lap of the walls, and nothing else: ${name}`, () => {
    const { finish } = both(BOX, tool, tool)
    expect(finish.filter((s) => !s.rapid).every((s) => Math.min(s.x - 20, 100 - s.x, s.y - 20, 80 - s.y) < 1.5 + 0.01)).toBe(true)
    const len = (segs: MotionSegment[]) => segs.reduce((n, s, i) => (i && s.z === -DEPTH && segs[i - 1].z === -DEPTH ? n + Math.hypot(s.x - segs[i - 1].x, s.y - segs[i - 1].y) : n), 0)
    expect(len(finish)).toBeCloseTo(2 * (77 + 57), 0)
    expect(len(both(BOX, tool, tool, { springPass: true }).finish) / len(finish)).toBeCloseTo(2, 1)
  })

  it('squares off the foot of the wall a round tip left, when it is flatter — and only as far as it is', () => {
    // A cut beside the wall's middle, clear of the lap itself, on the floor.
    const beside = (clearTool: Tool, tool: Tool) => both(BOX, clearTool, tool).finish.some((s, i, all) => {
      const q = all[i - 1]
      return !!q && !s.rapid && !s.travel && s.z === -DEPTH && q.z === -DEPTH && Math.min(s.x, q.x) < 50 && Math.max(s.x, q.x) > 70
        && Math.abs(s.y - q.y) < 0.01 && Math.abs(s.y - (20 + tool.diameterMM / 2)) > 0.2 && s.y < 30
    })
    expect(beside(ball(8), SMALL)).toBe(true)
    expect(beside(ball(8), ball(3))).toBe(true)
    expect(beside(bull(8, 1), SMALL)).toBe(true)
    expect(beside(BIG, ball(3))).toBe(false)
    expect(beside(ball(3), ball(3))).toBe(false)
  })

  it('still takes the corners a bigger round-tipped tool could not reach, level by level', () => {
    for (const [c, t] of [[ball(8), ball(3)], [BIG, ball(3)], [bull(8, 1), bull(3, 0.5)]]) {
      const z = new Set(both(BOX, c, t).finish.filter((s) => !s.rapid && !s.travel && s.x < 23 && s.y < 23).map((s) => +s.z.toFixed(3)))
      expect([-2, -4, -6].every((d) => z.has(d)), `${c.id} then ${t.id}`).toBe(true)
    }
  })

  // 3.4 mm wide: the 3 mm tool fits, but not once it holds 0.3 mm off both walls. Left to the
  // lap, the passage would be one full-width slot the whole depth of the pocket.
  it('clears a passage it only just fits level by level, with no lap at full depth, and says so', () => {
    const { finish } = both(ROOMS(3.4), BIG, SMALL)
    expect([-2, -4, -6].map((z) => crossesPassage(finish, z))).toEqual([true, true, true])
    expect(takeNotes().map((n) => n.short)).toEqual(['1 of 1 areas too narrow for a finishing lap'])
  })

  it('never rapids into stock, its own or what the clearing tool left', { timeout: 60000 }, () => {
    for (const [name, d, islandDs] of CASES) for (const floor of [false, true]) for (const rampIn of [true, false]) {
      const { clear, finish } = both(d, BIG, SMALL, { islandDs, floor, rampIn })
      let p = { x: 0, y: 0, z: 5 }
      const program = [...clear.map((s) => ({ s, t: 0 })), ...finish.map((s) => ({ s, t: 1 }))].map(({ s, t }, i) => {
        const out = { x: s.x, y: s.y, z: s.z, prevX: p.x, prevY: p.y, prevZ: p.z, rapid: !!(s.rapid || s.travel),
          feedRateMmMin: 1000, lineIdx: i, durationS: 0, startTimeS: 0, toolStateIdx: t }
        p = s
        return out
      })
      const hits = findRapidGouges(program, [{ toolDiameterMM: 8, spindleRpm: 18000, fluteCount: 2 }, { toolDiameterMM: 3, spindleRpm: 18000, fluteCount: 2 }],
        { widthMM: 200, heightMM: 140, thicknessMM: 12, orgX: 0, orgY: 0 })
      expect(`${name} ${floor} ${rampIn}: ${hits.length}`).toBe(`${name} ${floor} ${rampIn}: 0`)
    }
  })
})
