import { describe, it, expect } from 'vitest'
import { neighbourOp } from './stepProgram'
import { shortcutLabel } from '../shortcuts'
import type { AnyOperation } from '../store/toolpathStore'

const op = (id: string, type = 'profile') => ({ id, type }) as unknown as AnyOperation

describe('stepping through the program', () => {
  const ops = [op('a'), op('g', 'gcode'), op('b'), op('c')]
  it('goes to the next and the previous operation in cut order', () => {
    expect(neighbourOp(ops, 'b', 1)?.id).toBe('c')
    expect(neighbourOp(ops, 'c', -1)?.id).toBe('b')
  })
  it('skips imported G-code, which has no form', () => {
    expect(neighbourOp(ops, 'a', 1)?.id).toBe('b')
    expect(neighbourOp(ops, 'b', -1)?.id).toBe('a')
  })
  it('stops at either end and for an unknown id', () => {
    expect(neighbourOp(ops, 'a', -1)).toBeNull()
    expect(neighbourOp(ops, 'c', 1)).toBeNull()
    expect(neighbourOp(ops, 'x', 1)).toBeNull()
  })
  it('writes the arrow shortcuts as arrows', () => {
    expect(shortcutLabel('prev-op')).toBe('←')
    expect(shortcutLabel('next-op')).toBe('→')
    expect(shortcutLabel('hide-op')).toBe('H')
  })
})
