import { describe, it, expect } from 'vitest'
import { toolRuns, groupedByTool, sameOrder, reorderedFor, groupBySheet, clearingFirst, batchGroups } from './operationsOrder'
import type { AnyOperation } from '../store/toolpathStore'

/** Tool changes the program makes, as the Program list counts them: one fewer than its runs. */
const toolChangeCount = (ops: AnyOperation[]) => Math.max(0, toolRuns(ops).length - 1)

// Only id + toolId matter to the ordering maths; the rest satisfies PocketOperation.
const op = (id: string, toolId: string): AnyOperation => ({
  id, name: id, type: 'pocket', toolId, status: 'done', segments: [], color: '#f00', visible: true,
  pathId: `p-${id}`, islandIds: [], depthMM: 2, stepDownMM: 1, stepoverPercent: 40,
  passAngleDeg: 0, direction: 'climb', strategy: 'raster', rampIn: false,
})

const ids = (ops: AnyOperation[]) => ops.map((o) => o.id).join(' ')

describe('toolRuns', () => {
  it('splits on every tool change, not by tool id', () => {
    // The case the Paths panel hides: it groups A with A and shows two groups, while the
    // machine changes tools three times.
    const ops = [op('a1', 'A'), op('b1', 'B'), op('a2', 'A')]
    expect(toolRuns(ops).map((r) => r.toolId)).toEqual(['A', 'B', 'A'])
    expect(toolChangeCount(ops)).toBe(2)
  })

  it('merges consecutive same-tool ops into one run', () => {
    const ops = [op('a1', 'A'), op('a2', 'A'), op('b1', 'B')]
    const runs = toolRuns(ops)
    expect(runs.map((r) => r.rows.length)).toEqual([2, 1])
    expect(toolChangeCount(ops)).toBe(1)
  })

  // Ball nose, a 3D profile roughed with the 6 mm and finished with a taper, a 6 mm cut-out.
  const op3d = (marker: boolean) => ({
    ...op('m', 'taper'), type: 'profile3d', roughingToolId: 'six',
    segments: [{ x: 0, y: 0, z: 5, rapid: true, ...(marker ? { toolChange: 'taper' } : {}) }],
  } as unknown as AnyOperation)

  it('gives a 3D profile that roughs a row in each tool\'s run, and counts the change between', () => {
    const ops = [op('b', 'ball'), op3d(true), op('cut', 'six')]
    const runs = toolRuns(ops)
    expect(runs.map((r) => r.toolId)).toEqual(['ball', 'six', 'taper', 'six'])
    expect(runs.map((r) => r.rows.map((x) => `${x.op.id}:${x.stage ?? ''}`).join())).toEqual(['b:', 'm:rough', 'm:finish', 'cut:'])
    expect(toolChangeCount(ops)).toBe(3)
  })

  it('joins the roughing to a run of the same tool before it', () => {
    expect(toolRuns([op('a', 'six'), op3d(true)]).map((r) => r.rows.length)).toEqual([2, 1])
  })

  it('lists a 3D profile that names a roughing tool but never roughed once, under its finishing tool', () => {
    expect(toolRuns([op3d(false)])).toEqual([{ toolId: 'taper', rows: [{ op: expect.objectContaining({ id: 'm' }) }] }])
  })

  it('a single tool costs no tool changes', () => {
    expect(toolChangeCount([op('a1', 'A'), op('a2', 'A')])).toBe(0)
    expect(toolChangeCount([])).toBe(0)
  })
})

describe('groupedByTool', () => {
  it('makes each tool contiguous, keeping first-appearance and within-tool order', () => {
    const ops = [op('a1', 'A'), op('b1', 'B'), op('a2', 'A'), op('b2', 'B')]
    expect(ids(groupedByTool(ops))).toBe('a1 a2 b1 b2')
    expect(toolChangeCount(groupedByTool(ops))).toBe(1)
  })

  it('leaves an already-grouped program untouched', () => {
    const ops = [op('a1', 'A'), op('a2', 'A'), op('b1', 'B')]
    expect(sameOrder(groupedByTool(ops), ops)).toBe(true)
  })
})

describe('reorderedFor', () => {
  const ops = [op('a', 'A'), op('b', 'B'), op('c', 'C'), op('d', 'D')]

  it('moves an op to the front', () => {
    expect(ids(reorderedFor(ops, ['c'], 0))).toBe('c a b d')
  })

  it('moves an op to the end', () => {
    expect(ids(reorderedFor(ops, ['a'], 4))).toBe('b c d a')
  })

  // The off-by-one this arithmetic exists for: dropping at index 3 means "before d" in
  // the list the operator is looking at, and pulling `a` out first shifts everything left.
  it('drops rightwards land where the indicator was drawn', () => {
    expect(ids(reorderedFor(ops, ['a'], 3))).toBe('b c a d')
    expect(ids(reorderedFor(ops, ['b'], 3))).toBe('a c b d')
  })

  it('dropping either side of its own position is a no-op', () => {
    expect(ids(reorderedFor(ops, ['b'], 1))).toBe('a b c d')
    expect(ids(reorderedFor(ops, ['b'], 2))).toBe('a b c d')
  })

  it('moves a whole run as a block, keeping its internal order', () => {
    const runOps = [op('a1', 'A'), op('a2', 'A'), op('b1', 'B'), op('c1', 'C')]
    expect(ids(reorderedFor(runOps, ['a1', 'a2'], 4))).toBe('b1 c1 a1 a2')
    expect(ids(reorderedFor(runOps, ['a1', 'a2'], 3))).toBe('b1 a1 a2 c1')
  })

  it('gathers a non-contiguous selection at the drop point', () => {
    expect(ids(reorderedFor(ops, ['a', 'c'], 4))).toBe('b d a c')
  })

  it('clamps out-of-range targets instead of dropping ops', () => {
    expect(ids(reorderedFor(ops, ['a'], 99))).toBe('b c d a')
    expect(ids(reorderedFor(ops, ['d'], -5))).toBe('d a b c')
  })

  it('returns the list unchanged when nothing matches', () => {
    expect(reorderedFor(ops, ['nope'], 2)).toBe(ops)
  })

  // Dragging a run onto a same-tool run is how a tool change disappears.
  it('merging two runs of the same tool removes a tool change', () => {
    const split = [op('a1', 'A'), op('b1', 'B'), op('a2', 'A')]
    expect(toolChangeCount(split)).toBe(2)
    expect(toolChangeCount(reorderedFor(split, ['a2'], 1))).toBe(1)
  })
})

describe('groupBySheet', () => {
  // The sheet is read off each op by the caller; here it is the op id's first letter.
  const sheetOf = (o: AnyOperation) => o.id[0]
  const key = (c: string) => c

  it('lists sheets in layout order, not in the order their first op appears', () => {
    const ops = [op('y1', 'A'), op('x1', 'A'), op('y2', 'B')]
    expect(groupBySheet(ops, sheetOf, ['x', 'y'], key).map((g) => g.key)).toEqual(['x', 'y'])
  })

  it('keeps program order inside each sheet — the subsequence that sheet\'s file runs', () => {
    const ops = [op('x1', 'A'), op('y1', 'A'), op('x2', 'B'), op('y2', 'B'), op('x3', 'A')]
    const groups = groupBySheet(ops, sheetOf, ['x', 'y'], key)
    expect(groups.map((g) => ids(g.ops))).toEqual(['x1 x2 x3', 'y1 y2'])
    // Tool changes are per sheet: x is A,B,A (2), y is A,B (1) — not the 4 of the flat list.
    expect(groups.map((g) => toolChangeCount(g.ops))).toEqual([2, 1])
  })

  it('omits empty sheets and keeps an op whose sheet is not in the layout, last', () => {
    const ops = [op('z1', 'A'), op('y1', 'A')]
    expect(groupBySheet(ops, sheetOf, ['x', 'y'], key).map((g) => g.key)).toEqual(['y', 'z'])
  })
})

describe('clearingFirst — a V-carve batch clears every region before the V-bit goes in', () => {
  const half = (id: string, clearPass: boolean, batchId = 'b'): AnyOperation => ({
    ...op(id, clearPass ? 'EM' : 'VB'), type: 'vcarve', batchId, pathId: `p${id.slice(1)}`,
    angleDeg: 60, maxDepthMM: 2, clearPass: clearPass || undefined,
    clearing: { toolId: 'EM', vbitToolId: 'VB', stepDownMM: 1, stepoverPercent: 40 },
  } as unknown as AnyOperation)
  const c = (n: number, b?: string) => half(`c${n}`, true, b)
  const v = (n: number, b?: string) => half(`v${n}`, false, b)

  it('clearing switched on over a finished batch costs one tool change, not two per region', () => {
    const out = clearingFirst([v(1), v(2), v(3), c(1), c(2), c(3)])
    expect(ids(out)).toBe('c1 c2 c3 v1 v2 v3')
    expect(toolChangeCount(out)).toBe(1)
  })

  it('a project saved region by region, and a region added later, come out the same way', () => {
    expect(ids(clearingFirst([c(1), v(1), c(2), v(2)]))).toBe('c1 c2 v1 v2')
    expect(ids(clearingFirst([c(1), c(2), v(1), v(2), c(3), v(3)]))).toBe('c1 c2 c3 v1 v2 v3')
  })

  it('moves nothing else, and never mixes two batches', () => {
    const out = clearingFirst([op('a', 'A'), v(1), op('x', 'X'), c(1), v(2, 'other'), c(2, 'other')])
    expect(ids(out)).toBe('a c1 v1 x c2 v2')
  })

  it('puts a two-tool pocket\'s clearing ahead of all its finishing the same way', () => {
    const p = (id: string, finishHalf: boolean) => ({ ...op(id, finishHalf ? 'small' : 'big'), batchId: 'b', pathId: `p${id.slice(1)}`,
      finishHalf: finishHalf || undefined, finishing: { toolId: 'small', clearToolId: 'big' } } as unknown as AnyOperation)
    expect(ids(clearingFirst([p('c1', false), p('f1', true), p('c2', false), p('f2', true)]))).toBe('c1 c2 f1 f2')
    expect(ids(clearingFirst([op('a', 'A'), op('b', 'B')]))).toBe('a b')
  })

  it('finishes each pocket before starting the next when the finishing tool is the clearing one', () => {
    // 'Same tool': no tool change for the batch order to save, so clear A, finish A, clear B…
    const p = (id: string, finishHalf: boolean, batchId = 'b') => ({ ...op(id, 'big'), type: 'pocket', batchId, pathId: `p${id.slice(1)}`,
      finishHalf: finishHalf || undefined, finishing: { toolId: 'big', clearToolId: 'big' } } as unknown as AnyOperation)
    expect(ids(clearingFirst([p('c1', false), p('c2', false), p('f1', true), p('f2', true)]))).toBe('c1 f1 c2 f2')
    expect(ids(clearingFirst([op('a', 'A'), p('c1', false), p('c2', false), op('x', 'X'), p('f1', true), p('f2', true)]))).toBe('a c1 f1 c2 f2 x')
    const ordered = [p('c1', false), p('f1', true), p('c2', false), p('f2', true)]
    expect(clearingFirst(ordered)).toBe(ordered)
    expect(toolChangeCount(ordered)).toBe(0)
  })

  it('hands back the same array when the order is already right', () => {
    const ops = [c(1), c(2), v(1), v(2)]
    expect(clearingFirst(ops)).toBe(ops)
  })
})

describe('batchGroups — one Generate over several objects is one folder in the Program', () => {
  const b = (id: string, batchId?: string, type = 'pocket') => ({ ...op(id, 'A'), batchId, type }) as AnyOperation
  const keys = (rows: { op: AnyOperation; stage?: 'rough' | 'finish' }[]) => batchGroups(rows).map((g) => g.rows.map((r) => r.op.id).join('+'))
  it('gathers side-by-side operations of one batch, and leaves a lone operation its own row', () => {
    expect(keys([b('a', 'x'), b('b', 'x'), b('c', 'x'), b('d')].map((o) => ({ op: o })))).toEqual(['a+b+c', 'd'])
  })
  it('a batch split by another operation in the cut order is two groups, as the machine cuts it', () => {
    expect(keys([b('a', 'x'), b('d'), b('b', 'x')].map((o) => ({ op: o })))).toEqual(['a', 'd', 'b'])
  })
  it('one batchId over two kinds of operation is two batches, as batchOf has it', () => {
    expect(keys([b('a', 'x', 'pocket'), b('b', 'x', 'profile')].map((o) => ({ op: o })))).toEqual(['a', 'b'])
  })
  it('the rough and finish rows of a two-tool operation stay rows', () => {
    expect(keys([{ op: b('a', 'x'), stage: 'finish' as const }, { op: b('b', 'x'), stage: 'finish' as const }])).toEqual(['a', 'b'])
  })
})
