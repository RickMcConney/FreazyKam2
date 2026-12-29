// ─── Rolling the cutter round a sharp point ───────────────────────────────────
//
// An outside offset with mitred corners carries on straight past a sharp point of the part
// and turns out in the waste, up to four times the offset away. That point is not needed:
// the cutter leaves the same sharp corner when its edge stays against the tip and it rolls
// round. And the swing costs parts: on a tight nest it runs into the neighbour, whose wall
// is only as far off as the cutter is wide.
//
// So each corner that stands further from the part than the offset is replaced by the arc
// about the tip. Everything else of the path is left exactly as it was: straight runs, inside
// corners, and curves, whose many small bends stay under MIN_TURN_DEG.

import { stripClosingDuplicate } from './geom'
import { ptSegDistSq, type Pt2 } from './pathFlattener'

// Bends gentler than this keep their mitre, which stands at most 1.5% of the offset out.
const MIN_TURN_DEG = 20
// How far the arc's chords may cut inside it, mm.
const ARC_SAG_MM = 0.002
const EPS_MM = 1e-4

/** The point of `outlines` (closed) nearest to `p`, and how far away it is. */
function nearestOn(p: Pt2, outlines: Pt2[][]): { q: Pt2; d: number } {
  let best = Infinity
  let q: Pt2 = p
  for (const r of outlines) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, ay] = r[j]
    const dx = r[i][0] - ax, dy = r[i][1] - ay
    const l2 = dx * dx + dy * dy
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2)) : 0
    const x = ax + t * dx, y = ay + t * dy
    const d = (p[0] - x) ** 2 + (p[1] - y) ** 2
    if (d < best) { best = d; q = [x, y] }
  }
  return { q, d: Math.sqrt(best) }
}

/** Where the perpendicular from `v` meets the line a–b, when that is between a and b. */
function footOn(v: Pt2, a: Pt2, b: Pt2): Pt2 | null {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const len = Math.hypot(dx, dy)
  if (len < 1e-9) return null
  const s = ((v[0] - a[0]) * dx + (v[1] - a[1]) * dy) / len
  if (s < -EPS_MM || s > len + EPS_MM) return null
  return [a[0] + (s * dx) / len, a[1] + (s * dy) / len]
}

function arcAbout(v: Pt2, from: Pt2, to: Pt2): Pt2[] {
  const r = Math.hypot(from[0] - v[0], from[1] - v[1])
  const a0 = Math.atan2(from[1] - v[1], from[0] - v[0])
  const turn = Math.atan2(to[1] - v[1], to[0] - v[0]) - a0
  const sweep = Math.atan2(Math.sin(turn), Math.cos(turn)) // the short way round
  const step = 2 * Math.acos(Math.max(0.5, 1 - ARC_SAG_MM / r))
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / step))
  const mid = Array.from({ length: n - 1 }, (_, k): Pt2 => {
    const a = a0 + (sweep * (k + 1)) / n
    return [v[0] + r * Math.cos(a), v[1] + r * Math.sin(a)]
  })
  return [from, ...mid, to]
}

/**
 * `rings` — the closed `outlines` grown by `offsetMM` with mitred corners — with the corners
 * that stand out past a sharp point of the part turned into arcs about that point. `which`
 * picks the corners, given the piece of path the arc would replace; without it, all of them.
 *
 * A corner another part of the outline has cut into cannot be taken alone: `complete` is
 * then false and that corner is left as it was.
 */
export function rollRoundPoints(
  rings: Pt2[][], outlines: Pt2[][], offsetMM: number, which: (corner: Pt2[]) => boolean = () => true,
): { rings: Pt2[][]; complete: boolean } {
  const subs = outlines.map((r) => stripClosingDuplicate(r))
  const minTurnCos = Math.cos((MIN_TURN_DEG * Math.PI) / 180)
  let complete = true

  const out = rings.map((ring) => {
    const n = ring.length
    // The tip each vertex stands out past, null for one that lies where it should.
    const tips = ring.map((p, i): Pt2 | null => {
      const a = ring[(i + n - 1) % n], b = ring[(i + 1) % n]
      const ux = p[0] - a[0], uy = p[1] - a[1], wx = b[0] - p[0], wy = b[1] - p[1]
      if (ux * wx + uy * wy > minTurnCos * Math.hypot(ux, uy) * Math.hypot(wx, wy)) return null
      const { q, d } = nearestOn(p, subs)
      return d > offsetMM + EPS_MM ? q : null
    })
    const same = (i: number, j: number) => {
      const a = tips[(i + n) % n], b = tips[(j + n) % n]
      return !!a && !!b && Math.hypot(a[0] - b[0], a[1] - b[1]) < EPS_MM
    }
    const start = ring.findIndex((_, i) => !same(i - 1, i))
    if (start < 0 || !tips.some(Boolean)) return ring

    const pts: Pt2[] = []
    for (let k = 0; k < n;) {
      const i = (start + k) % n
      const tip = tips[i]
      // A very sharp point has two vertices, where the mitre was cut off square.
      let count = 1
      while (tip && k + count < n && same(i + count - 1, i + count)) count++
      const own = Array.from({ length: count }, (_, m) => ring[(i + m) % n])
      k += count
      if (!tip) { pts.push(own[0]); continue }
      const from = footOn(tip, ring[(i + n - 1) % n], own[0])
      const to = footOn(tip, own[count - 1], ring[(i + count) % n])
      if (!from || !to) complete = false
      if (from && to && which([from, ...own, to])) for (const p of arcAbout(tip, from, to)) pts.push(p)
      else for (const p of own) pts.push(p)
    }
    return pts
  })
  return { rings: out, complete }
}

/** Does the open line `line` come nearer than `withinMM` to one of the closed `outlines`? */
export function comesWithin(line: Pt2[], outlines: Pt2[][], withinMM: number): boolean {
  const lim = withinMM * withinMM
  const xs = line.map((p) => p[0]), ys = line.map((p) => p[1])
  const x0 = Math.min(...xs) - withinMM, x1 = Math.max(...xs) + withinMM
  const y0 = Math.min(...ys) - withinMM, y1 = Math.max(...ys) + withinMM
  const side = (a: Pt2, b: Pt2, p: Pt2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
  for (const r of outlines) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const c = r[j], d = r[i]
    if (Math.max(c[0], d[0]) < x0 || Math.min(c[0], d[0]) > x1 || Math.max(c[1], d[1]) < y0 || Math.min(c[1], d[1]) > y1) continue
    for (let k = 1; k < line.length; k++) {
      const a = line[k - 1], b = line[k]
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true
      if (ptSegDistSq(a[0], a[1], c[0], c[1], d[0], d[1]) < lim || ptSegDistSq(b[0], b[1], c[0], c[1], d[0], d[1]) < lim
        || ptSegDistSq(c[0], c[1], a[0], a[1], b[0], b[1]) < lim || ptSegDistSq(d[0], d[1], a[0], a[1], b[0], b[1]) < lim) return true
    }
  }
  return false
}
