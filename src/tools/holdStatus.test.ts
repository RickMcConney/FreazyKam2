import { describe, it, expect, vi } from 'vitest'
import { cutFreeIds, insideFreeIds, holdStatus } from './holdStatus'
import type { AnyOperation } from '../store/toolpathStore'
import type { ImportedPath } from '../store/pathsStore'
import type { Tab } from '../store/tabStore'

vi.mock('../cam/regenerate', () => ({
  regenerateAffectedMany: vi.fn(), regenerateAffected: vi.fn(), regenerateMany: vi.fn(),
  regenerateOperation: vi.fn(), regenerateAll: vi.fn(),
}))

const op = (o: Record<string, unknown>) => ({ type: 'profile', toolId: 't', visible: true, ...o }) as unknown as AnyOperation
const rect = (x: number, y: number, w: number, h: number) => `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`
const path = (id: string, d: string): ImportedPath => ({ id, name: id, d, color: '#000', visible: true } as ImportedPath)
const tab = (pathId: string, i: number): Tab => ({ id: `${pathId}-${i}`, pathId, t: i / 4, lengthMM: 5, heightMM: 2 })

const a = path('a', rect(0, 0, 50, 50))
const b = path('b', rect(60, 0, 50, 50))
const c = path('c', rect(120, 0, 50, 50))
const line = path('line', 'M 0 80 L 100 80')

describe('cutFreeIds — the paths a visible cut goes right through the stock round', () => {
  it('counts outside and centre-line cuts through the stock, profile and trochoidal', () => {
    const ops = [
      op({ side: 'outside', pathId: 'a', depthMM: 18 }),
      op({ type: 'trochoidal', side: 'centerline', pathId: 'b', depthMM: 18.5 }),
    ]
    expect([...cutFreeIds(ops, 18)]).toEqual(['a', 'b'])
  })

  it('leaves out an onion skin, an inside cut (a hole), a hidden op and other op types', () => {
    const ops = [
      op({ side: 'outside', pathId: 'a', depthMM: 17.5 }),
      op({ side: 'inside', pathId: 'b', depthMM: 18 }),
      op({ side: 'outside', pathId: 'c', depthMM: 18, visible: false }),
      op({ type: 'pocket', pathId: 'a', depthMM: 18 }),
    ]
    expect(cutFreeIds(ops, 18).size).toBe(0)
  })

  it('reads the depth from the stock\'s top: a cut on the floor of a recess goes through at less', () => {
    const inRecess = (depthMM: number, side = 'outside') => op({ side, pathId: 'a', depthMM, generatedWith: { safeHeightMM: 5, startZMM: -6 } })
    expect([...cutFreeIds([inRecess(6)], 12)]).toEqual(['a'])
    expect([...insideFreeIds([inRecess(6, 'inside')], 12)]).toEqual(['a'])
    expect(cutFreeIds([inRecess(5)], 12).size).toBe(0)
    expect(cutFreeIds([op({ side: 'outside', pathId: 'a', depthMM: 6 })], 12).size).toBe(0)
  })

  it('counts every part of an Optimize Path profile', () => {
    expect([...cutFreeIds([op({ side: 'outside', pathId: 'a', pathIds: ['b', 'c'], sharedLines: true, depthMM: 18 })], 18)])
      .toEqual(['a', 'b', 'c'])
  })
})

describe('holdStatus — what holds each part a cut sets free', () => {
  it('counts the piece an inside cut frees, once it is big enough to be thrown', () => {
    const inside = [op({ side: 'inside', pathId: 'a', pathIds: ['small'], depthMM: 18 })]
    const small = path('small', rect(200, 0, 20, 20))
    expect(holdStatus([a, small], inside, 18, [], new Set()).map((h) => [h.path.id, h.heldBy])).toEqual([['a', 'none']])
    expect(holdStatus([a], [op({ side: 'inside', pathId: 'a', depthMM: 17 })], 18, [], new Set())).toEqual([])
    expect(holdStatus([a], inside, 18, [tab('a', 0)], new Set())[0].heldBy).toBe('tabs')
  })

  const ops = [op({ side: 'outside', pathId: 'a', pathIds: ['b', 'c'], sharedLines: true, depthMM: 18 })]

  it('says tabs, strips or nothing, in drawing order', () => {
    const tabs = [tab('a', 0), tab('a', 1), tab('a', 2)]
    const status = holdStatus([c, b, a], ops, 18, tabs, new Set(['b']))
    expect(status.map((h) => [h.path.id, h.heldBy, h.tabs])).toEqual([['c', 'none', 0], ['b', 'strips', 0], ['a', 'tabs', 3]])
  })

  it('reads tabs before strips: a part with both is held by its tabs', () => {
    expect(holdStatus([a], ops, 18, [tab('a', 0)], new Set(['a']))[0].heldBy).toBe('tabs')
  })

  it('lists nothing when no cut goes through, and never an open path', () => {
    expect(holdStatus([a, b], [op({ side: 'outside', pathId: 'a', depthMM: 10 })], 18, [], new Set())).toEqual([])
    expect(holdStatus([line], [op({ side: 'centerline', pathId: 'line', depthMM: 18 })], 18, [], new Set())).toEqual([])
  })
})
