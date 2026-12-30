import { describe, it, expect, vi } from 'vitest'
import { sweptTabIds } from './sweptTabs'
import { holdStatus } from './holdStatus'
import type { ImportedPath } from '../importers/svgImporter'
import type { AnyOperation } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'
import type { Tab } from '../store/tabStore'

vi.mock('../cam/regenerate', () => ({
  regenerateAffectedMany: vi.fn(), regenerateAffected: vi.fn(), regenerateMany: vi.fn(),
  regenerateOperation: vi.fn(), regenerateAll: vi.fn(),
}))

const T = 12
const tools = [{ id: 'm6', name: '', type: 'endmill', diameterMM: 6, fluteCount: 2, rpm: 1, xyFeedMmMin: 1, zFeedMmMin: 1, maxDepthMM: 25 }] as Tool[]
const sq = (id: string, x: number, y = 0, w = 40, h = 40): ImportedPath => ({ id, name: id, visible: true, color: '#fff',
  d: `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z` })
const op = (pathId: string, over: object = {}) => ({ id: `o-${pathId}`, name: '', type: 'profile', toolId: 'm6', pathId, side: 'outside',
  depthMM: T, stepDownMM: 3, direction: 'climb', rampIn: false, segments: [], status: 'done', color: '', visible: true, ...over }) as unknown as AnyOperation
/** Halfway up the right side of a 40 mm square at the origin, facing the next part along. */
const right: Tab = { id: 'right', pathId: 'a', t: 60 / 160, lengthMM: 8, heightMM: 3 }
/** Halfway along its bottom side, facing nothing. */
const free: Tab = { ...right, id: 'free', t: 20 / 160 }
const swept = (gap: number, ops: AnyOperation[], more: Tab[] = []) =>
  [...sweptTabIds([right, free, ...more], [sq('a', 0), sq('b', 40 + gap)], ops, tools, T)]

describe('tabs a neighbour cuts away', () => {
  it('is the tab that faces the neighbour, until its cut stays clear of this one', () => {
    for (const gap of [6, 9, 11.5]) expect(swept(gap, [op('a'), op('b')])).toEqual(['right'])
    expect(swept(12.1, [op('a'), op('b')])).toEqual([])
  })

  it('none when the neighbour is not cut, is hidden, or stops above the tab', () => {
    expect(swept(6, [op('a')])).toEqual([])
    expect(swept(6, [op('a'), op('b', { visible: false })])).toEqual([])
    expect(swept(6, [op('a'), op('b', { depthMM: 9 })])).toEqual([])
    expect(swept(6, [op('a'), op('b', { side: 'inside' })])).toEqual([])
  })

  it('stands where the neighbour lifts at the same place for a tab of its own', () => {
    // Halfway up b's left side: 40 + 40 + 40 + 20 round it.
    expect(swept(6, [op('a'), op('b')], [{ ...right, id: 'facing', pathId: 'b', t: 140 / 160 }])).toEqual([])
    expect(swept(6, [op('a'), op('b')], [{ ...right, id: 'other', pathId: 'b', t: 125 / 160 }]).sort()).toEqual(['other', 'right'])
  })

  it('stands on a line Optimize Path shares, not where the two lines are apart', () => {
    const sheet = op('a', { sharedLines: true, pathIds: ['b'] })
    expect(swept(6, [sheet])).toEqual([])
    expect(swept(9, [sheet])).toEqual(['right'])
  })

  it('a part standing in the hole of another is swept by the cut round that hole, not by the outside', () => {
    const tab = { ...right, pathId: 'in' }
    const inner = sq('in', 0)
    const outer = sq('ring', -50, -50, 140, 140)
    expect(sweptTabIds([tab], [inner, outer], [op('in'), op('ring')], tools, T).size).toBe(0)
  })

  it('holds nothing in Hold-down: a part with only such tabs is loose', () => {
    const paths = [sq('a', 0), sq('b', 46)]
    const ops = [op('a'), op('b')]
    const lost = sweptTabIds([right], paths, ops, tools, T)
    expect(holdStatus(paths, ops, T, [right], new Set(), lost)[0]).toMatchObject({ heldBy: 'none', tabs: 0, swept: 1 })
    expect(holdStatus(paths, ops, T, [right], new Set(['a']), lost)[0].heldBy).toBe('strips')
    expect(holdStatus(paths, ops, T, [right, free], new Set(), lost)[0]).toMatchObject({ heldBy: 'tabs', tabs: 1, swept: 1 })
  })
})
