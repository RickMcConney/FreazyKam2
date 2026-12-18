import { describe, it, expect } from 'vitest'
import { opRanges, opAt } from './simOps'
import type { SimSegment } from './gcodeParser'

const seg = (lineIdx: number, startTimeS: number) => ({ lineIdx, startTimeS } as SimSegment)

describe('opRanges', () => {
  it('turns section start lines into time ranges that tile the program', () => {
    const segments = [seg(3, 0), seg(4, 2), seg(9, 5), seg(10, 7), seg(15, 9)]
    const r = opRanges([{ opId: 'a', line: 2 }, { opId: 'b', line: 8 }, { opId: 'c', line: 14 }], segments, 12)
    expect(r).toEqual([
      { opId: 'a', startS: 0, endS: 5 },
      { opId: 'b', startS: 5, endS: 9 },
      { opId: 'c', startS: 9, endS: 12 },
    ])
  })
  it('leaves out a section with no moves', () => {
    const segments = [seg(3, 0), seg(9, 5)]
    const r = opRanges([{ opId: 'a', line: 2 }, { opId: 'empty', line: 8 }, { opId: 'b', line: 8 }], segments, 6)
    expect(r.map((x) => x.opId)).toEqual(['a', 'b'])
  })
  it('finds the operation at a time, and the last one once finished', () => {
    const ops = [{ opId: 'a', op: undefined, startS: 0, endS: 5 }, { opId: 'b', op: undefined, startS: 5, endS: 9 }]
    expect(opAt(ops, 0)).toBe(0)
    expect(opAt(ops, 5)).toBe(1)
    expect(opAt(ops, 9)).toBe(1)
    expect(opAt([], 1)).toBe(-1)
  })
})
