import { describe, it, expect } from 'vitest'
import { gridSteps, labelEvery } from './gridUtils'
import { snapPoint } from './viewport'

const ORG = { x: 0, y: 0 }
describe('the grid', () => {
  it('follows the zoom until it is locked, and then keeps its size', () => {
    const lock = gridSteps(4, 'mm', null)
    expect(gridSteps(40, 'mm', null)).not.toEqual(lock)
    expect(gridSteps(40, 'mm', lock)).toEqual(lock)
    expect(gridSteps(0.1, 'mm', lock)).toEqual(lock)
  })
  it('snaps to the locked size at any zoom', () => {
    const lock = { majorMM: 25, minorMM: 5 }
    expect(snapPoint({ x: 12.4, y: 7.6 }, { x: 0, y: 0, scale: 80 }, 'mm', ORG, lock)).toEqual({ x: 10, y: 10 })
    expect(snapPoint({ x: 12.4, y: 7.6 }, { x: 0, y: 0, scale: 80 }, 'mm', ORG, null)).not.toEqual({ x: 10, y: 10 })
  })
  it('labels every line at the zooms it picks for itself, and fewer when locked and zoomed out', () => {
    for (let s = 0.09; s < 150; s *= 1.05) for (const u of ['mm', 'in'] as const) expect(labelEvery(gridSteps(s, u, null).majorMM * s)).toBe(1)
    expect(labelEvery(10)).toBe(5)
  })
})
