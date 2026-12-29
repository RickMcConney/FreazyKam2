import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_ROTARY, rotaryBox } from '../cam/rotary'
import type { OriginPosition } from '../cam/machineFrame'
import { getMultiBBox } from '../canvas/selectionUtils'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useUIStore } from '../store/uiStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { completeDxfImport } from './importFile'
import { freeSpot, IMPORT_GAP_MM as GAP, placeImported, type Box } from './importPlacement'

const stock = { widthMM: 300, heightMM: 200 }
const box = (x: number, y: number, w: number, h: number): Box => ({ minX: x, minY: y, maxX: x + w, maxY: y + h })
const spot = (w: number, h: number, taken: Box[] = [], origin: OriginPosition = 'bottom-left', skip?: { col: number; row: number }) =>
  freeSpot({ width: w, height: h }, taken, stock, origin, skip)
/** Put drawings of one size down one after the other. */
const fill = (n: number, w: number, h: number, origin: OriginPosition = 'bottom-left') => {
  const taken: Box[] = []
  return Array.from({ length: n }, () => {
    const s = spot(w, h, taken, origin)
    taken.push(box(s.x, s.y, w, h))
    return [s.x, s.y, s.cell.col, s.cell.row]
  })
}

describe('freeSpot', () => {
  it.each<[OriginPosition, number, number]>([
    ['bottom-left', 0, 0], ['bottom-center', 100, 0], ['bottom-right', 200, 0],
    ['mid-left', 0, 75], ['center', 100, 75], ['mid-right', 200, 75],
    ['top-left', 0, 150], ['top-center', 100, 150], ['top-right', 200, 150],
  ])('lies against a %s origin', (origin, x, y) => {
    expect(spot(100, 50, [], origin)).toEqual({ x, y, cell: { col: 0, row: 0 } })
  })

  it('goes along the row, then a row further, then to the next sheet', () => {
    expect(fill(5, 140, 90)).toEqual([[0, 0, 0, 0], [150, 0, 0, 0], [0, 100, 0, 0], [150, 100, 0, 0], [0, -250, 0, 1]])
  })

  it('goes away from the origin whichever corner that is', () => {
    expect(fill(3, 140, 90, 'top-right')).toEqual([[160, 110, 0, 0], [10, 110, 0, 0], [160, 10, 0, 0]])
  })

  it('goes on either side of a drawing in the middle', () => {
    expect(fill(3, 80, 50, 'center').map(([x]) => x).sort((a, b) => a - b)).toEqual([20, 110, 200])
  })

  it('passes a space too narrow for it, and takes one just wide enough', () => {
    expect(spot(50, 20, [box(0, 0, 20, 20), box(89, 0, 20, 20)])).toMatchObject({ x: 119, y: 0 })
    expect(spot(50, 20, [box(0, 0, 20, 20), box(90, 0, 20, 20)])).toMatchObject({ x: 30, y: 0 })
  })

  it('stays at the origin when what is there is further along', () => {
    expect(spot(50, 20, [box(100, 0, 20, 20), box(0, 100, 20, 20)])).toMatchObject({ x: 0, y: 0 })
  })

  it('passes over the back of a double-sided board', () => {
    const full = [box(0, 0, 300, 200)]
    expect(spot(50, 50, full).cell).toEqual({ col: 0, row: 1 })
    expect(spot(50, 50, full, 'bottom-left', { col: 0, row: 1 }).cell).toEqual({ col: 1, row: 0 })
  })

  it('lays a drawing larger than the stock against the origin, clear of everything', () => {
    expect(spot(900, 500)).toMatchObject({ x: 0, y: 0 })
    const s = spot(900, 50, [box(200, 0, 50, 50)])
    expect(s).toMatchObject({ x: 0, y: -250 })
  })

  it('is quick on a crowded sheet', () => {
    const taken = Array.from({ length: 900 }, (_, i) => box((i % 30) * 10, Math.floor(i / 30) * 6.5, 5, 4))
    const t = performance.now()
    expect(spot(50, 50, taken).cell).toEqual({ col: 0, row: 1 })
    expect(performance.now() - t).toBeLessThan(2000)
  })
})

const rect = (id: string, x: number, y: number, w: number, h: number, over: Partial<ImportedPath> = {}): ImportedPath =>
  ({ id, name: id, d: `M${x},${y} L${x + w},${y} L${x + w},${y + h} L${x},${y + h} Z`, visible: true, color: '#fff', ...over })
const at = (paths: ImportedPath[]) => { const b = getMultiBBox(paths.map((p) => p.d))!; return [b.minX, b.minY] }

beforeEach(() => {
  usePathsStore.setState({ paths: [], selectedIds: [] })
  useWorkpieceStore.setState({ ...stock, origin: 'bottom-left', rotary: null, doubleSided: null })
})

describe('placeImported', () => {
  it('moves the paths as one', () => {
    const paths = [rect('a', 500, 500, 10, 10), rect('b', 530, 520, 10, 10)]
    placeImported(paths)
    expect([at([paths[0]]), at([paths[1]])]).toEqual([[0, 0], [30, 20]])
  })

  it('does not land between the parts of a group, but does pass over what is hidden', () => {
    const group = [rect('a', 0, 0, 10, 10, { groupId: 'g' }), rect('b', 100, 0, 10, 10, { groupId: 'g' })]
    usePathsStore.setState({ paths: group })
    const one = [rect('n', 0, 0, 20, 10)]
    placeImported(one)
    expect(at(one)).toEqual([110 + GAP, 0])
    usePathsStore.setState({ paths: group.map((p) => ({ ...p, hidden: true })) })
    placeImported(one)
    expect(at(one)).toEqual([0, 0])
  })

  it('counts a group on two sheets on each of them, not over the space between', () => {
    usePathsStore.setState({ paths: [rect('a', 0, 0, 10, 10, { groupId: 'g' }), rect('b', 350, 0, 10, 10, { groupId: 'g' })] })
    const one = [rect('n', 0, 0, 20, 10)]
    placeImported(one)
    expect(at(one)).toEqual([10 + GAP, 0])
  })

  it('centres on a bar', () => {
    const rotary = { ...DEFAULT_ROTARY, flat: { ...stock, thicknessMM: 18, origin: 'bottom-left' as const, zOrigin: 'top' as const } }
    const b = rotaryBox(rotary, 'right')
    useWorkpieceStore.setState({ rotary, ...b })
    const one = [rect('n', 0, 0, 20, 10)]
    placeImported(one)
    expect(at(one)).toEqual([(b.widthMM - 20) / 2, (b.heightMM - 10) / 2])
  })
})

describe('importing the same DXF again', () => {
  const dxf = (w: number, h: number) => ['0', 'SECTION', '2', 'ENTITIES', '0', 'LWPOLYLINE', '8', '0', '90', '4', '70', '1',
    ...[[40, 40], [40 + w, 40], [40 + w, 40 + h], [40, 40 + h]].flatMap(([x, y]) => ['10', `${x}`, '20', `${y}`]), '0', 'ENDSEC', '0', 'EOF'].join('\n')
  const imported = (w: number, h: number) => {
    const r = completeDxfImport(dxf(w, h), 'part', 'mm')
    return { at: at(usePathsStore.getState().paths.filter((p) => r.pathIds.includes(p.id))), problem: r.problem }
  }
  it('puts it beside the first, and says so when it has to go on another sheet', () => {
    expect(imported(100, 150)).toEqual({ at: [0, 0], problem: undefined })
    expect(imported(100, 150)).toEqual({ at: [110, 0], problem: undefined })
    const third = imported(100, 150)
    expect(third.at).toEqual([0, -250])
    expect(third.problem).toContain('Sheet 2')
    expect(useUIStore.getState().statusMessage?.text).toContain('Sheet 2')
  })
})
