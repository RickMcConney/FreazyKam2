import { describe, expect, it } from 'vitest'
import { alignMoves, alignUnits, asOneBlock, blockingConstraints, distributeMoves, insetBox, sheetBoxOf, unionBox, type AlignUnit, type Axis, type Box } from './align'
import type { ImportedPath } from '../importers/svgImporter'
import type { Constraint } from '../store/constraints'

const unit = (id: string, minX: number, minY: number, w: number, h: number, locked: Axis[] = []): AlignUnit =>
  ({ pathIds: [id], box: { minX, minY, maxX: minX + w, maxY: minY + h }, locked: new Set(locked) })
const moveOf = (r: { moves: { pathIds: string[]; dx: number; dy: number }[] }, id: string) =>
  r.moves.find((m) => m.pathIds.includes(id))

describe('alignMoves', () => {
  const a = unit('a', 10, 10, 20, 10)
  const b = unit('b', 50, 40, 10, 30)
  const sel = (): Box => unionBox([a.box, b.box])

  it('lines left edges up with the selection', () => {
    const r = alignMoves([a, b], 'left', sel)
    expect(moveOf(r, 'a')).toBeUndefined()
    expect(moveOf(r, 'b')).toEqual({ pathIds: ['b'], dx: -40, dy: 0 })
  })

  it('lines tops up, Y-up', () => {
    const r = alignMoves([a, b], 'top', sel)
    expect(moveOf(r, 'a')).toEqual({ pathIds: ['a'], dx: 0, dy: 50 })
    expect(moveOf(r, 'b')).toBeUndefined()
  })

  it('centres one part on its sheet', () => {
    const stock = { widthMM: 200, heightMM: 100 }
    const r = alignMoves([a], 'hcenter', (bx) => sheetBoxOf(bx, stock))
    expect(moveOf(r, 'a')!.dx).toBeCloseTo(80)
    const v = alignMoves([a], 'vcenter', (bx) => sheetBoxOf(bx, stock))
    expect(moveOf(v, 'a')!.dy).toBeCloseTo(35)
  })

  it('moves a block as one, keeping the layout', () => {
    const stock = { widthMM: 200, heightMM: 100 }
    const block = asOneBlock([a, b])
    const r = alignMoves([block], 'right', (bx) => sheetBoxOf(bx, stock))
    expect(r.moves).toEqual([{ pathIds: ['a', 'b'], dx: 140, dy: 0 }])
  })

  it('leaves a part the stock holds in that axis, and counts it', () => {
    const held = unit('h', 70, 0, 10, 10, ['x'])
    const r = alignMoves([a, held], 'left', () => unionBox([a.box, held.box]))
    expect(r.moves).toEqual([])
    expect(r.held).toBe(1)
    // Held in X only: it still lines up in Y.
    expect(alignMoves([a, held], 'top', () => unionBox([a.box, held.box])).moves).toHaveLength(1)
  })
})

describe('distributeMoves', () => {
  // Widths 10, 20, 10; from x 0 to 100, so 60 mm of room makes two gaps of 30.
  const p = unit('p', 0, 0, 10, 10)
  const q = unit('q', 20, 0, 20, 10)
  const r = unit('r', 90, 0, 10, 10)

  it('keeps the outer two and evens out the gaps', () => {
    const res = distributeMoves([r, p, q], 'x', null, null)
    expect(res.moves).toEqual([{ pathIds: ['q'], dx: 20, dy: 0 }])
  })

  it('needs three for an even spread without a sheet or a gap', () => {
    expect(distributeMoves([p, q], 'x', null, null).moves).toEqual([])
  })

  it('puts the outer parts on the sheet less its margin, the rest evenly between', () => {
    const span = insetBox({ minX: 0, minY: 0, maxX: 220, maxY: 100 }, 10)
    const res = distributeMoves([p, q, r], 'x', null, span)
    // 10 to 210: p at 10, r ending at 210, and 160 mm of room over two gaps of 80.
    expect(moveOf(res, 'p')!.dx).toBeCloseTo(10)
    expect(moveOf(res, 'q')!.dx).toBeCloseTo(80)
    expect(moveOf(res, 'r')!.dx).toBeCloseTo(110)
  })

  it('puts loose parts either side of a held one against the margins', () => {
    const span = insetBox({ minX: 0, minY: 0, maxX: 200, maxY: 100 }, 20)
    const held = unit('h', 95, 0, 10, 10, ['x'])
    const left = unit('l', 50, 0, 10, 10), right = unit('r2', 130, 0, 10, 10)
    const res = distributeMoves([left, held, right], 'x', null, span)
    expect(moveOf(res, 'h')).toBeUndefined()
    expect(moveOf(res, 'l')!.dx).toBeCloseTo(-30)
    expect(moveOf(res, 'r2')!.dx).toBeCloseTo(40)
  })

  it('sets an exact gap about the middle of the row', () => {
    // The row ran 0 to 100; 40 mm of parts and two 5 mm gaps make 50, so 25 to 75.
    const res = distributeMoves([p, q, r], 'x', 5, null)
    expect(moveOf(res, 'p')!.dx).toBeCloseTo(25)
    expect(moveOf(res, 'q')!.dx).toBeCloseTo(20)
    expect(moveOf(res, 'r')!.dx).toBeCloseTo(-25)
  })

  it('centres a row with an exact gap on the sheet', () => {
    const span = { minX: 0, minY: 0, maxX: 200, maxY: 100 }
    const res = distributeMoves([p, q, r], 'x', 5, span)
    // 50 mm of row about the sheet's middle at 100: 75 to 125.
    expect(moveOf(res, 'p')!.dx).toBeCloseTo(75)
    expect(moveOf(res, 'r')!.dx).toBeCloseTo(25)
  })

  it('runs top to bottom down the page', () => {
    const top = unit('top', 0, 90, 10, 10)
    const mid = unit('mid', 0, 40, 10, 20)
    const low = unit('low', 0, 0, 10, 10)
    const res = distributeMoves([low, mid, top], 'y', 5, null)
    // The row ran 0 to 100 and closes to 25 to 75 about its middle: the top part comes
    // down 25, the middle one stays, the bottom one goes up 25.
    expect(moveOf(res, 'top')!.dy).toBeCloseTo(-25)
    expect(moveOf(res, 'mid')).toBeUndefined()
    expect(moveOf(res, 'low')!.dy).toBeCloseTo(25)
  })

  it('spaces the loose parts around a held one, which stays', () => {
    // p 0–10, a held part 50–60, r 90–100: q (20 wide) goes midway between p and the held part.
    const held = unit('h', 50, 0, 10, 10, ['x'])
    const q2 = unit('q', 25, 0, 20, 10)
    const res = distributeMoves([p, held, q2, r], 'x', null, null)
    expect(res.held).toBe(0)
    expect(moveOf(res, 'h')).toBeUndefined()
    expect(moveOf(res, 'q')!.dx).toBeCloseTo(-5)
  })

  it('builds a set gap out from a held part: a loose one moves up to it', () => {
    const loose = unit('l', 0, 0, 30, 30)
    const held = unit('h', 200, 0, 30, 30, ['x', 'y'])
    const res = distributeMoves([loose, held], 'x', 6, null)
    expect(res.held).toBe(0)
    expect(moveOf(res, 'h')).toBeUndefined()
    // Its right edge 6 mm short of the held part's left edge at 200.
    expect(moveOf(res, 'l')!.dx).toBeCloseTo(164)
  })

  it('counts a second held part the set gap cannot reach', () => {
    const h1 = unit('h1', 0, 0, 10, 10, ['x'])
    const h2 = unit('h2', 100, 0, 10, 10, ['x'])
    const res = distributeMoves([h1, h2], 'x', 5, null)
    expect(res.moves).toEqual([])
    expect(res.held).toBe(1)
  })
})

describe('alignUnits', () => {
  const rect = (id: string, x: number, y: number, w: number, h: number): ImportedPath =>
    ({ id, name: id, visible: true, color: '#000', d: `M${x} ${y} L${x + w} ${y} L${x + w} ${y + h} L${x} ${y + h} Z` })
  const a = rect('A', 20, 20, 40, 20), b = rect('B', 90, 60, 20, 50), c = rect('C', 150, 30, 30, 30)
  const paths = [a, b, c]
  const stock = { widthMM: 300, heightMM: 200 }
  const held: Constraint = {
    id: 'k1', from: { kind: 'path', id: 'A', anchor: 'center' }, to: { kind: 'path', id: 'B', anchor: 'center' },
    distanceMM: Math.hypot(60, 55), angleDeg: Math.atan2(55, 60) * 180 / Math.PI, alignDeg: 0,
  }

  it('gives each loose object a unit of its own', () => {
    expect(alignUnits(paths, paths, [], stock).map((u) => u.pathIds)).toEqual([['A'], ['B'], ['C']])
  })

  it('joins parts held to each other into one unit', () => {
    const units = alignUnits(paths, paths, [held], stock)
    expect(units.map((u) => u.pathIds.sort())).toEqual([['A', 'B'], ['C']])
    expect(units[0].box).toMatchObject({ minX: 20, maxX: 110 })
  })

  it('measures only the selected part of a chain', () => {
    const units = alignUnits([a, c], paths, [held], stock)
    expect(units.map((u) => u.pathIds)).toEqual([['A'], ['C']])
  })

  it('names the constraints in the way: a chain tying selected parts, unless they move as one block', () => {
    const units = alignUnits(paths, paths, [held], stock)
    expect(blockingConstraints(units, 'x', false)).toEqual(['k1'])
    expect(blockingConstraints(units, 'x', true)).toEqual([])
    // Only A selected: B follows it, and nothing is in the way.
    expect(blockingConstraints(alignUnits([a, c], paths, [held], stock), 'x', false)).toEqual([])
  })

  it('names a stock constraint only for the axis it holds', () => {
    const toEdge: Constraint = { id: 'k2', from: { kind: 'stock', edge: 'left' }, to: { kind: 'path', id: 'C', anchor: 'minX' }, distanceMM: 150 }
    const units = alignUnits(paths, paths, [toEdge], stock)
    expect(blockingConstraints(units, 'x', false)).toEqual(['k2'])
    expect(blockingConstraints(units, 'y', true)).toEqual([])
  })

  it('marks a part held to a stock edge as locked in that axis', () => {
    const toEdge: Constraint = { id: 'k2', from: { kind: 'stock', edge: 'left' }, to: { kind: 'path', id: 'C', anchor: 'minX' }, distanceMM: 150 }
    const units = alignUnits(paths, paths, [toEdge], stock)
    expect([...units.find((u) => u.pathIds[0] === 'C')!.locked]).toEqual(['x'])
    expect(units.find((u) => u.pathIds[0] === 'A')!.locked.size).toBe(0)
  })
})
