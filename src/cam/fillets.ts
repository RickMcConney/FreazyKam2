// ROUNDED CORNERS of an outline, for what must keep off them: a holding tab (cam/tabPlacement)
// and a strip (cam/bridges). Both know a sharp corner by the angle at one vertex. A corner
// drawn with a radius turns a little at each of many, so it read as a curve, and a tab or
// strip was put half way round it.
//
// A tight bend with straighter outline either side is a corner. A bend that goes all the way
// round is not: on a small disc every place is as good as any other.

import type { Pt2 } from './pathFlattener'

/** Bends tighter than this hold a tab or strip round a turn. Wider ones it lies flat enough on. */
const MAX_RADIUS_MM = 10
/** A bend turning less than this in all is not a corner — the same as at a sharp one. */
const MIN_TURN = (40 * Math.PI) / 180
/** A vertex turning more than this is a sharp corner by itself, not a facet of a bend. */
const MAX_FACET = (50 * Math.PI) / 180

/**
 * The stretches of `pts` that are rounded corners, as arc lengths [from, to] along it. On a
 * closed outline (its last point repeats its first) one that runs over the start ends past
 * the total length.
 */
export function filletSpans(pts: readonly (Pt2 | [number, number])[]): [number, number][] {
  const P: { x: number; y: number; s: number }[] = []
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i], q = P[P.length - 1]
    if (i > 0) s += Math.hypot(x - pts[i - 1][0], y - pts[i - 1][1])
    if (!q || Math.hypot(x - q.x, y - q.y) > 1e-6) P.push({ x, y, s })
  }
  const total = s
  const closed = P.length > 3 && Math.hypot(P[0].x - P[P.length - 1].x, P[0].y - P[P.length - 1].y) < 1e-6
  if (closed) P.pop()
  const n = P.length
  if (n < 3) return []

  // Each vertex's turn (signed) where it is a facet of a tight bend, else 0.
  const seg = (i: number) => { const a = P[(i + n) % n], b = P[(i + 1) % n]; return { x: b.x - a.x, y: b.y - a.y, l: Math.hypot(b.x - a.x, b.y - a.y) } }
  const turn = P.map((_, i) => {
    if (!closed && (i === 0 || i === n - 1)) return 0
    const a = seg(i - 1), b = seg(i)
    const t = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y)
    if (Math.abs(t) < 1e-6 || Math.abs(t) > MAX_FACET) return 0
    // The outline this vertex's turn is spread over: half of each facet beside it. Where the
    // bend meets a straight, only the facet's half.
    const short = Math.min(a.l, b.l)
    const over = (a.l <= 1.5 * short ? a.l / 2 : 0) + (b.l <= 1.5 * short ? b.l / 2 : 0)
    return over / Math.abs(t) <= MAX_RADIUS_MM ? t : 0
  })
  const joined = (i: number) => {
    const a = turn[i], b = turn[(i + 1) % n]
    return a * b > 0 && seg(i).l <= 1.3 * MAX_RADIUS_MM * (Math.abs(a) + Math.abs(b)) / 2
  }

  // Start where no bend runs on, so none is met half way.
  let first = 0
  if (closed) { while (first < n && joined((first + n - 1) % n)) first++ }
  if (first === n) return []
  const out: [number, number][] = []
  for (let k = 0; k < n; k++) {
    const i = (first + k) % n
    if (turn[i] === 0) continue
    let j = i, sum = turn[i]
    while (k < n - 1 && joined(j)) { j = (j + 1) % n; sum += turn[j]; k++ }
    if (j === i || Math.abs(sum) < MIN_TURN) continue
    out.push([P[i].s, P[j].s + (j < i ? total : 0)])
  }
  return out
}
