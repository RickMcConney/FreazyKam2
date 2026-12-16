// A V-carve's step down and finishing pass, from the op's fields to its toolpath, for each of
// the three ways a V-carve is cut. Driven as opJob.spindle.test.ts is.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useToolpathStore, type AnyOperation, type VCarveOperation, type VCarveClearing } from '../store/toolpathStore'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useToolStore, type Tool } from '../store/toolStore'
import { useWorkpieceStore } from '../store/workpieceStore'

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

const V: Tool = { id: 'v', name: '60 V', type: 'vbit', diameterMM: 12.7, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 20, vbitAngleDeg: 60 }
const EM: Tool = { id: 'em', name: '1/8 EM', type: 'endmill', diameterMM: 3.175, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }
const square: ImportedPath = { id: 'sq', name: 'sq', visible: true, color: '#fff', d: 'M 10 10 L 40 10 L 40 30 L 10 30 Z' }
const clearing = (toolId: string): VCarveClearing => ({ toolId, vbitToolId: 'v', stepDownMM: 2, stepoverPercent: 40, vFloorStepMM: 0.5 })

async function cut(over: Partial<VCarveOperation>) {
  const op = { id: 'OP', name: 'op', type: 'vcarve', toolId: 'v', pathId: 'sq', islandIds: [], angleDeg: 60, maxDepthMM: 4, status: 'needs-update', segments: [], color: '#fff', visible: true, stepDownManual: true, ...over } as AnyOperation
  useToolpathStore.setState({ operations: [op] })
  await generateOperation('OP')
  return useToolpathStore.getState().operations[0]
}
const cutsAt = (op: AnyOperation, z: number) => op.segments.some((s) => !s.rapid && Math.abs(s.z - z) < 1e-6)

beforeEach(() => {
  useToolStore.setState({ tools: [V, EM] })
  usePathsStore.setState({ paths: [square] })
  useWorkpieceStore.setState({ autoFeedEnabled: true })
})

describe.each([
  ['a plain V-carve', undefined],
  ['a V-carve the V-bit clears', clearing('v')],
  ['the V-bit half of one an end mill clears', clearing('em')],
])('%s', (_, c) => {
  it('steps down and leaves a finishing pass when its op says so, and only then', async () => {
    const one = await cut({ clearing: c })
    const stepped = await cut({ clearing: c, carveStepMM: 1.5, carveFinishMM: 0.4 })
    for (const z of [-1.5, -3, -3.6]) {
      expect(cutsAt(stepped, z)).toBe(true)
      expect(cutsAt(one, z)).toBe(false)
    }
    expect(stepped.segments.slice(-one.segments.length)).toEqual(one.segments)
  })

  it('follows auto feeds on auto, and says which step it used so a material change can redo it', async () => {
    const auto = await cut({ clearing: c, carveStepMM: 1.5, carveStepAuto: true })
    const stamp = auto.generatedWith!.stepDowns!
    expect(stamp).toHaveLength(1)
    expect(stamp[0].toolId).toBe('v')
    expect(cutsAt(auto, -stamp[0].mm)).toBe(true)
    expect((await cut({ clearing: c, carveStepMM: 1.5 })).generatedWith!.stepDowns).toEqual([])
  })
})

it('the end mill half keeps its own step down, whatever the V-bit\'s passes are', async () => {
  const em = { clearing: clearing('em'), clearPass: true, toolId: 'em' }
  expect((await cut({ ...em, carveStepMM: 0.5, carveFinishMM: 0.4 })).segments).toEqual((await cut(em)).segments)
})
