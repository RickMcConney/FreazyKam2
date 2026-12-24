// A depth given as a percentage of the stock (issue #49): it has to go on following the
// thickness — after an edit, an undo, a depth typed over it — or a project made before the
// board is measured quietly cuts the wrong depth.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { depthFieldOf, depthFromPercent, splitUnit, stockLeftMM } from './stockDepth'
import { useToolpathStore, type AddPayload, type AnyOperation } from '../store/toolpathStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { usePathsStore } from '../store/pathsStore'
import { useTimelineStore } from '../timeline/timelineStore'
import { isThroughCut } from './programOps'

vi.mock('../cam/regenerate', () => ({
  regenerateAffectedMany: vi.fn(), regenerateAffected: vi.fn(), regenerateMany: vi.fn(),
  regenerateOperation: vi.fn(), regenerateAll: vi.fn(),
}))

let clock = 1_000_000
async function step(ms = 1000) {
  clock += ms
  vi.setSystemTime(clock)
  for (let i = 0; i < 3; i++) await Promise.resolve()
}
const TP = () => useToolpathStore.getState()
const op = (id: string) => TP().operations.find((o) => o.id === id) as AnyOperation & { depthMM: number; maxDepthMM: number }
const pocket = (over: Record<string, unknown> = {}): AddPayload => ({
  name: 'Pocket', type: 'pocket', toolId: 't', pathId: 'p', islandIds: [], depthMM: 3, stepDownMM: 3,
  stepoverPercent: 40, passAngleDeg: 0, direction: 'climb', strategy: 'raster', rampIn: false, ...over,
} as AddPayload)
const BOUNDARY = [{ id: 'p', name: 'p', d: 'M 0 0 L 50 0 L 50 50 L 0 50 Z', visible: true, color: '#fff' }]
const setThickness = (mm: number) => useWorkpieceStore.getState().setThickness(mm)

// As App does (useStockDependentSync): in the same store write as the thickness.
let stop = () => {}
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  useWorkpieceStore.setState({ thicknessMM: 18 })
  usePathsStore.setState({ paths: [], selectedIds: [] })
  useToolpathStore.setState({ operations: [] })
  stop = useWorkpieceStore.subscribe((s, p) => { if (s.thicknessMM !== p.thicknessMM) TP().followStockThickness() })
  await step()
  useTimelineStore.getState().resetToCurrentState()
  await step()
})
afterEach(() => { stop(); vi.useRealTimers() })

describe('a depth as a percentage of the stock', () => {
  it('becomes mm when the operation is made, and follows the thickness', () => {
    const id = TP().addOperation(pocket({ depthPercent: 50 }))
    expect(op(id).depthMM).toBe(9)
    setThickness(12)
    expect(op(id)).toMatchObject({ depthMM: 6, depthPercent: 50 })
  })

  it('leaves a depth given in mm alone when the thickness changes', () => {
    const id = TP().addOperation(pocket())
    setThickness(12)
    expect(op(id).depthMM).toBe(3)
    expect(TP().followStockThickness()).toEqual([])
  })

  it('names the operations it moved, and only those, for regenerating', () => {
    const a = TP().addOperation(pocket({ depthPercent: 50 }))
    TP().addOperation(pocket())
    stop()
    setThickness(12)
    expect(TP().followStockThickness()).toEqual([a])
    expect(TP().followStockThickness()).toEqual([])
  })

  it('is the maximum depth of a V-carve and a 3D Profile', () => {
    for (const type of ['vcarve', 'profile3d']) {
      const id = TP().addOperation({ ...pocket(), type, depthMM: undefined, maxDepthMM: 1, depthPercent: 25 } as unknown as AddPayload)
      expect(op(id).maxDepthMM).toBe(4.5)
    }
  })

  it('is of the stock left under where the cut starts, so 100 % on a pocket floor just goes through', () => {
    usePathsStore.setState({ paths: BOUNDARY })
    const onFloor = (depthPercent: number) => op(TP().addOperation(pocket({ depthPercent, startFrom: { mode: 'manual', zMM: -6 } })))
    expect(onFloor(100).depthMM).toBe(12)
    expect(onFloor(50).depthMM).toBe(6)
    expect(stockLeftMM(18, 0)).toBe(18)
    expect(stockLeftMM(18, -20)).toBe(0)
  })

  it('is worked out again when the start is changed under it, and when the thickness is', () => {
    usePathsStore.setState({ paths: BOUNDARY })
    const id = TP().addOperation(pocket({ depthPercent: 50 }))
    TP().updateOperation(id, { startFrom: { mode: 'manual', zMM: -6 } } as Partial<AnyOperation>)
    expect(op(id)).toMatchObject({ depthMM: 6, depthPercent: 50 })
    setThickness(12)
    expect(op(id).depthMM).toBe(3)
    expect(TP().followStockThickness()).toEqual([])
  })

  it('is not taken by an inlay, whose halves are cut to fit each other', () => {
    expect(depthFieldOf('inlay')).toBeNull()
  })

  it('is ended by a depth written in mm alone, so the next stock change does not undo it', () => {
    const id = TP().addOperation(pocket({ depthPercent: 50 }))
    TP().updateOperation(id, { depthMM: 4 } as Partial<AnyOperation>)
    expect(op(id).depthPercent).toBeUndefined()
    setThickness(12)
    expect(op(id).depthMM).toBe(4)
  })

  it('survives a write that does not touch the depth', () => {
    const id = TP().addOperation(pocket({ depthPercent: 50 }))
    TP().updateOperation(id, { stepDownMM: 2 } as Partial<AnyOperation>)
    TP().updateOperation(id, { status: 'done' })
    TP().updateOperation(id, { depthMM: 9 } as Partial<AnyOperation>) // the depth it already has
    expect(op(id).depthPercent).toBe(50)
  })

  it('goes back with the thickness on undo, and forward again on redo, as one step', async () => {
    const id = TP().addOperation(pocket({ depthPercent: 50 }))
    await step()
    // Something made since, so a recorded depth could not hide by joining the step that made it.
    TP().addOperation(pocket())
    await step()
    setThickness(12)
    await step()
    const steps = useTimelineStore.getState().events.length
    useTimelineStore.getState().undo()
    await step()
    expect(useWorkpieceStore.getState().thicknessMM).toBe(18)
    expect(op(id).depthMM).toBe(9)
    useTimelineStore.getState().redo()
    await step()
    expect(useWorkpieceStore.getState().thicknessMM).toBe(12)
    expect(op(id).depthMM).toBe(6)
    expect(useTimelineStore.getState().events.length).toBe(steps)
    expect(steps).toBe(3)
  })

  it('at 100 % is a cut through the stock, whatever its thickness', () => {
    for (const t of [18, 18.3, 19.049999999999997, 6.35, 0.7]) {
      expect(depthFromPercent(100, t)).toBe(t)
      expect(isThroughCut({ type: 'profile', side: 'outside', depthMM: depthFromPercent(100, t) } as unknown as AnyOperation, t)).toBe(true)
    }
  })
})

describe('a number typed with its unit', () => {
  it('is read as the number and the unit', () => {
    expect(splitUnit('50%')).toEqual({ text: '50', unit: '%' })
    expect(splitUnit(' 6 mm ')).toEqual({ text: ' 6', unit: 'mm' })
    expect(splitUnit('1/4"')).toEqual({ text: '1/4', unit: 'in' })
    expect(splitUnit('=100/3 %')).toEqual({ text: '=100/3', unit: '%' })
  })
  it('is not found on a bare number, or half a unit', () => {
    for (const raw of ['50', '1/4', '=18/2', '6m', '']) expect(splitUnit(raw)).toBeNull()
  })
})
