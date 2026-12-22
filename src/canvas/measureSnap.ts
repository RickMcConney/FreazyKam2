// WHAT THE MEASURE TOOL SNAPS TO. Three kinds of point, nearest first within a few screen
// pixels, and in this order of preference when two are equally near:
//   anchor — a part's box corners, edge middles and centre (the Constrain tool's anchors),
//            for measuring a part's overall size and centre-to-centre spacing
//   vertex — the shape's REAL points: every segment's end in its outline (a polygon's
//            corners, the ends of a rounded corner, a circle's four quadrant points)
//   edge   — the nearest point ON the outline, worked out on a finely flattened copy, so a
//            curve can be measured from anywhere along it, not only at its nodes
// Pure: the tool hands in the candidates and the outline near the cursor.
import type { Pt2 } from '../cam/pathFlattener'
import type { VertexIndex } from './objectSnap'

export type MeasureSnapKind = 'anchor' | 'vertex' | 'edge'
export interface MeasureSnap { x: number; y: number; kind: MeasureSnapKind }

/** The vertex in `index` nearest (x, y) within `tolMM`, or null. */
export function nearestVertex(index: VertexIndex, x: number, y: number, tolMM: number): { x: number; y: number } | null {
  const c = index.cell
  const reach = Math.ceil(tolMM / c)
  const cx = Math.floor(x / c), cy = Math.floor(y / c)
  let best: { x: number; y: number } | null = null
  let bestD2 = tolMM * tolMM
  for (let i = cx - reach; i <= cx + reach; i++) for (let j = cy - reach; j <= cy + reach; j++) {
    for (const p of index.cells.get(`${i},${j}`) ?? []) {
      const d2 = (p.x - x) ** 2 + (p.y - y) ** 2
      if (d2 <= bestD2) { bestD2 = d2; best = p }
    }
  }
  return best
}

/** The point on any of `rings` (polylines, each closed or open) nearest (x, y), with its
 *  distance; null for no segment. */
export function nearestOnOutline(rings: readonly Pt2[][], x: number, y: number): { x: number; y: number; dist: number } | null {
  let best: { x: number; y: number; dist: number } | null = null
  for (const r of rings) {
    for (let k = 1; k < r.length; k++) {
      const [ax, ay] = r[k - 1], [bx, by] = r[k]
      const dx = bx - ax, dy = by - ay
      const len2 = dx * dx + dy * dy
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0
      const px = ax + t * dx, py = ay + t * dy
      const dist = Math.hypot(x - px, y - py)
      if (!best || dist < best.dist) best = { x: px, y: py, dist }
    }
  }
  return best
}

/**
 * The point a Measure click at (x, y) takes, or null for none within `tolMM` (the click
 * then takes the cursor itself). A point (anchor or vertex) wins over the outline when it is
 * within reach: it is the one you are aiming for; the outline is what is under the cursor
 * everywhere along an edge.
 */
export function measureSnap(x: number, y: number, tolMM: number,
  anchor: { x: number; y: number } | null, vertex: { x: number; y: number } | null,
  outline: readonly Pt2[][]): MeasureSnap | null {
  const d = (p: { x: number; y: number } | null) => (p ? Math.hypot(p.x - x, p.y - y) : Infinity)
  const da = d(anchor), dv = d(vertex)
  if (da <= tolMM || dv <= tolMM) return da <= dv ? { ...anchor!, kind: 'anchor' } : { ...vertex!, kind: 'vertex' }
  const e = nearestOnOutline(outline, x, y)
  return e && e.dist <= tolMM ? { x: e.x, y: e.y, kind: 'edge' } : null
}
