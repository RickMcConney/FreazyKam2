import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
// A block 20 x 12 across and 60 long: it reaches hypot(10, 6) from the centreline.
vi.mock('../importers/stlImporter', async (real) => ({ ...await real<object>(), decodeStlMesh: () => ({ indices: null,
  positions: new Float32Array([0, 0, 0, 20, 12, 60, 20, 0, 0, 0, 12, 60, 0, 0, 60, 20, 12, 0]) }) }))
vi.mock('../cam/regenerate', () => ({ regenerateEdited: vi.fn(), regenerateMany: vi.fn(), regenerateAffected: vi.fn(), regenerateAffectedMany: vi.fn() }))
import { fitStockToParts, stockFit, fitBlocker, barFit, fitBarToModels } from './fitStock'
import { installRotarySeat } from '../store/rotarySeat'
import { DEFAULT_ROTARY, type RotaryStock } from '../cam/rotary'
import { regenerateMany } from '../cam/regenerate'
import { getMultiBBox } from '../canvas/selectionUtils'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useTimelineStore } from '../timeline/timelineStore'

const box = (id: string, x: number, y: number, w: number, h: number, over: Partial<ImportedPath> = {}) =>
  ({ id, name: id, d: `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`, visible: true, color: '#fff', ...over }) as ImportedPath
const settle = async () => { vi.setSystemTime(Date.now() + 1000); await Promise.resolve(); await Promise.resolve() }
const bounds = () => getMultiBBox(usePathsStore.getState().paths.filter((p) => p.visible).map((p) => p.d))!
const size = () => { const { widthMM, heightMM } = useWorkpieceStore.getState(); return [widthMM, heightMM] }

describe('Fit to parts', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    usePathsStore.getState().replacePaths([]); useToolpathStore.getState().replaceOperations([])
    useWorkpieceStore.setState({ widthMM: 300, heightMM: 200, bridges: null, rotary: null, doubleSided: null, tiling: null, units: 'mm' })
    await settle()
  })
  afterEach(() => { vi.useRealTimers() })

  it('makes the stock the parts and the margin, with the parts inside it, and one undo puts both back', async () => {
    usePathsStore.getState().addPaths([box('a', -40, 30, 50, 20), box('b', 60, 90, 40, 40)]); await settle()
    const was = bounds(), steps = useTimelineStore.getState().cursor
    expect(fitStockToParts(10)).toBe(true); await settle()
    expect(size()).toEqual([160, 120])
    expect(bounds()).toMatchObject({ minX: 10, minY: 10, maxX: 150, maxY: 110 })
    expect(useTimelineStore.getState().cursor).toBe(steps + 1)
    useTimelineStore.getState().undo()
    expect(size()).toEqual([300, 200]); expect(bounds()).toEqual(was)
    useTimelineStore.getState().redo()
    expect(size()).toEqual([160, 120]); expect(bounds().minX).toBe(10)
  })
  it('is one undo too when the parts already lie where they should', async () => {
    usePathsStore.getState().addPaths([box('a', 10, 10, 50, 20)]); await settle()
    fitStockToParts(10); await settle()
    expect(size()).toEqual([70, 40])
    expect(fitStockToParts(10)).toBe(false)
    useTimelineStore.getState().undo()
    expect(size()).toEqual([300, 200]); expect(usePathsStore.getState().paths).toHaveLength(1)
  })
  it('does not count a hidden part, but moves it along', () => {
    const paths = [box('a', 20, 20, 10, 10), box('h', 500, 500, 10, 10, { visible: false })]
    expect(stockFit(paths, 5, 'mm')).toEqual({ widthMM: 20, heightMM: 20, dx: -15, dy: -15 })
    usePathsStore.getState().addPaths(paths); fitStockToParts(5)
    expect(getMultiBBox([usePathsStore.getState().paths[1].d])!.minX).toBe(485)
  })
  it('rounds the board up to the next 10 mm, or half inch in inches, with the parts in the middle', async () => {
    const paths = [box('a', 0, 0, 53, 20)]
    expect(stockFit(paths, 10, 'mm')).toEqual({ widthMM: 80, heightMM: 40, dx: 13.5, dy: 10 })
    expect(stockFit(paths, 10, 'in')).toMatchObject({ widthMM: 76.2, heightMM: 50.8 })
    expect(stockFit([box('i', 0, 0, 25.4, 12.7)], 12.7, 'in')).toMatchObject({ widthMM: 50.8, heightMM: 38.1 })
    usePathsStore.getState().addPaths(paths); useWorkpieceStore.setState({ units: 'in' }); await settle()
    fitStockToParts(10); await settle()
    expect(size()).toEqual([76.2, 50.8])
    expect(fitStockToParts(10)).toBe(false)
  })
  it('takes hand-placed holes and holding strips along', async () => {
    usePathsStore.getState().addPaths([box('a', 100, 100, 50, 50)])
    useToolpathStore.getState().addOperations([{ type: 'drill', name: 'd', toolId: 't', drillMode: 'peck', points: [{ x: 110, y: 120 }], depthMM: 5 } as never])
    useWorkpieceStore.setState({ bridges: { lines: [{ x1: 100, y1: 110, x2: 80, y2: 110 }], widthMM: 5, heightMM: 2, pathIds: ['a'] } }); await settle()
    fitStockToParts(10)
    expect((useToolpathStore.getState().operations[0] as { points: unknown }).points).toEqual([{ x: 20, y: 30 }])
    expect(useWorkpieceStore.getState().bridges!.lines[0]).toMatchObject({ x1: 10, y1: 20, x2: -10, y2: 20 })
  })
  it('refuses while something is tied to the stock as it is, saying what', () => {
    expect(fitBlocker({ doubleSided: null, tiling: null }, [{ from: { kind: 'stock' }, to: { kind: 'path' } }], [])).toMatch(/constrained to the edges/)
    expect(fitBlocker({ doubleSided: {}, tiling: null }, [], [])).toMatch(/double-sided/)
    expect(fitBlocker({ doubleSided: null, tiling: null }, [{ from: { kind: 'path' }, to: { kind: 'path' } }], [])).toBeNull()
  })
})

describe('Fit to parts on a rotary bar', () => {
  const FLAT = { widthMM: 300, heightMM: 200, thicknessMM: 18, origin: 'bottom-left', zOrigin: 'top' } as const
  const BAR: RotaryStock = { ...DEFAULT_ROTARY, lengthMM: 400, sizeMM: 80, flat: { ...FLAT } }
  const model = (id: string, atMM: number, over: Partial<ImportedPath> = {}): ImportedPath => ({ ...box(id, atMM - 30, 30, 60, 20),
    stlSrc: 'block', stlModelBounds: { minX: 0, minY: 0, minZ: 0, maxX: 20, maxY: 12, maxZ: 60 },
    rotaryPlace: { up: 'z+', turnDeg: 0, scale: 1, atMM, across: true }, ...over }) as ImportedPath
  const at = () => usePathsStore.getState().paths.map((p) => p.rotaryPlace!.atMM)
  let off = () => {}
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    usePathsStore.getState().replacePaths([]); useToolpathStore.getState().replaceOperations([])
    useWorkpieceStore.setState({ rotary: null, doubleSided: null, tiling: null, bridges: null, units: 'mm' })
    useWorkpieceStore.getState().setRotary(BAR); await settle()
    off = installRotarySeat()
    vi.mocked(regenerateMany).mockClear()
  })
  afterEach(() => { off(); vi.useRealTimers() })

  it('is as thick as the farthest corner needs as it turns, and as long as the pieces, the held ends and the room at each, rounded up', () => {
    const f = barFit([model('a', 200), model('b', 280)], BAR, 2, 'mm')!
    expect(f.sizeMM).toBe(30) // 2 * (hypot(10, 6) + 2) = 27.3
    expect(f.lengthMM).toBe(190) // 10 + 14 + 140 + 14 + 10 = 188
    expect(barFit([model('a', 200), model('b', 280)], BAR, 2, 'in')).toMatchObject({ sizeMM: 38.1, lengthMM: 190.5 })
    expect(f.shiftMM).toBeCloseTo(24 - 170, 6)
  })
  it('is only as thick as the faces need on a square bar, and more when the model is turned to its corners', () => {
    const square = { ...BAR, shape: 'square' as const }
    expect(barFit([model('a', 200)], square, 0, 'mm')!.sizeMM).toBe(20)
    const turned = model('a', 200); turned.rotaryPlace = { ...turned.rotaryPlace!, turnDeg: 45 }
    expect(barFit([turned], square, 0, 'mm')!.sizeMM).toBe(30) // 32 * SQRT1_2 = 22.6
  })
  it('follows a model that is scaled, leaves out a hidden one, and gives a free end only the margin', () => {
    const big = model('a', 200); big.rotaryPlace = { ...big.rotaryPlace!, scale: 2 }
    expect(barFit([big, model('h', 390, { visible: false })], BAR, 0, 'mm')!.sizeMM).toBe(50) // 4 * hypot(10, 6) = 46.6
    expect(barFit([model('a', 200)], { ...BAR, tailstock: false }, 2, 'mm')!.lengthMM).toBe(90) // 10 + 14 + 60 + 2 = 86
    expect(barFit([], BAR, 2, 'mm')).toBeNull()
  })
  it('moves the models and resizes the bar as one undo step, each still centred on it', async () => {
    usePathsStore.getState().addPaths([model('a', 200), model('b', 280)]); await settle()
    const steps = useTimelineStore.getState().cursor
    expect(fitBarToModels(2)).toBe(true); await settle()
    const { rotary, widthMM, heightMM } = useWorkpieceStore.getState()
    expect(at()).toEqual([54, 134])
    expect([widthMM, heightMM]).toEqual([rotary!.lengthMM, rotary!.sizeMM])
    for (const p of usePathsStore.getState().paths) expect(getMultiBBox([p.d])!.cy).toBeCloseTo(rotary!.sizeMM / 2, 3)
    expect(useTimelineStore.getState().cursor).toBe(steps + 1)
    expect(fitBarToModels(2)).toBe(false)
    useTimelineStore.getState().undo()
    expect(at()).toEqual([200, 280]); expect(useWorkpieceStore.getState().rotary).toMatchObject({ lengthMM: 400, sizeMM: 80 })
    useTimelineStore.getState().redo()
    expect(at()).toEqual([54, 134]); expect(useWorkpieceStore.getState().rotary!.lengthMM).toBe(190)
  })
  it('makes the carve again itself when only the models moved, since the bar did not call for it', async () => {
    usePathsStore.getState().addPaths([model('a', 54)]); await settle()
    fitBarToModels(2); await settle()
    usePathsStore.getState().replacePaths([model('a', 64)])
    useToolpathStore.getState().replaceOperations([{ id: 'r', type: 'rotary3d', name: 'r', toolId: 't', segments: [], status: 'done', visible: true } as never]); await settle()
    expect(fitBarToModels(2)).toBe(true)
    expect(at()).toEqual([54])
    expect(vi.mocked(regenerateMany).mock.lastCall![0]).toMatchObject([{ id: 'r' }])
  })
})
