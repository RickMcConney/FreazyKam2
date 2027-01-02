// The MCP's toolpath commands against the real stores and the real generators: what a two-tool cut, a
// start height and a feed override become, and what is left of a toolpath that fails.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { usePathsStore } from '../store/pathsStore'
import { useToolpathStore, type AnyOperation, type PocketOperation, type VCarveOperation } from '../store/toolpathStore'
import { useToolStore, type Tool } from '../store/toolStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useTimelineStore } from '../timeline/timelineStore'

vi.mock('../workers/workerClient', async () => {
  const { handlers } = await import('../workers/handlers')
  return {
    runInWorkerFor: vi.fn(async (_key: unknown, name: keyof typeof handlers, ...args: unknown[]) =>
      (handlers[name] as (...a: unknown[]) => unknown)(...args)),
    isWorkCancelled: () => false, cancelWork: vi.fn(), cancelAllWork: vi.fn(),
  }
})
vi.mock('../cam/regenerate', () => ({
  regenerateOperation: vi.fn(async () => {}), regenerateAffectedMany: vi.fn(), regenerateAffected: vi.fn(),
  regenerateAll: vi.fn(), regenerateMany: vi.fn(), regenerateEdited: vi.fn(),
}))
const { regenerateMany } = await import('../cam/regenerate')
const { commands } = await import('./commands')

const tool = (id: string, over: Partial<Tool> = {}): Tool => ({
  id, name: id, type: 'endmill', diameterMM: 6, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1500, zFeedMmMin: 400, maxDepthMM: 20, ...over,
})
const box = (id: string, x: number, w = 40) => ({ id, name: id, d: `M ${x} 10 L ${x + w} 10 L ${x + w} 50 L ${x} 50 Z`, visible: true, color: '#fff' })
type Row = { id: string; type: string; half?: string; otherTool?: string; tool: string; feedPercent?: number }
const ops = () => useToolpathStore.getState().operations
const pockets = () => ops() as PocketOperation[]
const tick = async () => { for (let i = 0; i < 4; i++) await Promise.resolve() }
const run = async (name: string, p: Record<string, unknown>) => { const r = await commands[name](p) as Record<string, Row[]>; await tick(); return r }
const pocket = (settings: Record<string, unknown>, pathIds = ['a', 'b']) => run('create_toolpath', { type: 'pocket', pathIds, settings: { toolId: 'big', depthMM: 3, ...settings } })
const update = (id: string, settings: Record<string, unknown>) => run('update_toolpath', { id, settings })
/** Path, half and tool of each operation, in cut order. */
const halves = () => pockets().map((o) => [o.pathId, o.finishHalf ? 'finish' : 'clear', o.toolId, o.status, o.segments.length > 0])

beforeEach(async () => {
  useToolStore.setState({ tools: [tool('big'), tool('small', { diameterMM: 2 }), tool('mid', { diameterMM: 3 }), tool('v60', { type: 'vbit', diameterMM: 12, vbitAngleDeg: 60 })] })
  usePathsStore.setState({ paths: [box('a', 10), box('b', 60)], selectedIds: [] })
  useWorkpieceStore.setState({ widthMM: 200, heightMM: 100, thicknessMM: 12, autoFeedEnabled: false })
  useToolpathStore.setState({ operations: [] })
  vi.mocked(regenerateMany).mockClear()
  await tick()
  useTimelineStore.getState().resetToCurrentState()
})

describe('a two-tool cut', () => {
  it('is made whole, and each toolpath says its half and its other tool', async () => {
    const { created } = await pocket({ finishToolId: 'small' })
    expect(halves()).toEqual([['a', 'clear', 'big', 'done', true], ['b', 'clear', 'big', 'done', true], ['a', 'finish', 'small', 'done', true], ['b', 'finish', 'small', 'done', true]])
    expect(created.map((r) => [r.half, r.otherTool])).toEqual([['clearing', 'small'], ['clearing', 'small'], ['finishing', 'big'], ['finishing', 'big']])
  })

  it('a finishing tool added later makes the second half of every pocket in the batch, and keeps the first', async () => {
    await pocket({})
    const before = ops().map((o) => o.id)
    const { updated } = await update(before[0], { finishToolId: 'small', finishFloor: true, depthMM: 4 })
    expect(halves()).toEqual([['a', 'clear', 'big', 'done', true], ['b', 'clear', 'big', 'done', true], ['a', 'finish', 'small', 'done', true], ['b', 'finish', 'small', 'done', true]])
    expect(ops().slice(0, 2).map((o) => o.id)).toEqual(before)
    expect(updated).toHaveLength(4)
    for (const o of pockets()) expect([o.depthMM, o.finishing?.floor]).toEqual([4, true])
  })

  it('goes back to one tool with "none", asked of either half', async () => {
    for (const asked of [0, 3]) {
      useToolpathStore.setState({ operations: [] })
      await pocket({ finishToolId: 'small' })
      const { updated } = await update(ops()[asked].id, { finishToolId: 'none' })
      expect(halves()).toEqual([['a', 'clear', 'big', 'done', true], ['b', 'clear', 'big', 'done', true]])
      expect(pockets().every((o) => o.finishing === undefined)).toBe(true)
      expect(updated).toHaveLength(2)
    }
  })

  it('takes another finishing tool, seeding its step-down, and leaves the clearing alone', async () => {
    await pocket({ finishToolId: 'small', finishStepDownMM: 0.4, stepoverPercent: 33 })
    await update(ops()[0].id, { finishToolId: 'mid' })
    expect(halves().map((h) => h[2])).toEqual(['big', 'big', 'mid', 'mid'])
    for (const o of pockets()) expect(o).toMatchObject({ stepoverPercent: 33, finishing: { toolId: 'mid', stepDownManual: false } })
    expect(pockets()[0].finishing!.stepDownMM).not.toBe(0.4)
  })

  it('takes a setting of its finishing on both halves, touching nothing else', async () => {
    await pocket({ finishToolId: 'small' })
    const before = pockets()[0].finishing!
    await update(ops()[2].id, { wallStockMM: 0.7 })
    expect(halves().map((h) => h[2])).toEqual(['big', 'big', 'small', 'small'])
    for (const o of pockets()) expect(o.finishing).toEqual({ ...before, wallStockMM: 0.7 })
    expect(regenerateMany).toHaveBeenCalledTimes(1)
  })

  it('takes a step-down typed for its finishing as typed, not auto', async () => {
    await pocket({ finishToolId: 'small' })
    await update(ops()[0].id, { finishStepDownMM: 0.4 })
    for (const o of pockets()) expect(o.finishing).toMatchObject({ stepDownMM: 0.4, stepDownManual: true })
  })

  it('takes a new clearing tool on the clearing half only; the finishing half knows it', async () => {
    await pocket({ finishToolId: 'small' })
    await update(ops()[2].id, { toolId: 'mid' })
    expect(halves().map((h) => h[2])).toEqual(['mid', 'mid', 'small', 'small'])
    for (const o of pockets()) expect(o.finishing).toMatchObject({ toolId: 'small', clearToolId: 'mid' })
  })

  it('refuses a finishing setting on a pocket with no finishing tool, changing nothing', async () => {
    await pocket({})
    const before = ops()
    await expect(update(before[0].id, { wallStockMM: 0.7, depthMM: 5 })).rejects.toThrow(/finishToolId/)
    expect(ops()).toBe(before)
  })

  it('a V-carve gains and loses its end mill, which cuts first, and takes its settings', async () => {
    const carve = () => ops() as VCarveOperation[]
    await run('create_toolpath', { type: 'vcarve', pathIds: ['a'], settings: { toolId: 'v60', maxDepthMM: 2 } })
    const v = ops()[0].id
    await update(v, { clearToolId: 'mid' })
    expect(carve().map((o) => [!!o.clearPass, o.toolId, o.status, o.segments.length > 0])).toEqual([[true, 'mid', 'done', true], [false, 'v60', 'done', true]])
    expect(carve()[1].id).toBe(v)
    await update(v, { clearStepDownMM: 0.9, clearStrategy: 'contour' })
    for (const o of carve()) expect(o).toMatchObject({ stepDownManual: true, clearing: { toolId: 'mid', vbitToolId: 'v60', stepDownMM: 0.9, floorStrategy: 'contour' } })
    await update(carve()[0].id, { clearToolId: 'none' })
    expect(carve().map((o) => [o.id, o.toolId, o.clearing])).toEqual([[v, 'v60', undefined]])
  })
})

describe('a start height', () => {
  it('is the floor of the toolpath named, which has to come before it', async () => {
    usePathsStore.setState({ paths: [box('a', 10), { ...box('in', 20, 10), d: 'M 20 20 L 40 20 L 40 40 L 20 40 Z' }] })
    await pocket({}, ['a'])
    const floor = ops()[0].id
    await pocket({ startFrom: floor }, ['in'])
    const inner = ops()[1]
    expect(inner.startFrom).toEqual({ mode: 'op', opId: floor })
    expect(Math.min(...inner.segments.map((s) => s.z))).toBeCloseTo(-6, 6)
    await expect(update(floor, { startFrom: inner.id })).rejects.toThrow(/earlier toolpath/)
    await update(inner.id, { startDepthMM: 1.5 })
    expect(ops()[1].startFrom).toEqual({ mode: 'manual', zMM: -1.5 })
    expect(ops()[1]).not.toHaveProperty('startDepthMM')
  })
})

describe('a feed override', () => {
  it('reaches the batch\'s toolpaths cut with that tool, and regenerates nothing', async () => {
    await pocket({ finishToolId: 'small' })
    vi.mocked(regenerateMany).mockClear()
    const segments = ops().map((o) => o.segments)
    const { updated } = await update(ops()[2].id, { feedPercent: 70 })
    expect(ops().map((o) => o.feedPercent)).toEqual([undefined, undefined, 70, 70])
    expect(updated.map((r) => r.feedPercent)).toEqual([70, 70])
    expect(regenerateMany).not.toHaveBeenCalled()
    expect(ops().every((o, i) => o.status === 'done' && o.segments === segments[i])).toBe(true)
  })

  it('is taken off by 100, and a plunge goes back to following the feed with 0', async () => {
    await pocket({}, ['a'])
    const id = ops()[0].id
    await update(id, { feedPercent: 70, plungePercent: 100 })
    expect([ops()[0].feedPercent, ops()[0].plungePercent]).toEqual([70, 100])
    await update(id, { plungePercent: 0 })
    expect([ops()[0].feedPercent, ops()[0].plungePercent]).toEqual([70, undefined])
    await update(id, { feedPercent: 100 })
    expect(ops()[0].feedPercent).toBeUndefined()
  })

  it('goes with a change of settings in one call', async () => {
    await pocket({}, ['a'])
    await update(ops()[0].id, { depthMM: 5, spindlePercent: 80 })
    expect(ops()[0]).toMatchObject({ depthMM: 5, spindlePercent: 80 })
  })

  it('of a roughing tool is its own, and needs one', async () => {
    const p3d = (over: object) => useToolpathStore.setState({ operations: [{ id: 'm', name: 'm', type: 'profile3d', toolId: 'small', pathId: 'a', status: 'done', segments: [], visible: true, ...over } as unknown as AnyOperation] })
    p3d({ roughingToolId: 'big' })
    await update('m', { roughingFeedPercent: 60 })
    expect(ops()[0]).toMatchObject({ roughingFeeds: { feedPercent: 60 } })
    expect(ops()[0].feedPercent).toBeUndefined()
    p3d({})
    await expect(update('m', { roughingFeedPercent: 60 })).rejects.toThrow(/no roughing tool/)
    p3d({ roughingToolId: 'small' })
    await expect(update('m', { roughingFeedPercent: 60 })).rejects.toThrow(/both passes/)
  })
})

describe('a toolpath that fails', () => {
  it('is reported and not kept', async () => {
    usePathsStore.setState({ paths: [{ ...box('open', 10), d: 'M 10 10 L 50 10 L 50 40' }] })
    const r = await run('create_toolpath', { type: 'pocket', pathIds: ['open'], settings: { toolId: 'big', depthMM: 3 } })
    expect(r.failed).toHaveLength(1)
    expect(ops()).toEqual([])
  })
})

describe('reorder_toolpaths with groupByTool', () => {
  it('gives the order the Program list offers: the cut that frees the part last, one undo step', async () => {
    usePathsStore.setState({ paths: [box('part', 10, 150), box('a', 20, 30), box('b', 110, 30)] })
    await run('create_toolpath', { type: 'profile', pathIds: ['part'], settings: { toolId: 'big', depthMM: 12, side: 'outside' } })
    await run('create_toolpath', { type: 'pocket', pathIds: ['a'], settings: { toolId: 'mid', depthMM: 3 } })
    await run('create_toolpath', { type: 'pocket', pathIds: ['b'], settings: { toolId: 'big', depthMM: 3 } })
    const was = ops().map((o) => o.id)
    const r = await run('reorder_toolpaths', { groupByTool: true })
    expect(ops().map((o) => (o as PocketOperation).pathId)).toEqual(['a', 'b', 'part'])
    expect(r.order.map((o) => o.id)).toEqual(ops().map((o) => o.id))
    useTimelineStore.getState().undo()
    expect(ops().map((o) => o.id)).toEqual(was)
    useTimelineStore.getState().redo()
    await run('reorder_toolpaths', { groupByTool: true })
    expect(ops().map((o) => (o as PocketOperation).pathId)).toEqual(['a', 'b', 'part'])
  })
})
