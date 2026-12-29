import { describe, it, expect } from 'vitest'
import { cutGapMM } from './cutGap'
import { nest } from './nestOp'
import { generateProfile, offsetClosedSubpaths } from '../cam/profile'
import { flattenPath, type Pt2 } from '../cam/pathFlattener'
import type { ImportedPath } from '../importers/svgImporter'
import type { AnyOperation } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'

const mill = (id: string, diameterMM: number): Tool => ({
  id, name: id, type: 'endmill', diameterMM, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25,
})
const TOOLS = [mill('m6', 6), mill('m3', 3)]
const rect = (x: number, y: number, w: number, h: number) => `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`
const path = (id: string, d: string): ImportedPath => ({ id, name: id, d, visible: true, color: '#fff' })
const A = path('a', rect(0, 0, 40, 30)), B = path('b', rect(100, 0, 40, 30)), HOLE = path('hole', rect(10, 10, 10, 10))
const PATHS = [A, B, HOLE]
const op = (pathId: string, over: object = {}) => ({
  id: `op-${pathId}`, name: '', type: 'profile', toolId: 'm6', pathId, side: 'outside', depthMM: 6, stepDownMM: 3,
  direction: 'climb', rampIn: false, segments: [], status: 'done', color: '#fff', visible: true, ...over,
}) as unknown as AnyOperation
const gap = (...ops: AnyOperation[]) => cutGapMM([[A, HOLE], [B]], ops, PATHS, TOOLS)

describe('the gap the toolpaths need', () => {
  it('is the cutter for a plain outside profile', () => {
    expect(gap(op('a'), op('b'))).toEqual({ gapMM: 6, uncut: 0 })
  })

  it('leaves the allowance and the finishing stock on BOTH walls', () => {
    expect(gap(op('a', { finishPassMM: 0.3 }), op('b', { finishPassMM: 0.3 }))!.gapMM).toBeCloseTo(6.6, 9)
    expect(gap(op('a', { allowanceMM: 0.5 }), op('b', { allowanceMM: 0.5 }))!.gapMM).toBeCloseTo(7, 9)
    expect(gap(op('a', { allowanceMM: -0.5 }), op('b', { allowanceMM: -0.5 }))!.gapMM).toBeCloseTo(5, 9)
  })

  it('goes by the widest cutter and the most stock when the parts differ', () => {
    expect(gap(op('a', { toolId: 'm3', finishPassMM: 0.4 }), op('b'))!.gapMM).toBeCloseTo(6.4, 9)
  })

  it('counts the parts with no outside cut, and is null when there are only those', () => {
    expect(gap(op('a'))).toEqual({ gapMM: 6, uncut: 1 })
    expect(gap()).toBeNull()
    expect(gap(op('a', { side: 'inside' }))).toBeNull()
  })

  it('ignores a cut on a path inside the part', () => {
    expect(gap(op('hole', { side: 'centerline' }))).toBeNull()
    expect(gap(op('hole', { finishPassMM: 2 }), op('a'))).toEqual({ gapMM: 6, uncut: 1 })
  })

  it('reads every part of an Optimize Path profile', () => {
    expect(gap(op('a', { sharedLines: true, pathIds: ['b'], allowanceMM: 0.2 }))).toEqual({ gapMM: 6.4, uncut: 0 })
    expect(gap(op('a', { sharedLines: true, pathIds: ['b'], finishPassMM: 0.3 }))!.gapMM).toBeCloseTo(6.6, 9)
  })

  it('a trochoidal cut swings its loops out past the cutter', () => {
    expect(gap(op('a', { type: 'trochoidal', trochRadiusMM: 2 }))!.gapMM).toBe(10)
  })

  it('a part nested around counts for the gap but not as uncut', () => {
    expect(cutGapMM([[A]], [op('a', { toolId: 'm3' }), op('b')], PATHS, TOOLS, [[B]])).toEqual({ gapMM: 6, uncut: 0 })
  })
})

describe('two parts nested at that gap', () => {
  const finishPassMM = 0.3
  const { gapMM } = gap(op('a', { finishPassMM }), op('b', { finishPassMM }))!
  const ring = (p: ImportedPath) => flattenPath(p.d, 0.05) as Pt2[][]
  const placed = nest([A, B].map((p) => ({ id: p.id, rings: ring(p) })), {
    sheetWidthMM: 200, sheetHeightMM: 60, spacingMM: gapMM, snapGapMM: gapMM, marginMM: 5, rotationStepDeg: 0, useHoles: false,
  }).placements.map((pl) => ring(pl.id === 'a' ? A : B).map((r) => r.map(([x, y]) => [x + pl.dx, y + pl.dy] as Pt2)))
  const box = (r: Pt2[]) => ({ x0: Math.min(...r.map((p) => p[0])), x1: Math.max(...r.map((p) => p[0])), y0: Math.min(...r.map((p) => p[1])), y1: Math.max(...r.map((p) => p[1])) })
  const [p, q] = placed.map((rs) => box(rs[0])).sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0)
  const across = q.x0 > p.x1

  it('stand exactly that far apart, their depth passes on one line', () => {
    expect(across ? q.x0 - p.x1 : q.y0 - p.y1).toBeCloseTo(gapMM, 6)
    const [ra, rb] = [p, q].map((b) => box(offsetClosedSubpaths([[[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]]], 3 + finishPassMM)[0]))
    expect(across ? ra.x1 - rb.x0 : ra.y1 - rb.y0).toBeCloseTo(0, 6)
  })

  it('neither one\'s cut takes the finishing stock off the other', () => {
    for (const [mine, other] of [[p, q], [q, p]]) {
      const segs = generateProfile(rect(mine.x0, mine.y0, mine.x1 - mine.x0, mine.y1 - mine.y0), TOOLS[0], {
        side: 'outside', depthMM: 6, stepDownMM: 3, direction: 'climb', finishPassMM,
      })
      const clear = Math.min(...segs.filter((s) => !s.rapid).map((s) =>
        Math.hypot(Math.max(other.x0 - s.x, s.x - other.x1, 0), Math.max(other.y0 - s.y, s.y - other.y1, 0)) - 3))
      expect(clear).toBeGreaterThanOrEqual(finishPassMM - 1e-3)
    }
  })
})
