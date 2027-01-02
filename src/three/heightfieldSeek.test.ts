// Jumping about a 3D simulation lands on exactly the stock a run from the start leaves.
import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { HeightfieldMaterial } from './HeightfieldMaterial'
import { parseGcode } from '../sim/gcodeParser'

const tool = (name: string, extra = '', label = 'Tool') => [`(${label}: ${name}  dia 6.000mm  flutes:2)`, extra].filter(Boolean)
const rows = (z: number, y0: number) => Array.from({ length: 12 }, (_, i) => [
  `G0 X5 Y${y0 + i * 2} Z5`, `G1 Z${z} F300`, `G1 X45 Y${y0 + i * 2 + 1} Z${z - 0.5} F1000`, 'G0 Z5']).flat()
const P = parseGcode([
  // A roughing pass, whose ground the view keeps marked until a later cut reaches it.
  ...tool('End Mill', '', 'Roughing'), ...rows(-2, 5),
  // A rapid into stock, which leaves a red mark a later cut may clear.
  'G0 X25 Y38', 'G0 Z-3', 'G0 Z5',
  ...tool('Ball', '(ballnose)'), ...rows(-3, 10),
  ...tool('End Mill'), ...rows(-4, 16),
].join('\n'), 5)
const make = () => new HeightfieldMaterial(50, 50, 10, P.segments, P.toolStates, 0, 0, new THREE.Texture(),
  undefined, 'top', false, 1, null, P.toolStarts.map((t) => t.segIdx))
type Hf = ReturnType<typeof make>
const go = (hf: Hf, idx: number, t: number, budget?: number) => { do hf.applyUpTo(P.segments, idx, t, budget); while (hf.catchingUp) }
const damage = (hf: Hf) => (hf as unknown as { _damage: Uint8Array })._damage
const rough = (hf: Hf) => (hf as unknown as { _rough: Uint8Array })._rough
const same = (a: Hf, b: Hf) =>
  a.topZ.every((z, i) => z === b.topZ[i]) && damage(a).every((d, i) => d === damage(b)[i]) &&
  rough(a).every((d, i) => d === rough(b)[i])
const LAST = P.segments.length - 1

describe('HeightfieldMaterial — jumping to a point in the run', () => {
  it('saves the stock at each tool change and the finished part on the way', () => {
    const hf = make()
    go(hf, LAST, 1)
    expect(P.toolStarts).toHaveLength(3)
    expect(rough(hf).some((r) => r === 1)).toBe(true)   // the roughing's ground no later pass reached
    expect(hf.savedCount).toBeGreaterThanOrEqual(3)   // two changes and the end
  })

  it('any jump, back or on, leaves exactly the stock a run from the start does', { timeout: 60000 }, () => {
    const hf = make()
    go(hf, LAST, 1)
    const changes = P.toolStarts.slice(1).map((t) => t.segIdx)
    const at = [...changes, 0, LAST, ...changes.map((c) => c - 1), ...changes.map((c) => c + 1), 30, 70, 5, 90, 52, LAST]
    for (const [k, idx] of at.entries()) {
      const t = k % 3 === 0 ? 1 : 0.4
      go(hf, idx, t)
      const fresh = make()
      go(fresh, idx, t)
      expect(same(hf, fresh), `jump ${k} to ${idx} at ${t}`).toBe(true)
    }
  })

  it('a state saved during playback is not spoilt by the move it was part way through', () => {
    const c = P.toolStarts[1].segIdx
    const hf = make()
    for (let i = 0; i <= c + 3; i++) for (const t of [0.3, 0.7, 1]) go(hf, i, t)
    go(hf, c, 0)
    const fresh = make()
    go(fresh, c, 0)
    expect(same(hf, fresh)).toBe(true)
  })

  it('goes back to a tool change without carving the program up to it again', () => {
    const hf = make()
    go(hf, LAST, 1)
    const carve = (hf as unknown as { _hf: { carve: (...a: unknown[]) => number } })._hf
    const real = carve.carve.bind(carve)
    let n = 0
    carve.carve = (...a) => { n++; return real(...a) }
    go(hf, P.toolStarts[2].segIdx, 0)
    expect(n).toBe(0)
    go(hf, LAST, 1)
    // The last move alone, a rapid: once to mark what it went into, once to carve it.
    expect(n).toBeLessThanOrEqual(2)
  })
})
