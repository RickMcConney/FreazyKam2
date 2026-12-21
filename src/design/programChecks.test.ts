import { describe, it, expect } from 'vitest'
import { isThroughCut, opSummary, orderChecks, toolChangeHow, type ProgramCtx } from './programChecks'
import type { AnyOperation } from '../store/toolpathStore'

const ctx = (tabs: Record<string, number> = {}): ProgramCtx => ({ thicknessMM: 3, units: 'mm', tabsOn: (id) => tabs[id] ?? 0 })
const profile = (id: string, depthMM: number, side = 'outside', visible = true) =>
  ({ id, type: 'profile', pathId: `p-${id}`, depthMM, side, visible, segments: [] }) as unknown as AnyOperation
const vcarve = (id: string) => ({ id, type: 'vcarve', pathIds: [`p-${id}`], maxDepthMM: 2, visible: true, segments: [] }) as unknown as AnyOperation

describe('programChecks', () => {
  it('a through-cut is an outside or on-line profile as deep as the stock', () => {
    expect(isThroughCut(profile('a', 3), 3)).toBe(true)
    expect(isThroughCut(profile('a', 2.5), 3)).toBe(false)
    expect(isThroughCut(profile('a', 3, 'inside'), 3)).toBe(false)
    expect(isThroughCut(vcarve('v'), 3)).toBe(false)
  })
  it('says how a profile cuts', () => {
    expect(opSummary(profile('a', 3), ctx({ 'p-a': 4 }))).toBe('outside · 3.00 mm through · 4 tabs')
    expect(opSummary(profile('a', 1.2, 'centerline'), ctx())).toBe('on line · 1.20 mm')
    expect(opSummary(vcarve('v'), ctx())).toBe('medial axis · max 2.00 mm')
  })
  it('wants through-cuts last and tabbed', () => {
    const good = orderChecks([vcarve('v'), profile('a', 3)], ctx({ 'p-a': 4 }), 0, 0)
    expect(good.every((c) => c.level === 'ok')).toBe(true)
    const bad = orderChecks([profile('a', 3), vcarve('v')], ctx(), 2, 1)
    expect(bad.map((c) => c.level)).toEqual(['warn', 'warn', 'warn', 'warn'])
    expect(bad[2].text).toBe('2 tool changes: the machine pauses twice')
  })
  it('counts a part held by a holding strip as held, as the preflight does', () => {
    const strips: ProgramCtx = { ...ctx(), loose: (id) => id !== 'p-a' }
    expect(orderChecks([profile('a', 3)], strips, 0, 0)[1]).toEqual({ level: 'ok', text: 'Every part cut free is held by tabs or strips' })
    expect(orderChecks([profile('a', 3)], ctx(), 0, 0)[1].level).toBe('warn')
  })
  it('an inside cut through the stock frees the piece inside, so it is checked too', () => {
    const inside = { ...profile('a', 3), side: 'inside' } as AnyOperation
    const loose: ProgramCtx = { ...ctx(), loose: () => true }
    expect(orderChecks([inside], loose, 0, 0)[0]).toEqual({ level: 'warn', text: '1 through-cut frees a part with no tabs or strips — it will come loose' })
    expect(orderChecks([inside], { ...ctx(), loose: () => false }, 0, 0)[0].level).toBe('ok')
  })
  it('a hidden operation is not cut, so it cannot run after a through-cut', () => {
    const checks = orderChecks([profile('a', 3), { ...vcarve('v'), visible: false } as AnyOperation], ctx({ 'p-a': 4 }), 0, 0)
    expect(checks[0].level).toBe('ok')
  })
  it('reads the tool change from the post', () => {
    expect(toolChangeHow('M5\nM0').manual).toBe(true)
    expect(toolChangeHow('M6 T{tool}').manual).toBe(false)
    expect(toolChangeHow('M0 (MSG change tool)\nG38.2 Z-110').short).toBe('pause, change, probe Z')
  })
})
