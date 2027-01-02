// The order "Group by tool" offers (ops/safeOrder): no part freed too early, few tool changes.
import { describe, it, expect } from 'vitest'
import { proposedOrder, movedIds, type OrderContext } from './safeOrder'
import { toolRuns } from './operationsOrder'
import { isThroughCut } from '../cam/programOps'
import type { AnyOperation, MotionSegment } from '../store/toolpathStore'
import type { ImportedPath } from '../store/pathsStore'
import type { Tool } from '../store/toolStore'

const T = 18
const tool = (id: string, diameterMM = 6): Tool => ({ id, name: id, type: 'endmill', diameterMM, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 })
const tools = [tool('A'), tool('B'), tool('C'), tool('D', 3)]
type Box = [number, number, number, number]
const d = ([x, y, w, h]: Box) => `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`
const round = ([x, y, w, h]: Box, z: number): MotionSegment[] =>
  [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(([X, Y], i) => ({ x: X, y: Y, z: i ? -z : 5, rapid: !i }))

/** A drawing being built: each cut adds its own shape and operation. */
function job() {
  const paths: ImportedPath[] = [], ops: AnyOperation[] = []
  const add = (id: string, toolId: string, box: Box, over: Record<string, unknown>, segments: MotionSegment[]) => {
    const pathId = (over.pathId as string) ?? `p-${id}`
    if (!paths.some((p) => p.id === pathId)) paths.push({ id: pathId, name: pathId, d: d(box), visible: true, color: '#fff' })
    ops.push({ id, name: id, toolId, status: 'done', color: '#fff', visible: true, segments, pathId, startFrom: { mode: 'auto' }, ...over } as unknown as AnyOperation)
  }
  const api = {
    paths, ops,
    pocket: (id: string, t: string, box: Box, depth = 5, over = {}) => { add(id, t, box, { type: 'pocket', islandIds: [], depthMM: depth, ...over }, round([box[0] + 3, box[1] + 3, box[2] - 6, box[3] - 6], depth)); return api },
    out: (id: string, t: string, box: Box, over = {}) => { add(id, t, box, { type: 'profile', side: 'outside', depthMM: T, ...over }, round([box[0] - 3, box[1] - 3, box[2] + 6, box[3] + 6], T)); return api },
    hole: (id: string, t: string, box: Box, over = {}) => { add(id, t, box, { type: 'profile', side: 'inside', depthMM: T, ...over }, round([box[0] + 3, box[1] + 3, box[2] - 6, box[3] - 6], T)); return api },
    drill: (id: string, t: string, x: number, y: number, over = {}) => { add(id, t, [x - 1, y - 1, 2, 2], { type: 'drill', drillMode: 'peck', points: [{ x, y }], depthMM: 8, ...over }, [{ x, y, z: 5, rapid: true }, { x, y, z: -8, rapid: false }]); return api },
    gcode: (id: string) => { ops.push({ id, name: id, type: 'gcode', toolId: 'gcode-import', status: 'done', visible: true, segments: round([0, 0, 5, 5], 1), color: '#fff' } as unknown as AnyOperation); return api },
  }
  return api
}
const ctx = (j: { paths: ImportedPath[] }, over: Partial<OrderContext> = {}): OrderContext => ({
  paths: j.paths, tools, stock: { widthMM: 1000, heightMM: 600 }, thicknessMM: T, sheetOf: () => '0', isRegistration: (o) => o.id.startsWith('reg'), ...over,
})
const offer = (j: ReturnType<typeof job>, over: Partial<OrderContext> = {}) => proposedOrder(j.ops, ctx(j, over))
const ids = (o: AnyOperation[] | undefined) => (o ?? []).map((x) => x.id).join(' ')

const PART: Box = [20, 20, 200, 150]

describe('the order Group by tool offers', () => {
  it('offers nothing for a program that is in order, nor for its own answer', () => {
    const good = job().pocket('p1', 'A', [40, 40, 40, 40]).drill('d1', 'B', 150, 60).out('cut', 'A', PART)
    // Two tool changes that could be one: see the next test. This one has nothing to gain.
    const best = job().drill('d1', 'B', 150, 60).pocket('p1', 'A', [40, 40, 40, 40]).out('cut', 'A', PART)
    expect(offer(best)).toBeNull()
    const o = offer(good)!
    expect(proposedOrder(o.ops, ctx(good))).toBeNull()
  })

  it('puts the through-cut last and still finds the order with one tool change', () => {
    const o = offer(job().pocket('p1', 'A', [40, 40, 40, 40]).drill('d1', 'B', 150, 60).out('cut', 'A', PART))!
    expect(ids(o.ops)).toBe('d1 p1 cut')
    expect(o).toMatchObject({ changesBefore: 2, changesAfter: 1, safer: false })
  })

  it('moves a cut-out behind what it used to free too early, even where that costs a tool change', () => {
    const o = offer(job().pocket('p1', 'A', [40, 40, 40, 40]).out('cut', 'A', PART).drill('d1', 'B', 150, 60).pocket('p2', 'C', [100, 100, 30, 30]))!
    expect(o.ops[o.ops.length - 1].id).toBe('cut')
    expect(o.safer).toBe(true)
    const dear = offer(job().out('cut', 'A', PART).pocket('p1', 'A', [40, 40, 60, 60]).pocket('p2', 'D', [45, 45, 20, 20], 2))!
    expect(ids(dear.ops)).toBe('p1 p2 cut')
    expect(dear).toMatchObject({ changesBefore: 1, changesAfter: 2, safer: true })
  })

  it('cuts a part that lies inside another one free first', () => {
    const inner: Box = [60, 60, 40, 40]
    expect(ids(offer(job().out('outer', 'A', PART).out('inner', 'A', inner))!.ops)).toBe('inner outer')
    expect(offer(job().out('inner', 'A', inner).out('outer', 'A', PART))).toBeNull()
    // And keeps it so when tools are gathered round it.
    const o = offer(job().pocket('p', 'A', [30, 30, 15, 15]).out('inner', 'B', inner).out('outer', 'A', PART).out('other', 'B', [300, 20, 50, 50]))!
    const at = (id: string) => o.ops.findIndex((x) => x.id === id)
    expect(at('inner')).toBeLessThan(at('outer'))
  })

  it('puts registration holes ahead of everything', () => {
    expect(ids(offer(job().pocket('p1', 'A', [40, 40, 40, 40]).drill('reg1', 'B', 5, 5))!.ops)).toBe('reg1 p1')
  })

  it('never turns round two cuts that meet', () => {
    // B is cut on the floor of the first A, the last A over the edge of B.
    expect(offer(job().pocket('a1', 'A', [40, 40, 60, 60]).pocket('b1', 'B', [50, 50, 20, 20], 2).pocket('a2', 'A', [60, 60, 30, 30], 2))).toBeNull()
    // Apart, they may.
    expect(ids(offer(job().pocket('a1', 'A', [40, 40, 30, 30]).pocket('b1', 'B', [100, 40, 30, 30]).pocket('a2', 'A', [160, 40, 30, 30]))!.ops)).toBe('a1 a2 b1')
  })

  it('takes an operation not generated yet for all of its shape, and one with no shape for anywhere', () => {
    const pending = { status: 'pending', segments: [] }
    expect(offer(job().pocket('a1', 'A', [40, 40, 60, 60]).pocket('b1', 'B', [50, 50, 20, 20], 2, pending).pocket('a2', 'A', [60, 60, 30, 30], 2))).toBeNull()
    expect(ids(offer(job().pocket('a1', 'A', [40, 40, 30, 30]).pocket('b1', 'B', [100, 40, 30, 30], 5, pending).pocket('a2', 'A', [160, 40, 30, 30]))!.ops)).toBe('a1 a2 b1')
    const j = job().pocket('a1', 'A', [40, 40, 30, 30])
    j.ops.push({ id: 's', name: 's', type: 'surface', toolId: 'B', depthMM: 1, status: 'pending', segments: [], visible: true, color: '#fff' } as unknown as AnyOperation)
    expect(offer(j.pocket('a2', 'A', [160, 40, 30, 30]))).toBeNull()
  })

  it('moves nothing past an imported program', () => {
    expect(offer(job().pocket('a1', 'A', [40, 40, 30, 30]).gcode('g').pocket('b1', 'B', [100, 40, 30, 30]).gcode('g2').pocket('a2', 'A', [160, 40, 30, 30]))).toBeNull()
    const o = offer(job().out('cut', 'A', PART).pocket('p', 'A', [40, 40, 30, 30]).gcode('g').pocket('q', 'A', [100, 40, 30, 30]))!
    expect(ids(o.ops)).toBe('p cut g q')
  })

  it('keeps a pocket before the hole whose slug it lies on, and a part before the hole it lies in', () => {
    const hole: Box = [60, 60, 100, 80]
    // The ring the hole's cutter takes never comes near the pocket in the middle of it.
    const o = offer(job().pocket('onSlug', 'B', [95, 85, 30, 30]).hole('hole', 'A', hole).pocket('far', 'B', [300, 20, 30, 30]).pocket('far2', 'A', [400, 20, 30, 30]))!
    const at = (id: string) => o.ops.findIndex((x) => x.id === id)
    expect(at('onSlug')).toBeLessThan(at('hole'))
    expect(offer(job().out('small', 'A', [90, 85, 30, 30]).hole('hole', 'A', hole))).toBeNull()
  })

  it('changes no height a cut starts at: a cut-out stays ahead of the pocket it would otherwise stand in', () => {
    // The pocket covers the whole part and more. Cut first, it would be the floor the cut-out
    // starts from, and 18 mm from there is 5 mm into the table.
    const wide: Box = [0, 0, 260, 200]
    expect(offer(job().out('cut', 'A', PART).pocket('wide', 'A', wide))).toBeNull()
    // The rest still goes ahead of it.
    const o = offer(job().out('cut', 'A', PART).pocket('wide', 'A', wide).pocket('p', 'A', [400, 40, 40, 40]))!
    expect(ids(o.ops)).toBe('p cut wide')
  })

  it('orders each sheet by itself, in the places its operations have', () => {
    const j = job().out('cut1', 'A', PART).out('cut2', 'B', [520, 20, 200, 150]).pocket('p1', 'A', [40, 40, 40, 40]).pocket('p2', 'B', [540, 40, 40, 40])
    const o = offer(j, { sheetOf: (x) => (x.id.endsWith('2') ? '1' : '0') })!
    expect(ids(o.ops)).toBe('p1 p2 cut1 cut2')
    expect(o).toMatchObject({ changesBefore: 0, changesAfter: 0, safer: true })
  })

  it('counts a hidden cut-out as freeing nothing', () => {
    expect(offer(job().out('cut', 'A', PART, { visible: false }).pocket('p', 'A', [40, 40, 40, 40]))).toBeNull()
  })

  it('holds its rules, and is never worse than what was there, on programs made at random', () => {
    let seed = 7
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
    for (let run = 0; run < 150; run++) {
      const j = job()
      for (let k = 0, n = 3 + rnd(9); k < n; k++) {
        const t = 'ABCD'[rnd(4)], box: Box = [20 + rnd(500), 20 + rnd(300), 20 + rnd(120), 20 + rnd(90)]
        const kind = rnd(5)
        if (kind === 0) j.out(`o${k}`, t, box); else if (kind === 1) j.hole(`h${k}`, t, box); else if (kind === 2) j.drill(`d${k}`, t, box[0], box[1]); else j.pocket(`p${k}`, t, box)
      }
      const o = offer(j)
      if (!o) continue
      expect([...o.ops].sort((a, b) => a.id.localeCompare(b.id))).toEqual([...j.ops].sort((a, b) => a.id.localeCompare(b.id)))
      expect(o.safer || o.changesAfter < o.changesBefore).toBe(true)
      expect(o.changesAfter).toBe(toolRuns(o.ops).length - 1)
      expect(proposedOrder(o.ops, ctx(j))).toBeNull()
      const late = (ops: AnyOperation[]) => { const f = ops.findIndex((x) => isThroughCut(x, T)); return f < 0 ? 0 : ops.slice(f).filter((x) => !isThroughCut(x, T)).length }
      expect(late(o.ops)).toBeLessThanOrEqual(late(j.ops))
    }
  })

  it('is quick on a sheet of many parts', () => {
    const j = job()
    for (let k = 0; k < 400; k++) { const x = 10 + (k % 20) * 45, y = 10 + Math.floor(k / 20) * 28; j.out(`o${k}`, 'A', [x, y, 30, 15]); j.drill(`d${k}`, 'B', x + 10, y + 7) }
    const t = performance.now(), o = offer(j)!
    expect(o.changesAfter).toBe(1)
    expect(performance.now() - t).toBeLessThan(3000)
  })
})

describe('movedIds', () => {
  it('marks the fewest that had to move', () => {
    const ops = job().pocket('a', 'A', [0, 0, 9, 9]).pocket('b', 'A', [0, 0, 9, 9]).pocket('c', 'A', [0, 0, 9, 9]).pocket('d', 'A', [0, 0, 9, 9]).ops
    const [a, b, c, e] = ops
    expect([...movedIds(ops, [b, c, e, a])]).toEqual(['a'])
    expect([...movedIds(ops, [e, a, b, c])]).toEqual(['d'])
    expect(movedIds(ops, ops).size).toBe(0)
  })
})
