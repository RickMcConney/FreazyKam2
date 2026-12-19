import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../cam/regenerate')

import { weldPaths } from './weldOp'
import { createWeld } from './pathToolActions'
import { flattenPath } from '../cam/pathFlattener'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'

const area = (d: string) => {
  const r = flattenPath(d, 0.001)[0]
  let a = 0
  for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1] }
  return Math.abs(a / 2)
}
const line = (x1: number, y1: number, x2: number, y2: number) => `M${x1},${y1} L${x2},${y2}`
/** Four loose sides of a square, drawn out of order and in mixed directions. */
const square = (x: number, y: number, s = 10) => [
  line(x, y, x + s, y), line(x, y + s, x + s, y + s), line(x + s, y, x + s, y + s), line(x, y, x, y + s),
]

describe('weldPaths', () => {
  it('joins loose lines into one closed shape, whatever order and direction they were drawn in', () => {
    const r = weldPaths(square(0, 0), 0.5)
    expect(r.shapes).toHaveLength(1)
    expect(r.shapes[0].d).toMatch(/Z$/)
    expect(r.shapes[0].d.match(/L/g)).toHaveLength(3)
    expect(area(r.shapes[0].d)).toBeCloseTo(100, 6)
    expect(r.openLeft).toBe(0)
  })

  it('makes a shape for each outline the selection holds', () => {
    const r = weldPaths([...square(0, 0), ...square(50, 0)], 0.5)
    expect(r.shapes.map((s) => area(s.d))).toEqual([100, 100])
  })

  it('keeps two squares that share a corner as two shapes', () => {
    // Drawn turn about, so the ends at the shared corner pair up across the two squares.
    const a = square(0, 0), b = square(10, 10)
    const r = weldPaths([a[1], b[0], a[2], b[3], a[0], a[3], b[1], b[2]], 0.5)
    expect(r.shapes.map((s) => area(s.d))).toEqual([100, 100])
  })

  it('joins ends up to the gap and not past it, and says what the next gap is', () => {
    const sides = [line(0, 0, 10, 0), line(10.4, 0, 10, 10), line(10, 10, 0, 10), line(0, 10, 0, 0)]
    expect(weldPaths(sides, 0.5).shapes).toHaveLength(1)
    const r = weldPaths(sides, 0.3)
    expect(r.shapes).toHaveLength(0)
    expect(r.openLeft).toBe(4)
    expect(r.nextGapMM).toBeCloseTo(0.4, 6)
  })

  it('leaves a stray line alone even when it is the nearest end to a corner', () => {
    const sides = [line(0, 0, 10, 0), line(10.4, 0, 10, 10), line(10, 10, 0, 10), line(0, 10, 0, 0)]
    const r = weldPaths([line(10, 0, 30, -20), ...sides], 0.5)
    expect(r.shapes).toHaveLength(1)
    expect(r.shapes[0].from).toEqual([1, 2, 3, 4])
    expect(r.rest.has(0)).toBe(false)
    expect(r.openLeft).toBe(1)
  })

  it('closes a single path whose own ends nearly meet', () => {
    const r = weldPaths(['M0,0 L10,0 L10,10 L0.2,0.2'], 0.5)
    expect(r.shapes).toHaveLength(1)
  })

  it('does not close a dash shorter than the gap, or two strokes side by side', () => {
    expect(weldPaths([line(0, 0, 0.4, 0)], 0.5).shapes).toHaveLength(0)
    expect(weldPaths([line(0, 0, 10, 0), line(0, 0.4, 10, 0.4)], 0.5).shapes).toHaveLength(0)
  })

  it('takes a side that was drawn twice only once', () => {
    const r = weldPaths([...square(0, 0), line(10, 0, 0, 0)], 0.5)
    expect(r.shapes).toHaveLength(1)
    expect(area(r.shapes[0].d)).toBeCloseTo(100, 6)
    expect([...r.rest.values()]).toEqual([null, null, null, null, null])
  })

  it('keeps an arc an arc, bulging the way it was drawn when it is walked backwards', () => {
    // A 10 x 10 square with a half circle of r 5 on its right, the arc drawn either way round.
    const sides = [line(10, 0, 0, 0), line(0, 0, 0, 10), line(0, 10, 10, 10)]
    const want = 100 + (Math.PI * 25) / 2
    for (const arc of ['M10,0 A5,5,0,0,1,10,10', 'M10,10 A5,5,0,0,0,10,0']) {
      const r = weldPaths([...sides, arc], 0.5)
      expect(r.shapes).toHaveLength(1)
      expect(r.shapes[0].d).toContain('A5,5')
      expect(area(r.shapes[0].d)).toBeCloseTo(want, 1)
    }
  })

  it('moves an arc no further than the gap it closes', () => {
    // A half circle 0.4 too big at each end for the lines it meets: kept at its old radius,
    // the moved ends would turn it into a bulge 1.5 mm shallower.
    const r = weldPaths([line(10, 0, 0, 0), line(0, 0, 0, 10), line(0, 10, 10, 10), 'M10,-0.4 A5.4,5.4,0,0,1,10,10.4'], 0.5)
    const right = Math.max(...flattenPath(r.shapes[0].d, 0.001)[0].map((p) => p[0]))
    expect(Math.abs(right - 15.4)).toBeLessThan(0.4)
  })

  it('closes a circle with a small break without changing its size', () => {
    const r = weldPaths(['M10,0 A10,10,0,1,1,9.999,-0.3'], 0.5)
    expect(r.shapes).toHaveLength(1)
    expect(area(r.shapes[0].d)).toBeCloseTo(Math.PI * 100, 0)
  })

  it('makes no second shape of lines that retrace a closed one, and uses the lines up', () => {
    const closed = 'M0,0 L10,0 L10,10 L0,10 Z'
    for (const r of [weldPaths([closed, ...square(0, 0)], 0.5), weldPaths(square(0, 0), 0.5, [closed])]) {
      expect(r.shapes).toHaveLength(0)
      expect(r.retraced).toBe(1)
      expect([...r.rest.values()]).toEqual([null, null, null, null])
      expect(r.openLeft).toBe(0)
    }
    // A different shape in the same place is not a retrace.
    expect(weldPaths([closed, ...square(0, 0, 9)], 0.5).shapes).toHaveLength(1)
  })

  it('makes one shape of an outline drawn twice with its sides broken up differently', () => {
    const again = [line(0, 0, 4, 0), line(4, 0, 10, 0), line(10, 0, 10, 10), line(10, 10, 0, 10), 'M0,10 L0,5 L0,0']
    const r = weldPaths([...square(0, 0), ...again], 0.5)
    expect(r.shapes).toHaveLength(1)
    expect(r.rest.size).toBe(9)
  })

  it('clears an open line lying along the new shape, not one that leaves it', () => {
    const r = weldPaths([...square(0, 0), line(2, 0, 7, 0), line(2, 0, 7, 3)], 0.5)
    expect(r.rest.get(4)).toBeNull()
    expect(r.rest.has(5)).toBe(false)
  })

  it('leaves closed paths out of it', () => {
    const r = weldPaths(['M0,0 L10,0 L10,10 Z'], 0.5)
    expect(r).toMatchObject({ shapes: [], openLeft: 0 })
  })
})

describe('createWeld', () => {
  const path = (id: string, d: string, extra: Partial<ImportedPath> = {}): ImportedPath =>
    ({ id, name: id, d, visible: true, color: '#000', ...extra })
  beforeEach(() => usePathsStore.setState({ paths: [], selectedIds: [] }))

  it('replaces the joined paths with the shape and keeps the ones that did not join', () => {
    const paths = [...square(0, 0).map((d, i) => path(`s${i}`, d, { layer: 'CUT' })), path('stray', line(50, 50, 60, 60))]
    usePathsStore.setState({ paths, selectedIds: paths.map((p) => p.id) })
    const r = createWeld(paths, 0.5)
    expect(r).toHaveProperty('paths')
    const now = usePathsStore.getState()
    expect(now.paths).toHaveLength(2)
    expect(now.paths[0].id).toBe('stray')
    expect(now.paths[1].layer).toBe('CUT')
    expect(now.paths[1].weldBatch).toBeTruthy()
    expect(now.selectedIds).toEqual([now.paths[1].id, 'stray'])
  })

  it('keeps the strokes of a compound path that were not used', () => {
    const [a, b, c, d] = square(0, 0)
    const paths = [path('compound', `${a} ${line(50, 50, 60, 60)}`), path('b', b), path('c', c), path('d', d)]
    usePathsStore.setState({ paths })
    createWeld(paths, 0.5)
    const now = usePathsStore.getState().paths
    expect(now.map((p) => p.id)[0]).toBe('compound')
    expect(now).toHaveLength(2)
    expect(now[0].d).toBe('M50,50 L60,60')
  })

  it('selects the closed shape the lines retraced, in place of making another', () => {
    const paths = [path('closed', 'M0,0 L10,0 L10,10 L0,10 Z'), ...square(0, 0).map((d, i) => path(`s${i}`, d))]
    usePathsStore.setState({ paths, selectedIds: ['s0', 's1', 's2', 's3'] })
    createWeld(paths.slice(1), 0.5)
    const now = usePathsStore.getState()
    expect(now.paths.map((p) => p.id)).toEqual(['closed'])
    expect(now.selectedIds).toEqual(['closed'])
  })

  it('changes nothing when no shape closes', () => {
    const paths = [path('a', line(0, 0, 10, 0))]
    usePathsStore.setState({ paths })
    expect(createWeld(paths, 0.5)).toHaveProperty('error')
    expect(usePathsStore.getState().paths).toEqual(paths)
  })
})
