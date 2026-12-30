// An M4 post turns the spindle the other way, and with it every climb (cam/spindleHand.ts).
// Driven against the real stores and the real generators, as opJob.drill.test.ts is: the
// worker call goes straight to the handler table the worker dispatches on.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useToolpathStore, type AnyOperation } from '../store/toolpathStore'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useToolStore, type Tool, type CuttingDirection } from '../store/toolStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { DEFAULT_ROTARY } from './rotary'
import { usePostProcessorStore, BUILTIN_PROFILES } from '../store/postProcessorStore'
import type { MotionSegment } from '../store/toolpathStore'

vi.mock('../workers/workerClient', async () => {
  const { handlers } = await import('../workers/handlers')
  return {
    runInWorkerFor: vi.fn(async (_key: unknown, name: keyof typeof handlers, ...args: unknown[]) =>
      (handlers[name] as (...a: unknown[]) => unknown)(...args)),
    isWorkCancelled: () => false,
  }
})
// A block 12 x 8 across and 16 long, for the bar.
vi.mock('../importers/stlImporter', async (real) => ({ ...await real<object>(), decodeStlMesh: () => {
  const c = (i: number) => [i & 1 ? 12 : 0, i & 2 ? 8 : 0, i & 4 ? 16 : 0]
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
  return { indices: null, positions: new Float32Array(quads.flatMap(([a, b, d, e]) => [a, b, d, a, d, e].flatMap(c))) }
} }))
vi.mock('./regenerate', () => ({
  regenerateOperation: vi.fn(async () => {}), regenerateAffectedMany: vi.fn(), regenerateAffected: vi.fn(),
  regenerateAll: vi.fn(), regenerateMany: vi.fn(),
}))

const { generateOperation } = await import('./opJob')

const tool: Tool = { id: 'em', name: 'Endmill 3', type: 'endmill', diameterMM: 3, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }
const square: ImportedPath = { id: 'sq', name: 'sq', visible: true, color: '#fff', d: 'M 10 10 L 50 10 L 50 40 L 10 40 Z' }
const base = { id: 'OP', name: 'op', toolId: 'em', pathId: 'sq', status: 'needs-update', segments: [], color: '#fff', visible: true, depthMM: 3, stepDownMM: 3, rampIn: false }

const OPS: Record<string, (direction: CuttingDirection) => AnyOperation> = {
  profile: (direction) => ({ ...base, type: 'profile', side: 'outside', direction }) as AnyOperation,
  'profile with Optimize Path': (direction) => ({ ...base, type: 'profile', side: 'outside', sharedLines: true, pathIds: [], direction }) as AnyOperation,
  pocket: (direction) => ({ ...base, type: 'pocket', islandIds: [], stepoverPercent: 40, passAngleDeg: 0, strategy: 'contour', direction }) as AnyOperation,
  'rastered pocket\'s rows': (direction) => ({ ...base, type: 'pocket', islandIds: [], stepoverPercent: 40, passAngleDeg: 0, strategy: 'raster', direction, fillDirection: direction }) as AnyOperation,
  trochoidal: (direction) => ({ ...base, type: 'trochoidal', side: 'outside', direction, trochStepMM: 0.5, trochRadiusMM: 1, finishingPass: false }) as AnyOperation,
  surface: (direction) => ({ ...base, type: 'surface', stepoverPercent: 40, passAngleDeg: 0, direction }) as AnyOperation,
}

function post(spindleOnTemplate: string) {
  const p = { ...BUILTIN_PROFILES[0], spindleOnTemplate }
  usePostProcessorStore.setState({ profiles: [p], activeId: p.id })
}
async function cut(op: AnyOperation): Promise<MotionSegment[]> {
  useToolpathStore.setState({ operations: [op] })
  await generateOperation('OP')
  const done = useToolpathStore.getState().operations[0]
  expect(done.status).toBe('done')
  return done.segments
}

beforeEach(() => {
  useToolStore.setState({ tools: [tool] })
  usePathsStore.setState({ paths: [square] })
})

const block = { id: 'blk', name: 'blk', visible: true, color: '#fff', d: square.d, stlSrc: 'block',
  stlModelBounds: { minX: 0, minY: 0, minZ: 0, maxX: 12, maxY: 8, maxZ: 16 }, rotaryPlace: { up: 'z+', turnDeg: 0, scale: 1, atMM: 30, across: true } } as ImportedPath

describe('an M4 post turns climb and conventional round', () => {
  for (const [type, make] of Object.entries(OPS)) {
    it(`a ${type}'s climb on M4 is cut exactly as its conventional on M3 — and not as its climb`, async () => {
      post('M3 S{s}')
      const climbM3 = await cut(make('climb'))
      const convM3 = await cut(make('conventional'))
      expect(convM3).not.toEqual(climbM3)
      post('M4 S{s}')
      expect(await cut(make('climb'))).toEqual(convM3)
      expect(await cut(make('conventional'))).toEqual(climbM3)
    })
  }

  it('a Rotary Carve too, for each bit by itself, and one from before there was a choice is conventional', async () => {
    usePathsStore.setState({ paths: [block] })
    useWorkpieceStore.setState({ rotary: { ...DEFAULT_ROTARY, shape: 'round', axis: 'x', lengthMM: 60, sizeMM: 18, chuckMM: 8, tailMM: 8, tailstock: true, flat: { widthMM: 300, heightMM: 200, thicknessMM: 18, origin: 'bottom-left', zOrigin: 'top' } } })
    const rotary = (over: object) => ({ ...base, pathId: 'blk', type: 'rotary3d', direction: 'around', stepoverPercent: 30, stemMM: 4, roughingToolId: 'em', roughingStepDownMM: 2, ...over }) as unknown as AnyOperation
    // Which way A turns as the tool goes towards the TAIL: the roughing sets out the other way, from the tail, where
    // the same hand turns A back. One bit does both, so the roughing is the first cuts.
    const turns = (segs: MotionSegment[]) => { const a = segs.filter((s) => !s.rapid).map((s) => s.a!); return [-Math.sign(a[40] - a[0]) + 0, Math.sign(a[a.length - 1] - a[a.length - 40])] }
    post('M3 S{s}')
    expect(turns(await cut(rotary({})))).toEqual([1, 1])
    expect(turns(await cut(rotary({ finishDirection: 'climb' })))).toEqual([1, -1])
    expect(turns(await cut(rotary({ roughingDirection: 'climb' })))).toEqual([-1, 1])
    post('M4 S{s}')
    expect(turns(await cut(rotary({})))).toEqual([-1, -1])
    expect(turns(await cut(rotary({ finishDirection: 'climb' })))).toEqual([-1, 1])
    useWorkpieceStore.setState({ rotary: null })
  })
})
