import { describe, it, expect } from 'vitest'
import { encodeRevolve, isRevolve, revolveBounds, revolveMesh, revolveProfile, type RevolveProfile } from './revolve'
import { barVertices, modelOnBar, MODEL_UPS, reachMM } from './rotaryModel'

const profile = (d: string, across = true, axis = 25) => { const p = revolveProfile(d, across, axis); if ('error' in p) throw new Error(p.error); return p }
const why = (d: string) => { const p = revolveProfile(d, true, 25); return 'error' in p ? p.error : '' }
/** Signed: positive only for a closed skin with its faces outward. */
function volume(v: Float32Array): number {
  let six = 0
  for (let i = 0; i < v.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = v.subarray(i, i + 9)
    six += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)
  }
  return six / 6
}

describe('a line revolved about the bar', () => {
  it('becomes a closed solid: a straight one, a cylinder', () => {
    const p = profile('M 20 35 L 60 35')
    expect(p.pts).toEqual([[20, 10], [60, 10]])
    expect(revolveBounds(p)).toEqual({ minX: -10, maxX: 10, minY: -10, maxY: 10, minZ: 20, maxZ: 60 })
    expect(volume(revolveMesh(encodeRevolve(p))) / (Math.PI * 100 * 40)).toBeCloseTo(1, 2)
  })
  it('is the same drawn below the centreline, or beside a bar that lies up the drawing', () => {
    expect(profile('M 20 15 L 60 15').pts).toEqual([[20, 10], [60, 10]])
    expect(profile('M 35 20 L 35 60', false).pts).toEqual([[20, 10], [60, 10]])
  })
  it('of a closed shape is a ring, with its hole', () => {
    const p = profile('M 20 30 L 60 30 L 60 35 L 20 35 Z')
    expect(p.closed).toBe(true)
    expect(Math.abs(volume(revolveMesh(encodeRevolve(p)))) / (Math.PI * (100 - 25) * 40)).toBeCloseTo(1, 2)
  })
  it('says why a line makes nothing', () => {
    expect(why('M 20 15 L 60 35')).toMatch(/crosses the centreline/)
    expect(why('M 20 25 L 60 25')).toMatch(/lies on the centreline/)
    expect(why('M 20 30 L 20 40')).toMatch(/no length along/)
    expect(why('M 20 30 L 40 30 M 50 30 L 60 30')).toMatch(/several pieces/)
  })
  it('is told from an STL file', () => {
    expect(isRevolve(encodeRevolve({ closed: false, pts: [[0, 1], [1, 1]] } as RevolveProfile))).toBe(true)
    expect(isRevolve('c29saWQ=')).toBe(false)
  })
})

describe('a model held on the bar', () => {
  // A corner tetrahedron: no two ways of holding it are alike, and a mirrored one has its volume negated.
  const T = new Float32Array([0, 0, 0, 0, 3, 0, 2, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0, 5, 0, 3, 0, 2, 0, 0, 0, 3, 0, 0, 0, 5])
  const B = { minX: 0, maxX: 2, minY: 0, maxY: 3, minZ: 0, maxZ: 5 }
  const place = { up: 'z+' as const, turnDeg: 0, scale: 1, atMM: 40, across: true }
  it('is turned and never mirrored, whichever way it is laid', () => {
    for (const up of MODEL_UPS) for (const turnDeg of [0, 37]) {
      expect(volume(barVertices(T, B, { ...place, up, turnDeg, scale: 2 }))).toBeCloseTo(volume(T) * 8, 3)
    }
  })
  it('lies along the bar by the axis chosen, its middle where it is put', () => {
    expect(modelOnBar(B, 'x+')).toEqual({ lengthMM: 2, widthMM: 5 })
    for (const up of MODEL_UPS) {
      const v = barVertices(T, B, { ...place, up }), us = Array.from(v).filter((_, i) => i % 3 === 0)
      expect((Math.min(...us) + Math.max(...us)) / 2).toBeCloseTo(40)
      expect(Math.max(...us) - Math.min(...us)).toBeCloseTo(modelOnBar(B, up).lengthMM)
    }
  })
  it('reaches as far from the centreline however it is turned about it', () => {
    expect(reachMM(barVertices(T, B, { ...place, turnDeg: 73 }))).toBeCloseTo(reachMM(barVertices(T, B, place)), 4)
  })
})
