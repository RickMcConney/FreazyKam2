import { describe, it, expect } from 'vitest'
import { placeStlModel, standingBounds } from './stlPlacement'
import { MODEL_UPS } from './rotaryModel'
import { stlToCnc } from './stlMapping'
import { getBBox, rotateAroundD, scaleAroundD } from '../canvas/selectionUtils'
import type { StlModelBounds } from '../importers/svgImporter'

// A model that does NOT fill its own box in either axis, and is not symmetric, so a model
// stretched, mirrored or turned the wrong way all land somewhere measurably different.
const POS = new Float32Array([
  10, 20, 0,   // the box's min corner, at the model's lowest point
  50, 20, -2,
  40, 45, -5,
  18, 38, -1,
  30, 30, 0,   // an interior point at the top
])
const BOUNDS: StlModelBounds = { minX: 10, maxX: 50, minY: 20, maxY: 45, minZ: -5, maxZ: 0 }
// The import's outline: the model's box at 2 mm per model unit, centred at (100, 80).
const D0 = 'M60,55 L140,55 L140,105 L60,105 Z'

/** Where every vertex lands in CNC, as the cut reads it (the mapping buildHeightMap uses). */
function landed(d: string): [number, number, number][] {
  const p = placeStlModel(POS, BOUNDS, d)
  const map = stlToCnc(p.bounds, getBBox(d)!)
  const out: [number, number, number][] = []
  for (let i = 0; i < p.positions.length; i += 3) out.push([map.x(p.positions[i]), map.y(p.positions[i + 1]), map.z(p.positions[i + 2])])
  return out
}
const turn = ([x, y, z]: [number, number, number], deg: number, cx: number, cy: number): [number, number, number] => {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c, z]
}

describe('an STL stands as its outline does', () => {
  it('hands an unturned model back untouched, so its cut is byte-for-byte what it was', () => {
    const p = placeStlModel(POS, BOUNDS, D0)
    expect(p.positions).toBe(POS)
    expect(p.bounds).toBe(BOUNDS)
    expect(p.turned).toBe(false)
  })

  for (const deg of [30, 90, 135, -60]) {
    it(`turns the model with an outline turned ${deg}°, unstretched, about the outline's centre`, () => {
      const want = landed(D0).map((v) => turn(v, deg, 100, 80))
      const got = landed(rotateAroundD(D0, 100, 80, deg))
      // d strings carry four decimals, so the box the model is fitted to is good to ~1e-4 mm
      for (let i = 0; i < want.length; i++)
        for (let k = 0; k < 3; k++) expect(got[i][k]).toBeCloseTo(want[i][k], 3)
    })
  }

  it('calls a turn of a multiple of 90° untouched corners, and any other turn not', () => {
    expect(placeStlModel(POS, BOUNDS, rotateAroundD(D0, 100, 80, 90)).turned).toBe(false)
    expect(placeStlModel(POS, BOUNDS, rotateAroundD(D0, 100, 80, 30)).turned).toBe(true)
  })

  it('keeps a turned model\'s own aspect when the outline was stretched before the turn', () => {
    const stretched = scaleAroundD(D0, 100, 80, 1.5, 1)  // 120 × 50 mm: 3 mm per unit in X, 2 in Y
    const want = landed(stretched).map((v) => turn(v, 30, 100, 80))
    const got = landed(rotateAroundD(stretched, 100, 80, 30))
    for (let i = 0; i < want.length; i++)
      for (let k = 0; k < 3; k++) expect(got[i][k]).toBeCloseTo(want[i][k], 3)
  })

  it('leaves a model under an outline mirrored on the axes exactly where it was (Send to Other Side)', () => {
    for (const [sx, sy] of [[-1, 1], [1, -1]]) {
      const mirrored = scaleAroundD(D0, 100, 80, sx, sy)
      const p = placeStlModel(POS, BOUNDS, mirrored)
      expect(p.positions).toBe(POS)
      expect(p.bounds).toBe(BOUNDS)
    }
  })
})

describe('a model stood another way up', () => {
  const at = (p: Float32Array, i: number) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]
  const axisOf = { x: 0, y: 1, z: 2 } as const
  const minus = (a: number[], b: number[]) => a.map((v, k) => v - b[k])
  const det = (a: number[], b: number[], c: number[]) =>
    a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])

  for (const up of MODEL_UPS) {
    it(`${up}: that axis points up, and the model is turned, never mirrored`, () => {
      const p = placeStlModel(POS, BOUNDS, D0, up)
      const k = axisOf[up[0] as 'x' | 'y' | 'z'], sign = up[1] === '+' ? 1 : -1
      for (let i = 0; i < 5; i++) expect(at(p.positions, i)[2]).toBe(POS[i * 3 + k] * sign)
      const vol = (q: Float32Array) => det(minus(at(q, 1), at(q, 0)), minus(at(q, 2), at(q, 0)), minus(at(q, 3), at(q, 0)))
      expect(vol(POS)).not.toBe(0)
      expect(vol(p.positions)).toBeCloseTo(vol(POS), 3)
    })
    it(`${up}: its box is the box of the vertices as they stand`, () => {
      const p = placeStlModel(POS, BOUNDS, D0, up)
      const lo = [0, 1, 2].map((k) => Math.min(...[0, 1, 2, 3, 4].map((i) => at(p.positions, i)[k])))
      const hi = [0, 1, 2].map((k) => Math.max(...[0, 1, 2, 3, 4].map((i) => at(p.positions, i)[k])))
      const b = p.bounds
      expect([b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ].map((v) => v + 0)).toEqual([...lo, ...hi].map((v) => v + 0))
      expect(standingBounds(BOUNDS, up)).toEqual(b)
    })
  }

  it('keeps apart two ways up under one turned outline', () => {
    const d = rotateAroundD(D0, 100, 80, 30)
    const a = placeStlModel(POS, BOUNDS, d), b = placeStlModel(POS, BOUNDS, d, 'z-')
    expect(b.positions).not.toEqual(a.positions)
    expect(placeStlModel(POS, BOUNDS, d).positions).toEqual(a.positions)
  })
})
