import { describe, it, expect } from 'vitest'
import { gridSteps, countEvery } from './gridUtils'
import { snapPoint } from './viewport'

const ORG = { x: 0, y: 0 }
describe('the grid', () => {
  it('follows the zoom until it is locked, and then keeps its size', () => {
    const lock = gridSteps(4, 'mm', null)
    expect(gridSteps(40, 'mm', null)).not.toEqual(lock)
    for (const s of [0.1, 4, 40]) expect(gridSteps(s, 'mm', lock).minorMM).toBe(lock.minorMM)
  })
  it('never has a line finer than the locked size, and zoomed in has no others', () => {
    const lock = { majorMM: 25, minorMM: 5 }
    for (let s = 0.09; s < 150; s *= 1.05) expect(gridSteps(s, 'mm', lock).minorMM).toBe(5)
    expect(gridSteps(80, 'mm', lock)).toEqual({ majorMM: 5, minorMM: 5 })
  })
  it('keeps heavier lines to count by when locked and zoomed out, never too close to number', () => {
    const lock = { majorMM: 25, minorMM: 5 }
    expect(gridSteps(4, 'mm', lock).majorMM).toBe(25)
    expect(gridSteps(1.5, 'mm', lock).majorMM).toBe(50)
    for (let s = 0.001; s < 150; s *= 1.05) for (const u of ['mm', 'in'] as const) expect(gridSteps(s, u, lock).majorMM * s).toBeGreaterThanOrEqual(56)
  })
  it('snaps to the locked size at any zoom', () => {
    const lock = { majorMM: 25, minorMM: 5 }
    expect(snapPoint({ x: 12.4, y: 7.6 }, { x: 0, y: 0, scale: 80 }, 'mm', ORG, lock)).toEqual({ x: 10, y: 10 })
    expect(snapPoint({ x: 12.4, y: 7.6 }, { x: 0, y: 0, scale: 80 }, 'mm', ORG, null)).not.toEqual({ x: 10, y: 10 })
  })
  it('counts a locked quarter-inch grid in whole inches', () => {
    expect(countEvery(25, 'in')).toBe(4)
    expect(countEvery(10, 'in')).toBe(8)
  })
})
