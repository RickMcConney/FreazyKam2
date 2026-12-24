// An inlay is one operation or two, by whether it has a finishing tool, and an edit can change
// which. Driven through the Generate the form and the MCP run, with the real generators.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useToolpathStore, INLAY_NO_FINISH, type InlayOperation } from '../store/toolpathStore'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useToolStore, type Tool } from '../store/toolStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useUIStore } from '../store/uiStore'
import { useTimelineStore } from '../timeline/timelineStore'
import type { InlaySettings } from './inlayRun'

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
const { runInlayGenerate, inlayEditGroup } = await import('./inlayRun')
const { groupPathsByContainment } = await import('../panels/machine/containment')

const EM: Tool = { id: 'em', name: 'EM', type: 'endmill', diameterMM: 3, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }
const V: Tool = { ...EM, id: 'v', name: 'V', type: 'vbit', diameterMM: 12, vbitAngleDeg: 60 }
const shape: ImportedPath = { id: 'A', name: 'A', visible: true, color: '#fff', d: 'M 20 20 L 70 20 L 70 50 L 20 50 Z' }
const FORM: InlaySettings = {
  vbitToolId: 'v', pocketToolId: 'em', pocketDepthMM: 3, stepDownMM: 1.5, stepDownManual: true, stepoverPercent: 40, glueLineMM: 0.2, clearanceMM: 0.1,
  vFloorStepMM: 0.5, floorStrategy: 'auto', role: 'female', rampIn: true, mirrorX: false, invert: false, cutout: false,
} as InlaySettings

const ops = () => useToolpathStore.getState().operations as InlayOperation[]
const tick = async () => { for (let i = 0; i < 4; i++) await Promise.resolve() }
async function run(over: Partial<InlaySettings>, editOp?: InlayOperation) {
  const form = { ...FORM, ...over }
  const none = form.vbitToolId === INLAY_NO_FINISH
  const { paths } = usePathsStore.getState(), { tools } = useToolStore.getState()
  await runInlayGenerate({
    form, groups: editOp ? [inlayEditGroup(editOp, paths)!] : groupPathsByContainment([shape], { invert: false }), selPaths: [shape],
    editOp, editBoundary: editOp ? shape : null, vbitTool: none ? null : tools.find((t) => t.id === form.vbitToolId), pocketTool: EM, finishIsNone: none,
    session: { liveOpId: () => undefined, remember: () => {}, forget: () => {} }, groupKey: (id) => id, staleOps: [], staleDeleteIds: [],
    reportError: (_id, e) => { throw e }, onDone: () => {},
  })
  await tick()
}
const none = { vbitToolId: INLAY_NO_FINISH }
/** What matters of each operation: its half, its tool, that it is finished and cuts something. */
const shown = () => ops().map((o) => [o.phase, o.toolId, o.status, o.segments.length > 0])
const PAIR = [['endmill', 'em', 'done', true], ['vbit', 'v', 'done', true]]
const cuts = () => ops().map((o) => o.segments)

beforeEach(async () => {
  useToolStore.setState({ tools: [EM, V] })
  usePathsStore.setState({ paths: [shape] })
  useWorkpieceStore.setState({ widthMM: 200, heightMM: 100, thicknessMM: 12, autoFeedEnabled: false })
  useToolpathStore.setState({ operations: [] })
  await tick()
  useTimelineStore.getState().resetToCurrentState()
  await tick()
})

describe('editing an inlay\'s finishing tool', () => {
  for (const role of ['female', 'male'] as const) {
    it(`adds the wall pass to a ${role} made without one, as a new pair would be cut`, async () => {
      await run({ role })
      const pair = cuts()
      useToolpathStore.setState({ operations: [] })
      await run({ role, ...none })
      expect(shown()).toEqual([['endmill', 'em', 'done', true]])
      await run({ role }, ops()[0])
      expect(shown()).toEqual(PAIR)
      expect(ops().map((o) => o.linkedOpId)).toEqual([ops()[1].id, ops()[0].id])
      expect(cuts()).toEqual(pair)
    })

    for (const row of [0, 1]) {
      it(`takes the wall pass off a ${role} whichever of its rows was opened (${row ? 'V-bit' : 'end mill'})`, async () => {
        await run({ role, ...none })
        const solo = cuts()
        useToolpathStore.setState({ operations: [] })
        await run({ role })
        useUIStore.setState({ requestEditOpId: null })
        const kept = ops()[0].id
        await run({ role, ...none }, ops()[row])
        expect(shown()).toEqual([['endmill', 'em', 'done', true]])
        expect([ops()[0].id, ops()[0].linkedOpId]).toEqual([kept, undefined])
        expect(cuts()).toEqual(solo)
        // The form stays open, on the operation that is left.
        expect(useUIStore.getState().requestEditOpId).toBe(row ? kept : null)
      })
    }
  }

  it('is one undo step when the wall pass is taken off, that brings both halves back', async () => {
    await run({})
    usePathsStore.getState().addPaths([{ ...shape, id: 'later' }])
    await tick()
    const steps = useTimelineStore.getState().events.length
    await run(none, ops()[0])
    expect(useTimelineStore.getState().events.length - steps).toBe(1)
    useTimelineStore.getState().undo()
    await tick()
    expect(ops().map((o) => [o.phase, o.vbitToolId])).toEqual([['endmill', 'v'], ['vbit', 'v']])
    expect(ops().map((o) => o.linkedOpId)).toEqual([ops()[1].id, ops()[0].id])
  })

  it('is one undo step, that puts the old inlay back', async () => {
    await run(none)
    // Something since, so the edit cannot hide by joining the step that made the inlay.
    usePathsStore.getState().addPaths([{ ...shape, id: 'later' }])
    await tick()
    const steps = useTimelineStore.getState().events.length
    await run({}, ops()[0])
    expect(useTimelineStore.getState().events.length - steps).toBe(1)
    useTimelineStore.getState().undo()
    await tick()
    expect(ops().map((o) => [o.phase, o.vbitToolId, o.linkedOpId])).toEqual([['endmill', INLAY_NO_FINISH, undefined]])
  })

  it('changes nothing about how many there are when only a setting is edited', async () => {
    await run({})
    const ids = ops().map((o) => o.id)
    await run({ pocketDepthMM: 4 }, ops()[1])
    expect(ops().map((o) => [o.id, o.pocketDepthMM, o.status])).toEqual(ids.map((id) => [id, 4, 'done']))
  })
})
