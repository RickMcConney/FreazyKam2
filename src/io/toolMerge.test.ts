import { describe, it, expect } from 'vitest'
import { mergeProjectTools, sameCut } from './toolMerge'
import type { Tool } from '../store/toolStore'
import type { AnyOperation } from '../store/toolpathStore'

const tool = (id: string, over: Partial<Tool> = {}): Tool => ({
  id, name: id, type: 'endmill', diameterMM: 6.35, fluteCount: 2, rpm: 18000,
  xyFeedMmMin: 2000, zFeedMmMin: 500, maxDepthMM: 20, ...over,
})
const op = (id: string, over: Record<string, unknown>): AnyOperation =>
  ({ id, type: 'pocket', segments: [], ...over } as unknown as AnyOperation)

describe('mergeProjectTools — opening a project never replaces the library', () => {
  it('keeps every library tool, and adds only the file tools its operations cut with', () => {
    const lib = [tool('mine')]
    const r = mergeProjectTools(lib, [tool('used'), tool('unused')], [op('o', { toolId: 'used' })])
    expect(r.tools.map((t) => t.id)).toEqual(['mine', 'used'])
    expect([r.added, r.renamed]).toEqual([1, 0])
  })

  it('uses the library copy of a tool with the same id and cut — its name and feeds are the user\'s', () => {
    const lib = [tool('t', { name: 'My 1/4', xyFeedMmMin: 1800 })]
    const ops = [op('o', { toolId: 't' })]
    const r = mergeProjectTools(lib, [tool('t', { name: 'Their 1/4', xyFeedMmMin: 3000 })], ops)
    expect(r.tools).toBe(lib)
    expect(r.operations).toBe(ops)
    expect(r.added).toBe(0)
  })

  it('adds a same-id tool with a DIFFERENT cut under a new id and points every tool field at it', () => {
    // Cutting with the library's 1/4" where the file meant its 1/8" would machine every
    // one of those toolpaths with the wrong bit.
    const lib = [tool('t')]
    const ops = [
      op('p', { toolId: 't', segments: [{ x: 0, y: 0, z: 0, rapid: true, toolChange: 't' }, { x: 1, y: 0, z: -1, rapid: false }] }),
      op('i', { type: 'inlay', toolId: 'v', vbitToolId: 'v', pocketToolId: 't' }),
      op('other', { toolId: 'v' }),
    ]
    const r = mergeProjectTools(lib, [tool('t', { diameterMM: 3.175 }), tool('v', { type: 'vbit', vbitAngleDeg: 60 })], ops)
    const newId = r.tools[1].id
    expect(newId).not.toBe('t')
    expect(r.tools.map((t) => [t.id, t.diameterMM])).toEqual([['t', 6.35], [newId, 3.175], ['v', 6.35]])
    expect([r.added, r.renamed]).toEqual([2, 1])
    const [p, i, other] = r.operations as unknown as Record<string, unknown>[]
    expect(p.toolId).toBe(newId)
    expect((p.segments as { toolChange?: string }[]).map((s) => s.toolChange)).toEqual([newId, undefined])
    expect([i.toolId, i.vbitToolId, i.pocketToolId]).toEqual(['v', 'v', newId])
    expect(other).toBe(ops[2])
  })

  it('opening the same file again adds nothing, even after its copy is renamed', () => {
    const file = [tool('t', { name: 'Ball', diameterMM: 3.175 })]
    const ops = [op('o', { toolId: 't' })]
    const first = mergeProjectTools([tool('t', { name: 'Ball' })], file, ops)
    expect(first.added).toBe(1)
    const copyId = first.tools[1].id
    for (const lib of [first.tools, first.tools.map((t) => (t.id === copyId ? { ...t, name: 'Small ball' } : t))]) {
      const again = mergeProjectTools(lib, file, ops)
      expect(again.tools).toBe(lib)
      expect((again.operations[0] as unknown as { toolId: string }).toolId).toBe(copyId)
    }
  })

  it('a bit the library has under another id is used, not added — a deleted duplicate stays deleted', () => {
    const lib = [tool('kept', { name: 'Ball', xyFeedMmMin: 900 })]
    const r = mergeProjectTools(lib, [tool('deleted', { name: 'Ball' })], [op('o', { toolId: 'deleted' })])
    expect(r.tools).toBe(lib)
    expect((r.operations[0] as unknown as { toolId: string }).toolId).toBe('kept')
  })

  it('a different bit of the same cut is still added — a downcut is not a compression', () => {
    const r = mergeProjectTools([tool('a', { name: 'Compression' })], [tool('b', { name: 'Downcut' })], [op('o', { toolId: 'b' })])
    expect(r.added).toBe(1)
  })

  it('brings across and re-points the tools a flat-bottomed V-carve names inside its clearing', () => {
    const ops = [op('v', { type: 'vcarve', toolId: 'v', clearing: { toolId: 'e', vbitToolId: 'v', stepDownMM: 1, stepoverPercent: 40 } })]
    const lib = [tool('e'), tool('v', { type: 'vbit', vbitAngleDeg: 60 })]
    const r = mergeProjectTools(lib, [tool('e', { diameterMM: 3.175 }), tool('v', { type: 'vbit', vbitAngleDeg: 90 })], ops)
    const [em, vb] = r.tools.slice(2).map((t) => t.id)
    expect(r.added).toBe(2)
    expect(r.operations[0]).toMatchObject({ toolId: vb, clearing: { toolId: em, vbitToolId: vb } })
  })

  it('brings across and re-points the tools a pocket names inside its finishing', () => {
    const ops = [op('p', { toolId: 'big', finishing: { toolId: 'small', clearToolId: 'big', wallStockMM: 0.3 } })]
    const r = mergeProjectTools([tool('big'), tool('small')], [tool('big', { diameterMM: 12 }), tool('small', { diameterMM: 2 })], ops)
    const [big, small] = [12, 2].map((d) => r.tools.find((t) => t.diameterMM === d)!.id)
    expect(r.operations[0]).toMatchObject({ toolId: big, finishing: { toolId: small, clearToolId: big, wallStockMM: 0.3 } })
  })

  it('leaves the inlay "none" finish sentinel and a tool the file does not carry alone', () => {
    const ops = [op('i', { type: 'inlay', toolId: 'gone', vbitToolId: 'none' })]
    const r = mergeProjectTools([tool('t')], [], ops)
    expect(r.operations).toBe(ops)
    expect(r.added).toBe(0)
  })
})

describe('sameCut — what a toolpath is computed from, and nothing else', () => {
  it('ignores name, flutes, rpm and feeds', () => {
    expect(sameCut(tool('a'), tool('a', { name: 'x', fluteCount: 3, rpm: 1, xyFeedMmMin: 1, zFeedMmMin: 1 }))).toBe(true)
  })
  it('differs on type or diameter', () => {
    expect(sameCut(tool('a'), tool('a', { type: 'ballnose' }))).toBe(false)
    expect(sameCut(tool('a'), tool('a', { diameterMM: 3 }))).toBe(false)
  })
  it('differs on a V-bit or taper angle, and on a taper\'s length — it sets how wide the taper opens', () => {
    expect(sameCut(tool('a', { type: 'vbit', vbitAngleDeg: 60 }), tool('a', { type: 'vbit', vbitAngleDeg: 90 }))).toBe(false)
    const taper = (over: Partial<Tool>) => tool('a', { type: 'taper', diameterMM: 1, vbitAngleDeg: 5, ...over })
    expect(sameCut(taper({}), taper({ maxDepthMM: 25 }))).toBe(false)
    expect(sameCut(tool('a'), tool('a', { maxDepthMM: 25 }))).toBe(true)
  })
  it('differs on a bull nose\'s corner radius — a 1/4" corner and a 3/8" one are different bowl bits', () => {
    const bull = (cornerRadiusMM: number) => tool('a', { type: 'bullnose', diameterMM: 25.4, cornerRadiusMM })
    expect(sameCut(bull(6.35), bull(9.525))).toBe(false)
    expect(sameCut(bull(6.35), bull(6.35))).toBe(true)
  })
})
