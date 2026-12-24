import {   type Pt2 } from '../pathFlattener'
import { pointInPolygon } from '../geom'
import { JoinType } from 'clipper2-ts'
import { buildPocketClearance } from './clearance'
import type { MotionSegment } from '../../store/toolpathStore'
import { type PocketPlan, type PocketPlanner, type TravelSafetyObstacles, POCKET_FLATTEN_TOL_MM, compoundFinishRings, emitCutTransition, emitRampDescent, growIslands, insetRing, isTravelSafe, offsetRingPieces, rampLeadIn, ringArc, SweptArea } from './shared'
import { GridFrame, cellForCount } from './grid'

// ─── Raster utilities ──────────────────────────────────────────────────────────

interface Scanline { p1: Pt2; p2: Pt2; row: number }

function generateScanlines(
  boundary: Pt2[],
  spacingMM: number,
  angleDeg: number,
): Scanline[] {
  if (boundary.length < 3) return []
  const angleRad = (angleDeg * Math.PI) / 180
  const cosA = Math.cos(-angleRad), sinA = Math.sin(-angleRad)
  const cosR = Math.cos(angleRad), sinR = Math.sin(angleRad)
  const rotated = boundary.map(([x, y]) => ({ x: x * cosA - y * sinA, y: x * sinA + y * cosA }))
  // A loop, not Math.min(...ys): a spread of a traced outline's vertices overflows the stack.
  let minY = Infinity, maxY = -Infinity
  for (const p of rotated) { if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y }
  const n = rotated.length
  const segments: Scanline[] = []
  let row = 0
  for (let y = minY + spacingMM / 2; y <= maxY; y += spacingMM, row++) {
    const hits: number[] = []
    for (let i = 0; i < n; i++) {
      const a = rotated[i], b = rotated[(i + 1) % n]
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
        hits.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y))
      }
    }
    hits.sort((a, b) => a - b)
    for (let i = 0; i + 1 < hits.length; i += 2) {
      segments.push({
        p1: [hits[i] * cosR - y * sinR, hits[i] * sinR + y * cosR],
        p2: [hits[i + 1] * cosR - y * sinR, hits[i + 1] * sinR + y * cosR],
        row,
      })
    }
  }
  return segments
}

/** An island exclusion with its bounding box, in the rotated (scanline-aligned) frame. */
interface Exclusion { ring: Pt2[]; box: [number, number, number, number] }

function boxOf(ring: Pt2[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of ring) {
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return [x0, y0, x1, y1]
}

function clipScanlineAgainstIslands(
  p1: Pt2, p2: Pt2, exclusions: Exclusion[],
): { p1: Pt2; p2: Pt2 }[] {
  if (exclusions.length === 0) return [{ p1, p2 }]
  const y = p1[1]
  const xL = Math.min(p1[0], p2[0]), xR = Math.max(p1[0], p2[0])
  const blocked: [number, number][] = []
  for (const { ring: poly, box } of exclusions) {
    // Islands whose y-band the scanline misses, rejected by box before walking their
    // edges. A scanline is one row of a fill spanning the whole pocket, so on anything
    // with several islands most of them are nowhere near it. Exact, not an approximation:
    // with y outside [y0, y1] no edge can satisfy the half-open crossing test below, so
    // `hits` comes out empty, and no point at that y lies inside the ring either — which
    // is the only other way this iteration has an effect (the pointInPolygon fallback).
    // Kept deliberately loose at both ends (y == y0 can produce a hit off a flat bottom
    // edge; y == y1 cannot, but is cheaper to admit than to reason about).
    //
    // No x test: an island wholly left or right of the span blocks nothing, but its mere
    // presence in `blocked` diverts the function from the `blocked.length === 0` early
    // return to the cursor walk, and only the walk applies the 0.1 mm minimum-span filter.
    // Skipping it would therefore change the output for a sub-0.1 mm scanline.
    if (y < box[1] || y > box[3]) continue
    const hits: number[] = []
    const n = poly.length
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n]
      if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) {
        hits.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]))
      }
    }
    hits.sort((a, b) => a - b)
    // An odd hit count means the scanline grazed a vertex and one crossing was
    // double-counted or missed. Pairing the list as-is would leave the island's
    // last span unblocked and cut straight through it, so treat the whole island
    // as blocking the scanline's span instead.
    if (hits.length % 2 === 1) { blocked.push([hits[0], hits[hits.length - 1]]); continue }
    for (let k = 0; k + 1 < hits.length; k += 2) blocked.push([hits[k], hits[k + 1]])
    if (hits.length === 0 && pointInPolygon((xL + xR) / 2, y, poly)) return []
  }
  if (blocked.length === 0) return [{ p1, p2 }]
  blocked.sort((a, b) => a[0] - b[0])
  const result: { p1: Pt2; p2: Pt2 }[] = []
  let cursor = xL
  for (const [bL, bR] of blocked) {
    if (bR <= cursor) continue
    if (bL > cursor) result.push({ p1: [cursor, y], p2: [Math.min(bL, xR), y] })
    cursor = Math.max(cursor, bR)
    if (cursor >= xR) break
  }
  if (cursor < xR) result.push({ p1: [cursor, y], p2: [xR, y] })
  return result.filter(s => Math.abs(s.p2[0] - s.p1[0]) >= 0.1)
}


// A safe hop scores `dist`, one that needs a lift scores `dist * LIFT_PENALTY`. Both are
// bounded below by `dist`, which is what makes the pruning in buildRasterPath exact.
const LIFT_PENALTY = 1.25

// Uniform-grid index over scanline endpoints, supporting removal.
//
// buildRasterPath picks each next scanline by a greedy nearest-neighbour scan over every
// end of every unused scanline, and travel-safety-tests each candidate. That is O(n²)
// tests: a 600 mm compound outline clipped by 20 islands is 4093 spans, so 17 M tests
// against ~8700 obstacle edges — two and a half minutes. Endpoint ids are `scanlineIndex
// * 2 + end`, so iterating a query result in ascending id order visits candidates in
// exactly the (i, r) order the old full scan did, and the winner and its tie-breaks are
// unchanged.
class EndpointGrid {
  private readonly g: GridFrame
  private readonly buckets: number[][]
  private readonly xs: Float64Array
  private readonly ys: Float64Array
  private readonly alive: Uint8Array

  constructor(pts: Pt2[]) {
    const n = pts.length
    this.xs = new Float64Array(n)
    this.ys = new Float64Array(n)
    this.alive = new Uint8Array(n).fill(1)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (let i = 0; i < n; i++) {
      const [x, y] = pts[i]
      this.xs[i] = x; this.ys[i] = y
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    // Aim for roughly one point per cell; guard the degenerate all-coincident case.
    const g = this.g = new GridFrame(minX, minY, maxX, maxY, cellForCount(Math.max(maxX - minX, maxY - minY), n))
    this.buckets = Array.from({ length: g.cols * g.rows }, () => [] as number[])
    for (let i = 0; i < n; i++) this.buckets[g.row(this.ys[i]) * g.cols + g.col(this.xs[i])].push(i)
  }

  remove(id: number) { this.alive[id] = 0 }

  /** Distance to the closest live point, or Infinity when none are left. */
  nearestDist(x: number, y: number): number {
    const g = this.g
    const cx = g.col(x), cy = g.row(y)
    let best = Infinity
    const visit = (cell: number) => {
      for (const id of this.buckets[cell]) {
        if (!this.alive[id]) continue
        const d = Math.hypot(this.xs[id] - x, this.ys[id] - y)
        if (d < best) best = d
      }
    }
    for (let r = 0, maxRing = g.maxRing; r <= maxRing; r++) {
      // A point in ring r sits at least (r-1) cells away, so once that exceeds the best
      // distance found no further ring can improve on it.
      if (best < Infinity && (r - 1) * g.cell > best) break
      g.forRing(cx, cy, r, visit)
    }
    return best
  }

  /** Live point ids within `radius`, ascending — i.e. in (scanline, end) order. */
  within(x: number, y: number, radius: number): number[] {
    const out: number[] = []
    const g = this.g
    const c0 = g.col(x - radius), c1 = g.col(x + radius)
    const r0 = g.row(y - radius), r1 = g.row(y + radius)
    for (let j = r0; j <= r1; j++) {
      for (let i = c0; i <= c1; i++) {
        for (const id of this.buckets[j * g.cols + i]) {
          if (!this.alive[id]) continue
          if (Math.hypot(this.xs[id] - x, this.ys[id] - y) <= radius) out.push(id)
        }
      }
    }
    return out.sort((a, b) => a - b)
  }
}

// A ROW END THE TOOL CANNOT REACH STRAIGHT IS OFTEN REACHABLE ALONG THE EDGE OF THE FILL. On a
// curved stroke — a letter's bowl — the rows are short chords across it, and the straight hop
// from one row's end to the next row's start cuts across the inside of the bend, out of the
// region: every hop was a lift (33 on a G). Row ends lie ON the fill's outline (or an island's),
// and that outline is inside the region by construction, so following it from one end to the
// other is a legal move at depth — it cuts along the edge the finishing ring cuts again. Taken
// when every step of it passes the same travel test as a straight hop, and when it is short
// enough to beat a lift (WALK_MAX_TOOL_DIAMETERS tool diameters past the straight distance).
const WALK_MAX_TOOL_DIAMETERS = 20
interface WalkRing { ring: Pt2[]; cum: number[]; total: number }
/** The walk follows the FINISHING RINGS — the path the wall pass cuts anyway, so nothing on them
 *  needs testing (the straight travel test refuses their chords by microns where the limit is
 *  curved, which is why the fill stops LINK_MARGIN_MM short of it). A row end is joined to its
 *  ring by a step of at most `reach`, from one place the tool may stand to another. */
function walkAlongEdge(rings: WalkRing[], a: Pt2, b: Pt2, obstacles: TravelSafetyObstacles, maxLen: number, reach: number): Pt2[] | null {
  // Every place on a ring within reach of a point, as arc length: the ring of a thin stroke has
  // its two sides a fraction of a millimetre apart, and the nearest one may be the far side —
  // a walk from there goes all the way round the end of the stroke.
  const near = (ring: Pt2[], cum: number[], p: Pt2): { s: number; q: Pt2 }[] => {
    const out: { s: number; q: Pt2 }[] = []
    for (let i = 0; i < ring.length; i++) {
      const u = ring[i], v = ring[(i + 1) % ring.length]
      const dx = v[0] - u[0], dy = v[1] - u[1], L2 = dx * dx + dy * dy
      const t = L2 > 0 ? Math.max(0, Math.min(1, ((p[0] - u[0]) * dx + (p[1] - u[1]) * dy) / L2)) : 0
      const q: Pt2 = [u[0] + t * dx, u[1] + t * dy]
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) <= reach) out.push({ s: cum[i] + t * Math.sqrt(L2), q })
    }
    return out
  }
  let best: Pt2[] | null = null, bestLen = Infinity
  for (const { ring, cum, total } of rings) {
    const as = near(ring, cum, a)
    if (!as.length) continue
    const bs = near(ring, cum, b)
    for (const A of as) for (const B of bs) {
      const fwd = ((B.s - A.s) % total + total) % total
      for (const dir of [1, -1]) {
        const len = dir > 0 ? fwd : total - fwd
        if (len > maxLen || len >= bestLen) continue
        // The step from a row end onto the ring is within `reach` (a link margin or two) and both its
        // ends are where the tool may stand; where the row ends ON the curved limit, the straight
        // test would refuse even this, by the same microns as the ring's own chords.
        void obstacles
        const along = (s: number) => (dir > 0 ? ((s - A.s) % total + total) % total : ((A.s - s) % total + total) % total)
        const order = ring.map((_, i) => i).filter((i) => { const d = along(cum[i]); return d > 1e-9 && d < len - 1e-9 })
          .sort((i, j) => along(cum[i]) - along(cum[j]))
        const pts: Pt2[] = [a, A.q, ...order.map((i) => ring[i]), B.q, b]
        best = pts.filter((p, k) => k === 0 || Math.hypot(p[0] - pts[k - 1][0], p[1] - pts[k - 1][1]) >= 1e-9)
        bestLen = len
      }
    }
  }
  return best
}

// Most cells a raster level's SweptArea may use (one byte each).
const SWEPT_MAX_CELLS = 4_000_000

/**
 * ONE HAND (issue #54): every row cut the same way, for a fill set to Climb or Conventional.
 *
 * generateScanlines steps toward +ry, so the uncut stock is on the LEFT of a row run p1 → p2:
 * conventional. Climb (M3) keeps it on the right, so climb runs p2 → p1. That holds only while
 * the ground a row overlaps on the row BEFORE it is already cut and the row after it is not,
 * so a row waits for every row it overlaps below it. It need not wait for the others: beside an
 * island the rows on one side go on to the top before the other side is begun, and the row
 * over the island, which overlaps both, comes after both. Strictly row by row, the tool crossed
 * the island and lifted at every row.
 *
 * Between rows the tool rides back over the row it has just cut — cleared ground by
 * construction, its own groove — to the point nearest the next row's start, and steps across
 * from there. So an open pocket needs no more lifts than the zigzag. Where the step is long or
 * not safe it lifts.
 */
function buildOneHandPath(
  scanlines: Scanline[],
  climb: boolean,
  travelObstacles: TravelSafetyObstacles,
  zDepth: number,
  segs: MotionSegment[],
  incomingPos: Pt2 | null,
  rampDistMM: number | undefined,
  prevZ: number,
  safeZ: number,
  toolDiameterMM: number,
): Pt2 | null {
  if (scanlines.length === 0) return incomingPos
  const { p1, p2 } = scanlines.reduce((a, b) =>
    (Math.hypot(b.p2[0] - b.p1[0], b.p2[1] - b.p1[1]) > Math.hypot(a.p2[0] - a.p1[0], a.p2[1] - a.p1[1]) ? b : a))
  const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) || 1
  const ux = (p2[0] - p1[0]) / len, uy = (p2[1] - p1[1]) / len
  /** Where a point stands along the rows. */
  const along = (p: Pt2) => p[0] * ux + p[1] * uy
  const span = scanlines.map((s) => [along(s.p1), along(s.p2)] as const)

  const byRow = new Map<number, number[]>()
  scanlines.forEach((s, i) => { const r = byRow.get(s.row); if (r) r.push(i); else byRow.set(s.row, [i]) })
  const above: number[][] = scanlines.map((s, i) =>
    (byRow.get(s.row + 1) ?? []).filter((k) => span[k][0] < span[i][1] && span[k][1] > span[i][0]))
  const waitsFor = new Array<number>(scanlines.length).fill(0)
  for (const list of above) for (const k of list) waitsFor[k]++
  const ready = new Set<number>()
  waitsFor.forEach((n, i) => { if (n === 0) ready.add(i) })

  const startOf = (i: number) => (climb ? scanlines[i].p2 : scanlines[i].p1)
  const endOf = (i: number) => (climb ? scanlines[i].p1 : scanlines[i].p2)
  let current = incomingPos
  let last = -1
  while (ready.size > 0) {
    // On to the row above, by way of the groove just cut…
    let next = -1, from: Pt2 | null = null, hop = Infinity
    if (last >= 0) for (const i of above[last]) {
      if (!ready.has(i)) continue
      const start = startOf(i), [lo, hi] = span[last]
      const t = Math.max(lo, Math.min(hi, along(start))) - lo
      const o = scanlines[last].p1
      const at: Pt2 = [o[0] + ux * t, o[1] + uy * t]
      const d = Math.hypot(start[0] - at[0], start[1] - at[1])
      if (d < hop && d <= 2 * toolDiameterMM && isTravelSafe(at, start, travelObstacles)) { next = i; from = at; hop = d }
    }
    // …or up and over to the nearest row that may be cut.
    if (next < 0) {
      let best = Infinity
      for (const i of ready) {
        const s = startOf(i)
        const d = current ? Math.hypot(s[0] - current[0], s[1] - current[1]) : i
        if (d < best) { best = d; next = i }
      }
    }
    const start = startOf(next), end = endOf(next)
    if (from && current) {
      if (Math.hypot(from[0] - current[0], from[1] - current[1]) > 1e-6) emitCutTransition(segs, current, from, zDepth, toolDiameterMM, safeZ)
      segs.push({ x: start[0], y: start[1], z: zDepth, rapid: false })
    } else {
      if (current) segs.push({ x: current[0], y: current[1], z: safeZ, rapid: true })
      emitRowEntry(segs, start, end, zDepth, prevZ, safeZ, rampDistMM)
    }
    segs.push({ x: end[0], y: end[1], z: zDepth, rapid: false })
    ready.delete(next)
    for (const k of above[next]) if (--waitsFor[k] === 0) ready.add(k)
    last = next
    current = end
  }
  return current
}

/** Down onto a row's start from safe height, on the ramp or straight. */
function emitRowEntry(segs: MotionSegment[], start: Pt2, end: Pt2, zDepth: number, prevZ: number, safeZ: number, rampDistMM: number | undefined) {
  if (rampDistMM !== undefined) {
    // Position rampDist forward along the scanline, then ramp backwards to start.
    // When the tool reaches start it is at full depth; the forward cut to end
    // then re-cuts the ramp section, leaving a clean floor.
    const { touchdown, sampleAt } = rampLeadIn([start, end], true, rampDistMM)
    segs.push({ x: touchdown[0], y: touchdown[1], z: safeZ, rapid: true })
    segs.push({ x: touchdown[0], y: touchdown[1], z: prevZ, rapid: true })
    emitRampDescent(segs, sampleAt, prevZ, zDepth, 12)
  } else {
    segs.push({ x: start[0], y: start[1], z: safeZ, rapid: true })
    segs.push({ x: start[0], y: start[1], z: zDepth, rapid: false })
  }
}

function buildRasterPath(
  scanlines: Scanline[],
  travelObstacles: TravelSafetyObstacles,
  zDepth: number,
  segs: MotionSegment[],
  incomingPos: Pt2 | null,
  rampDistMM?: number,
  prevZ = 0,
  safeZ = 5,
  toolDiameterMM = 0,
  // Where the previous operation left the tool. Used ONLY to choose which scanline to open
  // on — the entry is still a lift and a plunge, because the tool is not actually there and
  // cannot travel at depth from it.
  startNear?: { x: number; y: number },
  // The finishing rings — what a hop may follow when it cannot go straight (walkAlongEdge).
  walkRings: Pt2[][] = [],
): Pt2 | null {
  const walkable: WalkRing[] = walkRings.filter((r) => r.length >= 3).map((ring) => ({ ring, ...ringArc(ring) }))
  if (scanlines.length === 0) return incomingPos
  const used = new Array(scanlines.length).fill(false)
  let current: Pt2 | null = incomingPos

  // A raster is a linear stack of rows, so it has to be entered at one END of that stack.
  // The hint chooses WHICH end (and which end of that row) — nothing more. Letting it pick
  // the globally nearest row instead opens somewhere in the middle, and everything on the
  // far side is then stranded until a long retrace at the end.
  let minRow = Infinity, maxRow = -Infinity
  for (const sl of scanlines) {
    if (sl.row < minRow) minRow = sl.row
    if (sl.row > maxRow) maxRow = sl.row
  }

  // Endpoint index for the greedy pick below. Ends are interleaved p1, p2 per scanline so
  // that id order is (scanline, end) order.
  const ends: Pt2[] = []
  for (const sl of scanlines) ends.push(sl.p1, sl.p2)
  const grid = new EndpointGrid(ends)

  // What this level has cut so far, so a stay-down link rides only over that (see
  // SweptArea). The cell is what bounds a missed sliver: an uncut band narrower than a cell
  // can fall between cell centres, and a tenth of the radius (0.3 mm on a 6 mm cutter) let a
  // link ride 0.26 mm of stock along an ellipse's rim at G0. A twentieth, capped at
  // SWEPT_MAX_CELLS so a big socket cut with a fine bit stays a few MB.
  const toolR = toolDiameterMM / 2
  let cleared: SweptArea | undefined
  if (toolR > 0) {
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity
    for (const [x, y] of ends) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y) }
    const w = bx1 - bx0 + 2 * toolR, h = by1 - by0 + 2 * toolR
    const cell = Math.max(toolR / 20, Math.sqrt((w * h) / SWEPT_MAX_CELLS), 0.01)
    cleared = new SweptArea(bx0 - toolR - cell, by0 - toolR - cell, bx1 + toolR + cell, by1 + toolR + cell, cell)
  }

  for (let remaining = scanlines.length; remaining > 0; remaining--) {
    let bestIdx = -1, bestScore = Infinity, bestDist = Infinity, bestReversed = false, bestNeedsLift = true
    let bestWalk: Pt2[] | null = null

    // Candidates worth testing. Once the tool is down, every score is at least the
    // straight-line distance and the nearest end scores at most LIFT_PENALTY × that, so
    // anything farther is provably beaten and never needs a travel-safety test. The first
    // pass has no position to measure from (and its row restriction is not a distance), so
    // it stays a full scan — one pass, and with `current` null it does no safety tests.
    let candidates: number[]
    if (current === null) {
      candidates = []
      for (let i = 0; i < scanlines.length; i++) {
        if (used[i]) continue
        if (startNear && scanlines[i].row !== minRow && scanlines[i].row !== maxRow) continue
        candidates.push(i * 2, i * 2 + 1)
      }
    } else {
      const near = grid.nearestDist(current[0], current[1])
      candidates = near === Infinity ? [] : grid.within(current[0], current[1], near * LIFT_PENALTY + 1e-9)
    }

    for (const id of candidates) {
      const i = id >> 1, r = id & 1
      const seg = scanlines[i]
      const start: Pt2 = r === 0 ? seg.p1 : seg.p2
      let needsLift = current === null || !isTravelSafe(current, start, travelObstacles)
      // Measure from where the tool is, or — before the first pass — from the incoming
      // hint, so the raster opens on the scanline nearest where the last operation
      // finished instead of always at scanlines[0].
      const ref: Pt2 | null = current ?? (startNear ? [startNear.x, startNear.y] : null)
      const dist = ref ? Math.hypot(start[0] - ref[0], start[1] - ref[1]) : 0
      let score = needsLift ? dist * LIFT_PENALTY : dist
      let walk: Pt2[] | null = null
      if (needsLift && current !== null && walkable.length) {
        walk = walkAlongEdge(walkable, current, start, travelObstacles, dist + WALK_MAX_TOOL_DIAMETERS * toolDiameterMM, 2 * LINK_MARGIN_MM)
        if (walk) {
          needsLift = false
          score = 0
          for (let k = 1; k < walk.length; k++) score += Math.hypot(walk[k][0] - walk[k - 1][0], walk[k][1] - walk[k - 1][1])
        }
      }
      if (bestIdx === -1 || score < bestScore || (Math.abs(score - bestScore) < 1e-6 && dist < bestDist)) {
        bestIdx = i; bestScore = score; bestDist = dist; bestReversed = r === 1; bestNeedsLift = needsLift; bestWalk = walk
      }
    }
    if (bestIdx === -1) break
    used[bestIdx] = true
    grid.remove(bestIdx * 2)
    grid.remove(bestIdx * 2 + 1)
    const seg = scanlines[bestIdx]
    const start: Pt2 = bestReversed ? seg.p2 : seg.p1
    const end: Pt2   = bestReversed ? seg.p1 : seg.p2
    if (bestNeedsLift) {
      if (current !== null) segs.push({ x: current[0], y: current[1], z: safeZ, rapid: true })
      emitRowEntry(segs, start, end, zDepth, prevZ, safeZ, rampDistMM)
      // Tool is now at (start, zDepth); fall through to cut forward to end
    } else if (bestWalk) {
      for (let k = 1; k < bestWalk.length; k++) {
        emitCutTransition(segs, bestWalk[k - 1], bestWalk[k], zDepth, toolDiameterMM, safeZ, cleared)
        cleared?.add(bestWalk[k - 1], bestWalk[k], toolR)
      }
    } else {
      if (current) emitCutTransition(segs, current, start, zDepth, toolDiameterMM, safeZ, cleared)
      else segs.push({ x: start[0], y: start[1], z: zDepth, rapid: false })
    }
    segs.push({ x: end[0], y: end[1], z: zDepth, rapid: false })
    cleared?.add(start, end, toolR)
    current = end
  }
  return current
}

// How far short of the tool-centre limit the raster FILL stops (mm).
//
// A row-to-row link is a straight line between two row ends, and those ends sit ON the
// limit ring — which is a POLYGON, flattened from the drawn curve to POCKET_FLATTEN_TOL_MM.
// A straight line between two points on such a polygon cuts across whatever vertices lie
// between them, by up to that same tolerance. So on any curved wall the link reports as
// leaving the region by a few tens of microns, and `isTravelSafe` — whose RING_EPS_MM is a
// 1 um floating-point tolerance — correctly refuses it. On one real project
// (scratch/ovals.fkam: an ellipse pocket, two elliptical islands, rows at 140 degrees)
// that was 40 retracts for a pocket that needs a handful.
//
// Measured, not assumed: flattening ten times finer (0.05 -> 0.005) took the same file's
// grazes from a median of 35 um to 3 um, so the excursion is the flattening, not the
// curvature — a chord across a convex pocket wall lies INSIDE it and violates nothing.
//
// The answer is not a looser test, which would trade a real gouge for these. It is to move
// the FILL: stopping it short by more than the flattening error means a straight link
// between two row ends cannot reach the limit at all, whatever the wall is doing. The
// sliver that leaves standing against every wall and island is removed by the FINISHING
// CONTOUR that always follows the fill — it cuts at the true limit and sweeps a full tool
// width there, so a margin this size is well inside what it already takes. Nothing reaches
// the finished part, and travel is still judged against the true limit, unchanged.
//
// Four times the flattening tolerance. The sweep on ovals.fkam bears the factor out: 41
// retracts at 0, 22 at 1x, 10 at 2x, 5 at 4x, and no further gain at 6x or 10x — the
// margin has absorbed every chord by then. A link needing more than this is still refused
// and still lifts, so the margin can only ever remove an air move, never add a gouge.
export const LINK_MARGIN_MM = 4 * POCKET_FLATTEN_TOL_MM

export const planRasterPocket: PocketPlanner = (boundary, islands, tool, params): PocketPlan | null => {
  const safeZ = params.safeHeightMM ?? 5
  const stepoverMM = tool.diameterMM * (params.stepoverPercent / 100)
  const toolRadius = tool.diameterMM / 2
  const wantCCW = params.direction === 'climb' // inside cut: climb (M3) = CCW travel
  const rampDist = params.rampIn ? 2 * tool.diameterMM : undefined

  // Island obstacles: offset ALL island rings together so that sub-rings from a
  // split self-intersecting path are treated as one compound shape — avoids miter
  // spikes at shared crossing vertices that would otherwise make the finishing
  // contour cut through the original island material.
  //
  // ROUND, because these are the rings TRAVEL is judged against and a round offset is what
  // the tool-centre limit actually is (insetRing's own note says as much). At a convex
  // corner of an island the tool rolls around it on an arc of the offset radius; a miter
  // join squares that corner off, so the ring claims a bite of up to r(sqrt2 - 1) — 1.24 mm
  // on a 6 mm cutter — that the tool can legally cross. Every short hop past an island
  // corner was refused for it. The FILL and the FINISHING rings below are left mitered:
  // those are cut geometry, and changing them would move the toolpath rather than the
  // decision about it.
  const islandFinish = growIslands(islands, toolRadius, JoinType.Round)

  const fillIslands = growIslands(islands, toolRadius + LINK_MARGIN_MM)

  // Raster fill: the tool centre may go anywhere a radius inside the wall — the geometric
  // limit, past which it would gouge.
  //
  // This was a full DIAMETER, which cost the fill a whole tool-width of reach on every
  // wall for no reason other than that the finishing contour would cover it. In an open
  // pocket that is invisible. In a region narrower than two diameters it means no scanline
  // fits at all, so the strategy produces nothing and the region comes out as bare wall
  // passes — a raster pocket that looks like a contour one. Nested outlines are made of
  // exactly such regions, which is why a compound path is where this shows up: even-odd
  // resolves it into bands, and the narrow ones had nothing left to raster.
  //
  // The first scanline still lands half a stepover in from there (generateScanlines starts
  // at minY + spacing/2), so it does not sit on top of the finishing pass.
  // Round for the same reason as the island rings above — mirrored: it is the REFLEX
  // corners of the boundary (the step of an L, the notch of a star) where the true limit is
  // an arc and a miter squares it off.
  const rasterBoundary = insetRing(boundary, toolRadius, JoinType.Round)
  // ...but the FILL stops LINK_MARGIN_MM short of that limit, so that the straight link
  // from the end of one row to the start of the next has room to be straight. Travel is
  // still judged against rasterBoundary — the real limit — so the margin buys clearance
  // for the links instead of loosening the test that guards them.
  // Falling back to the unmargined ring matters in a region only just wider than the
  // cutter: the margin is what tips it from "one scanline fits" to "none does", and a
  // region with no scanlines is machined by its wall passes alone.
  // ...and only when the margin does not SPLIT the region: a waist just wider than the
  // cutter is one region at the radius but two at radius + margin, and filling one piece
  // left the far lobe with no fill at all.
  const marginBoundary = offsetRingPieces(boundary, -(toolRadius + LINK_MARGIN_MM)).length === 1
    ? insetRing(boundary, toolRadius + LINK_MARGIN_MM)
    : []
  const fillBoundary = marginBoundary.length >= 3 ? marginBoundary : rasterBoundary
  const rawScanlines = fillBoundary.length >= 3
    ? generateScanlines(fillBoundary, stepoverMM, params.angle ?? 0)
    : []

  // Clip must happen in the rotated frame where scanlines are axis-aligned.
  // Rotate island exclusions into that frame, clip, then rotate results back.
  const angleRad = (params.angle ?? 0) * Math.PI / 180
  const cosF = Math.cos(-angleRad), sinF = Math.sin(-angleRad)
  const cosB = Math.cos(angleRad),  sinB = Math.sin(angleRad)
  const rotPt = ([x, y]: Pt2, c: number, s: number): Pt2 => [x * c - y * s, x * s + y * c]
  // Clipped at the island's own radius offset, matching the boundary inset above: a
  // scanline may run right up to where the tool would touch the island, and no further.
  // Boxed once here rather than per scanline: the clip below runs one pass per row over
  // every island, and each box is a function of the island alone.
  const islandExclusionsRot: Exclusion[] = fillIslands.map(e => {
    const ring = e.map(p => rotPt(p, cosF, sinF))
    return { ring, box: boxOf(ring) }
  })
  const clippedScanlines = rawScanlines.flatMap(s => {
    const p1r = rotPt(s.p1, cosF, sinF)
    const p2r = rotPt(s.p2, cosF, sinF)
    return clipScanlineAgainstIslands(p1r, p2r, islandExclusionsRot).map(seg => ({
      p1: rotPt(seg.p1, cosB, sinB),
      p2: rotPt(seg.p2, cosB, sinB),
      row: s.row,
    }))
  })

  // TRAVEL — both for the fill's row-to-row links and for the finishing contours — is one
  // question with one answer: may the tool centre get from here to there while staying a
  // radius clear of everything that was drawn? `clearance.ts` answers it exactly, off the
  // boundary and islands themselves, so none of the offset rings above are consulted for
  // it. That is what retired the whole family of travel bugs: an offset ring is a
  // *approximation* of the keep-out, and every one of them lived in the difference.
  //
  // The two obstacle sets that used to differ (the fill's, and the finishing pass's islands
  // grown by a full DIAMETER) collapse into this single one. They were never really two
  // questions: the second was sized for stock the fill had already taken, which made the
  // island's own finishing ring unreachable by construction.
  const travelField = { field: buildPocketClearance(boundary, islands), clearanceMM: toolRadius }
  const finishRing = rasterBoundary
  const rasterTravel: TravelSafetyObstacles = {
    field: travelField,
    edgeObstacles: [finishRing.length >= 3 ? finishRing : boundary, ...islandFinish],
    solidObstacles: islandFinish,
    containment: [finishRing.length >= 3 ? finishRing : boundary],
  }

  // Finishing contours: linked without lifts when safe. Compound inset so a near-wall
  // island pinches instead of swinging the tool through the outer wall.
  const finishRings = compoundFinishRings(boundary, islands, toolRadius, wantCCW)
  const travelObstacles: TravelSafetyObstacles = {
    field: travelField,
    edgeObstacles: [...(finishRing.length >= 3 ? [finishRing] : []), ...islandFinish],
    solidObstacles: islandFinish,
    containment: finishRings,
  }

  return {
    finishRings,
    travelObstacles,
    emitCuts: (z: number, prevZ: number, incomingPos: Pt2 | null, segs: MotionSegment[]) =>
      params.fillDirection === 'climb' || params.fillDirection === 'conventional'
        ? buildOneHandPath(clippedScanlines, params.fillDirection === 'climb', rasterTravel, z, segs, incomingPos, rampDist,
          prevZ, safeZ, tool.diameterMM)
        : buildRasterPath(clippedScanlines, rasterTravel, z, segs, incomingPos, rampDist,
          prevZ, safeZ, tool.diameterMM, params.startNear, finishRings),
  }
}
