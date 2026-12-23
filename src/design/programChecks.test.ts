import { describe, it, expect } from 'vitest'
import { opSummary, toolChangeHow, type ProgramCtx } from './programChecks'
import { isThroughCut } from '../cam/programOps'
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
  it('says so when the depth is a percentage of the stock', () => {
    const op = { ...profile('a', 1.5), depthPercent: 50 } as AnyOperation
    expect(opSummary(op, ctx())).toBe('outside · 1.50 mm (50 %)')
  })
  it('reads the tool change from the post', () => {
    expect(toolChangeHow('M5\nM0').manual).toBe(true)
    expect(toolChangeHow('M6 T{tool}').manual).toBe(false)
    expect(toolChangeHow('M0 (MSG change tool)\nG38.2 Z-110').short).toBe('pause, change, probe Z')
  })
})
