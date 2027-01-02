// What the 3D view paints as left by a rapid: what the export check would report, and no more.
import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { HeightfieldMaterial } from './HeightfieldMaterial'
import { parseGcode } from '../sim/gcodeParser'
import { findRapidGouges } from '../sim/rapidGouge'

const END = '(Tool: End Mill  dia 6.000mm  flutes:2)'
const run = (T: number, lines: string[], tool = END) => {
  const p = parseGcode([tool, ...lines].join('\n'), 5)
  const hf = new HeightfieldMaterial(50, 50, T, p.segments, p.toolStates, 0, 0, new THREE.Texture())
  do hf.applyUpTo(p.segments, p.segments.length - 1, 1); while (hf.catchingUp)
  const damage = (hf as unknown as { _damage: Uint8Array | null })._damage
  return {
    marked: damage ? damage.reduce((n, d) => n + (d ? 1 : 0), 0) : 0,
    gouges: findRapidGouges(p.segments, p.toolStates, { widthMM: 50, heightMM: 50, thicknessMM: T, orgX: 0, orgY: 0 }).length,
  }
}

describe('the mark a rapid leaves in the 3D view', () => {
  // Off the grid's own lines on purpose, and at depths a float32 height cannot hold exactly.
  for (const [T, z, x] of [[10, -3, 20.137], [6.35, -1.27, 20.061], [18, -5.7, 21.413]] as const) {
    it(`is none for a lift beside the wall of its own cut (${T} mm stock, ${z})`, () => {
      const r = run(T, [`G0 X${x} Y10.083 Z5`, `G1 Z${z} F300`, `G1 Y40.217 F1000`, 'G0 Z5'])
      expect(r).toEqual({ marked: 0, gouges: 0 })
    })
    it(`is none for a rapid back down a slot to a depth already cut (${T} mm stock, ${z})`, () => {
      const r = run(T, [`G0 X${x} Y10.083 Z5`, `G1 Z${z} F300`, `G1 Y40.217 F1000`, 'G0 Z5', `G0 X${x} Y25`, `G0 Z${z}`, 'G0 Z5'])
      expect(r).toEqual({ marked: 0, gouges: 0 })
    })
  }

  it('is none for a rapid down a cleared slot that grazes its wall by less than the grid can place', () => {
    const r = run(10, ['G0 X20.137 Y10.083 Z5', 'G1 Z-3 F300', 'G1 Y40.217 F1000', 'G0 Z5', 'G0 X20.187 Y25', 'G0 Z-3', 'G0 Z5'])
    expect(r).toEqual({ marked: 0, gouges: 0 })
  })

  it('is none for a V-bit lifting out of its groove', () => {
    const r = run(10, ['G0 X20.137 Y10 Z5', 'G1 Z-3 F300', 'G1 Y40 F1000', 'G0 Z5'], '(Tool: V-Bit  dia 12.000mm  angle:90.0  flutes:2)')
    expect(r).toEqual({ marked: 0, gouges: 0 })
  })

  it('is there for a rapid down into stock, and for one across it', () => {
    const down = run(10, ['G0 X20 Y20 Z5', 'G0 Z-3', 'G0 Z5'])
    expect(down.gouges).toBe(1)
    expect(down.marked).toBeGreaterThan(50)
    const across = run(10, ['G0 X10 Y20 Z5', 'G1 Z-3 F300', 'G0 X40', 'G0 Z5'])
    expect(across.gouges).toBe(1)
    expect(across.marked).toBeGreaterThan(500)
  })

  it('goes when a later cut reaches it', () => {
    expect(run(10, ['G0 X10 Y20 Z5', 'G0 Z-3', 'G0 Z5', 'G0 X5 Y20', 'G1 Z-4 F300', 'G1 X30 F1000', 'G0 Z5']).marked).toBe(0)
  })
})
