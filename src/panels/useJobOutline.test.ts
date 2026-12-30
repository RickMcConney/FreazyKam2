import { describe, it, expect } from 'vitest'
import { outlinePath } from './useJobOutline'

describe('the outline on the map', () => {
  const o = { duMM: 50, halfMM: 20, hi: Float32Array.of(20, 12, 20), lo: Float32Array.of(-20, -8, -20) }
  it('runs along the top from the chuck and back along the bottom, about the centreline', () => {
    expect(outlinePath(o, { minX: -10, minY: -20, maxX: 90, maxY: 20 }, true))
      .toBe('M-10.00,20.00L40.00,12.00L90.00,20.00L90.00,-20.00L40.00,-8.00L-10.00,-20.00Z')
  })
  it('turns with a bar that lies up the drawing', () => {
    expect(outlinePath(o, { minX: -20, minY: -10, maxX: 20, maxY: 90 }, false))
      .toBe('M-20.00,-10.00L-12.00,40.00L-20.00,90.00L20.00,90.00L8.00,40.00L20.00,-10.00Z')
  })
})
