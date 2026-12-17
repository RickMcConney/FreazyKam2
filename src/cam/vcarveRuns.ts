// FEWER PLUNGES IN A FLAT-BOTTOMED V-CARVE. Its V-bit path is made in parts — the walls' bands,
// a lap of the floor, the loops that clear it — and where a shape is only a little wider than
// its two sloped walls those parts come out as dozens of fragments: a spur into every corner,
// each with its own lift and plunge, many cutting only what another cuts as well. On a logo
// carved 4 mm deep with a 90° bit it read as the tool pecking at the corners (48 runs).
//
// Both steps rest on one question, asked of the whole carve: would this move cut anything
// the rest of the path does not? A run that would not is dropped. A link between two runs that
// would not is safe to make without lifting, whatever lies between them.

import { vProfileHeightMM, vRadiusAtHeightMM } from './geom'
import type { MotionSegment } from '../store/toolpathStore'

/** A dropped run may leave this much standing, mm: well under a floor loop's own ridges. */
const DROP_TOL_MM = 0.02
/** A link may cut this much past the carve, mm — the test's own rounding. */
const LINK_TOL_MM = 0.005
/** Spacing of the points a move is tested at, mm. */
const TEST_CELL_MM = 0.1
/** The longest link worth looking for, mm. */
const LINK_REACH_MM = 5

type Pt = MotionSegment   // its flags belong to the move that ENDS at it
interface Kid { s: number; run: Run; fromEnd: boolean }
interface Run { pts: Pt[]; cum: number[]; closed: boolean; kids: Kid[]; stage: number }

/** A part of the carve that is finished before the next is begun: a region's floor, then its
 *  walls. `inOrder`: its runs are cut as given and the way round given — floor loops, which
 *  work outward from the middle. The rest may be cut in any order. */
export interface RunStage { segs: MotionSegment[]; inOrder?: boolean }
interface Seg { a: Pt; b: Pt; run: Run; i: number }

const dist3 = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

function makeRun(pts: Pt[], stage: number): Run {
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist3(pts[i - 1], pts[i]))
  return { pts, cum, closed: pts.length > 3 && dist3(pts[0], pts[pts.length - 1]) < 1e-6, kids: [], stage }
}
const lengthOf = (r: Run) => r.cum[r.cum.length - 1]
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ ...b, x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), z: a.z + t * (b.z - a.z) })

/** The same run the other way, its moves keeping their flags. */
function reversed(r: Run): Run {
  const L = lengthOf(r), n = r.pts.length
  const pts = r.pts.map((_, k) => {
    const p = r.pts[n - 1 - k], flags = r.pts[Math.min(n - 1, n - k)]
    return { ...flags, x: p.x, y: p.y, z: p.z }
  })
  return { ...makeRun(pts, r.stage), closed: r.closed, kids: r.kids.map((k) => ({ ...k, s: L - k.s })) }
}

/** A closed run begun at distance `s0` along it. */
function startedAt(r: Run, s0: number): Run {
  const L = lengthOf(r)
  if (!r.closed || s0 < 1e-9 || s0 > L - 1e-9) return r
  let i = 1
  while (r.cum[i] < s0) i++
  const p = lerp(r.pts[i - 1], r.pts[i], (s0 - r.cum[i - 1]) / (r.cum[i] - r.cum[i - 1]))
  const out = makeRun([p, ...r.pts.slice(i), ...r.pts.slice(1, i), p], r.stage)
  out.closed = true
  out.kids = r.kids.map((k) => ({ ...k, s: (k.s - s0 + L) % L }))
  return out
}

/** The V-cutter's moves, and how deep they leave a point. */
class Cut {
  private readonly buckets = new Map<string, Seg[]>()
  constructor(private readonly tan: number, private readonly tipR: number, private readonly reach: number) {}
  private key(x: number, y: number) { return `${Math.floor(x / this.reach)},${Math.floor(y / this.reach)}` }
  near(x: number, y: number): Seg[] { return this.buckets.get(this.key(x, y)) ?? [] }

  add(run: Run) {
    const g = this.reach
    for (let i = 1; i < run.pts.length; i++) {
      const a = run.pts[i - 1], b = run.pts[i], seg = { a, b, run, i }
      for (let cx = Math.floor((Math.min(a.x, b.x) - g) / g); cx <= Math.floor((Math.max(a.x, b.x) + g) / g); cx++)
        for (let cy = Math.floor((Math.min(a.y, b.y) - g) / g); cy <= Math.floor((Math.max(a.y, b.y) + g) / g); cy++) {
          const k = `${cx},${cy}`, list = this.buckets.get(k)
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

  /** Whether these moves cut nothing more than `tol` below what is already here. */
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

/**
 * The same carve in fewer runs. `stages` is a V-cutter's path with its surface at Z0, all moves
 * straight, in the stages it is to be cut in — no run leaves its stage, or the walls would be
 * formed before the floor beside them is open; `tan`/`tipR` are the cutter's (cam/geom). Returned untouched if it holds anything else.
 */
export function joinVCarveRuns(stages: RunStage[], tan: number, tipR: number, safeZ: number): MotionSegment[] {
  const segs = stages.flatMap((s) => s.segs)
  if (segs.some((s) => s.arc || s.toolChange || s.travel)) return segs
  const all: Run[] = []
  stages.forEach((stage, k) => {
    let open: Pt[] | null = null
    for (const s of stage.segs) {
      if (s.rapid) { if (open) all.push(makeRun(open, k)); open = null } else (open ??= []).push(s)
    }
    if (open) all.push(makeRun(open, k))
  })
  if (all.length < 2) return segs

  const zMin = segs.reduce((m, s) => Math.min(m, s.z), 0)
  const halfWidth = vRadiusAtHeightMM(-zMin, tan, tipR)
  if (!(halfWidth > 0)) return segs
  const cut = new Cut(tan, tipR, Math.max(1, halfWidth))

  // ── Drop what the rest cuts. Long runs are the carve and stay; the short are tried longest
  //    first, each against everything kept so far, so two that cover each other leave one.
  const isShort = (r: Run) => lengthOf(r) <= 8 * halfWidth
  const kept = new Set(all.filter((r) => !isShort(r)))
  for (const r of kept) cut.add(r)
  for (const r of all.filter(isShort).sort((p, q) => lengthOf(q) - lengthOf(p))) {
    if (cut.covers(r.pts, DROP_TOL_MM)) continue
    kept.add(r); cut.add(r)
  }

  const linkable = (a: Pt, b: Pt) => dist3(a, b) < 1e-3 || cut.covers([a, b], LINK_TOL_MM)

  // ── Hang each short run on the run it starts beside: out along it and back, without lifting,
  //    when that is less travel than the lift and the plunge.
  const host = new Map<Run, Run>()
  const under = (r: Run, top: Run): boolean => { for (let h: Run | undefined = r; h; h = host.get(h)) if (h === top) return true; return false }
  for (const r of [...kept].sort((p, q) => lengthOf(p) - lengthOf(q))) {
    if (lengthOf(r) > 2 * (safeZ - zMin)) break
    if (stages[r.stage].inOrder) continue
    const ends = r.closed ? [false] : [false, true]
    const spots: { d: number; s: number; at: Pt; h: Run; fromEnd: boolean }[] = []
    for (const fromEnd of ends) {
      const e = fromEnd ? r.pts[r.pts.length - 1] : r.pts[0]
      for (const { a, b, run: h, i } of cut.near(e.x, e.y)) {
        if (h.stage !== r.stage || under(h, r)) continue
        const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 + (b.z - a.z) ** 2
        const t = L2 > 0 ? Math.max(0, Math.min(1, ((e.x - a.x) * (b.x - a.x) + (e.y - a.y) * (b.y - a.y) + (e.z - a.z) * (b.z - a.z)) / L2)) : 0
        const at = lerp(a, b, t), d = dist3(at, e)
        if (d <= LINK_REACH_MM) spots.push({ d, s: h.cum[i - 1] + t * (h.cum[i] - h.cum[i - 1]), at, h, fromEnd })
      }
    }
    spots.sort((p, q) => p.d - q.d)
    const spot = spots.slice(0, 6).find((p) => linkable(p.at, p.fromEnd ? r.pts[r.pts.length - 1] : r.pts[0]))
    if (!spot) continue
    host.set(r, spot.h)
    spot.h.kids.push({ s: spot.s, run: r, fromEnd: spot.fromEnd })
  }

  // ── Cut them in their order, going straight on to a run that starts where this one ends.
  const left = all.filter((r) => kept.has(r) && !host.has(r))
  const out: MotionSegment[] = []
  let at: Pt | null = null
  const go = (p: Pt) => { if (!at || dist3(at, p) > 1e-9) out.push(p); at = p }
  while (left.length) {
    let next: Run | null = null
    if (at) {
      const from: Pt = at
      const near: { d: number; k: number; run: () => Run }[] = []
      const { stage } = left[0], { inOrder } = stages[stage]
      left.forEach((r, k) => {
        if (r.stage !== stage || (inOrder && k > 0)) return
        const offer = (p: Pt, run: () => Run) => { const d = dist3(from, p); if (d <= LINK_REACH_MM) near.push({ d, k, run }) }
        if (inOrder) offer(r.pts[0], () => r)
        else if (r.closed) {
          let best = 0
          r.pts.forEach((p, i) => { if (dist3(from, p) < dist3(from, r.pts[best])) best = i })
          offer(r.pts[best], () => startedAt(r, r.cum[best]))
        } else {
          offer(r.pts[0], () => r)
          offer(r.pts[r.pts.length - 1], () => reversed(r))
        }
      })
      near.sort((p, q) => p.d - q.d)
      for (const n of near.slice(0, 6)) {
        const r = n.run()
        if (linkable(from, r.pts[0])) { next = r; left.splice(n.k, 1); break }
      }
    }
    if (!next) {
      next = left.shift()!
      if (at) out.push({ x: (at as Pt).x, y: (at as Pt).y, z: safeZ, rapid: true })
      out.push({ x: next.pts[0].x, y: next.pts[0].y, z: safeZ, rapid: true })
      at = null
    }
    tour(next, false, go)
  }
  if (at) out.push({ x: (at as Pt).x, y: (at as Pt).y, z: safeZ, rapid: true })
  return out
}

/** Along a run, out and back along each run hung on it; `back` returns to where it began. */
function tour(r: Run, back: boolean, go: (p: Pt) => void) {
  const kids = [...r.kids].sort((p, q) => p.s - q.s)
  const L = lengthOf(r)
  let k = 0
  go(r.pts[0])
  for (let i = 0; i < r.pts.length; i++) {
    const to = Math.min(i + 1, r.pts.length - 1)
    if (i > 0) go(r.pts[i])
    while (k < kids.length && (kids[k].s < r.cum[to] || i === r.pts.length - 1)) {
      const kid = kids[k++]
      const span = r.cum[to] - r.cum[i]
      const spot = span > 0 ? lerp(r.pts[i], r.pts[to], Math.max(0, Math.min(1, (kid.s - r.cum[i]) / span))) : r.pts[i]
      go(spot)
      const last = !back && k === kids.length && kid.s >= L - 1e-9
      tour(kid.fromEnd ? reversed(kid.run) : kid.run, !last, go)
      if (!last) go(spot)
    }
  }
  if (back && !r.closed) for (const p of reversed(r).pts.slice(1)) go(p)
}
