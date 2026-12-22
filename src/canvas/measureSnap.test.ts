import { describe, it, expect } from 'vitest'
import { measureSnap, nearestOnOutline, nearestVertex } from './measureSnap'
import { buildVertexIndex } from './objectSnap'
import type { Pt2 } from '../cam/pathFlattener'

// A 10 × 10 square at the origin, as a closed polyline.
const square: Pt2[] = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]

describe('what the Measure tool snaps to', () => {
  it('the nearest point on an outline is the perpendicular foot on the nearest edge', () => {
    expect(nearestOnOutline([square], 4, -0.5)).toEqual({ x: 4, y: 0, dist: 0.5 })
    // Past a corner the foot is clamped to the corner itself.
    const c = nearestOnOutline([square], 11, -1)!
    expect([c.x, c.y]).toEqual([10, 0])
  })
  it('a curve can be measured from anywhere along it: a point between a circle\'s nodes', () => {
    const ring: Pt2[] = Array.from({ length: 361 }, (_, i) => [20 * Math.cos(i * Math.PI / 180), 20 * Math.sin(i * Math.PI / 180)])
    const p = nearestOnOutline([ring], 21 * Math.cos(0.5), 21 * Math.sin(0.5))!
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(20, 2)
  })
  it('finds a shape vertex in a neighbouring index cell, and none out of reach', () => {
    const idx = buildVertexIndex([{ x: 9.9, y: 0 }, { x: 50, y: 50 }], 5)
    expect(nearestVertex(idx, 10.3, 0.2, 1)).toEqual({ x: 9.9, y: 0 })
    expect(nearestVertex(idx, 30, 30, 1)).toBeNull()
  })
  it('a point within reach wins over the outline under the cursor; the nearer point of the two kinds wins', () => {
    expect(measureSnap(9.6, 0.2, 1, null, { x: 10, y: 0 }, [square])).toEqual({ x: 10, y: 0, kind: 'vertex' })
    expect(measureSnap(5.1, 0.2, 1, { x: 5, y: 0 }, { x: 10, y: 0 }, [square])).toEqual({ x: 5, y: 0, kind: 'anchor' })
  })
  it('along an edge, away from every point, the outline itself; off it, nothing', () => {
    expect(measureSnap(3, 0.4, 1, null, null, [square])).toEqual({ x: 3, y: 0, kind: 'edge' })
    expect(measureSnap(3, 3, 1, null, null, [square])).toBeNull()
  })
})
