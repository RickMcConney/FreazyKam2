// When the Generate button has something to do: what a Generate would WRITE against what the
// operations already say. A wrong "nothing" leaves the user no way to rebuild a toolpath, so
// every doubt has to read as a reason.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { generateReason, type FormGenerateArgs } from './batchGenerate'
import { useToolpathStore, type AnyOperation } from '../store/toolpathStore'
import { useToolStore, type Tool } from '../store/toolStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { toolShapesOf } from '../cam/toolShapes'

vi.mock('../cam/regenerate', () => ({
  regenerateAffectedMany: vi.fn(), regenerateAffected: vi.fn(), regenerateMany: vi.fn(),
  regenerateOperation: vi.fn(), regenerateAll: vi.fn(), regenerateEdited: vi.fn(),
}))

const TOOL: Tool = { id: 't', name: 't', type: 'endmill', diameterMM: 6, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }
const SETTINGS = { toolId: 't', depthMM: 5, stepDownMM: 2, rampIn: true, startFrom: { mode: 'auto' } }
const live = () => useToolpathStore.getState().operations[0]
const patch = (u: Record<string, unknown>) => useToolpathStore.setState({ operations: [{ ...live(), ...u } as AnyOperation] })
const args = (settings: Record<string, unknown> = {}, over: Partial<FormGenerateArgs> = {}): FormGenerateArgs => ({
  settings: { ...SETTINGS, ...settings }, editOp: live(),
  items: [{ key: 'p', name: 'Profile: p', op: live(), fields: { pathId: 'p' } }],
  session: { liveOpId: () => undefined, remember: () => {}, forget: () => {} }, ...over,
})

beforeEach(() => {
  useWorkpieceStore.setState({ autoFeedEnabled: true })
  useToolStore.setState({ tools: [TOOL] })
  const op = { id: 'a', name: 'mine', type: 'profile', pathId: 'p', status: 'done', visible: true, color: '', segments: [], ...SETTINGS } as unknown as AnyOperation
  const toolShapes = toolShapesOf(op, new Map([['t', TOOL]]))
  useToolpathStore.setState({ operations: [{ ...op, generatedWith: { safeHeightMM: 5, toolShapes } } as AnyOperation] })
})

describe('the Generate button has nothing to do', () => {
  it('when the form says what the finished toolpath was made with — whatever the operation is called', () => {
    expect(generateReason(args())).toBeNull()
  })

  it('after a feed or spindle override, or a feed edited on the tool: only the G-code reads those', () => {
    patch({ feedPercent: 70, spindlePercent: 90 })
    useToolStore.setState({ tools: [{ ...TOOL, xyFeedMmMin: 500, rpm: 12000, chipLoadMM: 0.02 }] })
    expect(generateReason(args())).toBeNull()
  })

  it('when a typed step-down is put back to auto, though the number typed stays behind it', () => {
    expect(generateReason(args({ stepDownMM: 1.2, stepDownManual: true }))).toBe('settings')
    expect(generateReason(args({ stepDownMM: 1.2, stepDownManual: false }))).toBeNull()
    patch({ finishing: { toolId: 't', stepDownMM: 3 }, clearing: { stepDownMM: 3 }, carveStepMM: 3, carveStepAuto: true, generatedWith: live().generatedWith })
    expect(generateReason(args({
      finishing: { toolId: 't', stepDownMM: 1, stepDownManual: undefined }, clearing: { stepDownMM: 1 }, carveStepMM: 1.5, carveStepAuto: true,
    }))).toBeNull()
    expect(generateReason(args({ carveStepMM: 0, carveStepAuto: false }))).toBe('settings')
  })

  it('when a depth is the same percentage, though it comes to other mm from this operation\'s own start', () => {
    patch({ depthPercent: 100, depthMM: 6 })
    expect(generateReason(args({ depthPercent: 100, depthMM: 12 }))).toBeNull()
    expect(generateReason(args({ depthPercent: 50, depthMM: 12 }))).toBe('settings')
    expect(generateReason(args({ depthPercent: undefined, depthMM: 12 }))).toBe('settings')
  })

  it('when an operation from before a direction could be chosen says nothing, and the form says Mixed', () => {
    expect(generateReason(args({ fillDirection: 'mixed' }))).toBeNull()
    expect(generateReason(args({ fillDirection: 'climb' }))).toBe('settings')
    expect(generateReason(args({ openDirection: 'mixed' }))).toBeNull()
    expect(generateReason(args({ openDirection: 'oneWay' }))).toBe('settings')
    patch({ finishing: { toolId: 't' } })
    expect(generateReason(args({ finishing: { toolId: 't', fillDirection: 'mixed' } }))).toBeNull()
    expect(generateReason(args({ finishing: { toolId: 't', fillDirection: 'climb' } }))).toBe('settings')
    patch({ finishing: undefined, fillDirection: 'climb' })
    expect(generateReason(args({ fillDirection: 'mixed' }))).toBe('settings')
  })

  it('when a depth is typed back in inches', () => {
    expect(generateReason(args({ depthMM: 5 + 1e-12 }))).toBeNull()
  })

  it('for an operation this form has just made, found through its session', () => {
    const made = args({}, { editOp: undefined, items: [{ key: 'p', name: 'x', fields: { pathId: 'p' } }], session: { liveOpId: () => 'a', remember: () => {}, forget: () => {} } })
    expect(generateReason(made)).toBeNull()
  })
})

describe('the Generate button is needed', () => {
  it('when a setting differs, nested ones included', () => {
    expect(generateReason(args({ depthMM: 6 }))).toBe('settings')
    expect(generateReason(args({ startFrom: { mode: 'stock' } }))).toBe('settings')
  })

  it('when the step-down differs with Auto Feeds off: then the number is what is cut', () => {
    useWorkpieceStore.setState({ autoFeedEnabled: false })
    expect(generateReason(args({ stepDownMM: 1.2 }))).toBe('settings')
  })

  it('when an undo changed the operation behind the open form', () => {
    const before = args()
    patch({ depthMM: 3 })
    expect(generateReason(before)).toBe('settings')
  })

  it('when a path joins or leaves', () => {
    expect(generateReason(args({}, { dropIds: ['b'] }))).toBe('paths')
    expect(generateReason(args({}, { items: [...args().items, { key: 'q', name: 'q', fields: { pathId: 'q' } }] }))).toBe('paths')
  })

  it('when the toolpath is out of date, stopped or failed', () => {
    for (const status of ['needs-update', 'error', 'pending']) { patch({ status }); expect(generateReason(args())).toBe('stale') }
  })

  it('when the bit has been given another shape in the library since', () => {
    useToolStore.setState({ tools: [{ ...TOOL, diameterMM: 5.9 }] })
    expect(generateReason(args())).toBe('stale')
  })

  it('when nothing recorded which bit it was cut for: a toolpath from before the stamp', () => {
    patch({ generatedWith: { safeHeightMM: 5 } })
    expect(generateReason(args())).toBe('stale')
  })
})
