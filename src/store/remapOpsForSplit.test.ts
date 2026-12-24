import { describe, it, expect } from 'vitest'
import { remapOpsForSplit, referencedPathIds, refsPathId } from './toolpathStore'
import type { AnyOperation } from './toolpathStore'

const base = {
  id: 'op1', name: 'Op', toolId: 't1', status: 'done' as const,
  segments: [{}] as never, color: '#fff', visible: true,
}
const SUBS = ['s1', 's2', 's3']

const profile = (over: Partial<AnyOperation> = {}) =>
  ({ ...base, type: 'profile', pathId: 'gear', side: 'outside', depthMM: 6,
     stepDownMM: 2, direction: 'climb', rampIn: false, ...over }) as AnyOperation

describe('remapOpsForSplit', () => {
  it('leaves operations that never referenced the path alone', () => {
    const other = profile({ id: 'other', pathId: 'elsewhere' })
    const { ops, changed } = remapOpsForSplit([other], 'gear', SUBS)
    expect(changed).toBe(false)
    expect(ops).toEqual([other])
  })

  it('swaps an island reference for all the sub-paths, segments intact', () => {
    // The combined island geometry is unchanged, so the toolpath is identical.
    const pocket = { ...base, type: 'pocket', pathId: 'plate', islandIds: ['gear', 'other'],
      depthMM: 5, stepDownMM: 2, stepoverPercent: 40, passAngleDeg: 0,
      direction: 'climb', strategy: 'raster', rampIn: false } as AnyOperation
    const { ops, changed } = remapOpsForSplit([pocket], 'gear', SUBS)
    expect(changed).toBe(true)
    expect(ops).toHaveLength(1)
    expect((ops[0] as { islandIds: string[] }).islandIds).toEqual([...SUBS, 'other'])
    expect(ops[0].segments).toEqual(base.segments)
    expect(ops[0].status).toBe('done')
  })

  it('DROPS a source operation — it must never be cloned onto the sub-paths', () => {
    // Cloning looks like the obvious repair for the lost work and is wrong: a
    // profile of a compound path treats it as ONE region, so `outside` cuts
    // round the outer boundary only. Cloned onto every sub-path, the bore and
    // the spokes get cut on their outside too and the tool takes the spokes
    // off. Losing an operation the user can see is gone beats silently
    // machining something else; one undo restores it.
    for (const op of [profile(), profile({ type: 'trochoidal' })]) {
      const { ops, changed } = remapOpsForSplit([op], 'gear', SUBS)
      expect(changed).toBe(true)
      expect(ops).toHaveLength(0)
    }
  })

  it('keeps the rest of the program in order around a dropped op', () => {
    const before = profile({ id: 'a', pathId: 'other' })
    const after = profile({ id: 'c', pathId: 'another' })
    const { ops } = remapOpsForSplit([before, profile({ id: 'b' }), after], 'gear', SUBS)
    expect(ops.map((o) => o.id)).toEqual(['a', 'c'])
  })

  const inlay = (over: Record<string, unknown> = {}) => ({ ...base, type: 'inlay', role: 'male', phase: 'endmill', pathId: 'plug',
    islandIds: ['i0', 'i1'], islandPlugIds: [['p0'], ['p1']], ...over }) as unknown as AnyOperation
  const split = (op: AnyOperation, id: string) => remapOpsForSplit([op], id, ['s1', 's2']).ops[0] as unknown as Record<string, unknown> | undefined

  it('keeps the plugs of an inlay beside their own islands when one island is split', () => {
    expect(split(inlay(), 'i0')).toMatchObject({ islandIds: ['s1', 's2', 'i1'], islandPlugIds: [['p0'], ['p0'], ['p1']] })
  })

  it('follows a split PLUG, which nothing else about the operation names', () => {
    expect(split(inlay(), 'p1')).toMatchObject({ islandIds: ['i0', 'i1'], islandPlugIds: [['p0'], ['s1', 's2']] })
    expect(split(inlay({ fieldId: 'f', fieldPlugIds: ['q'] }), 'q')).toMatchObject({ fieldId: 'f', fieldPlugIds: ['s1', 's2'] })
  })

  it('drops an inlay whose field is split, as one split itself, rather than leave it pointing at nothing', () => {
    expect(split(inlay({ fieldId: 'f' }), 'f')).toBeUndefined()
    expect(split(inlay(), 'plug')).toBeUndefined()
  })

  it('takes a split cut-out off the inlay and asks for it again, as deleting one does', () => {
    expect(split(inlay({ bandId: 'band' }), 'band')).toMatchObject({ bandId: undefined, status: 'needs-update' })
  })

  it('leaves an inlay that names none of it as the same object', () => {
    const op = inlay()
    expect(remapOpsForSplit([op], 'elsewhere', SUBS)).toEqual({ ops: [op], changed: false })
  })
})

describe('referencedPathIds', () => {
  it('counts what only limits a cut: a drawn boundary in use, an inlay\'s cut-out', () => {
    const relief = (boundary: string) => ({ ...base, type: 'profile3d', pathId: 'model', boundary, boundaryPathId: 'ring' }) as unknown as AnyOperation
    expect(referencedPathIds(relief('path'))).toEqual(['model', 'ring'])
    expect(referencedPathIds(relief('stock'))).toEqual(['model'])
    expect(refsPathId(relief('path'), 'ring')).toBe(true)
    expect(refsPathId({ ...base, type: 'inlay', pathId: 'plug', islandIds: [], bandId: 'band' } as unknown as AnyOperation, 'band')).toBe(true)
  })
})
