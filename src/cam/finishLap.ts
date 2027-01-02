// THE FINISHING PASS WITHOUT A MARK WHERE IT STARTS. Going down on the finished wall, and lifting
// off it at the same point, leaves a line there: the cutter stands still against the wall, twice.
// So the lap goes down beside it instead, in the kerf the depth passes have already cut to full
// depth, and blends onto the wall over a short stretch; it goes all the way round and a little
// past where it came on, blends off again, and only then lifts.
//
// NEVER NEARER THE PART THAN THE WALL, NEVER OUT OF THE KERF: every point of the blend lies on
// the line from a point of the finishing path to the point of the depth passes beside it, which
// is exactly the finishing stock apart. Where it is not (a sharp inside corner, a spot the depth
// passes did not come), or where a tab stands, is no place for it. With no place at all (a hole
// little bigger than the cutter, tabs all round) the caller cuts the lap as it always was.
import { arcLengths, interpPt, feedDiameterMM, plungeApproach, ptSegDistSq } from './geom'
import { ensureWinding, type Pt2 } from './pathFlattener'
import { fitCircle, loopFromArc, polylinePassWithTabs, type PathEmitContext, type TabRange } from './profile'
import type { MotionSegment } from '../store/toolpathStore'
import { tabRampOf, tabRampReachMM } from './tabRamp'

/** How far past its own start the lap runs on the wall before it leaves it. */
export const LAP_OVERLAP_MM = 3
/** How far off the finishing stock's width the depth passes may run and still be beside the wall:
 *  both paths are flattened curves. */
const BESIDE_TOL_MM = 0.03
const SAMPLE_MM = 0.5
/** A turn sharper than this is a corner, not a curve drawn in short lines. */
const CORNER_RAD = (20 * Math.PI) / 180

/** One line the depth passes cut at full depth; a closed one ends on its first point. */
export type KerfLine = Pt2[]

/**
 * Where the depth passes along `pts` reached full depth: all of it, or what the tabs on it left.
 * Theirs, not the lap's: round a corner the two paths differ in length, so the same tab ends at
 * another spot on each.
 */
export function kerfOf(pts: Pt2[], isOpen: boolean, ctx: Pick<PathEmitContext, 'params' | 'passes' | 'tabRangesOn'>): KerfLine[] {
  const line = isOpen ? pts : [...pts, pts[0]]
  const { lens, total } = arcLengths(line)
  const held = heldUp(line, lens, ctx).flatMap((t) => (isOpen ? [t] : [-total, 0, total].map((k) => ({ start: t.start + k, end: t.end + k }))))
    .filter((t) => t.end > 0 && t.start < total).sort((a, b) => a.start - b.start)
  if (held.length === 0) return [line]
  const out: KerfLine[] = []
  let at = 0
  for (const t of [...held, { start: total, end: total }]) {
    if (t.start > at + 1e-6) out.push([interpPt(line, lens, at), ...line.filter((_, i) => lens[i] > at + 1e-6 && lens[i] < t.start - 1e-6), interpPt(line, lens, t.start)])
    at = Math.max(at, t.end)
  }
  return out
}

/** The stretches of a path its tabs keep off full depth, with the ramps up to them. */
function heldUp(pts: Pt2[], lens: number[], { params, passes, tabRangesOn }: Pick<PathEmitContext, 'params' | 'passes' | 'tabRangesOn'>) {
  const ramp = tabRampOf(params)
  return tabRangesOn(pts, lens).map((t) => {
    const reach = ramp ? tabRampReachMM(t.tabZ - passes[passes.length - 1], ramp) : 0
    return { start: t.start - reach, end: t.end + reach }
  })
}

/**
 * Append the finishing lap of `wall` (a closed path, `ctx.passes` laps of it) entered from and left
 * into `kerf`, `stockMM` off the wall. False, with nothing added, where there is no room for that.
 */
export function emitBlendedLap(segs: MotionSegment[], wall: Pt2[], kerf: KerfLine[], stockMM: number, ctx: PathEmitContext): boolean {
  const { params, passes, safeZ } = ctx
  const oriented = ensureWinding(wall, ctx.wantCCW)
  // A true circle stays one: cut in arcs, as emitProfilePath's own fast path does.
  const circle = ctx.hasTabs ? null : fitCircle(oriented)
  const cw = !ctx.wantCCW
  let at: (s: number) => Pt2
  let total: number
  let ring: Pt2[] = [], lens: number[] = []
  if (circle) {
    const { cx, cy, r } = circle
    const near = params.startNear ?? { x: cx + r, y: cy }
    const a0 = Math.atan2(near.y - cy, near.x - cx)
    total = 2 * Math.PI * r
    at = (s) => { const a = a0 + (cw ? -s : s) / r; return [cx + r * Math.cos(a), cy + r * Math.sin(a)] }
  } else {
    ring = [...oriented, oriented[0]]
    ;({ lens, total } = arcLengths(ring))
    at = (s) => interpPt(ring, lens, ((s % total) + total) % total)
  }

  // Where the blend cannot be, by arc length: a tab and what it takes to ride over it, a corner.
  const ramp = tabRampOf(params)
  const bottomZ = passes[passes.length - 1]
  const closedOff = circle ? [] : heldUp(ring, lens, ctx)
  for (let i = 0; i < ring.length - 1; i++) {
    const [p, q, r] = [ring[i === 0 ? ring.length - 2 : i - 1], ring[i], ring[i + 1]]
    const turn = Math.atan2((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]), (q[0] - p[0]) * (r[0] - q[0]) + (q[1] - p[1]) * (r[1] - q[1]))
    if (Math.abs(turn) > CORNER_RAD) closedOff.push({ start: lens[i] - stockMM, end: lens[i] + stockMM })
  }
  const blocked = (s: number) => closedOff.some((c) => [-total, 0, total].some((k) => s + k >= c.start - 1e-9 && s + k <= c.end + 1e-9))

  // The kerf near this lap: a sheet has every part's.
  const box = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of oriented) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y) }
  const pad = stockMM + 1
  const beside: [Pt2, Pt2][] = []
  for (const line of kerf) for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i]
    if (Math.max(a[0], b[0]) < box[0] - pad || Math.min(a[0], b[0]) > box[2] + pad || Math.max(a[1], b[1]) < box[1] - pad || Math.min(a[1], b[1]) > box[3] + pad) continue
    beside.push([a, b])
  }
  // A round wall is cut as the true circle through its points, and so were the depth passes
  // round it: measured from the circles, not from the chords between the points.
  const round = circle && kerf.map((line) => fitCircle(line.slice(1)))
    .find((c) => c && Math.hypot(c.cx - circle.cx, c.cy - circle.cy) <= BESIDE_TOL_MM && Math.abs(Math.abs(c.r - circle.r) - stockMM) <= BESIDE_TOL_MM)
  /** The point of the kerf beside `p`, or null where the depth passes are not just there. */
  const inKerf = (p: Pt2): Pt2 | null => {
    if (circle && round) {
      const k = round.r / circle.r
      return [circle.cx + (p[0] - circle.cx) * k, circle.cy + (p[1] - circle.cy) * k]
    }
    let best = Infinity, q: Pt2 | null = null
    for (const [a, b] of beside) {
      const d = ptSegDistSq(p[0], p[1], a[0], a[1], b[0], b[1])
      if (d >= best) continue
      best = d
      const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2
      const t = l > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l)) : 0
      q = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
    }
    return q && Math.abs(Math.sqrt(best) - stockMM) <= BESIDE_TOL_MM ? q : null
  }

  // THE PLACE NEAREST THE START THE LAP WOULD HAVE HAD, over a shorter blend when there is no
  // room for a full one.
  const n = Math.max(1, Math.round(total / SAMPLE_MM)), step = total / n
  const ok = new Map<number, boolean>()
  const fits = (k: number) => {
    const i = ((k % n) + n) % n
    let v = ok.get(i)
    if (v === undefined) ok.set(i, v = !blocked(i * step) && inKerf(at(i * step)) !== null)
    return v
  }
  const full = Math.max(feedDiameterMM(ctx.tool), 4 * stockMM)
  const from = circle || !params.startNear ? 0 : nearestS(ring, lens, params.startNear)
  let on = -1, lead = 0
  for (const l of [full, full / 2]) {
    if (2 * l + LAP_OVERLAP_MM > 0.9 * total || l < 2 * stockMM) continue
    const before = Math.ceil(l / step), after = Math.ceil((LAP_OVERLAP_MM + l) / step)
    const k0 = Math.round(from / step)
    const room = (k: number) => { for (let j = k - before; j <= k + after; j++) if (!fits(j)) return false; return true }
    for (let d = 0; d <= n / 2 && on < 0; d++) for (const k of d ? [k0 + d, k0 - d] : [k0]) if (room(k)) { on = (((k % n) + n) % n) * step; lead = l; break }
    if (on >= 0) break
  }
  if (on < 0) return false

  // Away from the wall by a smooth step, so it is met and left along its own direction.
  const points = Math.max(8, Math.ceil(lead / SAMPLE_MM))
  const blend = (s: number, off: number): Pt2 | null => {
    const p = at(s), q = inKerf(p)
    const w = off * off * (3 - 2 * off)
    return q && [p[0] + (q[0] - p[0]) * w, p[1] + (q[1] - p[1]) * w]
  }
  const way = Array.from({ length: points + 1 }, (_, i) => i / points)
  const onto = way.map((t) => blend(on - lead * (1 - t), 1 - t))
  const off = way.map((t) => blend(on + LAP_OVERLAP_MM + lead * t, t))
  if ([...onto, ...off].some((p) => !p)) return false

  const [first, ...rest] = onto as Pt2[]
  // Exact: the writer's own fit may move a point a tenth, which is a third of the stock here.
  const exact = ([x, y]: Pt2): MotionSegment => ({ x, y, z: bottomZ, rapid: false, exact: true })
  const out: MotionSegment[] = [
    { x: first[0], y: first[1], z: safeZ, rapid: true }, ...plungeApproach(first[0], first[1], safeZ),
    { x: first[0], y: first[1], z: bottomZ, rapid: false },
    ...rest.map(exact),
  ]
  const [ox, oy] = at(on)
  const [ex, ey] = at(on + LAP_OVERLAP_MM)
  if (circle) {
    const arc = { cx: circle.cx, cy: circle.cy, cw }
    for (const z of passes) out.push({ x: ox, y: oy, z, rapid: false, arc })
    out.push({ x: ex, y: ey, z: bottomZ, rapid: false, arc })
  } else {
    const lap = loopFromArc(ring, lens, on)
    // From a point of the ring itself it already ends where it began.
    if (Math.hypot(lap[lap.length - 1][0] - ox, lap[lap.length - 1][1] - oy) > 1e-9) lap.push(lap[0])
    const { lens: lapLens } = arcLengths(lap)
    const held: TabRange[] = ctx.tabRangesOn(lap, lapLens)
    for (const z of passes) {
      const active = held.filter((t) => z < t.tabZ)
      const pass = active.length === 0 ? ctx.fitPass(lap, z) : polylinePassWithTabs(lap, z, active, lapLens, ramp)
      for (const s of pass) out.push(s)
      const last = out[out.length - 1]
      if (Math.hypot(last.x - ox, last.y - oy) > 1e-9 || last.z !== z) out.push({ x: ox, y: oy, z, rapid: false })
    }
    const over = lap.filter((_, i) => i === 0 || (i < lap.length - 1 && lapLens[i] < LAP_OVERLAP_MM - 1e-6))
    for (const s of ctx.fitPass([...over, [ex, ey]], bottomZ)) out.push(s)
  }
  for (const p of (off as Pt2[]).slice(1)) out.push(exact(p))
  const end = out[out.length - 1]
  out.push({ x: end.x, y: end.y, z: safeZ, rapid: true })
  for (const s of out) segs.push(s)
  return true
}

function nearestS(ring: Pt2[], lens: number[], to: { x: number; y: number }): number {
  let best = Infinity, s = 0
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1], [bx, by] = ring[i]
    const l = (bx - ax) ** 2 + (by - ay) ** 2
    const t = l > 0 ? Math.max(0, Math.min(1, ((to.x - ax) * (bx - ax) + (to.y - ay) * (by - ay)) / l)) : 0
    const d = (ax + t * (bx - ax) - to.x) ** 2 + (ay + t * (by - ay) - to.y) ** 2
    if (d < best) { best = d; s = lens[i - 1] + t * (lens[i] - lens[i - 1]) }
  }
  return s
}
