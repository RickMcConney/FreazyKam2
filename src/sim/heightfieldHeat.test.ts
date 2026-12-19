import { describe, it, expect } from 'vitest'
import { Heightfield, bandAt, subPieces, type HeatPieces } from './heightfield'

// The 3D view's chip-load colours: what a carve records where it takes material off.

const grid = (W: number, H: number, T: number) => {
  const cell = 0.5
  const NX = Math.round(W / cell) + 1, NY = Math.round(H / cell) + 1
  return { NX, NY, sx: cell, sy: cell, gx0: 0, gy0: 0, T, orgX: 0, orgY: 0, cellMM: cell, bounds: { x0: 0, y0: 0, x1: W, y1: H, empty: false } }
}
const cellAt = (hf: Heightfield, x: number, y: number) => Math.round(y / hf.sy) * hf.NX + Math.round(x / hf.sx)

describe('bandAt / subPieces', () => {
  const pieces: HeatPieces = [[0, 0.2, 2], [0.2, 0.8, 4], [0.8, 1, 3]]

  it('reads the band at a point along the move', () => {
    expect(bandAt(pieces, 0)).toBe(2)
    expect(bandAt(pieces, 0.5)).toBe(4)
    expect(bandAt(pieces, 0.95)).toBe(3)
    expect(bandAt(pieces, 1)).toBe(3)
    expect(bandAt([], 0.5)).toBe(0)
  })

  it('cuts the pieces down to a stretch of the move, rescaled', () => {
    const half = subPieces(pieces, 0.5, 1)
    expect(half.map((p) => p[2])).toEqual([4, 3])
    expect(half[0][1]).toBeCloseTo(0.6)
    expect(half[1][1]).toBe(1)
    expect(subPieces(pieces, 0.3, 0.6)).toEqual([[0, 1, 4]])
    expect(subPieces([[0, 1, 4]], 0.3, 0.6)).toEqual([[0, 1, 4]])
  })
})

describe('Heightfield carve heat', () => {
  it('marks every sample it lowers with band + 1, by where along the move it lies', () => {
    const g = grid(40, 20, 10)
    const hf = new Heightfield(g as never)
    const cells = new Uint8Array(g.NX * g.NY)
    // A 6 mm end mill along y = 10 from x = 5 to 35: slow at the start, on speed after.
    hf.carve(5, 10, 35, 10, -2, -2, undefined, false, 6, 0, 0, undefined, 1, { cells, pieces: [[0, 0.5, 1], [0.5, 1, 4]] })
    expect(cells[cellAt(hf, 10, 10)]).toBe(2)
    expect(cells[cellAt(hf, 30, 10)]).toBe(5)
    expect(cells[cellAt(hf, 30, 18)]).toBe(0)   // outside the cut
  })

  it('leaves the band of the pass that last took material off', () => {
    const g = grid(40, 20, 10)
    const hf = new Heightfield(g as never)
    const cells = new Uint8Array(g.NX * g.NY)
    hf.carve(5, 10, 35, 10, -2, -2, undefined, false, 6, 0, 0, undefined, 1, { cells, pieces: [[0, 1, 4]] })
    // Deeper over the same ground: it lowers the floor, so it is what the floor shows.
    hf.carve(5, 10, 35, 10, -4, -4, undefined, false, 6, 0, 0, undefined, 1, { cells, pieces: [[0, 1, 5]] })
    expect(cells[cellAt(hf, 20, 10)]).toBe(6)
    // Over it again at the same depth: nothing comes off, so nothing changes.
    hf.carve(5, 10, 35, 10, -4, -4, undefined, false, 6, 0, 0, undefined, 1, { cells, pieces: [[0, 1, 2]] })
    expect(cells[cellAt(hf, 20, 10)]).toBe(6)
  })

  it('records nothing without a heat mark, and cuts the same with one', () => {
    const g = grid(40, 20, 10)
    const a = new Heightfield(g as never), b = new Heightfield(g as never)
    const cells = new Uint8Array(g.NX * g.NY)
    a.carve(5, 5, 35, 15, -1, -3, undefined, false, 6)
    b.carve(5, 5, 35, 15, -1, -3, undefined, false, 6, 0, 0, undefined, 1, { cells, pieces: [[0, 1, 4]] })
    expect(Array.from(b.topZ)).toEqual(Array.from(a.topZ))
  })
})
