import { describe, it, expect } from 'vitest'
import { filletSpans } from './fillets'
import { flattenPath } from './pathFlattener'
import { tabPositions, tabPointAt } from './tabPlacement'
import { planBridges, ringCorners, targetSpots } from './bridges'

const round = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r},${y} L${x + w - r},${y} A${r},${r},0,0,1,${x + w},${y + r} L${x + w},${y + h - r} A${r},${r},0,0,1,${x + w - r},${y + h}`
  + ` L${x + r},${y + h} A${r},${r},0,0,1,${x},${y + h - r} L${x},${y + r} A${r},${r},0,0,1,${x + r},${y} Z`
const ringOf = (d: string, tol: number) => flattenPath(d, tol)[0] as [number, number][]
/** How far (x, y) is round a corner of the 0,0 w × h plate: 0 on its straight sides. */
const inCorner = (x: number, y: number, w: number, h: number, r: number) => {
  const dx = Math.max(r - x, x - (w - r)), dy = Math.max(r - y, y - (h - r))
  return Math.max(0, Math.min(dx, dy))
}

describe('filletSpans', () => {
  for (const tol of [0.05, 0.25]) for (const r of [1.5, 3, 5, 9]) {
    it(`finds the four ${r} mm corners of a plate, flattened at ${tol}`, () => {
      const spans = filletSpans(ringOf(round(0, 0, 200, 120, r), tol))
      expect(spans).toHaveLength(4)
      for (const [a, b] of spans) expect(b - a).toBeCloseTo((Math.PI / 2) * r, 0)
    })
  }
  it('finds one that runs over the start of the outline', () => {
    const d = 'M200,60 L200,115 A5,5,0,0,1,195,120 L5,120 A5,5,0,0,1,0,115 L0,5 A5,5,0,0,1,5,0 L195,0 A5,5,0,0,1,200,5 Z'
    expect(filletSpans(ringOf(d, 0.05))).toHaveLength(4)
    const pts = ringOf(round(0, 0, 200, 120, 5), 0.05)
    const k = pts.findIndex(([x, y]) => x > 197 && y > 1 && y < 4)
    const turned = [...pts.slice(k, -1), ...pts.slice(0, k + 1)]
    expect(filletSpans(turned)).toHaveLength(4)
  })
  it('finds none on a disc of any size, a wide bend, or a sharp rectangle', () => {
    for (const r of [3, 6, 9, 40]) expect(filletSpans(ringOf(`M${r},0 A${r},${r},0,1,1,${-r},0 A${r},${r},0,1,1,${r},0 Z`, 0.05))).toEqual([])
    expect(filletSpans(ringOf(round(0, 0, 200, 120, 25), 0.05))).toEqual([])
    expect(filletSpans([[0, 0], [12, 0], [12, 200], [0, 200], [0, 0]])).toEqual([])
  })
})

describe('tabs and strips keep off a rounded corner', () => {
  it('a tab stands with its whole length on a straight side, at any count', () => {
    for (const [w, h] of [[450, 450], [240, 400], [50, 100], [50, 500]]) for (let count = 1; count <= 12; count++) {
      const sp = flattenPath(round(0, 0, w, h, 5), 0.05)
      for (const t of tabPositions(sp, count, 5)) {
        const p = tabPointAt(sp, t)!
        for (const e of [-2.5, 0, 2.5]) expect(inCorner(p.x + e * p.tx, p.y + e * p.ty, w, h, 5)).toBeLessThan(1e-3)
      }
    }
  })
  it('the places strips aim for are on the straight sides', () => {
    for (let count = 1; count <= 8; count++) {
      const spots = targetSpots(flattenPath(round(0, 0, 240, 400, 5), 0.25) as [number, number][][], count, 6.7)
      expect(spots).toHaveLength(count)
      for (const { x, y } of spots) expect(inCorner(x, y, 240, 400, 5)).toBe(0)
    }
  })
  it('a strip between two plates and out to the sheet lands on neither one\'s corners', () => {
    const parts = [{ id: 'a', d: round(50, 50, 450, 450, 5) }, { id: 'b', d: round(506.95, 50, 250, 400, 5) }, { id: 'c', d: round(763.9, 50, 50, 100, 5) }]
    const joins = planBridges(parts, { widthMM: 1220, heightMM: 2440 }, { count: 3, toolRadiusMM: 3.175, widthMM: 5 })
    const corners = parts.flatMap((p) => ringCorners(ringOf(p.d, 0.25)))
    for (const j of joins) {
      const ends = [[j.line.x1, j.line.y1], ...('part' in j.b ? [[j.line.x2, j.line.y2]] : [])]
      for (const [x, y] of ends) expect(Math.min(...corners.map(([cx, cy]) => Math.hypot(cx - x, cy - y)))).toBeGreaterThan(6)
    }
  })
})
