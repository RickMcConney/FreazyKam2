// A Surface confined to a drawn shape, driven against the real stores and generators as
// opJob.drill.test.ts is: the worker call goes straight to the worker's own handler table.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useToolpathStore, pathIdsOf, refsPathId, type AnyOperation, type MotionSegment } from '../store/toolpathStore'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useToolStore, type Tool } from '../store/toolStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { generateSurface } from './surfacing'
import { flattenPath } from './pathFlattener'
import { pointInPolygon, ptSegDistSq } from './geom'
import { resolveStartZ } from './startHeight'
import { opsAffectedByStockChange } from './stockDependents'
import { opsWithSpindleHand } from './spindleHand'

vi.mock('../workers/workerClient', async () => {
  const { handlers } = await import('../workers/handlers')
  return {
    runInWorkerFor: vi.fn(async (_key: unknown, name: keyof typeof handlers, ...args: unknown[]) =>
      (handlers[name] as (...a: unknown[]) => unknown)(...args)),
    isWorkCancelled: () => false,
  }
})
vi.mock('./regenerate', () => ({
  regenerateOperation: vi.fn(async () => {}), regenerateAffectedMany: vi.fn(), regenerateAffected: vi.fn(),
  regenerateAll: vi.fn(), regenerateMany: vi.fn(),
}))

const { generateOperation } = await import('./opJob')

const tool: Tool = { id: 'em', name: 'Endmill 6', type: 'endmill', diameterMM: 6, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }
const SAFE = 5
const shape = (id: string, d: string): ImportedPath => ({ id, name: id, visible: true, color: '#fff', d })
const rect = (x: number, y: number, w: number, h: number) => `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`
const SHAPES: Record<string, string> = {
  rectangle: rect(40, 30, 80, 50),
  'rectangle with a hole': `${rect(40, 30, 80, 50)} ${rect(65, 45, 20, 15)}`,
  L: 'M 40 30 H 120 V 55 H 70 V 100 H 40 Z',
  circle: 'M 110 60 A 30 30 0 1 1 50 60 A 30 30 0 1 1 110 60 Z',
}
const surface = (over: object = {}) => ({
  id: 'OP', name: 'Surface', type: 'surface', toolId: 'em', status: 'needs-update', segments: [], color: '#fff', visible: true,
  depthMM: 2, stepDownMM: 1, stepDownManual: true, stepoverPercent: 40, passAngleDeg: 30, ...over,
}) as AnyOperation
const inShape = (over: object = {}) => surface({ boundary: 'path', boundaryPathId: 'area', ...over })

async function cut(op: AnyOperation): Promise<MotionSegment[]> {
  useToolpathStore.setState({ operations: [op] })
  await generateOperation('OP')
  return useToolpathStore.getState().operations[0].segments
}

beforeEach(() => {
  useToolStore.setState({ tools: [tool] })
  useWorkpieceStore.setState({ widthMM: 200, heightMM: 150, thicknessMM: 18, safeHeightMM: SAFE, rotary: null })
  usePathsStore.setState({ paths: [shape('area', SHAPES.rectangle)] })
})

describe('Surface over the whole stock', () => {
  it('is cut as it always was, with the field absent or set to the stock', async () => {
    const was = generateSurface(tool, { widthMM: 200, heightMM: 150, depthMM: 2, stepDownMM: 1, stepoverPercent: 40, passAngleDeg: 30, safeHeightMM: SAFE })
    expect(await cut(surface())).toEqual(was)
    // A shape left behind by an earlier setting counts for nothing.
    expect(await cut(surface({ boundary: 'stock', boundaryPathId: 'area' }))).toEqual(was)
  })
})

describe('Surface in a shape', () => {
  for (const [name, d] of Object.entries(SHAPES)) for (const direction of ['mixed', 'climb', 'conventional'] as const) {
    it(`keeps the cutter inside and clears the floor: ${name}, ${direction}`, async () => {
      usePathsStore.setState({ paths: [shape('area', d)] })
      const segs = await cut(inShape({ direction }))
      const rings = flattenPath(d, 0.01)
      const inside = (x: number, y: number) => rings.filter((r) => pointInPolygon(x, y, r)).length % 2 === 1
      const wall = (x: number, y: number) => Math.sqrt(Math.min(...rings.flatMap((r) => r.map((p, i) => {
        const q = r[(i + 1) % r.length]
        return ptSegDistSq(x, y, p[0], p[1], q[0], q[1])
      }))))
      const r = tool.diameterMM / 2
      const floor: [number, number, number, number][] = []
      for (let i = 1; i < segs.length; i++) {
        const a = segs[i - 1], b = segs[i]
        if (Math.min(a.z, b.z) >= 0) continue
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)))
        for (let k = 0; k <= n; k++) {
          const x = a.x + (b.x - a.x) * k / n, y = a.y + (b.y - a.y) * k / n
          expect(inside(x, y)).toBe(true)
          expect(wall(x, y)).toBeGreaterThan(r - 0.1)
        }
        if (!b.rapid && Math.abs(a.z + 2) < 1e-6 && Math.abs(b.z + 2) < 1e-6) floor.push([a.x, a.y, b.x, b.y])
      }
      expect(Math.min(...segs.map((s) => s.z))).toBeCloseTo(-2)
      // Everywhere the cutter fits is cleared: all but the inside corners.
      for (let x = 35; x <= 125; x += 2.5) for (let y = 25; y <= 105; y += 2.5) {
        if (!inside(x, y) || wall(x, y) < r + 0.1) continue
        expect(floor.some(([ax, ay, bx, by]) => ptSegDistSq(x, y, ax, ay, bx, by) <= r * r + 1e-6), `${x},${y} left standing`).toBe(true)
      }
    })
  }

  it('comes down onto the stock at feed: a slab is surfaced because its top is not flat', async () => {
    const segs = await cut(inShape())
    for (let i = 1; i < segs.length; i++) {
      if (segs[i].rapid && segs[i].z < SAFE - 1e-9) expect(segs[i].z, 'a rapid below safe height, over stock not cut yet').toBeLessThan(0)
    }
  })

  it('goes in on a slope, never straight down into the stock', async () => {
    const segs = await cut(inShape())
    for (let i = 1; i < segs.length; i++) {
      const a = segs[i - 1], b = segs[i]
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6 && b.z < a.z) expect(b.z).toBeGreaterThanOrEqual(-1 - 1e-6)
      if (Math.hypot(b.x - a.x, b.y - a.y) < 1e-6 && b.z < a.z && a.z >= 0) expect(b.z).toBeGreaterThanOrEqual(-1e-6)
    }
  })

  it('says what is wrong with a shape it cannot use', async () => {
    usePathsStore.setState({ paths: [shape('area', 'M 40 30 H 120 V 80 H 40')] })
    await expect(cut(inShape())).rejects.toThrow(/Boundary is open/)
    usePathsStore.setState({ paths: [] })
    await expect(cut(inShape())).rejects.toThrow('Boundary path not found')
  })

  // THE SAFETY POINT: a later cut beside the shape must not think its stock is already gone.
  it('leaves a floor only inside the shape', () => {
    const paths = [shape('area', SHAPES.rectangle)]
    const stock = { widthMM: 200, heightMM: 150 }
    const start = (op: AnyOperation, d: string, p = paths) =>
      resolveStartZ({ startFrom: { mode: 'auto' }, footprintD: d, cutMarginMM: 0 }, [op], p, stock, [tool]).zMM
    const done = inShape({ status: 'done' })
    expect(start(done, rect(60, 45, 20, 15))).toBe(-2)
    expect(start(done, rect(140, 45, 20, 15))).toBe(0)
    expect(start(done, rect(110, 45, 20, 15))).toBe(0)
    // The same operation id over the whole stock, and after the shape itself moved.
    expect(start(surface({ status: 'done' }), rect(140, 45, 20, 15))).toBe(-2)
    expect(start(done, rect(140, 45, 20, 15), [shape('area', rect(130, 30, 60, 50))])).toBe(-2)
    expect(start(done, rect(60, 45, 20, 15), [])).toBe(0)
  })

  it('depends on its shape and not on the stock', () => {
    const op = inShape()
    expect(pathIdsOf(op)).toEqual(['area'])
    expect(refsPathId(op, 'area')).toBe(true)
    expect(pathIdsOf(surface({ boundary: 'stock', boundaryPathId: 'area' }))).toEqual([])
    const stock = { widthMM: 200, heightMM: 150, thicknessMM: 18, origin: 'bottom-left' }
    expect(opsAffectedByStockChange([op], stock, { ...stock, widthMM: 300, origin: 'center' })).toEqual([])
  })

  it('turns with the spindle even when its rows zigzag: the pass along the shape has a hand', () => {
    expect(opsWithSpindleHand([inShape()])).toHaveLength(1)
    expect(opsWithSpindleHand([surface()])).toHaveLength(0)
  })
})
