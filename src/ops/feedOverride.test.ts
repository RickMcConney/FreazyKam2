import { describe, it, expect } from 'vitest'
import { feedCuts, overrideReaches } from './feedOverride'
import type { AnyOperation } from '../store/toolpathStore'

const op = (id: string, over: Record<string, unknown>) => ({ id, batchId: 'b', toolId: 'em', pathId: 'p', ...over }) as unknown as AnyOperation
const ids = (o: AnyOperation, all: AnyOperation[]) => overrideReaches(o, all).map((x) => x.id)

describe('a feed override', () => {
  it('reaches every operation its Generate made, in the same half', () => {
    const all = [op('c1', { type: 'pocket' }), op('c2', { type: 'pocket' }), op('f1', { type: 'pocket', finishHalf: true }), op('x', { type: 'pocket', batchId: 'other' })]
    expect(ids(all[0], all)).toEqual(['c1', 'c2'])
    expect(ids(all[2], all)).toEqual(['f1'])
  })
  it('leaves out one of the batch cut with another tool', () => {
    const all = [op('a', { type: 'profile' }), op('b', { type: 'profile', toolId: 'other' })]
    expect(ids(all[0], all)).toEqual(['a'])
  })
  it('stays in its half of an inlay cut with one bit throughout', () => {
    const all = [op('e', { type: 'inlay', phase: 'endmill' }), op('w', { type: 'inlay', phase: 'vbit' })]
    expect(ids(all[0], all)).toEqual(['e'])
    expect(ids(all[1], all)).toEqual(['w'])
  })
})

describe('the bits a Feeds & speeds window offers', () => {
  const cuts = (o: AnyOperation, all: AnyOperation[]) => feedCuts(o, all).map((c) => [c.op.id, c.toolId, c.roughing, c.label])
  it('are one per half, whichever half it was opened from, however many objects were cut', () => {
    const all = [op('c1', { type: 'pocket' }), op('f1', { type: 'pocket', finishHalf: true }), op('c2', { type: 'pocket' }), op('f2', { type: 'pocket', finishHalf: true })]
    const both = [['c1', 'em', false, 'Clearing'], ['f1', 'em', false, 'Finishing']]
    expect(cuts(all[0], all)).toEqual(both)
    expect(cuts(all[3], all)).toEqual(both)
  })
  it('are two for a rotary carve or 3D profile roughed with another bit', () => {
    const r = op('r', { type: 'rotary3d', roughingToolId: 'big' }), p = op('p', { type: 'profile3d', roughingToolId: 'big' })
    expect(cuts(r, [r])).toEqual([['r', 'big', true, 'Roughing'], ['r', 'em', false, 'Finishing']])
    expect(cuts(p, [p])).toEqual([['p', 'big', true, 'Roughing'], ['p', 'em', false, 'Carving']])
  })
  it('are one when the same bit roughs and finishes, since it runs at one feed', () => {
    const r = op('r', { type: 'rotary3d', roughingToolId: 'em' })
    expect(cuts(r, [r])).toEqual([['r', 'em', false, 'Finishing']])
  })
})
