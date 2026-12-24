// One Generate over things made by separate clicks (batchGenerate.ts), with the real generators:
// what comes out has to be the toolpaths one click over all of them would have made.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useToolpathStore, pocketPartner, vcarvePartner, type AnyOperation, type PocketOperation, type VCarveOperation } from '../../store/toolpathStore'
import { usePathsStore, type ImportedPath } from '../../store/pathsStore'
import { useToolStore, type Tool } from '../../store/toolStore'
import { useWorkpieceStore } from '../../store/workpieceStore'
import { useTimelineStore } from '../../timeline/timelineStore'

vi.mock('../../workers/workerClient', async () => {
  const { handlers } = await import('../../workers/handlers')
  return {
    runInWorkerFor: vi.fn(async (_key: unknown, name: keyof typeof handlers, ...args: unknown[]) =>
      (handlers[name] as (...a: unknown[]) => unknown)(...args)),
    isWorkCancelled: () => false, cancelWork: vi.fn(), cancelAllWork: vi.fn(),
  }
})
vi.mock('../../cam/regenerate', () => ({
  regenerateOperation: vi.fn(async () => {}), regenerateAffectedMany: vi.fn(), regenerateAffected: vi.fn(),
  regenerateAll: vi.fn(), regenerateMany: vi.fn(), regenerateEdited: vi.fn(),
}))
const { runBatchGenerate } = await import('./batchGenerate')

const mill = (id: string, diameterMM: number): Tool => ({ id, name: id, type: 'endmill', diameterMM, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 })
const V: Tool = { ...mill('v', 12), type: 'vbit', vbitAngleDeg: 60 }
const box = (id: string, x: number): ImportedPath => ({ id, name: id, visible: true, color: '#fff', d: `M ${x} 10 L ${x + 50} 10 L ${x + 50} 50 L ${x} 50 Z` })
const ops = () => useToolpathStore.getState().operations
const bottom = (o: AnyOperation) => Math.min(...o.segments.map((s) => s.z))
/** An open form's memory of what it made (useSessionOps, without React). */
const session = () => {
  const byKey = new Map<string, string>()
  return {
    liveOpId: (k: string) => { const id = byKey.get(k); return ops().some((o) => o.id === id) ? id : undefined },
    remember: (k: string, id: string) => { byKey.set(k, id) },
    forget: (ks: string[]) => { for (const k of ks) byKey.delete(k) },
  }
}
const onError = (id: string, e: unknown) => { throw new Error(`${id}: ${String(e)}`) }

beforeEach(async () => {
  useToolStore.setState({ tools: [mill('big', 8), mill('small', 3), V] })
  usePathsStore.setState({ paths: [box('A', 10), box('B', 80)] })
  useWorkpieceStore.setState({ widthMM: 200, heightMM: 100, thicknessMM: 20, autoFeedEnabled: false })
  useToolpathStore.setState({ operations: [] })
  await Promise.resolve()
  useTimelineStore.getState().resetToCurrentState()
})

describe('two pockets generated one after the other, then given a finishing tool together', () => {
  const finishing = { toolId: 'small', clearToolId: 'big', wallStockMM: 0.3, floor: true, floorStockMM: 0.5, strategy: 'hybrid', stepDownMM: 2, stepDownManual: true, stepoverPercent: 25 }
  const settings = (over = {}) => ({
    toolId: 'big', strategy: 'raster', depthMM: 5, stepDownMM: 3, stepDownManual: true, stepoverPercent: 40, passAngleDeg: 0, direction: 'climb', rampIn: false, startFrom: { mode: 'auto' }, ...over,
  })
  const clear = (id: string) => ({ key: id, name: `Pocket ${id}`, fields: { pathId: id, islandIds: [], finishHalf: undefined } })
  const finish = (id: string) => ({ key: `${id}#finish`, name: `Finish ${id}`, fields: { pathId: id, islandIds: [], finishHalf: true, toolId: 'small' } })
  const run = async () => {
    const s = session()
    for (const id of ['A', 'B']) await runBatchGenerate({ type: 'pocket', settings: settings(), items: [clear(id)], session: s, onError })
    await runBatchGenerate({ type: 'pocket', settings: settings({ finishing }), items: [clear('A'), clear('B'), finish('A'), finish('B')], session: s, onError })
  }

  it('cuts each to its depth and no deeper, clearing before finishing', async () => {
    await run()
    expect(ops().map((o) => [o.name, bottom(o), o.generatedWith?.startZMM])).toEqual([
      ['Pocket A', -4.5, 0], ['Pocket B', -4.5, 0], ['Finish A', -5, 0], ['Finish B', -5, 0],
    ])
  })

  it('makes them one batch, in which every half finds its other one', async () => {
    await run()
    expect(new Set(ops().map((o) => o.batchId)).size).toBe(1)
    const pair = (o: AnyOperation) => pocketPartner(o as PocketOperation, ops())?.name
    expect(ops().map(pair)).toEqual(['Finish A', 'Finish B', 'Pocket A', 'Pocket B'])
  })
})

it('a V-carve made on its own finds the clearing half added to it with another', async () => {
  const s = session()
  const settings = (over = {}) => ({ toolId: 'v', angleDeg: 60, maxDepthMM: 3, startFrom: { mode: 'auto' }, stepDownManual: true, carveStepMM: 0, ...over })
  const wall = (id: string) => ({ key: id, name: `V ${id}`, fields: { pathId: id, islandIds: [], clearPass: undefined } })
  const floor = (id: string) => ({ key: `${id}#clear`, name: `Clear ${id}`, fields: { pathId: id, islandIds: [], clearPass: true, toolId: 'small' } })
  for (const id of ['A', 'B']) await runBatchGenerate({ type: 'vcarve', settings: settings(), items: [wall(id)], session: s, onError })
  const clearing = { toolId: 'small', vbitToolId: 'v', stepDownMM: 2, stepoverPercent: 40, vFloorStepMM: 0.5 }
  await runBatchGenerate({ type: 'vcarve', settings: settings({ clearing }), items: [floor('A'), floor('B'), wall('A'), wall('B')], session: s, onError })
  const named = (n: string) => ops().find((o) => o.name === n) as VCarveOperation
  expect(ops()).toHaveLength(4)
  expect([vcarvePartner(named('V A'), ops())?.name, vcarvePartner(named('V B'), ops())?.name]).toEqual(['Clear A', 'Clear B'])
})

describe('a sheet in place of the parts it covers, in a form that has cut some of them', () => {
  const settings = { toolId: 'small', side: 'outside', depthMM: 4, stepDownMM: 2, stepDownManual: true, direction: 'climb', rampIn: false, allowanceMM: 0 }
  const part = (id: string) => ({ key: id, name: `Profile ${id}`, fields: { pathId: id } })

  it('leaves one operation, in one more undo step', async () => {
    const s = session()
    await runBatchGenerate({ type: 'profile', settings, items: [part('A'), part('B')], session: s, onError })
    const made = ops().map((o, i) => ({ opId: o.id, key: ['A', 'B'][i] }))
    const steps = useTimelineStore.getState().events.length
    await runBatchGenerate({ type: 'profile', settings: { ...settings, sharedLines: true }, items: [{ key: 'shared:A,B', name: 'Sheet', fields: { pathId: 'A', pathIds: ['B'] } }], session: s, onError, replace: made })
    expect(ops().map((o) => [o.name, o.status])).toEqual([['Sheet', 'done']])
    expect(useTimelineStore.getState().events.length - steps).toBeLessThanOrEqual(1)
    expect([s.liveOpId('A'), s.liveOpId('shared:A,B')]).toEqual([undefined, ops()[0].id])
  })
})
