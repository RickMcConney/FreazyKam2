import { describe, it, expect } from 'vitest'
import { Heightfield } from './heightfield'
import { parseGcode } from './gcodeParser'

// The 3D view draws what a ROUGHING pass left darker than a finished surface, so ground the
// finish never reached stands out — on the real Santa tray it was a strip the finish skipped,
// invisible in the sim and plain on the board.

const grid = (W: number, H: number, T: number) => {
  const cell = 0.5
  const NX = Math.round(W / cell) + 1, NY = Math.round(H / cell) + 1
  return { NX, NY, sx: cell, sy: cell, gx0: 0, gy0: 0, T, orgX: 0, orgY: 0, cellMM: cell, bounds: { x0: 0, y0: 0, x1: W, y1: H, empty: false } }
}
const cellAt = (hf: Heightfield, x: number, y: number) => Math.round(y / hf.sy) * hf.NX + Math.round(x / hf.sx)

describe('the G-code parser tells a roughing pass from the rest', () => {
  it('flags the moves under a "Roughing:" tool line, and none after the next tool line', () => {
    const p = parseGcode([
      '(Finishing: Taper  3D raster)',
      '(Roughing: 1/4" End Mill  dia 6.350mm  flutes:2)',
      'G0 X0 Y0 Z1', 'G1 Z-2 F300', 'G1 X10',
      '(5° Taper  tip Ø1.000mm  dia 4.000mm  flutes:2)',
      '(vbit-angle:5.000)', '(taper-tip:1.000)',
      'G1 X0 Y1 Z-2.3',
      '(Tool: 1/4" End Mill  dia 6.350mm  flutes:2  outside · 10mm)',
      'G1 X10 Y20 Z-5',
    ].join('\n'), 5)
    const rough = p.segments.map((s) => !!p.toolStates[s.toolStateIdx].toolRoughing)
    const last = p.segments.length - 1
    expect(rough[2]).toBe(true)          // the roughing cut
    expect(rough[last - 1]).toBe(false)  // the taper's finish
    expect(rough[last]).toBe(false)      // the same end mill, on a profile that is not roughing
  })
})

describe('Heightfield carve: where a roughing pass left the surface', () => {
  const ROUGH = { on: true }, FINISH = { on: false }
  const carve = (hf: Heightfield, cells: Uint8Array, y: number, z: number, how: { on: boolean }) =>
    hf.carve(5, y, 35, y, z, z, undefined, false, 6, 0, 0, undefined, 1, undefined, { cells, on: how.on })

  it('marks what a roughing cut lowers, and clears it where a finishing cut takes the surface down', () => {
    const g = grid(40, 30, 10)
    const hf = new Heightfield(g as never)
    const cells = new Uint8Array(g.NX * g.NY)
    carve(hf, cells, 10, -2, ROUGH)
    carve(hf, cells, 20, -2, ROUGH)
    expect(cells[cellAt(hf, 20, 10)]).toBe(1)
    expect(cells[cellAt(hf, 20, 20)]).toBe(1)
    expect(cells[cellAt(hf, 20, 27)]).toBe(0)   // never cut
    carve(hf, cells, 10, -2.3, FINISH)
    expect(cells[cellAt(hf, 20, 10)]).toBe(0)   // finished
    expect(cells[cellAt(hf, 20, 20)]).toBe(1)   // the finish never came here
  })

  it('clears it where a finishing cut runs over the surface the roughing left, taking nothing', () => {
    // A flat the rougher cut to size, which the finish passes over at the same height: it
    // has been finished, though no material came off.
    const g = grid(40, 30, 10)
    const hf = new Heightfield(g as never)
    const cells = new Uint8Array(g.NX * g.NY)
    carve(hf, cells, 10, -2, ROUGH)
    carve(hf, cells, 10, -2, FINISH)
    expect(cells[cellAt(hf, 20, 10)]).toBe(0)
  })

  it('cuts exactly the same surface with the mark as without it', () => {
    const g = grid(40, 30, 10)
    const a = new Heightfield(g as never), b = new Heightfield(g as never)
    const cells = new Uint8Array(g.NX * g.NY)
    carve(a, cells, 10, -2, ROUGH); carve(a, cells, 12, -2.5, FINISH)
    b.carve(5, 10, 35, 10, -2, -2, undefined, false, 6); b.carve(5, 12, 35, 12, -2.5, -2.5, undefined, false, 6)
    expect(a.topZ.every((z, i) => z === b.topZ[i])).toBe(true)
  })
})
