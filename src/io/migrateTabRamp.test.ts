import { describe, it, expect } from 'vitest'
import { migrateTabRamp } from './migrateTabRamp'
import type { AnyOperation } from '../store/toolpathStore'
import type { Tab } from '../store/tabStore'

const profile = (o: Record<string, unknown>) => ({ type: 'profile', id: String(o.pathId), side: 'outside', depthMM: 18, ...o }) as unknown as AnyOperation
const tab = (pathId: string, extra: Partial<Tab> = {}): Tab => ({ id: `${pathId}-t`, pathId, t: 0.25, lengthMM: 5, heightMM: 2, ...extra })
const strips = { lines: [{ x1: 0, y1: 0, x2: 10, y2: 0 }], widthMM: 5, heightMM: 2, pathIds: ['a'] }

describe('migrateTabRamp — the ramp moves from the profiles to the tabs and strips', () => {
  it('gives a path\'s tabs the ramp of the profile that cut it, and takes it off the profile', () => {
    const r = migrateTabRamp([profile({ pathId: 'a', tabRampDeg: 20 }), profile({ pathId: 'b', tabRampDeg: 0 })],
      [tab('a'), tab('b')], undefined, 18)
    expect(r.tabs.map((t) => t.rampDeg)).toEqual([20, undefined])
    expect(r.operations.some((op) => 'tabRampDeg' in op)).toBe(false)
  })

  it('where two profiles on one path disagree, keeps the last one in the program — square included', () => {
    const ramped = migrateTabRamp([profile({ pathId: 'a', tabRampDeg: 0 }), profile({ pathId: 'a', id: 'fin', tabRampDeg: 25 })], [tab('a')], undefined, 18)
    expect(ramped.tabs[0].rampDeg).toBe(25)
    const square = migrateTabRamp([profile({ pathId: 'a', tabRampDeg: 25 }), profile({ pathId: 'a', id: 'fin', tabRampDeg: 0 })], [tab('a')], undefined, 18)
    expect(square.tabs[0].rampDeg).toBeUndefined()
  })

  it('does not count Optimize Path for tabs, which never rode over its parts\' tabs', () => {
    const r = migrateTabRamp([profile({ pathId: 'a', tabRampDeg: 15 }), profile({ pathId: 'x', pathIds: ['a'], sharedLines: true, tabRampDeg: 0 })], [tab('a')], undefined, 18)
    expect(r.tabs[0].rampDeg).toBe(15)
  })

  it('gives the strips the ramp of the last profile deep enough to reach their top', () => {
    const r = migrateTabRamp([
      profile({ pathId: 'a', depthMM: 18, tabRampDeg: 30 }),
      profile({ pathId: 'label', depthMM: 1, tabRampDeg: 0 }), // an engraving passes over them
    ], [], strips, 18)
    expect((r.bridges as { rampDeg?: number }).rampDeg).toBe(30)
  })

  it('leaves a project saved after the move exactly as it is', () => {
    const ops = [profile({ pathId: 'a' })]
    const tabs = [tab('a', { rampDeg: 10 })]
    const r = migrateTabRamp(ops, tabs, strips, 18)
    expect(r.operations).toBe(ops)
    expect(r.tabs).toBe(tabs)
    expect(r.bridges).toBe(strips)
  })
})
