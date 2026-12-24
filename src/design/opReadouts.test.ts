import { describe, it, expect } from 'vitest'
import { overrideReaches } from './OpReadouts'
import type { AnyOperation } from '../store/toolpathStore'

const op = (id: string, over: Record<string, unknown>) => ({ id, batchId: 'b', toolId: 'em', pathId: 'p', ...over }) as unknown as AnyOperation
const ids = (o: AnyOperation, all: AnyOperation[]) => overrideReaches(o, all).map((x) => x.id)

describe('a feed override', () => {
  it('reaches every operation its Generate made, in the same half', () => {
    const all = [op('c1', { type: 'pocket' }), op('c2', { type: 'pocket' }), op('f1', { type: 'pocket', finishHalf: true }), op('x', { type: 'pocket', batchId: 'other' })]
    expect(ids(all[0], all)).toEqual(['c1', 'c2'])
    expect(ids(all[2], all)).toEqual(['f1'])
  })
  it('stays in its half of an inlay cut with one bit throughout', () => {
    const all = [op('e', { type: 'inlay', phase: 'endmill' }), op('w', { type: 'inlay', phase: 'vbit' })]
    expect(ids(all[0], all)).toEqual(['e'])
    expect(ids(all[1], all)).toEqual(['w'])
  })
})
