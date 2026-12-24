// Which toolpaths a change to the tool library leaves cut for a bit that no longer exists.
import { describe, it, expect } from 'vitest'
import { opsWithOldToolShape, reshapedTools, toolShapesOf } from './toolShapes'
import type { Tool } from '../store/toolStore'
import type { AnyOperation } from '../store/toolpathStore'

const tool = (id: string, over: Partial<Tool> = {}): Tool => ({ id, name: id, type: 'endmill', diameterMM: 6, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 20, ...over })
const lib = [tool('em'), tool('v', { type: 'vbit', vbitAngleDeg: 60 }), tool('other')]
const byId = (tools: Tool[]) => new Map(tools.map((t) => [t.id, t]))
/** An operation as generated with `lib`. */
const made = (id: string, over: Record<string, unknown>): AnyOperation => {
  const op = { id, type: 'profile', status: 'done', visible: true, segments: [], ...over } as unknown as AnyOperation
  return { ...op, generatedWith: { safeHeightMM: 5, toolShapes: toolShapesOf(op, byId(lib)) } } as AnyOperation
}
const change = (id: string, over: Partial<Tool>) => lib.map((t) => (t.id === id ? { ...t, ...over } : t))

describe('reshapedTools', () => {
  it('names a bit whose type, size, angle or corner changed, and not one whose speeds did', () => {
    expect(reshapedTools(lib, change('v', { vbitAngleDeg: 90 }))).toEqual(['v'])
    expect(reshapedTools(lib, change('em', { diameterMM: 6.35 }))).toEqual(['em'])
    expect(reshapedTools(lib, change('em', { rpm: 12000, xyFeedMmMin: 800, name: 'New name', fluteCount: 1 }))).toEqual([])
  })

  it('does not call an added or a deleted bit changed', () => {
    expect(reshapedTools(lib, [...lib, tool('new')])).toEqual([])
    expect(reshapedTools(lib, lib.slice(1))).toEqual([])
  })
})

describe('opsWithOldToolShape', () => {
  const ops = [
    made('v-carve', { type: 'vcarve', toolId: 'v' }),
    made('its floor', { type: 'vcarve', toolId: 'em', clearing: { toolId: 'em', vbitToolId: 'v' }, clearPass: true }),
    made('finish', { type: 'pocket', toolId: 'other', finishing: { toolId: 'other', clearToolId: 'em' } }),
    made('unrelated', { toolId: 'other' }),
    made('failed', { type: 'vcarve', toolId: 'v', status: 'error' }),
  ]
  const stale = (tools: Tool[]) => opsWithOldToolShape(ops, tools, new Set(reshapedTools(lib, tools))).map((o) => o.id)

  it('finds every finished toolpath that names the bit, as its second cutter too', () => {
    expect(stale(change('v', { vbitAngleDeg: 90 }))).toEqual(['v-carve', 'its floor'])
    expect(stale(change('em', { diameterMM: 3 }))).toEqual(['its floor', 'finish'])
  })

  it('finds none when the bit was changed back before anything was regenerated', () => {
    expect(opsWithOldToolShape(ops, lib, new Set(['v']))).toEqual([])
  })

  it('leaves alone one whose other bit has been deleted, which could only fail', () => {
    expect(stale(change('v', { vbitAngleDeg: 90 }).filter((t) => t.id !== 'em'))).toEqual(['v-carve'])
  })
})
