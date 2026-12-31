// A pocket with a finishing tool, from its two operations' fields to their toolpaths: both start
// from one surface, and the clearing half stops short by what the finishing half takes.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useToolpathStore, nothingToCut, type AnyOperation, type PocketFinishing, type PocketOperation } from '../store/toolpathStore'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useToolStore, type Tool } from '../store/toolStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { resolveStartZForOp, resolveStartZ } from './startHeight'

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

const mill = (id: string, diameterMM: number): Tool => ({ id, name: id, type: 'endmill', diameterMM, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 })
const path = (id: string, d: string): ImportedPath => ({ id, name: id, visible: true, color: '#fff', d })
const BOX = 'M 10 10 L 70 10 L 70 50 L 10 50 Z', SLOT = 'M 100 10 L 140 10 L 140 15 L 100 15 Z'
const FINISHING: PocketFinishing = { toolId: 'small', clearToolId: 'big', wallStockMM: 0.3, floor: true, floorStockMM: 0.5, strategy: 'hybrid', stepDownMM: 2, stepDownManual: true, stepoverPercent: 25 }
const pocket = (id: string, over: Partial<PocketOperation> = {}) => ({
  id, name: id, type: 'pocket', toolId: 'big', pathId: 'box', islandIds: [], depthMM: 6, stepDownMM: 3, stepDownManual: true,
  stepoverPercent: 40, passAngleDeg: 0, direction: 'climb', strategy: 'hybrid', rampIn: true, startFrom: { mode: 'auto' },
  status: 'needs-update', segments: [], color: '#fff', visible: true, ...over,
}) as AnyOperation
const pair = (finishing = FINISHING, pathId = 'box') => [
  pocket('c', { batchId: 'b', pathId, finishing }),
  pocket('f', { batchId: 'b', pathId, finishing, finishHalf: true, toolId: 'small' }),
]
const get = (id: string) => useToolpathStore.getState().operations.find((o) => o.id === id)!
const run = async (...ops: AnyOperation[]) => {
  useToolpathStore.setState({ operations: ops })
  for (const o of ops) await generateOperation(o.id)
}
const bottom = (id: string) => Math.min(...get(id).segments.map((s) => s.z))
const STOCK = { widthMM: 200, heightMM: 100 }
const startOf = (id: string) => resolveStartZForOp(get(id), useToolpathStore.getState().operations, usePathsStore.getState().paths, STOCK, useToolStore.getState().tools).zMM

beforeEach(() => {
  useToolStore.setState({ tools: [mill('big', 8), mill('small', 3)] })
  usePathsStore.setState({ paths: [path('box', BOX), path('slot', SLOT), path('around', 'M 0 0 L 90 0 L 90 70 L 0 70 Z')] })
  useWorkpieceStore.setState({ ...STOCK, thicknessMM: 20, autoFeedEnabled: false })
})

describe('a pocket with a finishing tool', () => {
  it('starts both halves from the same surface, not the second from the floor the first just cut', async () => {
    await run(...pair())
    expect([startOf('c'), startOf('f')]).toEqual([0, 0])
    expect([bottom('c'), bottom('f')]).toEqual([-5.5, -6])
  })

  it('marks the full-width cuts of the clearing half only', async () => {
    const marked = (id: string) => get(id).segments.some((s) => s.loadScale !== undefined)
    await run(...pair())
    expect([marked('c'), marked('f')]).toEqual([true, false])
  })

  it('starts both on an earlier pocket\'s floor', async () => {
    await run(pocket('first', { pathId: 'around', depthMM: 4 }), ...pair())
    expect([startOf('c'), startOf('f')]).toEqual([-4, -4])
    expect([bottom('c'), bottom('f')]).toEqual([-9.5, -10])
  })

  it('leaves the finished floor for whatever comes after it', async () => {
    await run(...pair())
    const z = resolveStartZ({ startFrom: { mode: 'auto' }, footprintD: 'M 30 20 L 50 20 L 50 40 L 30 40 Z', cutMarginMM: 0 },
      useToolpathStore.getState().operations, usePathsStore.getState().paths, STOCK, useToolStore.getState().tools).zMM
    expect(z).toBe(-6)
  })

  it('clears to the bottom when the floor is not finished', async () => {
    await run(...pair({ ...FINISHING, floor: false }))
    expect([bottom('c'), bottom('f')]).toEqual([-6, -6])
  })

  it('hands the finishing tool all of a pocket the clearing tool does not fit in, and does not call that a failure', async () => {
    await run(...pair(FINISHING, 'slot'))
    expect([get('c').status, get('c').segments.length]).toEqual(['done', 0])
    expect(get('f').segments.length).toBeGreaterThan(0)
    expect(nothingToCut(get('c'), useToolpathStore.getState().operations)).toBe(true)
  })

  it('no deeper than its floor stock, is cut by the finishing tool alone — the clearing tool has no air to run over', async () => {
    for (const depthMM of [0.2, 0.5]) {
      await run(...pair().map((o) => ({ ...o, depthMM }) as AnyOperation))
      expect([get('c').status, get('c').segments.length]).toEqual(['done', 0])
      expect(nothingToCut(get('c'), useToolpathStore.getState().operations)).toBe(true)
      expect(bottom('f')).toBeCloseTo(-depthMM, 6)
    }
  })

  it('with the walls off, finishes the floor only: the clearing tool cuts the walls to size', async () => {
    await run(...pair({ ...FINISHING, walls: false, floor: false }))
    const feeds = (id: string) => get(id).segments.filter((s) => !s.rapid)
    // The clearing half runs right out to the wall (the 8 mm tool's centre 4 mm off it) and
    // stops the floor stock short, as with the floor finished.
    expect(Math.max(...feeds('c').map((s) => s.x))).toBeCloseTo(70 - 4, 2)
    expect(bottom('c')).toBeCloseTo(-5.5, 6)
    // The finishing half reaches the floor's edge, and cuts nothing level above the floor
    // stock — no corners taken level by level, no wall above it.
    const f = get('f').segments
    expect(bottom('f')).toBeCloseTo(-6, 6)
    expect(Math.max(...feeds('f').filter((s) => s.z < -5.99).map((s) => s.x))).toBeCloseTo(70 - 1.5, 2)
    const levelAbove = f.filter((s, i) => i > 0 && !s.rapid && !f[i - 1].rapid && s.z === f[i - 1].z && s.z > -5.5 + 1e-6)
    expect(levelAbove).toEqual([])
  })
})

describe('a depth in percent on the floor of an earlier pocket', () => {
  const under = (depthPercent: number, over: Partial<PocketOperation> = {}) => pocket('inner', { depthPercent, depthMM: 20, ...over })

  it('is of what is left under the floor: 100 % stops at the bottom of the stock, not a pocket deeper', async () => {
    await run(pocket('first', { pathId: 'around', depthMM: 8 }), under(100))
    expect(bottom('inner')).toBe(-20)
    expect((get('inner') as PocketOperation).depthMM).toBe(12)
    await run(pocket('first', { pathId: 'around', depthMM: 8 }), under(50))
    expect(bottom('inner')).toBe(-14)
  })

  it('follows the pocket under it when that is made deeper', async () => {
    await run(pocket('first', { pathId: 'around', depthMM: 8 }), under(100))
    useToolpathStore.getState().updateOperation('first', { depthMM: 5 } as Partial<AnyOperation>)
    for (const id of ['first', 'inner']) await generateOperation(id)
    expect(bottom('inner')).toBe(-20)
    expect((get('inner') as PocketOperation).depthMM).toBe(15)
  })

  it('moves what stands on ITS floor, and says so', async () => {
    await run(pocket('first', { pathId: 'around', depthMM: 8 }), under(50), pocket('top', { pathId: 'box', depthMM: 1 }))
    expect([startOf('inner'), startOf('top')]).toEqual([-8, -14])
    useToolpathStore.getState().updateOperation('first', { depthMM: 4 } as Partial<AnyOperation>)
    // Rebuilt out of turn, off the floor `inner` had before its own depth was settled.
    for (const id of ['first', 'top', 'inner']) await generateOperation(id)
    expect([bottom('inner'), get('top').status]).toEqual([-12, 'needs-update'])
    await generateOperation('top')
    expect([bottom('top'), get('top').status]).toEqual([-13, 'done'])
  })

  it('goes for both halves of a pocket with a finishing tool', async () => {
    const [c, f] = pair({ ...FINISHING, floor: false }).map((o) => ({ ...o, depthPercent: 100 }) as AnyOperation)
    await run(pocket('first', { pathId: 'around', depthMM: 8 }), c, f)
    expect([bottom('c'), bottom('f')]).toEqual([-20, -20])
  })

  it('refuses when an earlier cut has left nothing to take a share of', async () => {
    useToolpathStore.setState({ operations: [pocket('first', { pathId: 'around', depthMM: 20 }), under(100)] })
    await generateOperation('first')
    await expect(generateOperation('inner')).rejects.toThrow(/nothing left/)
  })
})

describe('a flute across the floor of a pocket', () => {
  const flute = (over: object = {}) => ({
    id: 'fl', name: 'fl', type: 'fluting', toolId: 'v', pathId: 'stroke', depthMM: 2, stepDownMM: 1, stepDownManual: true, smooth: false,
    profile: [{ t: 0, depth: 0 }, { t: 0.5, depth: 1 }, { t: 1, depth: 0 }], startFrom: { mode: 'auto' },
    status: 'needs-update', segments: [], color: '#fff', visible: true, ...over,
  }) as unknown as AnyOperation
  beforeEach(() => {
    useToolStore.setState({ tools: [mill('big', 8), mill('small', 3), { ...mill('v', 6), type: 'vbit', vbitAngleDeg: 60 }] })
    usePathsStore.setState({ paths: [path('box', BOX), path('stroke', 'M 20 30 L 60 30')] })
  })

  it('is carved into that floor, not into the air above it, and is out of date when the pocket is made deeper', async () => {
    await run(pocket('first', { depthMM: 5 }), flute())
    expect(bottom('fl')).toBeCloseTo(-7, 6)
    expect(Math.max(...get('fl').segments.filter((s) => !s.rapid).map((s) => s.z))).toBeCloseTo(-5, 6)
    useToolpathStore.getState().updateOperation('first', { depthMM: 8 } as Partial<AnyOperation>)
    await generateOperation('first')
    expect(get('fl').status).toBe('needs-update')
    await generateOperation('fl')
    expect(bottom('fl')).toBeCloseTo(-10, 6)
  })

  it('takes a depth in percent of what is left under the floor', async () => {
    await run(pocket('first', { depthMM: 5 }), flute({ depthPercent: 20 }))
    expect(bottom('fl')).toBeCloseTo(-8, 6)
  })

  it('made before it had a start is cut as it was', async () => {
    await run(pocket('first', { depthMM: 5 }), flute({ startFrom: undefined }))
    expect(bottom('fl')).toBeCloseTo(-2, 6)
  })
})

it('cuts the clearing rows and the finished floor\'s rows each by its own setting', async () => {
  const floorOnly = { ...FINISHING, walls: false, strategy: 'raster' as const }
  const cut = async (fillDirection?: 'climb', floor?: 'climb') => {
    await run(...pair({ ...floorOnly, fillDirection: floor }).map((o) => ({ ...o, strategy: 'raster', fillDirection }) as AnyOperation))
    return [get('c').segments, get('f').segments]
  }
  const [c0, f0] = await cut(), [c1, f1] = await cut('climb'), [c2, f2] = await cut(undefined, 'climb')
  expect([c1, f1]).toEqual([expect.anything(), f0])
  expect(c1).not.toEqual(c0)
  expect(c2).toEqual(c0)
  expect(f2).not.toEqual(f0)
})

it('says a toolpath\'s tool is gone rather than leave it generating for ever', async () => {
  useToolpathStore.setState({ operations: [pocket('p', { toolId: 'deleted', status: 'generating' })] })
  await expect(generateOperation('p')).rejects.toThrow(/no longer in the Tool Library/)
})
