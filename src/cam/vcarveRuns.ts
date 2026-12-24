// THE ORDER OF A FLAT-BOTTOMED V-CARVE'S V-BIT PASSES. Its path is made in parts by three
// generators — loops clearing the floor the end mill missed, the band carve that forms the
// sloped walls, a lap of the floor's outline — and two things are asked of the order:
//
//   - FEWER PLUNGES. Where a shape is only a little wider than its two walls the parts come out
//     as dozens of fragments, many cutting only what another cuts as well. A logo carved 4 mm
//     deep with a 90° bit read as the tool pecking at the corners (48 runs).
//   - GROUND FARTHER FROM THE WALL BEFORE THE GROUND BESIDE IT. A wall formed by a bit buried to
//     full depth in solid wood comes out rough; formed with the ground beside it already open,
//     it is a light cut.
//
// The second used to be enforced by WHICH GENERATOR made a run: every floor loop before any
// wall. That was wrong both ways. On a logo the floor loops are the corner patches the end mill
// could not reach, so the bit visited every corner before forming any wall ("odd corner pokes
// first"). And on a bar whose floor is narrower than one V-bit stepover the only floor "loop" is
// the wall's own foot, while the middle is cleared by the band carve, so the bar was carved from
// its walls inward. Now the rule is stated about what a run CUTS, whoever made it:
//
//   A piece waits for every piece that overlaps it and lies farther from the drawn outline.
//
// Runs are cut into short pieces first, so a lap waits only for the corner it is passing, not
// for every corner of the region; and when the piece ahead is blocked, what blocks it is cut
// next. So the lap reaches a corner, the bit clears the corner, and the lap goes on.
//
// Plunges: a run that would cut nothing the rest of the path does not is dropped, and a link
// between two pieces that would cut nothing the path does not is made without lifting.
//
// A flat V-carve hands this only its CLEARING: the moves that form the wall are taken out first
// and cut last, as one pass (cam/vcarveWall). Ordered here piece by piece, a spur into a sharp
// point waited for the lap on both sides of it and was cut after the whole loop.

import { vProfileHeightMM, vRadiusAtHeightMM, ptSegDist } from './geom'
import type { Pt2 } from './pathFlattener'
import type { MotionSegment } from '../store/toolpathStore'

/** A dropped run may leave this much standing, mm: well under a floor loop's own ridges. */
const DROP_TOL_MM = 0.02
/** A link may cut this much past the carve, mm — the test's own rounding. */
const LINK_TOL_MM = 0.005
/** Spacing of the points a move is tested at, mm. */
const TEST_CELL_MM = 0.1
/** The longest link worth looking for, mm. */
const LINK_REACH_MM = 5
/** How much farther from the wall a piece must lie to go first, mm: two closer than this are
 *  the same distance in (a lap and the floor's own outline). */
const RANK_TOL_MM = 0.05
/** Two pieces starting this close to the tool are a fork in the path, not a nearer and a farther. */
const FORK_MM = 0.05
/** Spacing of the points a piece's distance and footprint are read at, mm. */
const SAMPLE_MM = 0.25

type Pt = MotionSegment   // its flags belong to the move that ENDS at it
interface Run { pts: Pt[]; cum: number[] }
interface Seg { a: Pt; b: Pt }
/** A short stretch of one run: the unit that is ordered. */
interface Piece {
  pts: Pt[]; run: number
  /** How close it comes to the drawn outline, mm. */
  rank: number
  /** Pieces that must be cut before it. */
  after: number[]
  done: boolean
  /** Its sample points with the cutter's radius at each, for overlap. */
  foot: [number, number, number][]
}

const dist3 = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

function makeRun(pts: Pt[]): Run {
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist3(pts[i - 1], pts[i]))
  return { pts, cum }
}
const lengthOf = (r: Run) => r.cum[r.cum.length - 1]
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ ...b, x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), z: a.z + t * (b.z - a.z) })

/** The same moves the other way, each keeping its own flags. */
function reversedPts(pts: Pt[]): Pt[] {
  const n = pts.length
  return pts.map((_, k) => {
    const p = pts[n - 1 - k], flags = pts[Math.min(n - 1, n - k)]
    return { ...flags, x: p.x, y: p.y, z: p.z }
  })
}

/** A run cut into stretches no longer than len, end to end, and cut at every distance along
 *  it in at (where another run starts or ends on it). */
function piecesOf(r: Run, len: number, at: number[]): Pt[][] {
  const L = lengthOf(r)
  const marks = [0, ...at.filter((s) => s > 1e-6 && s < L - 1e-6).sort((a, b) => a - b), L]
  const cuts: number[] = []
  for (let m = 1; m < marks.length; m++) {
    const a = marks[m - 1], b = marks[m]
    if (b - a < 1e-6) continue
    const n = Math.max(1, Math.round((b - a) / len))
    for (let k = 1; k <= n; k++) cuts.push(a + ((b - a) * k) / n)
  }
  if (cuts.length <= 1) return [r.pts]
  const out: Pt[][] = []
  let i = 1, cur: Pt[] = [r.pts[0]]
  for (let k = 0; k < cuts.length; k++) {
    if (k === cuts.length - 1) {
      while (i < r.pts.length) cur.push(r.pts[i++])
      out.push(cur)
      break
    }
    const s = cuts[k]
    while (i < r.pts.length - 1 && r.cum[i] <= s + 1e-9) cur.push(r.pts[i++])
    const span = r.cum[i] - r.cum[i - 1]
    const p = span > 0 ? lerp(r.pts[i - 1], r.pts[i], Math.max(0, Math.min(1, (s - r.cum[i - 1]) / span))) : r.pts[i]
    if (dist3(cur[cur.length - 1], p) > 1e-9) cur.push(p)
    out.push(cur)
    cur = [p]
  }
  return out.filter((p) => p.length >= 2)
}

/** Where along each run another run starts or ends on it, within tol: the forks of the path,
 *  where a spur leaves a lap. A piece boundary there lets the tool take the spur while it
 *  stands at its root, rather than from partway along a piece. */
function forksOn(runs: Run[], tol: number): number[][] {
  const ends: { p: Pt; run: number }[] = []
  runs.forEach((r, ri) => { ends.push({ p: r.pts[0], run: ri }, { p: r.pts[r.pts.length - 1], run: ri }) })
  return runs.map((r, ri) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of r.pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) }
    const at: number[] = []
    for (const { p, run } of ends) {
      if (run === ri || p.x < x0 - tol || p.x > x1 + tol || p.y < y0 - tol || p.y > y1 + tol) continue
      for (let i = 1; i < r.pts.length; i++) {
        const a = r.pts[i - 1], b = r.pts[i], dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z
        const L2 = dx * dx + dy * dy + dz * dz
        const t = L2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / L2)) : 0
        if (Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y, a.z + t * dz - p.z) <= tol) { at.push(r.cum[i - 1] + t * (r.cum[i] - r.cum[i - 1])); break }
      }
    }
    return at
  })
}

/** Points along a polyline every step, ends included. */
function samples(pts: Pt[], step: number): Pt[] {
  const out: Pt[] = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step)
    for (let k = 1; k <= n; k++) out.push(lerp(a, b, k / n))
  }
  return out
}

/** The V-cutter's moves, and how deep they leave a point. */
class Cut {
  private readonly buckets = new Map<string, Seg[]>()
  constructor(private readonly tan: number, private readonly tipR: number, private readonly reach: number) {}
  private key(x: number, y: number) { return Math.floor(x / this.reach) + ',' + Math.floor(y / this.reach) }
  near(x: number, y: number): Seg[] { return this.buckets.get(this.key(x, y)) ?? [] }

  add(pts: Pt[]) {
    const g = this.reach
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], seg = { a, b }
      for (let cx = Math.floor((Math.min(a.x, b.x) - g) / g); cx <= Math.floor((Math.max(a.x, b.x) + g) / g); cx++)
        for (let cy = Math.floor((Math.min(a.y, b.y) - g) / g); cy <= Math.floor((Math.max(a.y, b.y) + g) / g); cy++) {
          const k = cx + ',' + cy, list = this.buckets.get(k)
          if (list) list.push(seg); else this.buckets.set(k, [seg])
        }
    }
  }

  /** The depth a move leaves at (x, y). Exact for a V-bit: beside a sloping move the cone that
   *  cuts deepest stands down the slope from the nearest point. For a taper it is a position
   *  the tool does pass through, so never deeper than the truth. */
  private depthFrom(a: Pt, b: Pt, x: number, y: number): number {
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy)
    let t = a.z < b.z ? 0 : 1
    if (L > 1e-9) {
      const s0 = ((x - a.x) * dx + (y - a.y) * dy) / L
      const h = Math.abs((x - a.x) * dy - (y - a.y) * dx) / L
      const k = ((b.z - a.z) / L) * this.tan
      t = Math.abs(k) >= 1 ? t : Math.max(0, Math.min(1, (s0 - (k * h) / Math.sqrt(1 - k * k)) / L))
    }
    return a.z + t * (b.z - a.z) + vProfileHeightMM(Math.hypot(a.x + t * dx - x, a.y + t * dy - y), this.tan, this.tipR)
  }

  /** Whether these moves cut nothing more than tol below what is already here. */
  covers(pts: Pt[], tol: number): boolean {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, zMin = 0
    for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); zMin = Math.min(zMin, p.z) }
    if (zMin >= 0) return true
    const holds = (x: number, y: number): boolean => {
      let z = 0
      for (let i = 1; i < pts.length; i++) z = Math.min(z, this.depthFrom(pts[i - 1], pts[i], x, y))
      return z >= -tol || this.near(x, y).some((s) => this.depthFrom(s.a, s.b, x, y) <= z + tol)
    }
    // Under the tip first: it is where a run that does cut something usually shows it.
    for (const p of pts) if (!holds(p.x, p.y)) return false
    const r = vRadiusAtHeightMM(-zMin, this.tan, this.tipR), c = TEST_CELL_MM
    for (let j = Math.ceil((y0 - r) / c); j * c <= y1 + r; j++)
      for (let i = Math.ceil((x0 - r) / c); i * c <= x1 + r; i++) if (!holds(i * c, j * c)) return false
    return true
  }
}

/** Distance to the nearest edge of a set of rings, through a grid of their edges — cells sized
 *  to hold about one edge each, so a point far from every edge does not search rings of empty
 *  cells, and a point beside a dense one does not test thousands. */
export function outlineDistance(rings: Pt2[][]): (x: number, y: number) => number {
  const grid = new Map<string, [Pt2, Pt2][]>()
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, edges = 0
  for (const ring of rings) for (const [x, y] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); edges++ }
  const cell = Math.max(0.5, Math.sqrt(((x1 - x0) * (y1 - y0) + 1) / Math.max(1, edges)), (Math.max(x1 - x0, y1 - y0) + 1) / 256)
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    for (let cx = Math.floor(Math.min(a[0], b[0]) / cell); cx <= Math.floor(Math.max(a[0], b[0]) / cell); cx++)
      for (let cy = Math.floor(Math.min(a[1], b[1]) / cell); cy <= Math.floor(Math.max(a[1], b[1]) / cell); cy++) {
        const k = cx + ',' + cy, list = grid.get(k)
        if (list) list.push([a, b]); else grid.set(k, [[a, b]])
      }
  }
  const span = Math.max(x1 - x0, y1 - y0) / cell + 2
  return (x, y) => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell)
    let best = Infinity
    // Ring of cells by ring outward, until nothing nearer can lie in a further one.
    for (let k = 0; k <= span; k++) {
      for (let i = -k; i <= k; i++) for (let j = -k; j <= k; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== k) continue
        for (const [a, b] of grid.get((cx + i) + ',' + (cy + j)) ?? []) best = Math.min(best, ptSegDist(x, y, a[0], a[1], b[0], b[1]))
      }
      if (best <= k * cell) break
    }
    return best
  }
}

/** A test of whether a straight move between two points cuts nothing these moves do not
 *  (within the joiner's link tolerance): a link that can be made without lifting. */
export function linkTest(moves: [MotionSegment, MotionSegment][], tan: number, tipR: number): (a: MotionSegment, b: MotionSegment) => boolean {
  const zMin = moves.reduce((m, [a, b]) => Math.min(m, a.z, b.z), 0)
  const cut = new Cut(tan, tipR, Math.max(1, vRadiusAtHeightMM(-zMin, tan, tipR)))
  for (const m of moves) cut.add(m)
  return (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-3 || (Math.hypot(a.x - b.x, a.y - b.y) <= LINK_REACH_MM && cut.covers([a, b], LINK_TOL_MM))
}

/**
 * The same carve in fewer runs, in a better order. segs is a V-cutter's path with its surface
 * at Z0, all moves straight; tan/tipR are the cutter's (cam/geom); outline is the drawn shape —
 * its outer rings and its holes and islands — which the order measures distance from. Returned
 * untouched if it holds anything else.
 *
 * loopsInOrder: the floor loops (the runs of `exact` moves) are cut in the order they come. For a
 * V-bit that clears the whole floor, they come from cam/inlay as a walk from each middle out, widest
 * middle first; taken nearest first after a lift, the next lobe was begun in a pocket beside its wall.
 */
export function joinVCarveRuns(segs: MotionSegment[], tan: number, tipR: number, safeZ: number, outline: Pt2[][], alsoCut: [MotionSegment, MotionSegment][] = [], loopsInOrder = false): MotionSegment[] {
  if (segs.some((s) => s.arc || s.toolChange || s.travel)) return segs
  const all: Run[] = []
  let open: Pt[] | null = null
  for (const s of segs) {
    if (s.rapid) { if (open) all.push(makeRun(open)); open = null } else (open ??= []).push(s)
  }
  if (open) all.push(makeRun(open))
  if (all.length < 1) return segs

  const zMin = segs.reduce((m, s) => Math.min(m, s.z), 0)
  const halfWidth = vRadiusAtHeightMM(-zMin, tan, tipR)
  if (!(halfWidth > 0)) return segs
  const cut = new Cut(tan, tipR, Math.max(1, halfWidth))

  // ── Drop what the rest cuts. Long runs are the carve and stay; the short are tried longest
  //    first, each against everything kept so far, so two that cover each other leave one.
  const isShort = (r: Run) => lengthOf(r) <= 8 * halfWidth
  const kept: Run[] = all.filter((r) => !isShort(r))
  for (const r of kept) cut.add(r.pts)
  // Moves cut elsewhere (a flat V-carve's wall pass, cut after this): a run they cover is dropped.
  for (const m of alsoCut) cut.add(m)
  for (const r of all.filter(isShort).sort((p, q) => lengthOf(q) - lengthOf(p))) {
    if (cut.covers(r.pts, DROP_TOL_MM)) continue
    kept.push(r); cut.add(r.pts)
  }
  // The loops, in the order they came: `kept` has the long runs first.
  const cameAt = new Map(all.map((r, i) => [r, i]))
  const chained = kept.map((r) => loopsInOrder && r.pts.length > 1 && r.pts.slice(1).every((p) => p.exact))
  const linkable = (a: Pt, b: Pt) => dist3(a, b) < 1e-3 || cut.covers([a, b], LINK_TOL_MM)

  // ── The pieces, each ranked by how near the outline it comes, and what each waits for.
  const wallAt = outline.length ? outlineDistance(outline) : () => 0
  const pieces: Piece[] = []
  const forks = forksOn(kept, FORK_MM)
  kept.forEach((r, ri) => {
    for (const pts of piecesOf(r, Math.max(2, 2 * halfWidth), forks[ri])) {
      const sm = samples(pts, SAMPLE_MM)
      pieces.push({
        pts, run: ri, done: false, after: [],
        rank: sm.reduce((m, p) => Math.min(m, wallAt(p.x, p.y)), Infinity),
        foot: sm.filter((p) => p.z < 0).map((p) => [p.x, p.y, vRadiusAtHeightMM(-p.z, tan, tipR)]),
      })
    }
  })
  // What each piece waits for: every piece of another run that lies farther in and whose
  // footprint meets its own. Footprints are matched through a grid, and a pair is only compared
  // point by point once their boxes, grown by the cutter's widest radius, meet.
  const fcell = Math.max(1, 2 * halfWidth)
  const footGrid = new Map<string, Map<number, number[]>>()
  const box = pieces.map((p) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, r = 0
    for (const [x, y, s] of p.foot) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); r = Math.max(r, s) }
    return { x0: x0 - r, y0: y0 - r, x1: x1 + r, y1: y1 + r }
  })
  pieces.forEach((p, k) => {
    const seen = new Set<string>()
    for (const [x, y] of p.foot) {
      const key = Math.floor(x / fcell) + ',' + Math.floor(y / fcell)
      if (seen.has(key)) continue
      seen.add(key)
      let byRun = footGrid.get(key)
      if (!byRun) footGrid.set(key, byRun = new Map())
      const list = byRun.get(p.run)
      if (list) list.push(k); else byRun.set(p.run, [k])
    }
  })
  const overlaps = (p: Piece, q: Piece) => p.foot.some(([x, y, r]) => q.foot.some(([u, v, s]) => (x - u) ** 2 + (y - v) ** 2 < (r + s) ** 2))
  const waitsOn: number[][] = pieces.map(() => [])
  pieces.forEach((q, k) => {
    // Cells under the piece's box, grown by one: every footprint that can meet its own.
    const near = new Set<number>(), b = box[k]
    for (let cx = Math.floor(b.x0 / fcell) - 1; cx <= Math.floor(b.x1 / fcell) + 1; cx++)
      for (let cy = Math.floor(b.y0 / fcell) - 1; cy <= Math.floor(b.y1 / fcell) + 1; cy++)
        for (const [run, ids] of footGrid.get(cx + ',' + cy) ?? []) if (run !== q.run) for (const m of ids) near.add(m)
    for (const m of near) {
      const p = pieces[m], a = box[m]
      if (p.run === q.run || (chained[p.run] && chained[q.run]) || !(p.rank > q.rank + RANK_TOL_MM)) continue
      if (a.x1 < b.x0 || b.x1 < a.x0 || a.y1 < b.y0 || b.y1 < a.y0) continue
      if (overlaps(p, q)) { q.after.push(m); waitsOn[m].push(k) }
    }
  })
  // A RUN WHOSE OWN ORDER RUNS FROM THE MIDDLE OUT keeps it. The floor loops come as one run,
  // innermost first, each loop linked to the next at depth; nothing above stops the cut from
  // entering such a run at its far end and taking it backwards, outermost loop first. A run whose
  // pieces lie clearly farther in at one end than the other is cut from that end, piece by piece.
  // (Not a run that is shallow at both ends, as a band's skeleton is — spur, middle, spur.)
  const firstOf = new Map<number, number>(), lastOf = new Map<number, number>()
  pieces.forEach((p, k) => { if (!firstOf.has(p.run)) firstOf.set(p.run, k); lastOf.set(p.run, k) })
  const wait = (k: number, on: number) => { pieces[k].after.push(on); waitsOn[on].push(k) }
  let prevEnd = -1
  for (const run of kept.map((_, i) => i).filter((i) => chained[i] && firstOf.has(i)).sort((i, j) => cameAt.get(kept[i])! - cameAt.get(kept[j])!)) {
    for (let k = firstOf.get(run)!; k <= lastOf.get(run)!; k++) { if (prevEnd >= 0) wait(k, prevEnd); prevEnd = k }
  }
  for (const [run, a] of firstOf) {
    const b = lastOf.get(run)!, n = b - a + 1
    if (n < 3 || chained[run]) continue
    const q = Math.max(1, Math.floor(n / 4))
    const mean = (from: number, to: number) => { let s = 0; for (let k = from; k < to; k++) s += pieces[k].rank; return s / (to - from) }
    const head = mean(a, a + q), tail = mean(b + 1 - q, b + 1)
    if (Math.abs(head - tail) <= 4 * RANK_TOL_MM) continue
    const forward = head > tail
    for (let k = a; k <= b; k++) {
      const prev = forward ? k - 1 : k + 1
      if (prev < a || prev > b) continue
      pieces[k].after.push(prev); waitsOn[prev].push(k)
    }
  }
  const unmet = pieces.map((p) => p.after.length)
  const ready = (k: number) => !pieces[k].done && unmet[k] === 0
  const ends = (p: Piece) => [p.pts[0], p.pts[p.pts.length - 1]]
  const isLoop = (p: Piece) => p.pts.length > 3 && dist3(p.pts[0], p.pts[p.pts.length - 1]) < 1e-6
  /** A whole closed loop begun at its point nearest the tool; anything else from either end. */
  const entry = (p: Piece, from: Pt): { d: number; pts: Pt[] } => {
    if (isLoop(p)) {
      let i0 = 0
      p.pts.forEach((q, i) => { if (dist3(q, from) < dist3(p.pts[i0], from)) i0 = i })
      return { d: dist3(p.pts[i0], from), pts: [...p.pts.slice(i0), ...p.pts.slice(1, i0 + 1)] }
    }
    const s = p.pts[0], e = p.pts[p.pts.length - 1]
    return dist3(from, e) < dist3(from, s) ? { d: dist3(from, e), pts: reversedPts(p.pts) } : { d: dist3(from, s), pts: p.pts }
  }
  // Where each piece can be entered — a loop anywhere round it, anything else at either end —
  // in cells a link's reach across, so a search looks at what is near and not at everything.
  const ecell = LINK_REACH_MM
  const entryGrid = new Map<string, Map<number, number[]>>()
  const ekey = (x: number, y: number) => Math.floor(x / ecell) + ',' + Math.floor(y / ecell)
  pieces.forEach((p, k) => {
    const seen = new Set<string>()
    for (const q of isLoop(p) ? p.pts : ends(p)) {
      const key = ekey(q.x, q.y)
      if (seen.has(key)) continue
      seen.add(key)
      let byRun = entryGrid.get(key)
      if (!byRun) entryGrid.set(key, byRun = new Map())
      const list = byRun.get(p.run)
      if (list) list.push(k); else byRun.set(p.run, [k])
    }
  })
  /** Pieces with an entry in the cells this many rings out from (x, y), but none of run skip. */
  const entriesNear = (x: number, y: number, ring: number, skip = -1): number[] => {
    const cx = Math.floor(x / ecell), cy = Math.floor(y / ecell), out = new Set<number>()
    for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue
      for (const [run, ids] of entryGrid.get((cx + i) + ',' + (cy + j)) ?? []) if (run !== skip) for (const k of ids) out.add(k)
    }
    return [...out]
  }
  const span = (() => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of pieces) for (const q of ends(p)) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y) }
    return Math.ceil(Math.max(x1 - x0, y1 - y0) / ecell) + 2
  })()
  // A piece at the edge of what is left of its run: either end of the run, or beside a piece
  // of it already cut. Going down anywhere else splits the run in two, and the second half
  // costs a lift of its own later — and a run's order is its generator's (floor loops run from
  // the middle out), which starting halfway along would turn round.
  const frontier = (k: number) => {
    const p = pieces[k]
    if (isLoop(p)) return true
    const before = k > 0 && pieces[k - 1].run === p.run ? pieces[k - 1] : null
    const after = k + 1 < pieces.length && pieces[k + 1].run === p.run ? pieces[k + 1] : null
    return !before || !after || before.done || after.done
  }
  /** The ready piece whose entry is nearest (x, y) in plan, at the edge of its run if any is. */
  const nearestReady = (from: Pt): number => {
    let best = -1, bestD = Infinity, edge = -1, edgeD = Infinity
    for (let ring = 0; ring <= span; ring++) {
      for (const k of entriesNear(from.x, from.y, ring)) {
        if (!ready(k)) continue
        const d = entry(pieces[k], { ...from, z: 0 }).d
        if (d < bestD) { best = k; bestD = d }
        if (d < edgeD && frontier(k)) { edge = k; edgeD = d }
      }
      if (edge >= 0 && edgeD <= ring * ecell) break
    }
    return edge >= 0 ? edge : best
  }

  // ── Cut them. Straight on to a piece that starts where the tool stands, or one a link that
  //    cuts nothing new reaches; else back along what was just cut, if a link is in reach from
  //    there sooner than a lift would pay; else lift — to what blocks the piece ahead, if the
  //    tool stands at one that waits, or to the nearest piece that may be cut.
  const out: MotionSegment[] = []
  let at: Pt | null = null
  let trail: Pt[] = []          // what has been cut since the last plunge, for backing up
  const go = (p: Pt) => { if (!at || dist3(at, p) > 1e-9) { out.push(p); trail.push(p) } at = p }
  // What is still to cut of the stretch a piece lies in — its run's pieces either side of it,
  // up to one already cut: at a fork, the branch with less left goes first, so a dead end is
  // cut while the tool is at its mouth and backed out of, and the long way on is taken last
  // instead of leaving the short one stranded for a lift.
  const lenOf = pieces.map((p) => p.pts.reduce((s, q, i) => (i ? s + dist3(p.pts[i - 1], q) : 0), 0))
  const backBudget = 2 * (safeZ - zMin)
  const stretchLeft = (k: number) => {
    let s = lenOf[k]
    for (let j = k - 1; j >= 0 && s <= backBudget && pieces[j].run === pieces[k].run && !pieces[j].done; j--) s += lenOf[j]
    for (let j = k + 1; j < pieces.length && s <= backBudget && pieces[j].run === pieces[k].run && !pieces[j].done; j++) s += lenOf[j]
    return s
  }
  /** Ready pieces near from that a link reaches, nearest first; at a fork, least left first.
   *  Of the run the tool is on, only the piece that carries straight on is offered: taking a
   *  later stretch of the same run would only leave the rest of it stranded. */
  const reachable = (from: Pt, onRun: number) => {
    const near: { d: number; k: number; pts: Pt[]; left: number }[] = []
    const r2 = LINK_REACH_MM * LINK_REACH_MM
    const own = lastCut >= 0 ? [lastCut - 1, lastCut + 1, ...runEnds[onRun]].filter((k) => k >= 0 && k < pieces.length && pieces[k].run === onRun) : []
    for (const k of new Set([...own, ...entriesNear(from.x, from.y, 0, onRun), ...entriesNear(from.x, from.y, 1, onRun)])) {
      if (!ready(k)) continue
      const p = pieces[k]
      if (p.run === onRun && !ends(p).some((e) => dist3(e, from) < 1e-6)) continue
      if (!isLoop(p) && ends(p).every((e) => (e.x - from.x) ** 2 + (e.y - from.y) ** 2 > r2)) continue
      // Either end of an open piece: the nearer may be one no link reaches, the other not.
      const offers = isLoop(p) ? [entry(p, from)] : [{ d: dist3(from, p.pts[0]), pts: p.pts }, { d: dist3(from, p.pts[p.pts.length - 1]), pts: reversedPts(p.pts) }]
      const left = stretchLeft(k)
      for (const en of offers) if (en.d <= LINK_REACH_MM) near.push({ ...en, k, left })
    }
    // At a fork (pieces starting where the tool stands) the branch with least left goes first;
    // otherwise straight on along the run the tool is on; otherwise a stretch with little left
    // — a tiny loop of floor — while the tool is in reach of it, out and back, rather than
    // left to cost a lift of its own later; otherwise the nearest.
    // A short stretch in reach — a spur that became free to cut only once the lap had gone by
    // on both sides of it, a tiny loop of floor — is taken now, out and back, before the tool
    // carries on: left, it costs a lift at the end. (A spur leaving the lap AHEAD of the tool
    // is not drawn forward by this: its root is a fork, a piece boundary the lap reaches first.)
    const order = (n: { d: number; k: number; left: number }) =>
      n.d < FORK_MM ? 0 : n.left <= backBudget ? 1 : pieces[n.k].run === onRun ? 2 : 3
    near.sort((a, b) => order(a) - order(b) || (order(a) === 0 ? a.left - b.left : a.d - b.d))
    for (const n of near.slice(0, 8)) if (linkable(from, n.pts[0])) return n
    return null
  }
  const finish = (k: number) => {
    pieces[k].done = true
    for (const m of waitsOn[k]) unmet[m]--
  }
  // A run's first and last pieces: a closed run's carries straight on from one to the other.
  const runEnds: number[][] = kept.map(() => [])
  pieces.forEach((p, k) => { const e = runEnds[p.run]; if (e.length === 0) e.push(k, k); else e[1] = k })
  let onRun = -1, lastCut = -1
  for (let n = pieces.length; n > 0; n--) {
    let next: { k: number; pts: Pt[] } | null = null
    if (at) {
      next = reachable(at, onRun)
      // Back along the trail, a point at a time, while that costs less than lifting.
      if (!next) {
        let spent = 0
        for (let i = trail.length - 2; i >= 0; i--) {
          spent += dist3(trail[i + 1], trail[i])
          if (spent > backBudget) break
          const n = reachable(trail[i], onRun)
          if (n) {
            // Each move back takes the flags of the move it retraces (they belong to the point
            // a move ends at, so the move back to trail[j] is the one that ended at trail[j + 1]).
            for (let j = trail.length - 2; j >= i; j--) out.push({ ...trail[j + 1], x: trail[j].x, y: trail[j].y, z: trail[j].z })
            at = trail[i]
            trail = trail.slice(0, i + 1)
            next = n
            break
          }
        }
      }
    }
    if (!next) {
      const from: Pt | null = at
      let best = -1
      if (from) {
        // The tool stands where a piece that waits begins: cut what it waits for, nearest first.
        const waiting = entriesNear(from.x, from.y, 0).find((k) => !pieces[k].done && ends(pieces[k]).some((e) => dist3(e, from) < 1e-6))
        if (waiting !== undefined) {
          const want = new Set<number>(), stack = [...pieces[waiting].after]
          while (stack.length) { const m = stack.pop()!; if (want.has(m) || pieces[m].done) continue; want.add(m); stack.push(...pieces[m].after) }
          let bestD = Infinity
          for (const m of want) if (ready(m)) {
            const d = entry(pieces[m], { ...from, z: 0 }).d + (frontier(m) ? 0 : 1e6)
            if (d < bestD) { best = m; bestD = d }
          }
        }
        if (best < 0) best = nearestReady(from)
      } else {
        // Nowhere yet: start as far in from the walls as the carve goes.
        // Of pieces equally far in, one at the edge of its run.
        const key = (k: number) => pieces[k].rank + (frontier(k) ? RANK_TOL_MM : 0)
        for (let k = 0; k < pieces.length; k++) if (ready(k) && (best < 0 || key(k) > key(best))) best = k
      }
      // Nothing ready can only mean the run orders and the depth rule disagree somewhere and
      // wait on each other: take what is farthest in, as the depth rule would.
      if (best < 0) for (let k = 0; k < pieces.length; k++) if (!pieces[k].done && (best < 0 || pieces[k].rank > pieces[best].rank)) best = k
      next = { k: best, pts: from ? entry(pieces[best], { ...from, z: 0 }).pts : pieces[best].pts }
      const start = next.pts[0]
      if (at) out.push({ x: (at as Pt).x, y: (at as Pt).y, z: safeZ, rapid: true })
      out.push({ x: start.x, y: start.y, z: safeZ, rapid: true })
      at = null
      trail = []
    }
    // The move onto a piece is a link, not one of its own moves: it carries no flags of theirs.
    next.pts.forEach((q, i) => go(i === 0 ? { x: q.x, y: q.y, z: q.z, rapid: false } : q))
    finish(next.k)
    onRun = pieces[next.k].run
    lastCut = next.k
  }
  if (at) out.push({ x: (at as Pt).x, y: (at as Pt).y, z: safeZ, rapid: true })
  return out
}
