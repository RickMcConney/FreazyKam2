// Shared pocket-clearing infrastructure: params/types, the sub-stage profiler,
// polygon offset helpers, travel-safety tests, ramp/helix entry emission,
// offset-level building and contour-ring linking. Imported by every strategy
// module under this directory; the public entry point is ../pocket.ts.
import type { ReliefParams } from '../cornerRelief'
import {  signedArea, ensureWinding, douglasPeucker, type Pt2 } from '../pathFlattener'
import { perfLog } from '../../debug'
import { inflatePathsD, differenceD, intersectD, JoinType, EndType, FillRule } from 'clipper2-ts'
import { GridFrame, cellForCount } from './grid'
import { arcLengths, interpPt, ringPerimeter, closestOnRing, ringsBBox, stripClosingDuplicate, pointInPolygon, pointOnRing, ptSegDistSq, interiorPoint } from '../geom'
import { toCP, fromCP } from '../clipperAdapters'
import type { ClearanceField } from './clearance'
import type { MotionSegment } from '../../store/toolpathStore'
import type { CuttingDirection, PassDirection, Tool } from '../../store/toolStore'

// 'morph' is the field-based curvilinear spiral (Poisson isotherms, helix entry — cf.
// Fusion's "Morphed Spiral") — best for chunky pockets and islands.
// 'adaptive' is FreeCAD's Adaptive2d constant-engagement clearing, re-plumbed with local
// tiles so it runs faster than FreeCAD's own C++ (../adaptiveFC, ./adaptiveFC).
// 'hybrid' (shown as Auto) rasters the open ground and contours round islands.
// Dropped 2026-07: the offset-ring spiral ('spiral', earlier 'spiralOffset'), which left
// stock even at 50% stepover. generatePocket regenerates those operations as 'morph', and
// project load rewrites the stored id — see parseProject. Dropped 2026-10: 'adaptive2', the
// raster-marching engine, replaced by the FreeCAD algorithm; 'adaptive2' and the interim
// 'adaptiveFC' are rewritten to 'adaptive' the same way. ('adaptive' was also the id of an
// earlier, slow FreeCAD port, so the oldest projects come home to the algorithm they had.)
export type PocketStrategy = 'raster' | 'contour' | 'morph' | 'adaptive' | 'hybrid'

export interface PocketParams {
  /** Run the chosen strategy even where it would normally decline the shape as a poor fit
   *  (see REDUNDANCY_LIMIT in fieldSpiral). Set by an explicit user gesture — shift-clicking
   *  Generate — never by default: the whole point of declining is that the path it would
   *  have produced is one nobody would run. */
  forceStrategy?: boolean
  strategy?: PocketStrategy
  depthMM: number
  stepDownMM: number
  stepoverPercent: number
  /** The hand of the walls and of every ring. A raster's rows have their own, below. */
  direction: CuttingDirection
  /** The hand of a raster fill's rows (raster, and hybrid's raster areas), in M3 terms like
   *  `direction`. Unset or 'mixed': the zigzag, half of it conventional whatever `direction` says. */
  fillDirection?: PassDirection
  islandDs: string[]
  angle: number
  /**
   * Let the strategy choose the raster pass angle instead of using `angle`. Only 'hybrid'
   * honours it — it picks, per sub-area, the angle that makes the passes longest. Default
   * (undefined) is auto; false pins the angle to `angle`.
   */
  autoAngle?: boolean
  startNear?: { x: number; y: number }
  rampIn?: boolean
  safeHeightMM?: number
  // Surface the cut starts from (0 = stock top, negative = the floor an earlier op left).
  // depthMM is measured from here, and the first pass ramps/plunges from here.
  startZMM?: number
  // Finish allowance: stock left on every wall. Positive insets the boundary and grows
  // islands (leaves stock for a finish pass); negative does the reverse and grows the
  // pocket. Applied per resolved sub-ring, so self-intersecting boundaries keep all
  // their regions. Inlay sockets pass −clearanceMM here instead of pre-offsetting the
  // (possibly self-intersecting) path, which would merge its loops.
  finishAllowanceMM?: number
  /** Mark the cuts that take more of the cutter's width than the stepover, to be fed slower
   *  (./engagement). Only the Pocket operation asks. Not for adaptive, which holds its
   *  engagement. */
  markWideCuts?: boolean
  /** CORNER RELIEF (cam/cornerRelief) at every corner of the walls the tool cannot reach,
   *  sized for the tool that cuts the finished wall. Absent = none. */
  relief?: ReliefParams
}

export interface TravelSafetyObstacles {
  /**
   * The answer, when the caller can supply one: the DRAWN geometry plus the clearance the
   * tool centre must keep from it. When present every ring set below is ignored — see
   * ./clearance.ts for why that is not merely faster but a different question, and for the
   * six bugs that came out of asking the ring sets instead. A strategy that has its
   * boundary and islands to hand should set this; the rest still go the old way.
   */
  field?: { field: ClearanceField; clearanceMM: number }
  edgeObstacles: Pt2[][]
  solidObstacles?: Pt2[][]
  /** The move must stay INSIDE at least one of these — the tool-centre allowed region.
   *  Without it a move can start and end exactly ON a boundary and pass outside in
   *  between: every crossing is then at an endpoint, and the edge test skips those (ring
   *  entry/exit points legitimately sit on the boundary), so it reports the move safe.
   *  That is how a link across the inner corner of an L-shaped pocket gouged the corner
   *  while both of its endpoints were legal ring positions. */
  containment?: Pt2[][]
}

// ─── The plan/emit contract ────────────────────────────────────────────────────
//
// A pocket's geometry does not change with depth: the same 2D path is cut at every Z
// level. Strategies therefore split in two — a PLANNER that resolves all the geometry
// once per boundary, and an emitter that replays it at each depth. Before this split
// every strategy was called once per level and rebuilt its offsets, finishing rings and
// rest-detection from scratch each time (~95% of contour's runtime was rest detection,
// recomputed to produce a bit-identical result), and the two strategies that could not
// afford that — morph and the old raster-marching adaptive — worked around it with module-level caches keyed
// by a hand-rolled geometry hash. Both caches are gone with the split; so is the chance
// of a hash collision emitting the wrong toolpath.
//
// generatePocket owns the common tail: rest cleanup then the wall/island finishing
// contours, at every level, for every strategy.

export interface PocketPlan {
  /** Emit this strategy's roughing cuts for one depth level; returns the ending XY. */
  emitCuts(z: number, prevZ: number, incomingPos: Pt2 | null, segs: MotionSegment[]): Pt2 | null
  /** Wall + island finishing contours, cut last at each level by generatePocket. */
  finishRings: Pt2[][]
  /** Obstacles for the rest/finishing link-safety tests. */
  travelObstacles: TravelSafetyObstacles
  /** Set when the strategy emits its own wall pass and needs no shared tail. */
  selfFinishing?: boolean
  /** The rings emitCuts cuts, innermost first, when it cuts nothing else: generatePocket may
   *  then cut the pocket ring by ring, each to full depth, where that lifts less. */
  depthFirstRings?: Pt2[][]
}

export type PocketPlanner = (
  boundary: Pt2[],
  islands: Pt2[][],
  tool: Tool,
  params: PocketParams,
  /** Optional 0→1 progress for the planning stage; the slow strategies drive it. */
  onProgress?: (frac: number, label?: string) => void,
) => PocketPlan | null

export const MICRO_LIFT_MM = 0.5

// ─── temporary sub-stage profiling (remove once pocket perf work is done) ────────
// Accumulates wall-clock time per named stage across one generatePocket call.
export const _perf = new Map<string, number>()
export function _timed<T>(stage: string, fn: () => T): T {
  const t = performance.now()
  try { return fn() } finally { _perf.set(stage, (_perf.get(stage) ?? 0) + (performance.now() - t)) }
}
export function _perfReset() { _perf.clear() }
export function _perfLog(label: string) {
  if (_perf.size === 0) return
  const parts = [..._perf.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v.toFixed(0)}ms`)
  perfLog(`[perf] pocket/${label} substages: ${parts.join(' | ')}`)
}
// ─── Shared utilities ──────────────────────────────────────────────────────────

export function pointOnSegment(p: Pt2, a: Pt2, b: Pt2, eps = 1e-6): boolean {
  const cross = (p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])
  if (Math.abs(cross) > eps) return false
  const dot = (p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])
  if (dot < -eps) return false
  const lenSq = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2
  return dot <= lenSq + eps
}

export function segmentEdgeIntersectionParams(a: Pt2, b: Pt2, c: Pt2, d: Pt2): number[] {
  const r: Pt2 = [b[0] - a[0], b[1] - a[1]]
  const s: Pt2 = [d[0] - c[0], d[1] - c[1]]
  const denom = r[0] * s[1] - r[1] * s[0]
  const qmp: Pt2 = [c[0] - a[0], c[1] - a[1]]
  const eps = 1e-8

  if (Math.abs(denom) > eps) {
    const t = (qmp[0] * s[1] - qmp[1] * s[0]) / denom
    const u = (qmp[0] * r[1] - qmp[1] * r[0]) / denom
    return t >= -eps && t <= 1 + eps && u >= -eps && u <= 1 + eps
      ? [Math.max(0, Math.min(1, t))]
      : []
  }

  const collinear = Math.abs(qmp[0] * r[1] - qmp[1] * r[0]) <= eps
  if (!collinear) return []

  const lenSq = r[0] ** 2 + r[1] ** 2
  if (lenSq <= eps) return []
  const t0 = ((c[0] - a[0]) * r[0] + (c[1] - a[1]) * r[1]) / lenSq
  const t1 = ((d[0] - a[0]) * r[0] + (d[1] - a[1]) * r[1]) / lenSq
  const lo = Math.max(0, Math.min(t0, t1))
  const hi = Math.min(1, Math.max(t0, t1))
  return lo <= hi + eps ? [lo, hi] : []
}

export function addUniqueParam(params: number[], t: number) {
  if (t <= 1e-6 || t >= 1 - 1e-6) return
  if (!params.some(existing => Math.abs(existing - t) < 1e-5)) params.push(t)
}

export function transitionCrossesPolygonEdge(from: Pt2, to: Pt2, poly: Pt2[]): boolean {
  const tDX = to[0] - from[0], tDY = to[1] - from[1]
  const ftMinX = Math.min(from[0], to[0])
  const ftMaxX = Math.max(from[0], to[0])
  const ftMinY = Math.min(from[1], to[1])
  const ftMaxY = Math.max(from[1], to[1])
  for (let i = 0; i < poly.length; i++) {
    const edgeStart = poly[i]
    const edgeEnd = poly[(i + 1) % poly.length]
    // Reject edges whose bounding box can't overlap the travel segment's bounding box.
    if (Math.max(edgeStart[0], edgeEnd[0]) < ftMinX ||
        Math.min(edgeStart[0], edgeEnd[0]) > ftMaxX ||
        Math.max(edgeStart[1], edgeEnd[1]) < ftMinY ||
        Math.min(edgeStart[1], edgeEnd[1]) > ftMaxY) continue
    // Skip collinear/parallel edges: travel along (or parallel to) an edge is not a
    // transversal crossing — collinear slides along a boundary are always safe.
    const eDX = edgeEnd[0] - edgeStart[0], eDY = edgeEnd[1] - edgeStart[1]
    if (Math.abs(tDX * eDY - tDY * eDX) < 1e-8) continue
    for (const t of segmentEdgeIntersectionParams(from, to, edgeStart, edgeEnd)) {
      if (t <= 1e-6 || t >= 1 - 1e-6) continue
      const p: Pt2 = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]
      if (pointOnSegment(p, edgeStart, edgeEnd)) return true
    }
  }
  return false
}

export function transitionEntersSolidPolygon(from: Pt2, to: Pt2, poly: Pt2[]): boolean {
  const ftMinX = Math.min(from[0], to[0])
  const ftMaxX = Math.max(from[0], to[0])
  const ftMinY = Math.min(from[1], to[1])
  const ftMaxY = Math.max(from[1], to[1])
  const params = [0, 1]
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    if (Math.max(a[0], b[0]) < ftMinX ||
        Math.min(a[0], b[0]) > ftMaxX ||
        Math.max(a[1], b[1]) < ftMinY ||
        Math.min(a[1], b[1]) > ftMaxY) continue
    for (const t of segmentEdgeIntersectionParams(from, to, a, b)) {
      addUniqueParam(params, t)
    }
  }
  params.sort((a, b) => a - b)

  for (let i = 0; i + 1 < params.length; i++) {
    const lo = params[i], hi = params[i + 1]
    if (hi - lo < 1e-5) continue
    const t = (lo + hi) / 2
    const p: Pt2 = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]
    // withinForbidden, not pointInPolygon: a move that runs ALONG this island's flank has
    // every midpoint exactly on the ring, and the half-open rule calls that solid material
    // on the left flank and open air on the right. See "Where the boundary belongs".
    if (withinForbidden(p[0], p[1], poly)) return true
  }
  return false
}

// Whole-ring bounding box, memoised on the ring array itself. The obstacle sets handed to
// isTravelSafe are rebuilt once per plan and then queried tens of thousands of times, so
// the box is computed once per ring and reused for every query against it.
const ringBBoxCache = new WeakMap<Pt2[], [number, number, number, number]>()
function ringBBox(poly: Pt2[]): [number, number, number, number] {
  const hit = ringBBoxCache.get(poly)
  if (hit) return hit
  const b = ringsBBox([poly])
  const box: [number, number, number, number] = b ? [b.minX, b.minY, b.maxX, b.maxY] : [Infinity, Infinity, -Infinity, -Infinity]
  ringBBoxCache.set(poly, box)
  return box
}

// How finely a pocket's boundary and islands are flattened to polylines (mm). Named
// because it is not just an import detail: it is the accuracy of every ring downstream, and
// therefore the size of the discrepancies the travel-safety tests have to tolerate. A link
// between two points on a ring flattened this coarsely cuts across the vertices between
// them by up to this much — see LINK_MARGIN_MM in raster.ts, which is derived from it.
export const POCKET_FLATTEN_TOL_MM = 0.05

// ─── Where the boundary belongs ────────────────────────────────────────────────
//
// Every ring in this file is a TOOL-CENTRE LIMIT, and a limit is REACHABLE: the centre may
// stand exactly on the inset wall or exactly on a grown island, because that is where it
// stands while cutting them. The raster relies on it — scanlines are built by INTERSECTING
// those rings, so a stepover at a wall or beside an island is collinear with one by
// construction, and virtually every travel it proposes lies exactly on a boundary.
//
// `pointInPolygon` cannot express that on its own. Its half-open crossing rule answers an
// on-outline point by WHICH SIDE of the shape it is, so a rectangle's left wall reads
// inside and its right wall reads outside — and the same is true of an island, whose left
// flank then reads as solid material. Getting it wrong never moves the cut: it makes the
// SAME move legal at one wall and illegal at the other, and the tool lifts, rapids one
// stepover and plunges for nothing. Three separate predicates had it wrong, each showing up
// as a different shape that "still lifts", which is why this is stated once here instead of
// at the call sites.
//
// So: the boundary belongs to the ALLOWED side, always. Inside a region the tool must stay
// within, outside a region it must stay out of.

// The slack allowed in "on". A floating-point equality tolerance, NOT a geometric
// allowance — rotating a point into the raster's scanline-aligned frame and back costs a
// few ulps (a wall at x = 13 comes back as 12.999999999999998) and that is the entire
// quantity being absorbed. Widen it into a real allowance and it starts admitting
// excursions past the tool-centre limit, which is a gouge.
const RING_EPS_MM = 1e-6

/** Inside a region the tool must stay WITHIN — on the ring counts as in. */
function withinAllowed(x: number, y: number, ring: Pt2[]): boolean {
  return pointInPolygon(x, y, ring) || pointOnRing(x, y, ring, RING_EPS_MM)
}

/** Inside a region the tool must stay OUT of — on the ring counts as out. */
function withinForbidden(x: number, y: number, ring: Pt2[]): boolean {
  return pointInPolygon(x, y, ring) && !pointOnRing(x, y, ring, RING_EPS_MM)
}

// Scratch for the containment scan in isTravelSafe — see the comment at its use. Grows to
// the largest containment set seen and is then reused; entries past `liveCount` are stale
// and never read.
const liveScratch: Pt2[][] = []

export function isTravelSafe(from: Pt2, to: Pt2, obstacles: TravelSafetyObstacles): boolean {
  if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 1e-6) return true

  // One exact inequality against the drawn geometry, when the caller gave us that.
  // Everything below is the older approximation of the same question.
  if (obstacles.field) return obstacles.field.field.isClear(from, to, obstacles.field.clearanceMM)

  // Most travel moves are one stepover long and most obstacles are islands metres away
  // from them. Rejecting such a ring by its own box costs four comparisons instead of a
  // walk over every one of its edges; the per-edge box test inside the two predicates
  // below only ever saw the ring after that walk had already started.
  //
  // Slack by RING_EPS_MM, because a move that runs ALONG a ring has a degenerate box lying
  // exactly on that ring's own — and a few ulps the wrong way then rejected the one ring
  // that contained it, leaving the containment scan with nothing live and reporting a
  // stepover down a wall unsafe. Erring inclusive is the safe direction both ways round:
  // an extra edge/solid ring can only find more crossings, and an extra containment ring
  // still has to pass the exact test below.
  const mnX = Math.min(from[0], to[0]) - RING_EPS_MM, mxX = Math.max(from[0], to[0]) + RING_EPS_MM
  const mnY = Math.min(from[1], to[1]) - RING_EPS_MM, mxY = Math.max(from[1], to[1]) + RING_EPS_MM
  const misses = (poly: Pt2[]): boolean => {
    const [bx0, by0, bx1, by1] = ringBBox(poly)
    return bx1 < mnX || bx0 > mxX || by1 < mnY || by0 > mxY
  }

  for (const poly of obstacles.edgeObstacles) {
    if (misses(poly)) continue
    if (transitionCrossesPolygonEdge(from, to, poly)) return false
  }

  for (const poly of obstacles.solidObstacles ?? []) {
    // A segment lying wholly inside a ring still has its box inside the ring's box, so
    // this rejects only rings the segment cannot touch at all.
    if (misses(poly)) continue
    if (transitionEntersSolidPolygon(from, to, poly)) return false
  }

  // Sampled containment test — see TravelSafetyObstacles.containment. Sampling (rather
  // than an exact clip) is enough because it backs up the exact edge-crossing test above:
  // the only thing it has to catch is an excursion whose crossings all sit at the
  // endpoints, and such an excursion spans a large fraction of the move.
  const containment = obstacles.containment
  if (containment && containment.length > 0) {
    // Only rings whose box overlaps the move can contain any of its sample points, so the
    // per-sample scan runs over those instead of over every finishing ring in the pocket.
    // The overlapping set is gathered ONCE per call (the box test is a WeakMap lookup, so
    // re-testing it per sample would cost more than it saves) into a scratch array reused
    // across calls — this is the hottest function in the module, tens of thousands of
    // calls per plan, and that array was its only allocation. Safe to share: there is no
    // await and no reentry between filling it and finishing with it.
    let liveCount = 0
    for (let i = 0; i < containment.length; i++) {
      const poly = containment[i]
      if (!misses(poly)) liveScratch[liveCount++] = poly
    }
    if (liveCount === 0) return false
    const N = 8
    for (let k = 1; k < N; k++) {
      const t = k / N
      const x = from[0] + (to[0] - from[0]) * t
      const y = from[1] + (to[1] - from[1]) * t
      // withinAllowed is the rule (see "Where the boundary belongs"), but it is applied in
      // two passes, not once per ring: this is the hottest loop in the module, and the
      // cheap half settles almost every sample. Only a sample that no ring plainly
      // contains pays for the ring walks — which, before this, was every sample of every
      // stepover run down a wall or past an island.
      let inside = false
      for (let i = 0; i < liveCount; i++) {
        if (pointInPolygon(x, y, liveScratch[i])) { inside = true; break }
      }
      if (!inside) {
        for (let i = 0; i < liveCount; i++) {
          if (withinAllowed(x, y, liveScratch[i])) { inside = true; break }
        }
      }
      if (!inside) return false
    }
  }

  return true
}

export function offsetRing(pts: Pt2[], delta: number, joinType: JoinType = JoinType.Miter): Pt2[] {
  const clean = stripClosingDuplicate(pts)
  if (clean.length < 3) return []
  const ccw = signedArea(clean) >= 0 ? clean : [...clean].reverse()
  const result = inflatePathsD(
    [ccw.map(([x, y]) => ({ x, y }))],
    delta, joinType, EndType.Polygon, 4, 6,
  )
  if (result.length === 0) return []
  const best = result.reduce((a, b) => (b.length > a.length ? b : a))
  return stripClosingDuplicate(best.map(({ x, y }) => [x, y] as Pt2))
}

// Every piece of an offset, where `offsetRing` keeps only the one with the most vertices.
// An inset SPLITS wherever the shape has a waist narrower than twice the offset — two
// lobes joined by a neck — and keeping one piece silently dropped the other lobe.
export function offsetRingPieces(pts: Pt2[], delta: number, joinType: JoinType = JoinType.Miter): Pt2[][] {
  const clean = stripClosingDuplicate(pts)
  if (clean.length < 3) return []
  const ccw = signedArea(clean) >= 0 ? clean : [...clean].reverse()
  return inflatePathsD([ccw.map(([x, y]) => ({ x, y }))], delta, joinType, EndType.Polygon, 4, 6)
    .map((r) => stripClosingDuplicate(r.map(({ x, y }) => [x, y] as Pt2)))
    .filter((r) => r.length >= 3)
}

// A piece smaller than this is offsetting noise, not a place the tool can usefully go.
const MIN_PIECE_AREA_MM2 = 1e-3

/** Which of `outers` each hole lies in, by an interior point (never a centroid). */
export function assignHoles(outers: Pt2[][], holes: Pt2[][]): { outer: Pt2[]; holes: Pt2[][] }[] {
  const out = outers.map((outer) => ({ outer, holes: [] as Pt2[][] }))
  for (const h of holes) {
    const p = interiorPoint([h])
    const home = p && out.find((o) => pointInPolygon(p[0], p[1], o.outer))
    if (home) home.holes.push(h)
  }
  return out
}

// SPLIT A REGION AT ITS TOOL WAIST. Where a neck narrower than the tool joins two lobes,
// the tool-centre region (the outline inset by the radius) is two pieces with nothing
// between them, so the lobes are two pockets. Every planner insets the boundary itself and
// kept ONE piece (`offsetRing`), so the other lobe got no fill at all: rest cleanup's few
// rounds of rings mopped up a small one and left most of a large one standing.
//
// Each piece becomes its own region: the original outline MINUS what the tool can reach
// from every OTHER piece (each grown back by the radius). Every wall a lobe has — its
// corners at the neck's mouth included — is then exactly the drawn one; only the far side
// of the neck, where the other lobe's reach begins, is a new edge, and nothing reaches it.
// Growing the piece itself back instead (its opening) re-shaped the mouth: the piece ends
// in a cusp there, and the planners' inset of a grown cusp let morph graze the drawn corner
// by 55 µm (it is ~20 µm on the drawn shape, as at the step of any L).
// A region whose inset does not split is returned as it came, untouched.
//
// THE HOLES PINCH IT TOO. The inset is taken of the outline WITH its holes: a logo's floor
// round a hole in its middle, narrower than the tool between three lobes, is three pockets.
// Insetting the outline alone found one, so the planners cut it as one — lobe A, B, C, then
// back to A for its wall pass, B, C, at every depth: a 1/8" bit wandering over the whole logo.
export function splitAtToolWaist(outer: Pt2[], holes: Pt2[][], toolRadius: number): { outer: Pt2[]; holes: Pt2[][] }[] {
  // The holes pinch a region as much as its outline does: a ring of floor round a hole,
  // narrower than the tool somewhere, is as many pockets as the tool-centre area has pieces.
  const region = [toCP(ensureWinding(outer, true)), ...holes.map((h) => toCP(ensureWinding(h, false)))]
  const inset = inflatePathsD(region, -toolRadius, JoinType.Round, EndType.Polygon, 2, 6).map(fromCP)
  const pieces = inset.filter((p) => signedArea(p) > MIN_PIECE_AREA_MM2)
  if (pieces.length <= 1) return [{ outer, holes }]
  const pieceHoles = inset.filter((p) => signedArea(p) < 0)
  const reach = pieces.map((p) => inflatePathsD([toCP(p), ...pieceHoles.filter((h) => { const q = interiorPoint([h]); return q && pointInPolygon(q[0], q[1], p) }).map(toCP)],
    toolRadius, JoinType.Round, EndType.Polygon, 2, 6))
  const out: { outer: Pt2[]; holes: Pt2[][] }[] = []
  pieces.forEach((p, i) => {
    const others = reach.flatMap((r, j) => (j === i ? [] : r))
    const at = interiorPoint([p])
    if (!at) return
    const rings = differenceD(region, others, FillRule.NonZero, 6).map(fromCP).filter((r) => r.length >= 3)
    const outers = rings.filter((r) => signedArea(r) > MIN_PIECE_AREA_MM2)
    const mine = outers.filter((r) => pointInPolygon(at[0], at[1], r))
    if (mine.length) out.push(...assignHoles(mine, rings.filter((r) => signedArea(r) < 0)))
  })
  return out.length > 1 ? out : [{ outer, holes }]
}

// Shrink polygon inward by delta. Returns [] if it collapses or inverts.
//
// The join type matters when the result is used as a legal tool-centre region. At a
// REFLEX vertex of the pocket (an inner corner, e.g. the step of an L) the true limit
// for the tool centre is an arc of the tool radius around that vertex — the tool rolls
// around the corner. A MITER join replaces that arc with a sharp spike reaching past it,
// so a tool centre placed on the spike gouges the corner. Pass JoinType.Round wherever
// the offset is a keep-out the toolpath is clamped or snapped onto.
export function insetRing(pts: Pt2[], delta: number, joinType: JoinType = JoinType.Miter): Pt2[] {
  const origArea = Math.abs(signedArea(pts))
  const result = offsetRing(pts, -delta, joinType)
  if (result.length < 3) return []
  if (Math.abs(signedArea(result)) >= origArea) return []
  return result
}

export function growRing(pts: Pt2[], delta: number): Pt2[] {
  return offsetRing(pts, delta)
}

// Offset multiple island rings together as a compound shape. This is important
// for sub-rings produced by splitSelfIntersecting (e.g. a figure-8 island) —
// offsetting them as a unit avoids miter spikes at shared crossing vertices that
// would otherwise make the finishing contour cut through the original island.
export function growIslands(islands: Pt2[][], delta: number, joinType: JoinType = JoinType.Miter): Pt2[][] {
  if (islands.length === 0) return []
  const result = inflatePathsD(
    islands.map(isl => {
      const clean = stripClosingDuplicate(isl)
      const ccw = signedArea(clean) >= 0 ? clean : [...clean].reverse()
      return ccw.map(([x, y]) => ({ x, y }))
    }),
    delta, joinType, EndType.Polygon, 4, 6,
  )
  return result
    .map(r => stripClosingDuplicate(r.map(({ x, y }) => [x, y] as Pt2)))
    .filter(r => r.length >= 3)
}

// Finishing contours for a pocket with islands: ONE compound inset — boundary ⊖ R with
// the islands as CW holes — so an island closer than a tool diameter to the outer wall
// (or to another island) pinches/merges into a contour that never swings the tool centre
// past a wall. Growing island rings independently of the boundary gouges the outer wall
// in exactly that case. Output: outer-type loops wound to `wantCCW`, island (hole-type)
// loops wound opposite, so climb stays climb on island walls (material is on the inside
// of an island ring, so the traversal direction must flip to keep the same chip formation).
export function compoundFinishRings(
  boundary: Pt2[],
  islands: Pt2[][],
  toolRadius: number,
  wantCCW: boolean,
  joinType: JoinType = JoinType.Miter,
): Pt2[][] {
  const wound = (pts: Pt2[], ccw: boolean) => toCP(ensureWinding(stripClosingDuplicate(pts), ccw))
  return inflatePathsD(
    [wound(boundary, true), ...islands.map(isl => wound(isl, false))],
    -toolRadius, joinType, EndType.Polygon, 4, 6,
  )
    .map(r => stripClosingDuplicate(r.map(({ x, y }) => [x, y] as Pt2)))
    .filter(r => r.length >= 3)
    .map(r => ensureWinding(r, signedArea(r) < 0 ? !wantCCW : wantCCW))
}

/**
 * The ground a pass has CLEARED at its own depth so far: a grid marking every cell whose
 * centre lies within the tool radius of a cut. What a stay-down link asks before it rides
 * somewhere — `isTravelSafe` only knows the DESIGN (walls, islands), so it passes a link
 * across stock the pass simply has not reached yet, and riding half a millimetre over the
 * floor means riding through that stock. The link to a raster row's start is the everyday
 * case: the row is uncut by definition, so the last tool radius of the link pushed into a
 * full-depth crescent of it at travel speed — a G0, with `linksAsRapids` (sim/rapidGouge.ts).
 */
export class SweptArea {
  private readonly cells: Uint8Array
  private readonly nx: number
  private readonly ny: number

  constructor(
    private readonly x0: number, private readonly y0: number,
    x1: number, y1: number,
    private readonly cell: number,
  ) {
    this.nx = Math.max(1, Math.ceil((x1 - x0) / cell) + 1)
    this.ny = Math.max(1, Math.ceil((y1 - y0) / cell) + 1)
    this.cells = new Uint8Array(this.nx * this.ny)
  }

  /**
   * Mark the ground a tool of radius `r` sweeps moving from `a` to `b` — a capsule. It is
   * convex, so each grid row crosses it in ONE interval, worked out in closed form from its
   * three pieces (the two end discs and the band between) and filled as a run. Testing
   * every cell in the move's bounding box instead made a raster ten times slower: an angled
   * row's box is most of the pocket.
   */
  add(a: Pt2, b: Pt2, r: number) {
    const { cell, nx, ny, x0, y0 } = this
    const dx = b[0] - a[0], dy = b[1] - a[1]
    const L = Math.hypot(dx, dy)
    const ux = L > 1e-12 ? dx / L : 1, uy = L > 1e-12 ? dy / L : 0
    const nX = -uy, nY = ux
    const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - r - y0) / cell))
    const j1 = Math.min(ny - 1, Math.ceil((Math.max(a[1], b[1]) + r - y0) / cell))
    for (let j = j0; j <= j1; j++) {
      const y = y0 + j * cell
      let lo = Infinity, hi = -Infinity
      for (const p of [a, b]) {
        const h = r * r - (y - p[1]) * (y - p[1])
        if (h >= 0) { const w = Math.sqrt(h); lo = Math.min(lo, p[0] - w); hi = Math.max(hi, p[0] + w) }
      }
      // The band: perpendicular offset within ±r and position along the move within [0, L],
      // each linear in x along this row.
      let bl = -Infinity, bh = Infinity
      const ry = y - a[1]
      for (const [k, c, lim0, lim1] of [[nX, ry * nY, -r, r], [ux, ry * uy, 0, L]] as const) {
        if (Math.abs(k) < 1e-12) { if (c < lim0 || c > lim1) { bl = Infinity; bh = -Infinity } continue }
        const e0 = (lim0 - c) / k, e1 = (lim1 - c) / k
        bl = Math.max(bl, a[0] + Math.min(e0, e1)); bh = Math.min(bh, a[0] + Math.max(e0, e1))
      }
      if (bl <= bh) { lo = Math.min(lo, bl); hi = Math.max(hi, bh) }
      if (lo > hi) continue
      const i0 = Math.max(0, Math.ceil((lo - x0) / cell)), i1 = Math.min(nx - 1, Math.floor((hi - x0) / cell))
      if (i0 <= i1) this.cells.fill(1, j * nx + i0, j * nx + i1 + 1)
    }
  }

  /** Nothing cleared: ready for another level. */
  clear() {
    this.cells.fill(0)
  }

  /**
   * How much of a cutter's width meets stock, 0…1, for a tool of radius `r` at `p` moving along
   * the unit vector `u`: the front half of its rim, looked at in even steps across the move.
   * Read a cell and a half OUTSIDE the rim, clear of what the tool has just swept to stand here.
   */
  uncutAhead(p: Pt2, u: Pt2, r: number): number {
    const { cell, nx, ny, x0, y0 } = this
    const out = r + 1.5 * cell
    const N = 24
    let uncut = 0
    for (let k = 0; k < N; k++) {
      const w = r * ((2 * k + 1) / N - 1)
      const f = Math.sqrt(out * out - w * w)
      const i = Math.round((p[0] + f * u[0] - w * u[1] - x0) / cell)
      const j = Math.round((p[1] + f * u[1] + w * u[0] - y0) / cell)
      if (i < 0 || j < 0 || i >= nx || j >= ny || !this.cells[j * nx + i]) uncut++
    }
    return uncut / N
  }

  /** Whether every cell centre within `r` of `p` is cleared (off the grid is not). */
  private clearAt(p: Pt2, r: number): boolean {
    const { cell, nx, ny, x0, y0 } = this
    const i0 = Math.floor((p[0] - r - x0) / cell), i1 = Math.ceil((p[0] + r - x0) / cell)
    const j0 = Math.floor((p[1] - r - y0) / cell), j1 = Math.ceil((p[1] + r - y0) / cell)
    const r2 = r * r
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = x0 + i * cell - p[0], dy = y0 + j * cell - p[1]
        if (dx * dx + dy * dy > r2) continue
        if (i < 0 || j < 0 || i >= nx || j >= ny || !this.cells[j * nx + i]) return false
      }
    }
    return true
  }

  /**
   * How far along a → b (0…1) a tool of radius `r` stays over cleared ground, from `a`.
   * Tested a cell and a half NARROWER than the tool: the grid places an edge only to about
   * that, and a cut's own rim — which a link back along the same line rides exactly — must
   * not read as stock.
   */
  clearedFraction(a: Pt2, b: Pt2, r: number): number {
    const rTest = Math.max(0, r - 1.5 * this.cell)
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    // Discs a quarter radius apart cover all but a sliver r/64 deep between them.
    const n = Math.max(1, Math.ceil(len / Math.max(this.cell, r / 4)))
    for (let k = 0; k <= n; k++) {
      const t = k / n
      if (!this.clearAt([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], rTest)) return Math.max(0, (k - 1) / n)
    }
    return 1
  }
}

// A move from one cut to the next at depth `z`. A short one is a cut. A long one rides
// MICRO_LIFT_MM over the floor as a `travel` move — but only over ground `cleared` says the
// pass has cut: where that ends, the tool drops and CUTS at feed the rest of the way. Not a
// lift: the move is inside the design (`isTravelSafe` chose it), so the worst it can be is a
// slot at feed, which is what every first row is — and a lift was measured to cost a
// retract on most links of an angled raster, whose rows leave uncut triangles along the
// wall between their ends that the old ride went straight through. Without `cleared` the
// whole link rides, as it always did.
export function emitCutTransition(
  segs: MotionSegment[],
  from: Pt2,
  to: Pt2,
  z: number,
  toolDiameterMM: number,
  safeZ: number,
  cleared?: SweptArea,
) {
  const dist = Math.hypot(to[0] - from[0], to[1] - from[1])
  if (dist <= toolDiameterMM * 2) {
    segs.push({ x: to[0], y: to[1], z, rapid: false })
    return
  }
  const t = cleared ? cleared.clearedFraction(from, to, toolDiameterMM / 2) : 1
  const liftZ = Math.min(safeZ, z + MICRO_LIFT_MM)
  if (t >= 1) {
    segs.push({ x: from[0], y: from[1], z: liftZ, rapid: false, travel: true })
    segs.push({ x: to[0], y: to[1], z: liftZ, rapid: false, travel: true })
    segs.push({ x: to[0], y: to[1], z, rapid: false })
    return
  }
  const stop: Pt2 = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]
  if (Math.hypot(stop[0] - from[0], stop[1] - from[1]) > 1e-6) {
    segs.push({ x: from[0], y: from[1], z: liftZ, rapid: false, travel: true })
    segs.push({ x: stop[0], y: stop[1], z: liftZ, rapid: false, travel: true })
    segs.push({ x: stop[0], y: stop[1], z, rapid: false })
  }
  segs.push({ x: to[0], y: to[1], z, rapid: false })
}

/** Steepest descent a helical bore may take — FreeCAD Adaptive's default helix angle. */
export const HELIX_MAX_RAMP_DEG = 5

// Descend a helical bore about `center` (tool-centre radius `radius`), finishing at
// `endAngle` on the circle at `toZ`. Integer turns ⇒ the plunge point is also at
// `endAngle`, so the bore is a clean circle entered and exited at the same place; the
// full revolutions clear the disk of radius radius+toolRadius. A final FLAT revolution
// at `toZ` removes the spiral ramp the descent leaves on the floor (each angle bottoms
// out at a different Z, so without it the bored centre isn't flat). Returns the end point.
export function emitHelixBore(
  center: Pt2,
  radius: number,
  endAngle: number,
  fromZ: number,
  toZ: number,
  wantCCW: boolean,
  segs: MotionSegment[],
  safeZ = 5,
): Pt2 {
  const dir = wantCCW ? 1 : -1
  const stepsPerTurn = 28
  // At most 1.5 mm per turn, and never steeper than HELIX_MAX_RAMP_DEG: a helix squeezed
  // small by a tight spot would otherwise drop the same 1.5 mm in a fraction of the
  // circumference — a near-plunge — which matters once adaptive steps down several mm.
  const pitch = Math.min(1.5, Math.max(0.05, 2 * Math.PI * radius * Math.tan(HELIX_MAX_RAMP_DEG * Math.PI / 180)))
  const turns = Math.max(1, Math.ceil(Math.abs(toZ - fromZ) / pitch))
  const totalSteps = turns * stepsPerTurn
  const pt = (a: number): Pt2 => [center[0] + Math.cos(a) * radius, center[1] + Math.sin(a) * radius]
  const startPt = pt(endAngle)
  segs.push({ x: startPt[0], y: startPt[1], z: safeZ, rapid: true })
  segs.push({ x: startPt[0], y: startPt[1], z: fromZ, rapid: true })
  let last = startPt
  for (let i = 1; i <= totalSteps; i++) {
    const t = i / totalSteps
    last = pt(endAngle - dir * (1 - t) * turns * 2 * Math.PI)
    segs.push({ x: last[0], y: last[1], z: fromZ + (toZ - fromZ) * t, rapid: false, feedScale: 0.45 })
  }
  // Flat finishing revolution at full depth: levels the helical ramp groove so the bored
  // floor is flat before the spiral takes over. Full 2π back to `endAngle`.
  for (let i = 1; i <= stepsPerTurn; i++) {
    last = pt(endAngle - dir * (1 - i / stepsPerTurn) * 2 * Math.PI)
    segs.push({ x: last[0], y: last[1], z: toZ, rapid: false, feedScale: 0.45 })
  }
  return last
}

// First spiral index whose tool pass removes material the helix bore didn't already
// clear. A helix of tool-centre radius `hr` about `center` clears a solid disk of
// radius hr+toolRadius (hr ≤ toolRadius), so a spiral point only cuts new stock once
// its centre exceeds hr from `center`. The morph's seeded-centre turn hugs the bore for
// a whole revolution (centre-distance ≈ hr with small numerical wobble), so we walk the
// CONTIGUOUS leading run within hr+margin and stop at the first point that escapes it —
// only the leading run, so a spiral that later loops back near the centre (around an
// island) is never skipped. The margin absorbs the wobble; whatever is skipped leaves
// at most `margin` of stock at the bore edge (negligible, within tolerance).
export function firstUncutSpiralIndex(spiral: Pt2[], center: Pt2, hr: number): number {
  const band = hr + 0.1
  let k = 1
  while (k < spiral.length - 1 &&
         Math.hypot(spiral[k][0] - center[0], spiral[k][1] - center[1]) <= band) k++
  return k
}

// Integrated helix entry for a centre-seeded spiral, bored CONCENTRIC with the spiral's
// innermost loop: `center` is that loop's centroid. The bore (radius `hr`) clears the
// middle; the descent ends at the angle of the first point the bore didn't already clear,
// so — because the spiral winds concentrically about `center` — the helix and the spiral
// share a tangent there and join cleanly, with the whole redundant inner turn skipped and
// no offset/backtrack. Returns that cut-start index; the caller cuts `spiral` from it on.
export function emitSpiralHelixEntry(
  spiral: Pt2[],
  center: Pt2,
  hr: number,
  fromZ: number,
  toZ: number,
  wantCCW: boolean,
  segs: MotionSegment[],
  safeZ: number,
): number {
  const cutFrom = firstUncutSpiralIndex(spiral, center, hr)
  const join = spiral[cutFrom]
  const endAngle = Math.atan2(join[1] - center[1], join[0] - center[0])
  emitHelixBore(center, hr, endAngle, fromZ, toZ, wantCCW, segs, safeZ)
  return cutFrom
}

// ─── Linear ramp lead-in (shared by every strategy) ──────────────────────────────
//
// A ramp lead-in descends the tool from prevZ to zDepth while moving along a portion
// of the geometry that is (or will be) cut at full depth, so the ramp groove is left
// clean. The lead-in is min(rampDistMM, total*0.45) long and always ENDS at the cut
// start point. Two flavours:
//   open=true  → the first window of an open path (spiral / scanline), traversed
//                backward so it ends at geom[0].
//   open=false → the final window of a closed ring, approaching its start vertex.
// `sampleAt(t)` gives the XY position at descent fraction t (t=0 touchdown, t=1 start).
export function rampLeadIn(
  geom: Pt2[],
  open: boolean,
  rampDistMM: number,
): { touchdown: Pt2; sampleAt: (t: number) => Pt2 } {
  if (open) {
    const { lens, total } = arcLengths(geom)
    const rampDist = Math.min(rampDistMM, total * 0.45)
    return {
      touchdown: interpPt(geom, lens, rampDist),
      sampleAt: (t: number) => interpPt(geom, lens, rampDist * (1 - t)),
    }
  }
  const closed: Pt2[] = [...geom, geom[0]]
  const { lens, total } = arcLengths(closed)
  const rampDist = Math.min(rampDistMM, total * 0.45)
  const rampStartS = total - rampDist
  return {
    touchdown: interpPt(closed, lens, rampStartS),
    sampleAt: (t: number) => interpPt(closed, lens, rampStartS + t * rampDist),
  }
}

// The inner ramp descent: the tool is already positioned at the touchdown point at
// `prevZ`; step down to `zDepth` over `steps` increments at reduced feed, tracing the
// lead-in via `sampleAt`. Ends at (cut start, zDepth). The lift/plunge that gets the
// tool to the touchdown point stays at each call site (it varies per strategy).
export function emitRampDescent(
  segs: MotionSegment[],
  sampleAt: (t: number) => Pt2,
  prevZ: number,
  zDepth: number,
  steps: number,
  feedScale = 0.5,
): void {
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const p = sampleAt(t)
    segs.push({ x: p[0], y: p[1], z: prevZ + (zDepth - prevZ) * t, rapid: false, feedScale })
  }
}

// ─── Contour utilities ─────────────────────────────────────────────────────────

export function rotateRingAt(pts: Pt2[], index: number): Pt2[] {
  return index === 0 ? pts : [...pts.slice(index), ...pts.slice(0, index)]
}



export type RingContainment = {
  /** parent[i] = index of the smallest ring that strictly contains ring i, or -1. */
  parent: number[]
  /** pendingInside[i] = number of not-yet-emitted rings lying inside ring i. */
  pendingInside: number[]
}

/** True when every sampled vertex of `inner` lies inside `outer`. Rings from a nested
 *  offset family never cross, so a few samples settle containment. */
function ringInsideRing(inner: Pt2[], outer: Pt2[]): boolean {
  let hits = 0
  const samples = Math.min(3, inner.length)
  for (let s = 0; s < samples; s++) {
    const v = inner[Math.floor((s * inner.length) / samples)]
    if (pointInPolygon(v[0], v[1], outer)) hits++
  }
  return hits * 2 > samples
}

// Nesting forest of a set of non-intersecting rings, so a caller can cut them
// innermost-first PER REGION: a ring is only safe to cut once every ring inside it is
// already cut. Without that gate a proximity walk can open an outer ring of a region
// whose middle is still solid — a full-width slot instead of a stepover-wide pass.
export function buildRingContainment(rings: Pt2[][]): RingContainment {
  const n = rings.length
  const areas = rings.map(r => Math.abs(signedArea(r)))
  const boxes = rings.map(r => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const [x, y] of r) {
      if (x < x0) x0 = x
      if (y < y0) y0 = y
      if (x > x1) x1 = x
      if (y > y1) y1 = y
    }
    return [x0, y0, x1, y1] as const
  })
  // Smallest ring first: the first larger ring that contains it is its immediate parent,
  // and a parent always has a strictly later position here, so the forest is acyclic.
  const order = rings.map((_, i) => i).sort((a, b) => areas[a] - areas[b])
  const parent = new Array<number>(n).fill(-1)
  const EPS = 1e-6

  for (let oi = 0; oi < n; oi++) {
    const i = order[oi]
    for (let oj = oi + 1; oj < n; oj++) {
      const j = order[oj]
      const a = boxes[i], b = boxes[j]
      if (a[0] < b[0] - EPS || a[1] < b[1] - EPS || a[2] > b[2] + EPS || a[3] > b[3] + EPS) continue
      if (ringInsideRing(rings[i], rings[j])) { parent[i] = j; break }
    }
  }

  const pendingInside = new Array<number>(n).fill(0)
  for (let i = 0; i < n; i++) {
    for (let p = parent[i]; p !== -1; p = parent[p]) pendingInside[p]++
  }
  return { parent, pendingInside }
}

// Post-order walk of the containment forest. Keep cutting OUTWARD from the ring just
// finished — its parent — as long as that parent's interior is fully cleared. The moment it
// isn't (the parent also encloses an uncut branch, i.e. the current region is exhausted at a
// medial-axis merge), drop back to the innermost ring still pending: `pendingIdx` is ordered
// innermost-offset-level first, so the first entry with a cleared interior IS that ring — the
// next medial-axis junction. An outer ring is never cut while it contains an uncut ring.
// `jumped` marks the drop-back: the tool leaves the cleared chain it was walking and lands on
// a ring whose surroundings are still solid, so the link has to go over the top — only the
// outward step into a parent is safe to travel at depth.
function nextContainmentRing(
  c: RingContainment,
  pendingIdx: number[],
  lastRingIdx: number,
): { index: number; jumped: boolean } {
  if (lastRingIdx >= 0) {
    const parent = c.parent[lastRingIdx]
    if (parent !== -1 && c.pendingInside[parent] === 0 && pendingIdx.includes(parent)) {
      return { index: parent, jumped: false }
    }
  }
  for (const i of pendingIdx) if (c.pendingInside[i] === 0) return { index: i, jumped: true }
  // No leaf left only if the forest is malformed; keeps the loop finite.
  return { index: pendingIdx[0], jumped: true }
}

// ─── Ring entry: where a lap starts, in ARC LENGTH along the ring ────────────────
//
// Everything here works in arc length rather than in vertex indices. Vertex indices make
// the entry as coarse as the ring's own geometry, and an offset ring of a rectangular
// pocket has FOUR vertices: the nearest "vertex" to the tool is a corner up to half a
// side away — often behind it — and the smallest "downstream" step available was a whole
// 89 mm side. Both flaws pushed the entry far past what planRingLink will travel at
// depth, so every ring of a square or rectangular pocket got a lift instead of a link.

/** Cumulative arc length at each vertex (cum[i] = length from ring[0] to ring[i]), + total. */
export function ringArc(ring: Pt2[]): { cum: number[]; total: number } {
  const cum = new Array<number>(ring.length)
  let acc = 0
  for (let i = 0; i < ring.length; i++) {
    cum[i] = acc
    const j = (i + 1) % ring.length
    acc += Math.hypot(ring[j][0] - ring[i][0], ring[j][1] - ring[i][1])
  }
  return { cum, total: acc }
}

/** The edge index and fraction along it at arc length `s` (wrapping). */
function arcToEdge(ring: Pt2[], cum: number[], total: number, s: number): { idx: number; t: number } {
  const n = ring.length
  if (total <= 1e-12) return { idx: 0, t: 0 }
  let u = s % total
  if (u < 0) u += total
  // cum is ascending: find the last vertex at or before u.
  let lo = 0, hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (cum[mid] <= u) lo = mid
    else hi = mid - 1
  }
  const j = (lo + 1) % n
  const len = Math.hypot(ring[j][0] - ring[lo][0], ring[j][1] - ring[lo][1])
  return { idx: lo, t: len > 1e-12 ? Math.max(0, Math.min(1, (u - cum[lo]) / len)) : 0 }
}

function ringPointAtArc(ring: Pt2[], cum: number[], total: number, s: number): Pt2 {
  const { idx, t } = arcToEdge(ring, cum, total, s)
  const j = (idx + 1) % ring.length
  return [ring[idx][0] + (ring[j][0] - ring[idx][0]) * t, ring[idx][1] + (ring[j][1] - ring[idx][1]) * t]
}

/** Arc length of the closest point on the ring to (px,py) — projected onto the EDGES, not
 *  snapped to a vertex. */
function nearestArcOnRing(ring: Pt2[], cum: number[], px: number, py: number): number {
  if (ring.length === 0) return 0
  const { idx, t } = closestOnRing(ring, px, py)
  const a = ring[idx], b = ring[(idx + 1) % ring.length]
  const dx = b[0] - a[0], dy = b[1] - a[1]
  return cum[idx] + t * Math.sqrt(dx * dx + dy * dy)
}

/** `ring` rotated to begin at arc length `s`, SPLITTING the edge when `s` lands mid-edge.
 *  Every original vertex is kept, so the lap still traces the same closed path — only
 *  where it begins moves. */
function ringStartingAtArc(ring: Pt2[], cum: number[], total: number, s: number): Pt2[] {
  const n = ring.length
  const { idx, t } = arcToEdge(ring, cum, total, s)
  if (t <= 1e-9) return rotateRingAt(ring, idx)
  const next = (idx + 1) % n
  const p: Pt2 = [
    ring[idx][0] + (ring[next][0] - ring[idx][0]) * t,
    ring[idx][1] + (ring[next][1] - ring[idx][1]) * t,
  ]
  if (Math.hypot(ring[next][0] - p[0], ring[next][1] - p[1]) <= 1e-9) return rotateRingAt(ring, next)
  // Start at the split point, walk the rest of the ring in its own traversal direction, and
  // end on the vertex just before it — the caller closes the lap back to the start point.
  const out: Pt2[] = [p]
  for (let m = 0; m < n; m++) out.push(ring[(next + m) % n])
  return out
}

// How far DOWNSTREAM of the closest point to advance the entry, so the link becomes a shallow
// diagonal in the direction of travel rather than a square step across the stepover (see
// LINK_LEAD_DIAMETERS). "Downstream" is +s, i.e. the direction the tool will cut this ring, so
// the link runs with the motion and the tool never has to reverse onto the new lap.
//
// Of the offsets within the lead distance, take the one the tool can drive into most
// straight-on. Blindly walking the full lead is right on a long ring but wrong on a tight one,
// where the ring curves away and the "downstream" point ends up behind the tool — turning a 90°
// step into a 137° one. `fromDir` is the direction the tool is travelling as it leaves the ring
// it just finished; without it there's nothing to optimise and the full lead is used.
function bestLeadOffset(
  ring: Pt2[], cum: number[], total: number, s0: number,
  from: Pt2, fromDir: Pt2 | null, leadDiameterMM: number,
): number {
  if (leadDiameterMM <= 0 || ring.length < 3) return 0
  const lead = leadLength(ring, leadDiameterMM)
  if (lead <= 1e-6) return 0
  if (!fromDir) return lead

  const SAMPLES = 12
  let best = 0
  let bestCos = -Infinity
  for (let k = 1; k <= SAMPLES; k++) {
    const ds = (lead * k) / SAMPLES
    const p = ringPointAtArc(ring, cum, total, s0 + ds)
    const dx = p[0] - from[0], dy = p[1] - from[1]
    const len = Math.hypot(dx, dy)
    if (len < 1e-9) continue
    // cos of the turn the tool makes onto the link — bigger is straighter.
    const cos = (fromDir[0] * dx + fromDir[1] * dy) / len
    if (cos > bestCos) { bestCos = cos; best = ds }
  }
  return best
}

/** A step this short onto a ring, from where the tool stands, is made without the travel test:
 *  a raster row ends ON the curved limit the ring follows, and the straight test refuses moving
 *  along that limit by the microns its polygon's chords stray past the true one — the reason the
 *  raster fill stops LINK_MARGIN_MM (4 × the flattening tolerance) short of it. Twice that. */
export const STEP_ONTO_RING_MM = 8 * POCKET_FLATTEN_TOL_MM

/** A turn at least this sharp, within STROKE_END_WINDOW_MM of arc, is the end of a stroke. */
const STROKE_END_TURN_RAD = (150 * Math.PI) / 180
const STROKE_END_WINDOW_MM = 1

/**
 * A RING WITH NOWHERE TO START FROM BEGINS AT THE END OF A STROKE. Where a letter's floor is
 * only a little wider than the cutter, its ring is a thin loop: out along one side of the
 * stroke and back along the other. Begun wherever Clipper happened to list its first vertex —
 * the bottom of a G's bowl — the tool cut to one end, came all the way back past where it went
 * in, round the other end and back again: three sweeps of a stroke where two will do. Begun at
 * its sharpest turnaround, the entry (a ramp arrives at full depth exactly on the start) finishes
 * at the stroke's end, and the stroke is cut out and back. A ring with no such turn (a round or
 * a broad one) keeps its start.
 */
function ringStartAtStrokeEnd(ring: Pt2[]): Pt2[] {
  const n = ring.length
  if (n < 3) return ring
  const { cum, total } = ringArc(ring)
  const turn = ring.map((p, i) => {
    const a = ring[(i - 1 + n) % n], b = ring[(i + 1) % n]
    const ux = p[0] - a[0], uy = p[1] - a[1], vx = b[0] - p[0], vy = b[1] - p[1]
    return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
  })
  const gap = (i: number, j: number) => { const d = Math.abs(cum[i] - cum[j]); return Math.min(d, total - d) }
  let best = -1, bestTurn = 0
  for (let i = 0; i < n; i++) {
    let sum = turn[i]
    for (let k = 1; k < n && gap(i, (i + k) % n) <= STROKE_END_WINDOW_MM; k++) sum += turn[(i + k) % n]
    for (let k = 1; k < n && gap(i, (i - k + n) % n) <= STROKE_END_WINDOW_MM; k++) sum += turn[(i - k + n) % n]
    if (Math.abs(sum) > bestTurn + 1e-9) { bestTurn = Math.abs(sum); best = i }
  }
  return best >= 0 && bestTurn >= STROKE_END_TURN_RAD ? rotateRingAt(ring, best) : ring
}

/** Rotate `ring` to start at the point with the shortest travel from `from`, advanced
 *  downstream by the link lead, preferring a start reachable without a lift when obstacles
 *  are supplied. With nowhere to start from, at the end of a stroke (ringStartAtStrokeEnd). */
function pickRingStart(
  ring: Pt2[], from: Pt2 | null, travelObstacles: TravelSafetyObstacles | null,
  leadDiameterMM = 0, fromDir: Pt2 | null = null,
): Pt2[] {
  if (from === null) return ringStartAtStrokeEnd(ring)
  const { cum, total } = ringArc(ring)
  let s0 = nearestArcOnRing(ring, cum, from[0], from[1])
  // Standing all but on the ring (a raster row ending at the limit it follows): start right there.
  if (travelObstacles) {
    const p = ringPointAtArc(ring, cum, total, s0)
    if (Math.hypot(p[0] - from[0], p[1] - from[1]) <= STEP_ONTO_RING_MM) return ringStartingAtArc(ring, cum, total, s0)
  }
  if (travelObstacles && !isTravelSafe(from, ringPointAtArc(ring, cum, total, s0), travelObstacles)) {
    // The closest point is blocked. Walk the vertices by distance and take the first the
    // tool can reach at depth; if none can, keep the closest and let the caller lift.
    const order = ring.map((_, i) => i)
      .sort((a, b) => ((ring[a][0] - from[0]) ** 2 + (ring[a][1] - from[1]) ** 2)
                    - ((ring[b][0] - from[0]) ** 2 + (ring[b][1] - from[1]) ** 2))
    const safe = order.find(i => isTravelSafe(from, ring[i], travelObstacles))
    if (safe !== undefined) s0 = cum[safe]
  }
  // THE LEAD MAY NEVER COST A LIFT. Aiming downstream moves the entry along the ring, and in a
  // narrow stroke or round a bend the straight line to the moved entry leaves the pocket where
  // the line to the nearest point did not: the link was refused, and the tool rose to safe
  // height, rapided a few millimetres and ramped back down to the depth it had just left. A
  // lead the tool cannot reach at depth is shortened until it can, down to none.
  let lead = bestLeadOffset(ring, cum, total, s0, from, fromDir, leadDiameterMM)
  if (travelObstacles && lead !== 0 && isTravelSafe(from, ringPointAtArc(ring, cum, total, s0), travelObstacles)) {
    for (let k = 0; k < 4 && !isTravelSafe(from, ringPointAtArc(ring, cum, total, s0 + lead), travelObstacles); k++) lead /= 2
    if (!isTravelSafe(from, ringPointAtArc(ring, cum, total, s0 + lead), travelObstacles)) lead = 0
  }
  return ringStartingAtArc(ring, cum, total, s0 + lead)
}

export function chooseNextContourRing(
  rings: Pt2[][],
  lastPos: Pt2 | null,
  startNear: { x: number; y: number } | undefined,
  travelObstacles: TravelSafetyObstacles,
  // Non-zero shifts the entry point downstream so the link runs with the direction of travel
  // instead of square across the gap (see bestLeadOffset). `lastDir` is that direction.
  leadDiameterMM = 0,
  lastDir: Pt2 | null = null,
): { index: number; ring: Pt2[] } {
  if (lastPos === null && startNear === undefined) return { index: 0, ring: ringStartAtStrokeEnd(rings[0]) }

  const target: Pt2 = lastPos ?? [startNear!.x, startNear!.y]

  // Rank rings by the distance to their CLOSEST POINT — projected onto the edges, not
  // snapped to a vertex. On a low-vertex ring (a rectangular pocket's offsets have four)
  // the nearest vertex is a corner most of a side away, which both picks the wrong ring
  // and lands the entry behind the tool.
  const ranked = rings.map((ring, index) => {
    const arc = ringArc(ring)
    const p = ringPointAtArc(ring, arc.cum, arc.total, nearestArcOnRing(ring, arc.cum, target[0], target[1]))
    return { index, ring, p, distSq: (p[0] - target[0]) ** 2 + (p[1] - target[1]) ** 2 }
  }).sort((a, b) => a.distSq - b.distSq)

  const entry = (c: typeof ranked[number], lead: number) => ({
    index: c.index,
    ring: pickRingStart(c.ring, target, lastPos !== null ? travelObstacles : null, lead, lastDir),
  })

  // No travel safety to check — the nearest ring wins.
  if (lastPos === null) return entry(ranked[0], leadDiameterMM)

  // First ring reachable without a lift is the best choice.
  for (const c of ranked) {
    if (isTravelSafe(lastPos, c.p, travelObstacles)) return entry(c, leadDiameterMM)
  }

  // Every entry requires a lift, so there is no link to aim: land on the nearest point.
  return entry(ranked[0], 0)
}

// ─── Ring-to-ring linking ──────────────────────────────────────────────────────

// How far downstream on the next ring a link aims, in tool diameters.
//
// Entering at the NEAREST point makes the link run straight out across the stepover: the tool
// meets the uncut band square on, takes its full width at once, then turns hard onto the new
// ring. Aiming at a point this far along the ring instead turns the same move into a shallow
// diagonal — with a 6 mm tool at 70% stepover, roughly 20° off the direction of travel instead
// of 90° — so the cut widens gradually and the direction change at each end is small. The
// whole ring is still cut; only where the lap begins moves.
const LINK_LEAD_DIAMETERS = 2

// A link may not eat more than this fraction of the ring it enters — on a small ring a
// several-diameter lead would swallow most of the lap.
const LINK_MAX_RING_FRACTION = 0.35

const unitVec = (from: Pt2, to: Pt2): Pt2 | null => {
  const dx = to[0] - from[0], dy = to[1] - from[1]
  const len = Math.hypot(dx, dy)
  return len < 1e-9 ? null : [dx / len, dy / len]
}

/** Lead distance for a link into `ring`, bounded so it can't swallow a small ring. */
function leadLength(ring: Pt2[], toolDiameterMM: number): number {
  return Math.min(LINK_LEAD_DIAMETERS * toolDiameterMM, LINK_MAX_RING_FRACTION * ringPerimeter(ring))
}

/**
 * The move that takes the tool from one ring to the next at depth, or null if it has to lift.
 *
 * A link aimed downstream is longer than a radial one but no more exposed: it runs inside the
 * corridor between two adjacent rings rather than cutting across open pocket, so it gets a
 * ceiling of its own lead plus a couple of diameters, where an unaimed straight move stays
 * capped at two (past that, a move at depth risks crossing stock nothing has cleared yet).
 * `isTravelSafe` still has the final say.
 */
function planRingLink(
  from: Pt2, to: Pt2,
  toolDiameterMM: number, leadMM: number,
  travelObstacles: TravelSafetyObstacles,
): Pt2[] | null {
  const span = Math.hypot(to[0] - from[0], to[1] - from[1])
  const ceiling = Math.max(leadMM + 2 * toolDiameterMM, 2 * toolDiameterMM)
  return span <= ceiling && isTravelSafe(from, to, travelObstacles) ? [to] : null
}

/** Where each toolpath's straight cuts are, by the depth they end at: which entries of the list, and how
 *  far it has been read. */
const cutIndexes = new WeakMap<MotionSegment[], { read: number; last: MotionSegment | undefined; byZ: Map<number, number[]> }>()
const Z_STEP = 1e-6

/**
 * The entries of `segs` that may be cuts at depth `z`; the caller checks them exactly. `segs` holds every
 * level so far, and a link asks on each level: read through each time, the cost grew with the square of
 * the levels (a third of a 16-level contour pocket's time). So it is read once, on from where the last ask
 * stopped. Begun again if anything was put in before that point, as `linkLevel` does once a level.
 */
function* straightCutsNear(segs: MotionSegment[], z: number): Generator<number> {
  let ix = cutIndexes.get(segs)
  if (!ix || ix.read > segs.length || segs[ix.read - 1] !== ix.last) { ix = { read: 0, last: undefined, byZ: new Map() }; cutIndexes.set(segs, ix) }
  for (let i = Math.max(1, ix.read); i < segs.length; i++) {
    const b = segs[i]
    if (b.rapid || b.travel || b.arc) continue
    const k = Math.round(b.z / Z_STEP), at = ix.byZ.get(k)
    if (at) at.push(i); else ix.byZ.set(k, [i])
  }
  ix.read = segs.length
  ix.last = segs[segs.length - 1]
  const k = Math.round(z / Z_STEP)
  for (const near of [k - 1, k, k + 1]) yield* ix.byZ.get(near) ?? []
}

/**
 * The link `from` → `to` at depth `z`, ridden over whatever floor is already finished.
 *
 * The step onto the NEXT ring is a cut: stock lies ahead of the tool from its first move. A
 * link across rings already cut is not — it took the tool 8 mm over a logo's finished floor
 * at full depth, square across the contour lines, and dragging a cutter back over its own
 * floor marks it. So the stretch `cutPathsAtDepth`'s motion has cleared under the whole tool
 * goes MICRO_LIFT_MM up as a `travel` move, and only the rest is cut at feed: the rule of
 * `emitCutTransition`, with its length test replaced by what the link actually crosses.
 * A ride shorter than the tool's radius is not worth the lift, and stays a plain move.
 *
 * NOR IS A RIDE BACK ALONG THE RING JUST CUT (`retrace`): that is the tool going over its own
 * last pass, the way a spring pass does, not across the contour lines. The downstream lead
 * makes it whenever a ring ends just short of a corner — two diameters on is round the corner,
 * and the straight link there runs down the groove the ring has just cut. Lifted, a square
 * pocket hopped and re-plunged at every level (zhops). A stretch counts as retraced when every
 * point of it lies within `RETRACE_TOL_MM` of that ring.
 *
 * The cleared ground is worked out on a grid round this one link, from the cuts that reach
 * it, so a pocket with no such link pays nothing.
 */
function emitRingLink(segs: MotionSegment[], from: Pt2, to: Pt2, z: number, toolDiameterMM: number, safeZ: number, retrace: Pt2[] | null = null) {
  const r = toolDiameterMM / 2
  const len = Math.hypot(to[0] - from[0], to[1] - from[1])
  let t = 0
  if (r > 0 && len > r) {
    const cell = r / 20
    const x0 = Math.min(from[0], to[0]) - r - cell, x1 = Math.max(from[0], to[0]) + r + cell
    const y0 = Math.min(from[1], to[1]) - r - cell, y1 = Math.max(from[1], to[1]) + r + cell
    const cleared = new SweptArea(x0, y0, x1, y1, cell)
    for (const i of straightCutsNear(segs, z)) {
      const a = segs[i - 1], b = segs[i]
      if (b.rapid || b.travel || b.arc || Math.abs(a.z - z) > 1e-6 || Math.abs(b.z - z) > 1e-6) continue
      if (Math.max(a.x, b.x) + r < x0 || Math.min(a.x, b.x) - r > x1 || Math.max(a.y, b.y) + r < y0 || Math.min(a.y, b.y) - r > y1) continue
      cleared.add([a.x, a.y], [b.x, b.y], r)
    }
    t = cleared.clearedFraction(from, to, r)
  }
  const liftZ = Math.min(safeZ, z + MICRO_LIFT_MM)
  const stop: Pt2 = t >= 1 ? to : [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t]
  if (t * len > r && liftZ > z && retrace && retraces(from, stop, retrace, RETRACE_TOL_MM)) {
    // Back along the ring at depth, then the step onto the next one: the same two moves the
    // lifted link makes, so a check of each move sees the ride stay on its line.
    if (t < 1) segs.push({ x: stop[0], y: stop[1], z, rapid: false })
    segs.push({ x: to[0], y: to[1], z, rapid: false })
    return
  }
  if (t * len > r && liftZ > z) {
    segs.push({ x: from[0], y: from[1], z: liftZ, rapid: false, travel: true })
    segs.push({ x: stop[0], y: stop[1], z: liftZ, rapid: false, travel: true })
    segs.push({ x: stop[0], y: stop[1], z, rapid: false })
    if (t >= 1) return
  }
  segs.push({ x: to[0], y: to[1], z, rapid: false })
}

/** How near the ring just cut a ridden stretch must stay to count as going back over it (see
 *  emitRingLink). A fixed distance, not a share of the tool: a link wandering further off the
 *  line is crossing floor the ring did not just sweep. Inside the 0.3 mm that
 *  `linkStock.test.ts` allows a link along an earlier cut, and tight enough that a CHORD across
 *  a curved ring (0.24 mm off an ellipse's, there) still lifts: only a ride along a straight
 *  stretch of ring goes down. zhops' stays within 0.06 mm. */
const RETRACE_TOL_MM = 0.1

/** Does every point of a → b lie within `tol` of the closed ring `ring`? Sampled at tol. */
function retraces(a: Pt2, b: Pt2, ring: Pt2[], tol: number): boolean {
  if (ring.length < 2 || tol <= 0) return false
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / tol))
  const tol2 = tol * tol
  for (let k = 0; k <= n; k++) {
    const x = a[0] + (b[0] - a[0]) * k / n, y = a[1] + (b[1] - a[1]) * k / n
    let near = false
    for (let i = 0; i < ring.length && !near; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length]
      if (ptSegDistSq(x, y, p[0], p[1], q[0], q[1]) <= tol2) near = true
    }
    if (!near) return false
  }
  return true
}

// Emit a sequence of closed contour rings at depth `z`, linking consecutive rings
// with a rapid-at-depth when the direct travel is safe, lifting only when it isn't.
// Each ring's start vertex is rotated to minimise travel from the previous endpoint.
// `obstacles` = [finishingRing, ...islandObstacles] — both already offset by toolRadius.
// When `rampDistMM` is provided each ring entry is a diagonal ramp instead of a plunge.
export function emitLinkedContourRings(
  rings: Pt2[][],
  z: number,
  travelObstacles: TravelSafetyObstacles,
  segs: MotionSegment[],
  startNear?: { x: number; y: number },
  rampDistMM?: number,
  prevZ = 0,
  safeZ = 5,
  toolDiameterMM = 0,
  incomingPos: Pt2 | null = null,
  // Cut `rings` strictly in the order given, instead of walking them by proximity. For a
  // set whose order already encodes the cutting sequence — an offset family that must be
  // taken from the outside in, because only its outer side is cleared — proximity is free
  // to start anywhere, which is exactly the ring whose both sides are still solid.
  sequential = false,
  // Mark `rings` as a multi-level roughing set ordered innermost-offset-level first (contour's
  // roughing rings). Ring ORDER is then driven by nesting instead of proximity: the cut opens
  // at the innermost ring and walks outward, and a ring is never cut while it still contains an
  // uncut ring. When the current region runs into a medial-axis merge, the cut drops back to
  // the innermost ring still pending — the next medial-axis junction — and works outward from
  // there, so every pass has cleared material on one side instead of slotting full width.
  // The start VERTEX is still chosen for shortest travel; only the ring order is constrained.
  startInnermost = false,
  // How low a ring ENTERED FROM SAFE HEIGHT may rapid before it ramps. `prevZ` is the
  // floor the pass descends from, and for the rest and finishing rings that is the level
  // just roughed — cleared under the roughing passes, but NOT under these rings, which lie
  // over the stock the roughing left (the wall allowance, the leftover patch). A G0 down to
  // it plunged the cutter's edge into that stock; ovals.fkam took 3 mm of allowance at
  // rapid speed. So a lifted entry rapids only to this (the level's own start surface) and
  // ramps the rest at feed. A ring linked at depth is unaffected. Default: `prevZ`.
  entryZ?: number,
): Pt2 | null {
  if (rings.length === 0) return incomingPos
  let lastPos: Pt2 | null = incomingPos
  const containment = startInnermost ? buildRingContainment(rings) : null
  const pendingIdx = rings.map((_, i) => i)   // innermost-level-first when startInnermost
  let lastRingIdx = -1
  // The ring the tool has just gone round at this depth: a link back along it is no lift.
  let lastRing: Pt2[] | null = null
  let emittedCount = 0
  // Direction of travel as the tool completes a ring (its closing move) — what the next link
  // is aimed to continue.
  let lastDir: Pt2 | null = null

  while (pendingIdx.length > 0) {
    let ringIdx: number
    let ring: Pt2[]
    // Set when the next ring is NOT the outward continuation of the one just cut: the link
    // crosses material that is still solid, so it must be made above the workpiece.
    let forceLift = false
    if (containment) {
      const pick = nextContainmentRing(containment, pendingIdx, lastRingIdx)
      ringIdx = pick.index
      forceLift = pick.jumped && lastPos !== null
      const target: Pt2 | null = lastPos ?? (startNear ? [startNear.x, startNear.y] : null)
      const staysDown = lastPos !== null && !forceLift
      ring = pickRingStart(rings[ringIdx], target, staysDown ? travelObstacles : null,
        staysDown ? toolDiameterMM : 0, lastDir)
    } else if (sequential) {
      ringIdx = pendingIdx[0]
      const target: Pt2 | null = lastPos ?? (startNear ? [startNear.x, startNear.y] : null)
      ring = pickRingStart(rings[ringIdx], target, lastPos !== null ? travelObstacles : null,
        lastPos !== null ? toolDiameterMM : 0, lastDir)
    } else {
      const next = chooseNextContourRing(pendingIdx.map(i => rings[i]), lastPos, startNear, travelObstacles,
        lastPos !== null ? toolDiameterMM : 0, lastDir)
      ringIdx = pendingIdx[next.index]
      ring = next.ring
    }
    // ALREADY ON THE RING, A LEVEL UP (generatePocket's ring-by-ring cut): the tool finished the
    // level above on this very ring, where it started. The ramp is laid out to END at the ring's
    // start, so a fresh start put its beginning somewhere else, and the straight move from the
    // tool to there was never tested: on a wide pocket's rings it cut across the inside of a bend,
    // 9 mm deep (pocketCoverage at 70% stepover). Begun a ramp's length on instead, the ramp starts
    // where the tool stands, down the groove the level above just cut, and nothing is linked.
    let onRing = false
    if (rampDistMM !== undefined && emittedCount === 0 && Math.abs(z - prevZ) > 1e-6 && lastPos !== null && !forceLift) {
      const orig = rings[ringIdx], { cum, total } = ringArc(orig)
      if (total > rampDistMM * 1.05) {
        const s = nearestArcOnRing(orig, cum, lastPos[0], lastPos[1])
        const p = ringPointAtArc(orig, cum, total, s)
        if (Math.hypot(p[0] - lastPos[0], p[1] - lastPos[1]) <= 1e-3) { ring = ringStartingAtArc(orig, cum, total, s + rampDistMM); onRing = true }
      }
    }
    pendingIdx.splice(pendingIdx.indexOf(ringIdx), 1)
    if (containment) {
      for (let p = containment.parent[ringIdx]; p !== -1; p = containment.parent[p]) {
        containment.pendingInside[p]--
      }
    }
    lastRingIdx = ringIdx
    const [sx, sy]: Pt2 = ring[0]
    // Plan the link before deciding whether to lift: a downstream-aimed link may stay at depth
    // over a longer span than a radial one.
    const stepOn = !onRing && lastPos !== null && !forceLift && Math.hypot(sx - lastPos[0], sy - lastPos[1]) <= STEP_ONTO_RING_MM
    const linkPath = onRing ? [] : stepOn ? [[sx, sy] as Pt2] : lastPos !== null && !forceLift
      ? planRingLink(lastPos, [sx, sy], toolDiameterMM, leadLength(ring, toolDiameterMM), travelObstacles)
      : null
    const emitLink = () => {
      let at = lastPos
      for (const p of linkPath ?? []) { if (at) emitRingLink(segs, at, p, z, toolDiameterMM, safeZ, lastRing); at = p }
    }

    if (rampDistMM !== undefined) {
      // Ramp starts rampDist BEFORE the ring's start vertex and cuts toward it,
      // arriving at full depth exactly at (sx, sy). The first ring of every depth
      // level must ramp from prevZ to z even when linked from the prior level.
      const { touchdown, sampleAt } = rampLeadIn(ring, false, rampDistMM)
      const [rampStartX, rampStartY] = touchdown
      const firstRingAtDepth = emittedCount === 0 && Math.abs(z - prevZ) > 1e-6
      const canTravelAtDepth = linkPath !== null
      const rampNeeded = firstRingAtDepth || !canTravelAtDepth

      if (rampNeeded) {
        // From safe height the rapid stops on ground cleared under the WHOLE ring (entryZ);
        // linked at depth, the ramp starts from the floor the pass descends from.
        const lifted = lastPos === null || !canTravelAtDepth
        const descendFrom = lifted ? Math.max(entryZ ?? prevZ, prevZ) : prevZ
        if (lastPos !== null && !canTravelAtDepth) {
          segs.push({ x: lastPos[0], y: lastPos[1], z: safeZ, rapid: true })
          segs.push({ x: rampStartX, y: rampStartY, z: safeZ, rapid: true })
          segs.push({ x: rampStartX, y: rampStartY, z: descendFrom, rapid: true })
        } else if (lastPos === null) {
          segs.push({ x: rampStartX, y: rampStartY, z: safeZ, rapid: true })
          segs.push({ x: rampStartX, y: rampStartY, z: descendFrom, rapid: true })
        } else {
          segs.push({ x: rampStartX, y: rampStartY, z: prevZ, rapid: false })
        }

        emitRampDescent(segs, sampleAt, descendFrom, z, 12)
      } else {
        if (lastPos) emitLink()
        else segs.push({ x: sx, y: sy, z, rapid: false })
      }
      // Tool is now at (sx, sy, z) — cut full perimeter; this also re-cuts the ramp
      // groove section at full depth, leaving a clean finish.
      for (let j = 1; j < ring.length; j++) segs.push({ x: ring[j][0], y: ring[j][1], z, rapid: false })
      segs.push({ x: sx, y: sy, z, rapid: false })

      lastPos = [sx, sy]
    } else {
      if (linkPath === null) {
        if (lastPos !== null) segs.push({ x: lastPos[0], y: lastPos[1], z: safeZ, rapid: true })
        segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
        segs.push({ x: sx, y: sy, z, rapid: false })
      } else {
        emitLink()
      }

      for (let j = 1; j < ring.length; j++) segs.push({ x: ring[j][0], y: ring[j][1], z, rapid: false })
      segs.push({ x: sx, y: sy, z, rapid: false })
      lastPos = [sx, sy]
    }
    lastDir = unitVec(ring[ring.length - 1], ring[0])
    lastRing = ring
    emittedCount++
  }

  return lastPos
}


export function buildOffsetLevels(
  boundary: Pt2[],
  islands: Pt2[][],
  toolRadius: number,
  stepoverMM: number,
  wantCCW: boolean,
  joinType: JoinType = JoinType.Miter,
): Pt2[][][] {

  // Compound polygon: CCW outer boundary + CW island holes.
  // inflatePathsD with a negative delta shrinks the outer boundary inward and
  // grows the island holes outward simultaneously, so each offset level is a
  // topologically correct ring that avoids every island automatically.
  const subject = [
    toCP(ensureWinding(boundary, true)),
    ...islands.map(isl => toCP(ensureWinding(isl, false))),
  ]

  // Incremental offset (feed each result into the next) keeps vertex counts low for
  // MITRE joins — the polygon shrinks in complexity each step, so chaining is cheap.
  // But ROUND joins ADD arc vertices at every corner on each pass, so chaining makes
  // the vertex count grow without bound: ~O(passes²) total, seconds of Clipper time
  // on a big pocket. For round joins, offset the ORIGINAL by a cumulative delta each
  // pass instead, so every ring's vertex count stays bounded by the source geometry.
  // Clipper correctly shrinks the CCW boundary and grows CW island holes either way.
  const fromOriginal = joinType === JoinType.Round
  const maxPasses = Math.ceil((Math.sqrt(Math.abs(signedArea(boundary))) / stepoverMM) * 2) + 50
  const levels: Pt2[][][] = []   // levels[0] = finishing (outermost), levels[last] = innermost
  let current = subject
  let incDelta = toolRadius   // incremental step from the previous ring (mitre path)
  let cumDelta = toolRadius   // cumulative offset from the original (round path)

  for (let pass = 0; pass < maxPasses; pass++) {
    const result = fromOriginal
      ? inflatePathsD(subject, -cumDelta, joinType, EndType.Polygon, 4, 6)
      : inflatePathsD(current, -incDelta, joinType, EndType.Polygon, 4, 6)
    if (result.length === 0) break
    const level = result
      .map(r => fromCP(r))
      .filter(pts => pts.length >= 3 && Math.abs(signedArea(pts)) > 0.01)
      .map(pts => ensureWinding(pts, wantCCW))
    if (level.length === 0) break
    levels.push(level)
    if (!fromOriginal) current = result
    incDelta = stepoverMM
    cumDelta += stepoverMM
  }

  return levels
}


/**
 * The polylines the tool actually cut at depth `z`, taken from emitted motion. Rest detection
 * works from these rather than from a strategy's internal rings so it serves any strategy —
 * contour rings, spiral runs, raster passes — and measures what was really machined,
 * including the links between passes.
 */
export function cutPathsAtDepth(segs: MotionSegment[], fromIdx: number, z: number): Pt2[][] {
  const paths: Pt2[][] = []
  let cur: Pt2[] = []
  const atDepth = (s: MotionSegment) => Math.abs(s.z - z) < 1e-6
  for (let i = Math.max(1, fromIdx); i < segs.length; i++) {
    const s = segs[i], prev = segs[i - 1]
    // travel moves ride above the floor, and a ramp's ends differ in Z — neither removes
    // material at full depth, so neither counts as coverage.
    if (!s.rapid && !s.travel && atDepth(s) && atDepth(prev)) {
      if (cur.length === 0) cur.push([prev.x, prev.y])
      cur.push([s.x, s.y])
    } else if (cur.length > 0) {
      paths.push(cur)
      cur = []
    }
  }
  if (cur.length > 0) paths.push(cur)
  return paths
}

/** Closed ring → polyline that returns to its start, so its swath includes the closing edge. */
export const closedPath = (ring: Pt2[]): Pt2[] => (ring.length > 0 ? [...ring, ring[0]] : ring)

/**
 * Rings that clear the stock a pass cannot reach — the pocket's "rest".
 *
 * A pass cuts a swath reaching `toolRadius` either side of its path. For offset rings there is
 * a neat proof of coverage: any point lies exactly (h - d) from the ring at inset d ≤ h, where
 * h is its own distance to the nearest wall, so a ring always clears everything with h in
 * [d, d + toolRadius]. Points SHALLOWER than a ring get no such guarantee — the next ring in
 * only stays a matching distance away while the level sets run parallel. At a medial-axis
 * peak, a junction cusp, or a tight corner it curves away or vanishes and a ridge of
 * full-height stock survives, up to (stepoverMM - toolRadius) wide. Spiral strategies lose
 * coverage the same way wherever their turn spacing opens up.
 *
 * Rather than predict where that happens per strategy, subtract every swath from the region
 * and cut what is left by tracing its OWN outline. One lap clears a patch up to 2·toolRadius
 * wide; anything wider gets peeled a radius per round until nothing remains. Two constraints:
 *   - the traced loop is clipped to the tool-centre zone (a radius inside every wall), or the
 *     tool eats into a finished edge wherever a patch reaches a corner;
 *   - the caller must cut these AFTER its ordinary passes. Cut first, a patch is solid stock
 *     on every side and the entry is a full-width plunge; cut last, its surroundings are
 *     already clear and the pass is a light skim.
 *
 * `cutPaths` must include the finishing rings the caller is about to emit (via `closedPath`),
 * or the untouched finish allowance reads as leftover stock.
 *
 * Runs at every stepover, not just above 50%: the coverage proof above holds for offset RINGS,
 * and a spiral's turn spacing is only nominally the stepover — measured, `spiral` left 58 mm²
 * of stock at 50%. Detection costs one clipper difference and finds nothing on the strategies
 * that are already complete.
 */
// Narrowest real leftover worth a pass. Also the guard that makes the swath approximations
// above safe: they can only invent slivers thinner than their own error (≤0.05 mm), while a
// genuine leftover is a good fraction of (stepover - toolRadius) wide.
const MIN_REST_WIDTH_MM = 0.15

// Mean width of a thin patch: for a w × L sliver, 2·area/perimeter = w.
function patchWidth(pts: Pt2[]): number {
  const area = Math.abs(signedArea(pts))
  let perim = 0
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    perim += Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1])
  }
  return perim > 0 ? (2 * area) / perim : 0
}

export function restCleanupRings(
  boundary: Pt2[],
  islands: Pt2[][],
  toolRadius: number,
  cutPaths: Pt2[][],
  wantCCW: boolean,
): Pt2[][] {
  if (cutPaths.length === 0) return []

  // µm precision and a 0.05 mm arc tolerance: a spiral pocket's cut path runs to thousands of
  // points, and offsetting it at nanometre precision with default arc refinement dominated
  // generation time (≈1 s per depth level). Both approximations shrink the swath slightly, so
  // the error is on the safe side — it can only report leftover stock that isn't there, never
  // hide some that is.
  const swathOf = (paths: Pt2[][]) =>
    inflatePathsD(paths.map(p => toCP(douglasPeucker(p, 0.05))), toolRadius, JoinType.Round, EndType.Round, 2, 3, 0.05)

  const subject = [
    toCP(ensureWinding(boundary, true)),
    ...islands.map(isl => toCP(ensureWinding(isl, false))),
  ]
  // Where the tool centre is allowed to be: one radius inside every wall.
  const toolZone = inflatePathsD(subject, -toolRadius, JoinType.Round, EndType.Polygon, 4, 6)
  if (toolZone.length === 0) return []

  const rings: Pt2[][] = []
  // Swaths accumulate by union so each round only inflates the rings it just added — the cut
  // path of a spiral pocket runs to thousands of points and re-inflating it every round is the
  // one thing here that would show up in generation time.
  // The leftover shrinks round by round: subtract each new pass's swath from the PREVIOUS
  // leftover rather than rebuilding and re-differencing the full swath union, which grows with
  // every ring added.
  let rest = differenceD(subject, swathOf(cutPaths), FillRule.NonZero, 3)
  for (let round = 0; round < 8 && rest.length > 0; round++) {
    // Stock closer to a wall than the tool radius (a corner the cutter cannot enter) drops out
    // here rather than being traced into the wall.
    const reachable = intersectD(rest, toolZone, FillRule.NonZero, 3)
      .map(r => fromCP(r))
      .filter(pts => pts.length >= 3 && patchWidth(pts) > MIN_REST_WIDTH_MM)
      .map(pts => ensureWinding(pts, wantCCW))
    if (reachable.length === 0) break
    rings.push(...reachable)
    rest = differenceD(rest, swathOf(reachable.map(closedPath)), FillRule.NonZero, 3)
  }
  return rings
}


// Largest distance from a set of inner loops out to the nearest edge of a set of
// outer loops (the paper's D_isoHQ, eq. 10, generalized to multiple components).
// Distance is to the nearest EDGE, not vertex — a low-vertex outer loop (e.g. an
// inset square's 4 corners) would otherwise read points mid-edge as far away and
// break the stepover spacing. Inner points subsampled; outer kept as edges.
// Uniform grid over the outer EDGES, so the distance query below can afford to keep every
// one of them. A segment is filed in every cell its bounding box touches, so a ring-r cell
// holds nothing closer than (r-1) cells and the search can stop the moment that exceeds the
// best distance found.
class SegmentGrid {
  private readonly g: GridFrame
  private readonly buckets: number[][]
  private readonly segs: readonly [Pt2, Pt2][]

  constructor(segs: readonly [Pt2, Pt2][]) {
    this.segs = segs
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const [a, b] of segs) {
      if (a[0] < minX) minX = a[0]; if (a[0] > maxX) maxX = a[0]
      if (b[0] < minX) minX = b[0]; if (b[0] > maxX) maxX = b[0]
      if (a[1] < minY) minY = a[1]; if (a[1] > maxY) maxY = a[1]
      if (b[1] < minY) minY = b[1]; if (b[1] > maxY) maxY = b[1]
    }
    const g = this.g = new GridFrame(minX, minY, maxX, maxY, cellForCount(Math.max(maxX - minX, maxY - minY), segs.length))
    this.buckets = Array.from({ length: g.cols * g.rows }, () => [] as number[])
    for (let i = 0; i < segs.length; i++) {
      const [a, b] = segs[i]
      const c0 = g.col(Math.min(a[0], b[0])), c1 = g.col(Math.max(a[0], b[0]))
      const r0 = g.row(Math.min(a[1], b[1])), r1 = g.row(Math.max(a[1], b[1]))
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) this.buckets[r * g.cols + c].push(i)
    }
  }

  nearestDistSq(x: number, y: number): number {
    const g = this.g
    const cx = g.col(x), cy = g.row(y)
    let best = Infinity
    const visit = (cell: number) => {
      for (const id of this.buckets[cell]) {
        const [a, b] = this.segs[id]
        const d = ptSegDistSq(x, y, a[0], a[1], b[0], b[1])
        if (d < best) best = d
      }
    }
    for (let r = 0, maxRing = g.maxRing; r <= maxRing; r++) {
      // Squared compare: an item in ring r is at least (r − 1) cells away.
      if (best < Infinity) { const reach = (r - 1) * g.cell; if (reach > 0 && reach * reach > best) break }
      g.forRing(cx, cy, r, visit)
    }
    return best
  }
}

/**
 * Largest distance from a set of inner loops out to the nearest EDGE of a set of outer
 * loops (the paper's D_isoHQ, eq. 10, generalized to multiple components). Distance is to
 * the nearest edge, not vertex — a low-vertex outer loop (an inset square's 4 corners)
 * would otherwise read points mid-edge as far away and break the stepover spacing.
 *
 * Both sides are kept at FULL resolution. They used to be decimated to a fixed vertex count
 * (outers to 200, inners to 40) and that silently destroyed the measurement on any detailed
 * outline: decimating a 4598-vertex island 22x leaves chords cutting straight across its
 * detail, so an isotherm hugging the real boundary reads as tens of mm from it. On the dog's
 * 22-island pocket that made the reported gap NON-MONOTONIC in the temperature step — 21 mm
 * at a step where the true gap was 0.39 mm — which is the one property buildIsothermChains'
 * bisection relies on. Every candidate level was rejected, the march died having traced zero
 * isotherms, and the "spiral" came out as a single loop. Exact distances are monotonic and
 * land in the window as intended.
 *
 * Keeping every edge is only affordable with the index above; brute force over them ran ~3 s
 * per call. Inner loops are sampled by ARC LENGTH rather than by count, so the spacing of
 * the samples is a property of the geometry and not of how densely that particular loop
 * happened to be tessellated.
 */
export function setGap(inners: Pt2[][], outers: Pt2[][], sampleMM = 0.25): number {
  const outerSegs: [Pt2, Pt2][] = []
  for (const o of outers) {
    for (let i = 0; i < o.length; i++) outerSegs.push([o[i], o[(i + 1) % o.length]])
  }
  if (outerSegs.length === 0) return Infinity
  const grid = new SegmentGrid(outerSegs)
  const step = Math.max(sampleMM, 1e-6)

  let maxMin = 0
  const take = (dSq: number) => { if (dSq > maxMin) maxMin = dSq }
  for (const inner of inners) {
    if (inner.length === 0) continue
    // Walk the loop at a fixed arc-length spacing, always including the vertices themselves
    // so a corner is never stepped over.
    let carried = 0
    for (let i = 0; i < inner.length; i++) {
      const a = inner[i], b = inner[(i + 1) % inner.length]
      take(grid.nearestDistSq(a[0], a[1]))
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      for (let s = step - carried; s < len; s += step) {
        const t = s / len
        take(grid.nearestDistSq(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
      }
      carried = len > 0 ? (len + carried) % step : carried
    }
  }
  return Math.sqrt(maxMin)
}
