// The bar as the simulator cuts it: the same wood however the program is played.
import { describe, it, expect } from 'vitest'
import { RotaryField, type ToolSurface } from './rotaryField'

const TAU = 2 * Math.PI
const bar = { shape: 'round' as const, lengthMM: 40, sizeMM: 28 }
const mill = (R: number): ToolSurface => ({ R, f: new Float32Array(514) })
const ball = (R: number): ToolSurface => ({ R, f: Float32Array.from({ length: 514 }, (_, i) => R - Math.sqrt(Math.max(0, R * R - (Math.min(1, i / 512) * R) ** 2))) })
/** A spiral with a wander in it: from (u, turn, radius) to the next. */
const path = Array.from({ length: 60 }, (_, i) => [10 + i * 0.2, i * 0.37, 9 + 2 * Math.sin(i * 0.7)] as const)

/** The path carved in frames that each cover `frame` of a move, whichever move they fall in. */
function play(frame: number, tool: ToolSurface): Float32Array {
  const f = new RotaryField(bar, 0.2)
  let left = frame
  for (let i = 1; i < path.length; i++) {
    let from = 0
    while (from < 1) {
      const to = Math.min(1, from + left)
      f.carve(...path[i - 1], ...path[i], tool, false, from, to)
      left -= to - from
      if (left <= 1e-12) left = frame
      from = to
    }
  }
  return f.r
}

describe('the bar in the simulator', () => {
  it('is the same wood, cell for cell, at every playback speed', () => {
    for (const tool of [ball(1.5), mill(1.5)]) {
      const whole = play(1e9, tool)
      expect(whole.some((r) => r < 14)).toBe(true)
      for (const frame of [0.013, 0.21, 0.5, 1.7, 9]) expect(play(frame, tool)).toEqual(whole)
    }
  })
  it('is cut only as far as the move has gone', () => {
    const f = new RotaryField(bar, 0.2), row = Math.round(20 / f.du)
    f.carve(20, 0, 8, 20, Math.PI, 8, mill(1.5), false, 0, 0.5)
    const at = (deg: number) => f.r[row * f.na + Math.round(deg / 360 * f.na)]
    expect(at(45)).toBeLessThan(8.2); expect(at(135)).toBe(14)
    f.carve(20, 0, 8, 20, Math.PI, 8, mill(1.5), false, 0.5, 1)
    expect(at(135)).toBeLessThan(8.2)
  })
  it('has a flat face cut whole all round, with no teeth, however little past a row the side of the mill stands', () => {
    for (const past of [0.0005, 0.002, 0.01, 0.05]) {
      const f = new RotaryField(bar, 0.12), R = 1.5875, row = 200, u = row * f.du - R + past
      for (let k = 0; k < 72; k++) f.carve(u, k / 72 * TAU, 5, u, (k + 1) / 72 * TAU, 5, mill(R), false)
      const cells = Array.from({ length: f.na }, (_, k) => f.r[row * f.na + k])
      expect(cells.filter((r) => r > 5.2).length, `${past} mm past`).toBe(0)
      expect(f.r[(row + 1) * f.na]).toBe(14)
    }
  })
})
