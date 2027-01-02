// What cut the sources of a Boolean cuts its result (issue #52).
import { describe, it, expect } from 'vitest'
import { remapOpsForMerge, remapTabsForMerge } from './mergeOps'
import type { AnyOperation } from '../store/toolpathStore'
import type { Tab } from '../store/tabStore'

const A = { id: 'a', name: 'Rect 1' }, B = { id: 'b', name: 'Rect 2' }, R = { id: 'r', name: 'Union result' }
const op = (id: string, over: Record<string, unknown>) => ({
  id, name: `Profile: ${over.pathId === 'b' ? B.name : A.name} (Mill)`, type: 'profile', toolId: 't', status: 'done', segments: [], color: '#fff', visible: true,
  side: 'outside', depthMM: 6, stepDownMM: 2, direction: 'climb', rampIn: false, ...over,
}) as unknown as AnyOperation
const pocket = (id: string, over: Record<string, unknown>) => op(id, { type: 'pocket', side: undefined, islandIds: [], ...over })
const merge = (...ops: AnyOperation[]) => {
  const r = remapOpsForMerge(ops, [A, B], R)
  return { ...r, ops: r.ops as unknown as Record<string, unknown>[], ids: r.ops.map((o) => o.id) }
}

describe('remapOpsForMerge', () => {
  it('leaves a program that cuts none of the sources exactly as it is', () => {
    const ops = [op('o', { pathId: 'c' })]
    expect(remapOpsForMerge(ops, [A, B], R)).toEqual({ ops, moved: 0, duplicates: 0 })
    expect(remapOpsForMerge(ops, [A, B], R).ops).toBe(ops)
  })

  it('makes one of the same cut on two sources, and names it after the result', () => {
    const r = merge(op('1', { pathId: 'a', batchId: 'x' }), op('2', { pathId: 'b', batchId: 'x' }))
    expect(r).toMatchObject({ ids: ['1'], moved: 1, duplicates: 1 })
    expect(r.ops[0]).toMatchObject({ pathId: 'r', status: 'needs-update', name: 'Profile: Union result (Mill)' })
  })

  it('keeps every different cut, a name the user gave, and the order', () => {
    const r = merge(op('1', { pathId: 'a', name: 'Mine', nameIsCustom: true }), op('c', { pathId: 'c' }), pocket('2', { pathId: 'b' }), op('3', { pathId: 'b', depthMM: 3 }))
    expect(r).toMatchObject({ ids: ['1', 'c', '2', '3'], moved: 3, duplicates: 0 })
    expect(r.ops[0].name).toBe('Mine')
    expect(r.ops[1].status).toBe('done')
  })

  it('leaves two equal cuts of ONE source alone', () => {
    expect(merge(op('1', { pathId: 'a' }), op('2', { pathId: 'a' })).ids).toEqual(['1', '2'])
  })

  it('drops an island that became its own boundary, and lists others once', () => {
    const r = merge(pocket('1', { pathId: 'a', islandIds: ['b', 'c'] }), pocket('2', { pathId: 'c', islandIds: ['a', 'b'] }))
    expect(r.ops.map((o) => o.islandIds)).toEqual([['c'], ['r']])
  })

  it('a sheet cut as one operation loses the parts that became one', () => {
    expect(merge(op('1', { pathId: 'a', pathIds: ['b', 'c'], sharedLines: true })).ops[0]).toMatchObject({ pathId: 'r', pathIds: ['c'] })
  })

  it('merges both halves of a finished pocket, each with its own', () => {
    const f = { finishing: { toolId: 's' }, batchId: 'x' }
    const r = merge(pocket('1', { pathId: 'a', ...f }), pocket('2', { pathId: 'b', ...f }),
      pocket('3', { pathId: 'a', ...f, finishHalf: true }), pocket('4', { pathId: 'b', ...f, finishHalf: true }))
    expect(r.ids).toEqual(['1', '3'])
  })

  it('keeps an inlay pair linked, its plugs beside their islands', () => {
    const inlay = (id: string, over: Record<string, unknown>) => op(id, { type: 'inlay', role: 'male', side: undefined, ...over })
    const r = merge(
      inlay('1', { pathId: 'a', phase: 'vbit', islandIds: [], linkedOpId: '2' }), inlay('2', { pathId: 'a', phase: 'endmill', islandIds: [], linkedOpId: '1' }),
      inlay('3', { pathId: 'b', phase: 'vbit', islandIds: [], linkedOpId: '4' }), inlay('4', { pathId: 'b', phase: 'endmill', islandIds: [], linkedOpId: '3' }),
      inlay('5', { pathId: 'c', phase: 'vbit', islandIds: ['a', 'd', 'b'], islandPlugIds: [['p'], ['q'], ['s']], bandId: 'b' }))
    expect(r.ops.map((o) => [o.id, o.linkedOpId])).toEqual([['1', '2'], ['2', '1'], ['5', undefined]])
    expect(r.ops[2]).toMatchObject({ islandIds: ['r', 'd'], islandPlugIds: [['p', 's'], ['q']], bandId: 'r' })
  })

  it('leaves a 3D Profile on its model, and moves only its boundary', () => {
    expect(merge(op('1', { type: 'profile3d', pathId: 'a', boundary: 'path', boundaryPathId: 'b' })).ops[0]).toMatchObject({ pathId: 'a', boundaryPathId: 'r' })
  })

  it('holds a Surface to the merged shape, and names it so', () => {
    const face = op('1', { type: 'surface', boundary: 'path', boundaryPathId: 'a', name: 'Surface: Rect 1 (6mm)' })
    delete (face as { pathId?: string }).pathId
    expect(merge(face).ops[0]).toMatchObject({ boundaryPathId: 'r', name: 'Surface: Union result (6mm)' })
  })

  it('points a start height at the operation that stands in for a removed one', () => {
    const r = merge(pocket('1', { pathId: 'a' }), pocket('2', { pathId: 'b' }), op('3', { pathId: 'c', startFrom: { mode: 'op', opId: '2' } }))
    expect(r.ops[1].startFrom).toEqual({ mode: 'op', opId: '1' })
  })

  it('puts the holes of two drillings together', () => {
    const drill = (id: string, pathId: string, x: number) => op(id, { type: 'drill', side: undefined, drillMode: 'peck', pathId, points: [{ x, y: 0 }] })
    const r = merge(drill('1', 'a', 0), drill('2', 'b', 5))
    expect(r.ops).toHaveLength(1)
    expect(r.ops[0].points).toEqual([{ x: 0, y: 0 }, { x: 5, y: 0 }])
  })
})

describe('remapTabsForMerge', () => {
  const rect = (x: number) => `M ${x} 0 L ${x + 20} 0 L ${x + 20} 10 L ${x} 10 Z`
  const tab = (id: string, pathId: string, t: number): Tab => ({ id, pathId, t, lengthMM: 5, heightMM: 2, rampDeg: 20 })
  it('keeps a tab where it was, drops one whose line is gone, and one of two at the same spot', () => {
    const r = remapTabsForMerge(
      // a's bottom at x=5 and x=15; a's right side (inside b); b's bottom at x=15.
      [tab('1', 'a', 5 / 60), tab('2', 'a', 15 / 60), tab('3', 'a', 25 / 60), tab('4', 'b', 5 / 60), tab('5', 'c', 0.3)],
      [{ id: 'a', d: rect(0) }, { id: 'b', d: rect(10) }], { id: 'r', d: 'M 0 0 L 30 0 L 30 10 L 0 10 Z' })
    expect(r.lost).toBe(1)
    expect(r.tabs.map((t) => [t.id, t.pathId, +(t.t * 80).toFixed(6)])).toEqual([['1', 'r', 5], ['2', 'r', 15], ['5', 'c', 24]])
    expect(r.tabs[0].rampDeg).toBe(20)
  })
})
