import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
vi.mock('../cam/regenerate', () => ({ regenerateAll: vi.fn(), regenerateEdited: vi.fn(), regenerateMany: vi.fn(), regenerateAffected: vi.fn(), regenerateAffectedMany: vi.fn() }))
import { installRotarySeat, PIECE_GAP_MM, setRotaryPlace } from './rotarySeat'
import { usePathsStore, bakePathsStep, type ImportedPath } from './pathsStore'
import { useWorkpieceStore } from './workpieceStore'
import { useToolpathStore } from './toolpathStore'
import { createRevolve, planRevolve } from '../tools/revolve'
import { DEFAULT_ROTARY, type RotaryStock } from '../cam/rotary'
import { getBBox } from '../canvas/selectionUtils'
import { useTimelineStore } from '../timeline/timelineStore'
import { buildProjectData } from '../io/projectSave'
import { loadProject } from '../io/projectLoad'

const FLAT = { widthMM: 300, heightMM: 200, thicknessMM: 18, origin: 'bottom-left', zOrigin: 'top' } as const
const BAR: RotaryStock = { ...DEFAULT_ROTARY, flat: { ...FLAT } }
const stl = (id: string): ImportedPath => ({ id, name: id, visible: true, color: '#fff', d: 'M 0 0 L 20 0 L 20 12 L 0 12 Z', stlSrc: id, stlModelBounds: { minX: 0, minY: 0, minZ: 0, maxX: 20, maxY: 12, maxZ: 40 } })
const settle = async () => { vi.setSystemTime(Date.now() + 1000); await Promise.resolve(); await Promise.resolve() }
const paths = () => usePathsStore.getState().paths
const stock = () => useWorkpieceStore.getState()

let off = () => {}
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  usePathsStore.getState().replacePaths([]); useToolpathStore.getState().replaceOperations([])
  useWorkpieceStore.setState({ ...FLAT, rotary: null, machineXDir: 'right', doubleSided: null, tiling: null, bridges: null })
  off = installRotarySeat()
  await settle()
})
afterEach(() => { off(); vi.useRealTimers() })

describe('switching to rotary stock', () => {
  it('takes the board\'s box over, gives it back, and is one undo step each way', async () => {
    stock().setRotary(BAR); await settle()
    expect(stock()).toMatchObject({ widthMM: 200, heightMM: 50, origin: 'mid-left' })
    stock().setWidth(77)
    expect(stock().widthMM).toBe(200)
    useTimelineStore.getState().undo()
    expect(stock()).toMatchObject({ widthMM: 300, heightMM: 200, origin: 'bottom-left', rotary: null })
    useTimelineStore.getState().redo(); await settle()
    stock().setRotary(null)
    expect(stock()).toMatchObject({ ...FLAT, rotary: null })
  })
  it('is saved with the project and comes back', async () => {
    stock().setRotary({ ...BAR, sizeMM: 33, shape: 'square' }); await settle()
    const saved = JSON.parse(JSON.stringify(buildProjectData()))
    stock().setRotary(null)
    loadProject(saved)
    expect(stock().rotary).toMatchObject({ sizeMM: 33, shape: 'square', flat: { widthMM: 300 } })
    expect(stock().heightMM).toBe(33)
  })
})

describe('models on the bar', () => {
  it('are laid along it one after another as they come, centred on it', async () => {
    stock().setRotary(BAR)
    usePathsStore.getState().addPaths([stl('a')]); await settle()
    usePathsStore.getState().addPaths([stl('b')]); await settle()
    expect(paths().map((p) => p.rotaryPlace!.atMM)).toEqual([10 + PIECE_GAP_MM + 20, 10 + PIECE_GAP_MM + 40 + PIECE_GAP_MM + 20])
    for (const p of paths()) expect(getBBox(p.d)).toMatchObject({ cy: 25, width: 40, height: 20 })
  })
  it('slide along when dragged, never off the centreline, and scale by the drag of a side', async () => {
    stock().setRotary(BAR); usePathsStore.getState().addPaths([stl('a')]); await settle()
    bakePathsStep(['a'], { kind: 'translate', dx: 30, dy: 17 }, 'move')
    expect(paths()[0].rotaryPlace!.atMM).toBeCloseTo(74)
    expect(getBBox(paths()[0].d)!.cy).toBeCloseTo(25)
    const b = getBBox(paths()[0].d)!
    bakePathsStep(['a'], { kind: 'scale', sx: 1.5, sy: 1, ax: b.minX, ay: b.minY }, 'scale')
    expect(paths()[0].rotaryPlace!.scale).toBeCloseTo(1.5)
    expect(getBBox(paths()[0].d)!.height).toBeCloseTo(30)
  })
  it('stay centred on a thicker bar, and a turn about it is one undo step', async () => {
    stock().setRotary(BAR); usePathsStore.getState().addPaths([stl('a')]); await settle()
    stock().setRotary({ ...stock().rotary!, sizeMM: 80 }); await settle()
    expect(getBBox(paths()[0].d)!.cy).toBeCloseTo(40)
    setRotaryPlace('a', { turnDeg: 30 }); await settle()
    expect(paths()[0].rotaryPlace!.turnDeg).toBe(30)
    useTimelineStore.getState().undo()
    expect(paths()[0].rotaryPlace!.turnDeg).toBe(0)
  })
  it('lie flat again, seen from above, back on a board', async () => {
    stock().setRotary(BAR); usePathsStore.getState().addPaths([stl('a')]); await settle()
    stock().setRotary(null)
    expect(paths()[0].rotaryPlace).toBeUndefined()
    expect(getBBox(paths()[0].d)).toMatchObject({ cx: 150, cy: 100, width: 20, height: 12 })
  })
})

describe('a revolved model', () => {
  const line = (d: string): ImportedPath => ({ id: 'l', name: 'l', visible: true, color: '#fff', d })
  it('is made where its line is drawn, follows the line, and stays its size on a thicker bar', async () => {
    stock().setRotary(BAR); usePathsStore.getState().addPaths([line('M 40 35 L 90 35')]); await settle()
    const made = createRevolve(paths()); await settle()
    if ('error' in made) throw new Error(made.error)
    const model = () => paths().find((p) => p.id === made.model.id)!
    expect(getBBox(model().d)).toMatchObject({ minX: 40, maxX: 90, height: 20 })
    usePathsStore.getState().batchUpdatePaths([{ id: 'l', d: 'M 40 40 L 90 40' }]); await settle()
    expect(getBBox(model().d)!.height).toBeCloseTo(30)
    stock().setRotary({ ...stock().rotary!, sizeMM: 80 }); await settle()
    expect(getBBox(model().d)).toMatchObject({ height: 30, cy: 40 })
    expect(getBBox(paths().find((p) => p.id === 'l')!.d)!.cy).toBeCloseTo(55)
  })
  it('needs rotary stock and one drawn line', () => {
    expect(planRevolve([line('M 0 0 L 9 0')])).toMatchObject({ error: expect.stringMatching(/rotary stock/) })
    stock().setRotary(BAR)
    expect(planRevolve([])).toMatchObject({ error: expect.stringMatching(/Select the line/) })
    expect(planRevolve([stl('a')])).toMatchObject({ error: expect.stringMatching(/drawn line/) })
  })
})
