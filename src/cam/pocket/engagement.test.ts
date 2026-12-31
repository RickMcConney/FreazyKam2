// The cuts that take more of the bit's width than the stepover: which ones a pocket marks, and
// what they are fed at.
import { describe, it, expect, beforeEach } from 'vitest'
import { generatePocket, type PocketParams } from '../pocket'
import { generateGcode } from '../gcode'
import { feedsForTool, feedUnderLoad, aimChipLoad, minChipLoad, toolChipCeilingMM } from '../feeds'
import { feedDiameterMM } from '../geom'
import { slowedCuts, programFacts } from '../programFacts'
import { machineMotionLimits, useWorkpieceStore } from '../../store/workpieceStore'
import { materialInfo } from '../../store/materialStore'
import { usePostProcessorStore, BUILTIN_PROFILES } from '../../store/postProcessorStore'
import type { Tool } from '../../store/toolStore'
import type { AnyOperation, MotionSegment } from '../../store/toolpathStore'

const mill = (over: Partial<Tool> = {}): Tool => ({
  id: 't', name: 'em', type: 'endmill', diameterMM: 6, fluteCount: 2,
  rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25, ...over,
})
const box = (x: number, y: number, w: number, h: number) => `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`
const round = (cx: number, cy: number, r: number) =>
  `M ${Array.from({ length: 120 }, (_, i) => `${cx + r * Math.cos((i * Math.PI) / 60)} ${cy + r * Math.sin((i * Math.PI) / 60)}`).join(' L ')} Z`
const params = (over: Partial<PocketParams> = {}) => ({
  strategy: 'raster', stepoverPercent: 40, direction: 'climb', rampIn: true, safeHeightMM: 5,
  depthMM: 4, stepDownMM: 2, islandDs: [], angle: 0, markWideCuts: true, ...over,
} as PocketParams)

interface Cut { a: MotionSegment; b: MotionSegment; len: number; load: number }
/** The level cuts, in order. */
const cuts = (segs: MotionSegment[]): Cut[] => segs.flatMap((b, i) => {
  const a = segs[i - 1]
  if (i === 0 || b.rapid || b.travel || Math.abs(a.z - b.z) > 1e-6) return []
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  return len > 1e-9 ? [{ a, b, len, load: b.loadScale ?? 1 }] : []
})
const length = (c: Cut[]) => c.reduce((t, x) => t + x.len, 0)
const at = (c: Cut[], z: number) => c.filter((x) => Math.abs(x.b.z - z) < 1e-6)
const slow = (c: Cut[]) => c.filter((x) => x.load < 1)

const op = (segments: MotionSegment[]) => ({
  id: 'o', name: 'Pocket', type: 'pocket', toolId: 't', pathId: 'p', islandIds: [], depthMM: 4, stepDownMM: 2,
  stepoverPercent: 40, direction: 'climb', rampIn: true, status: 'done', segments, color: '#fff', visible: true,
}) as unknown as AnyOperation
const POST = BUILTIN_PROFILES[0]
const program = (segments: MotionSegment[], tool = mill(), post = POST) => generateGcode([op(segments)], { t: tool }, 'x', post)
/** The feeds in a program, and the moves that ran at each: G0/G1/G2/G3. */
const feedsOf = (g: string) => {
  const out: { g: string; f: number }[] = []
  let word = '', f = 0
  for (const line of g.split('\n')) {
    if (!/^\s*[GXYZIJF]/.test(line)) continue
    word = /G0?([0-3])(?!\d)/.exec(line)?.[1] ?? word
    f = Number(/F([\d.]+)/.exec(line)?.[1] ?? f)
    if (/[XY]-?\d/.test(line)) out.push({ g: word, f })
  }
  return out
}

beforeEach(() => {
  useWorkpieceStore.setState({
    widthMM: 400, heightMM: 300, thicknessMM: 18, origin: 'bottom-left', zOrigin: 'top', units: 'mm', spindleType: 'vfd',
    material: 'mdf', autoFeedEnabled: true, machineRigidity: 3, maxFeedMmMin: 3000, minSpindleRpm: 8000, maxSpindleRpm: 24000,
    accelXYMmS2: 200, accelZMmS2: 50, maxRateZMmMin: 600, junctionDeviationMM: 0.01, safeHeightMM: 5,
  })
  usePostProcessorStore.setState({ profiles: BUILTIN_PROFILES })
})

describe('the cuts a pocket marks as wide', () => {
  it('is a raster\'s first line at every depth, and not the lines after it', () => {
    const all = cuts(generatePocket(box(10, 10, 100, 60), mill(), params()))
    for (const z of [-2, -4]) {
      const level = at(all, z)
      const wide = slow(level)
      expect(wide.length).toBeGreaterThan(0)
      // One line of about 94 mm, and what little a corner adds to it.
      expect(length(wide)).toBeGreaterThan(60)
      expect(length(wide)).toBeLessThan(110)
      expect(wide.every((c) => c.load === 0.4)).toBe(true)
      expect(length(level)).toBeGreaterThan(1000)
      // All on one row, and the step to the next.
      const ys = wide.flatMap((c) => [c.a.y, c.b.y])
      expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(2.41)
    }
  })

  it('is one place of a round contour, not every ring that curves toward its stock', () => {
    const all = cuts(generatePocket(round(60, 60, 25), mill(), params({ strategy: 'contour' })))
    expect(slow(all).length).toBeGreaterThan(0)
    expect(length(slow(all)) / length(all)).toBeLessThan(0.1)
  })

  it('is the whole way along a slot barely wider than the bit', () => {
    const level = at(cuts(generatePocket(box(10, 10, 80, 6.6), mill(), params({ strategy: 'contour', rampIn: false }))), -2)
    let along = 0
    for (const c of slow(level)) along += Math.abs(c.b.x - c.a.x)
    expect(along).toBeGreaterThan(70)
  })

  it('takes a raster round an island in its stride', () => {
    const all = cuts(generatePocket(box(10, 10, 120, 80), mill(), params({ islandDs: [box(50, 40, 20, 20)] })))
    expect(slow(all).length).toBeGreaterThan(0)
    expect(length(slow(all)) / length(all)).toBeLessThan(0.12)
  })

  it('does not take what a ramp thinned for cut', () => {
    const run = (rampIn: boolean) => length(slow(at(cuts(generatePocket(box(10, 10, 100, 60), mill(), params({ rampIn }))), -2)))
    expect(Math.abs(run(true) - run(false))).toBeLessThan(15)
  })

  it('leaves no feed that lasts less than a diameter', () => {
    const star = `M ${Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 22 : 45; return `${60 + r * Math.cos((i * Math.PI) / 5)} ${60 + r * Math.sin((i * Math.PI) / 5)}` }).join(' L ')} Z`
    for (const strategy of ['raster', 'contour', 'hybrid'] as const) {
      const segs = generatePocket(star, mill(), params({ strategy }))
      let run = 0
      segs.forEach((s, i) => {
        if (s.loadScale !== undefined) run += Math.hypot(s.x - segs[i - 1].x, s.y - segs[i - 1].y)
        else { if (run > 0) expect(run).toBeGreaterThan(5.99); run = 0 }
      })
    }
  })

  it('changes nothing about the path', () => {
    for (const strategy of ['raster', 'contour', 'morph', 'hybrid'] as const) {
      const p = params({ strategy, islandDs: [box(50, 30, 12, 12)] })
      const plain = generatePocket(box(10, 10, 100, 60), mill(), { ...p, markWideCuts: undefined })
      const marked = generatePocket(box(10, 10, 100, 60), mill(), p)
      // Every point it had, in order, and between them only points on the same line.
      let k = 0
      for (const s of marked) {
        const want = plain[k]
        if (s.x === want.x && s.y === want.y && s.z === want.z) {
          expect({ ...s, loadScale: undefined }).toEqual({ ...want, loadScale: undefined })
          k++
          continue
        }
        const from = plain[k - 1]
        const cross = (want.x - from.x) * (s.y - from.y) - (want.y - from.y) * (s.x - from.x)
        expect(Math.abs(cross) / Math.hypot(want.x - from.x, want.y - from.y)).toBeLessThan(1e-6)
        expect(s.z).toBe(want.z)
      }
      expect(k).toBe(plain.length)
    }
  })

  it('is none of adaptive\'s, nor of a stepover near the full width, nor of a caller that did not ask', () => {
    const marked = (over: Partial<PocketParams>) => generatePocket(box(10, 10, 60, 40), mill(), params(over)).some((s) => s.loadScale !== undefined)
    expect(marked({})).toBe(true)
    expect(marked({ strategy: 'adaptive', stepoverPercent: 20 })).toBe(false)
    expect(marked({ stepoverPercent: 80 })).toBe(false)
    expect(marked({ markWideCuts: undefined })).toBe(false)
  })
})

describe('the feed of a wide cut', () => {
  const floorOf = (tool: Tool) => {
    const { material, machineRigidity } = useWorkpieceStore.getState()
    const c = toolChipCeilingMM(tool), d = feedDiameterMM(tool)
    return Math.max(0.8 * aimChipLoad(tool.type, d, material, machineRigidity, c), minChipLoad(tool.type, d, material, c)) * feedsForTool(tool).rpm * tool.fluteCount
  }

  it('is never faster than the normal one, never under the chip the material needs, in every material', () => {
    for (const material of ['mdf', 'oak', 'pine', 'acrylic', 'delrin', 'aluminum']) for (const machineRigidity of [1, 2, 3, 4, 5]) {
      useWorkpieceStore.setState({ material, machineRigidity } as never)
      for (const diameterMM of [1, 3.175, 6]) {
        const tool = mill({ diameterMM }), feeds = feedsForTool(tool)
        const f = feedUnderLoad(tool, feeds, 0.4)
        expect(f).toBeLessThanOrEqual(feeds.xyFeedMmMin)
        expect(f).toBeGreaterThanOrEqual(Math.min(feeds.xyFeedMmMin, floorOf(tool)) - 1e-9)
      }
    }
  })

  it('is a fifth slower in MDF on a middling machine', () => {
    const feeds = feedsForTool(mill())
    expect(feedUnderLoad(mill(), feeds, 0.4) / feeds.xyFeedMmMin).toBeCloseTo(0.8, 2)
  })

  it('stays the same where the feed is already under that', () => {
    const feeds = { ...feedsForTool(mill()), xyFeedMmMin: 300 }
    expect(feedUnderLoad(mill(), feeds, 0.4)).toBe(300)
  })

  it('is the user\'s own with Auto Feeds off', () => {
    useWorkpieceStore.setState({ autoFeedEnabled: false })
    const segs = generatePocket(box(10, 10, 60, 40), mill(), params())
    expect(segs.some((s) => s.loadScale !== undefined)).toBe(true)
    expect(new Set(feedsOf(program(segs)).filter((m) => m.g === '1').map((m) => m.f)).has(800)).toBe(false)
    expect(feedUnderLoad(mill(), feedsForTool(mill()), 0.4)).toBe(1000)
  })

  it('is written on lines and on arcs, which stay arcs', () => {
    const feeds = feedsForTool(mill()), low = Math.round(feedUnderLoad(mill(), feeds, 0.4))
    expect(low).toBeLessThan(feeds.xyFeedMmMin)
    const ring: MotionSegment[] = Array.from({ length: 73 }, (_, i) => ({
      x: 60 + 20 * Math.cos((i * Math.PI) / 36), y: 60 + 20 * Math.sin((i * Math.PI) / 36), z: -2, rapid: false, loadScale: 0.4,
    }))
    const segs: MotionSegment[] = [{ x: 80, y: 60, z: 5, rapid: true }, { x: 80, y: 60, z: -2, rapid: false }, ...ring.slice(1), { x: 100, y: 60, z: -2, rapid: false }]
    const moves = feedsOf(program(segs))
    const arcs = moves.filter((m) => m.g === '2' || m.g === '3')
    expect(arcs.length).toBeGreaterThan(0)
    expect(arcs.length).toBeLessThan(10)
    expect(arcs.every((m) => m.f === low)).toBe(true)
    expect(moves[moves.length - 2].f === feeds.xyFeedMmMin || moves.some((m) => m.g === '1' && m.f === Math.round(feeds.xyFeedMmMin))).toBe(true)
    const flat = feedsOf(program(segs, mill(), { ...POST, outputArcs: false }))
    expect(flat.some((m) => m.g === '2' || m.g === '3')).toBe(false)
    expect(flat.filter((m) => m.g === '1' && m.f === low).length).toBeGreaterThan(20)
  })

  it('follows the material without generating again', () => {
    const segs = generatePocket(box(10, 10, 60, 40), mill(), params())
    const low = () => { const f = feedsForTool(mill()); return [Math.round(feedUnderLoad(mill(), f, 0.4)), Math.round(f.xyFeedMmMin)] }
    for (const machineRigidity of [2, 3]) {
      useWorkpieceStore.setState({ machineRigidity })
      const seen = new Set(feedsOf(program(segs)).filter((m) => m.g === '1').map((m) => m.f))
      for (const f of low()) expect(seen.has(f)).toBe(true)
    }
  })

  it('does not make the export check say the machine slows too much', () => {
    for (const strategy of ['raster', 'contour', 'hybrid'] as const) for (const d of [box(10, 10, 100, 60), box(10, 10, 80, 7), box(10, 10, 120, 80)]) {
      const facts = (segs: MotionSegment[]) => programFacts({
        gcode: program(segs), opStarts: [{ opId: 'o', line: 0 }] as never, limits: machineMotionLimits(),
        chip: { zOffMM: 0, material: materialInfo('mdf'), rigidity: 3 },
      })
      const p = params({ strategy })
      const before = slowedCuts([facts(generatePocket(d, mill(), { ...p, markWideCuts: undefined }))])[0]?.fraction ?? 0
      const after = slowedCuts([facts(generatePocket(d, mill(), p))])[0]?.fraction ?? 0
      expect(after).toBeLessThanOrEqual(before + 0.02)
    }
  })
})
