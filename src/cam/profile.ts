import { flattenPath, ensureWinding, signedArea, rotatePolylineNear, arcFitPolyline, ARC_FIT_MAX_SPAN, splitSelfIntersecting, isOpenSubpath, fitAndThin, type Pt2 } from './pathFlattener'
import { inflatePathsD, JoinType, EndType } from 'clipper2-ts'
import { roundInsideCorners } from './cornerRounding'
import { rollRoundPoints } from './rollPoints'
import { relieveRings, reliefFor, type ReliefSetting } from './cornerRelief'
import { zPasses, arcLengths, interpPt, polylineLength, stripClosingDuplicate, toolRadiusAtHeight, feedDiameterMM, pushAll, plungeApproach, RECUT_CLEARANCE_MM, ptSegDistSq } from './geom'
import type { MotionSegment } from '../store/toolpathStore'
import type { Tool, CuttingDirection, OpenDirection } from '../store/toolStore'
import type { CutSide } from '../store/toolpathStore'
import type { Tab } from '../store/tabStore'
import { clampToBridges, type BridgeSet } from './bridges'
import { emitBlendedLap, kerfOf } from './finishLap'
import { tabRampOf, tabRampReachMM, tabRampShape, type TabRamp, type RampShape } from './tabRamp'
export { tabRampOf, tabRampReachMM, TAB_KNEE_MM, type TabRamp } from './tabRamp'

export interface ProfileParams {
  side: CutSide
  depthMM: number
  stepDownMM: number
  direction: CuttingDirection
  /** How an open line's depth passes run: there and back ('mixed', or unset), or every one
   *  from its start, with a lift and a rapid back. `direction` says nothing there. */
  openDirection?: OpenDirection
  startNear?: { x: number; y: number }
  rampIn?: boolean
  safeHeightMM?: number
  /** Stock left on the wall, in mm. Shifts the offset away from the design line by
   *  this much on whichever side the cut is on, so the finished wall lands exactly
   *  `allowanceMM` proud of the line — inside cuts leave a smaller opening, outside
   *  cuts a bigger part. Negative cuts past the line. Meaningless for a centerline
   *  cut, which has no side, and ignored there. */
  allowanceMM?: number
  /** Round the sharp corners of the tool's centre path, moving it at most this far (mm)
   *  and only ever AWAY from the part — see cam/cornerRounding.ts. 0/absent = off.
   *  Meaningless for a centerline cut, which has no part side, and ignored there. */
  cornerToleranceMM?: number
  /** Ride over each tab on a slope this many degrees from horizontal, with round knees,
   *  instead of stopping to lift straight up and drop straight down. Leaves a wedge of
   *  stock at each tab's foot. 0/absent = square tabs. See "Ramping over tabs". The tabs'
   *  own setting (tabStore `rampDeg`, read by opJob), not the operation's. */
  tabRampDeg?: number
  /** The same over the sheet's holding strips (`bridges`): the strips' own setting
   *  (BridgeSet `rampDeg`, read by opJob). 0/absent = square. */
  stripRampDeg?: number
  /** FINISHING PASS: the depth passes stay this much (mm) further off the wall, and one
   *  last pass at full depth along the finished wall takes it off — so the wall is cut in
   *  one sweep, with no step lines from the depth passes and a light, even load where it
   *  shows. 0/absent = off. Sided cuts only; a centerline cut has no wall to finish. */
  finishPassMM?: number
  /** With a finishing pass: cut it twice. The second lap takes off what the tool's
   *  deflection left on the first (a SPRING pass). */
  springPass?: boolean
  // Surface the cut starts from (0 = stock top, negative = the floor an earlier op left).
  // depthMM and tab heights are both measured from here.
  startZMM?: number
  /** The sheet's bridges (cam/bridges): a cut lifts wherever it gets down to one — an
   *  inside cut too, for the strips into a hole's slug (`withBridges`). */
  bridges?: BridgeSet
  /** Z of the stock's underside (−thickness). A tab or strip stands on whichever is higher,
   *  this or the cut's bottom — see `holdTopZ`. */
  stockBottomZMM?: number
  /** CORNER RELIEF (cam/cornerRelief): a dogbone, minimal dogbone or T-bone at every corner
   *  of an inside or outside cut that the tool cannot reach, sized for the tool. Absent =
   *  none. The tabs stay where they were put on the path as drawn. */
  cornerRelief?: ReliefSetting
  /** Minimal dogbone: how far short of the corner it stops, % of the tool's diameter. */
  reliefShortPct?: number
}

/**
 * Where a tab or strip `heightMM` high tops out: ALWAYS that far above the bottom of the
 * STOCK, never of the cut (and never above the surface the cut starts from).
 *
 * It was measured from the cut, which agrees only when the cut is exactly the stock's
 * thickness. A through-cut taken 2 mm into the spoilboard — the everyday way to be sure a
 * part comes free — stood a 2 mm tab's top on the stock's underside: no tab at all, every
 * part cut loose, and a toolpath that lifted where it should and looked right.
 *
 * An ONION SKIN keeps its tabs: cut 17.5 mm into 18 mm stock and a 2 mm tab still stands
 * 2 mm off the underside, 1.5 mm above the floor — the safety a user who added tabs to a
 * skin wants, for a bed that is not perfectly trammed and lets the cut break through. A cut
 * that stops above the tab's top never reaches it, so it lifts for nothing: the emitters
 * only rise for a tab ABOVE the pass, and the bridge clamp only raises moves below its top.
 *
 * Without `stockBottomZMM` (a caller that does not know the stock) it falls back to the cut.
 */
export function holdTopZ(startZ: number, depthMM: number, heightMM: number, stockBottomZMM?: number): number {
  const base = stockBottomZMM ?? startZ - depthMM
  return Math.min(startZ, base + heightMM)
}

/** How far the tool CENTRE must keep from a bridge's strip: its radius at the bridge's
 *  height above the tip, as for a tab (`tabClearRadiusMM`). */
export function bridgeClearRadiusMM(tool: Tool, heightMM: number): number {
  return Math.max(tool.diameterMM / 2, toolRadiusAtHeight(tool, heightMM))
}

/** A finished cut held off the sheet's bridges (cam/bridges) — outside, centerline or
 *  inside. The bridge's top stands `heightMM` above the STOCK's bottom (`holdTopZ`). */
export function withBridges(segs: MotionSegment[], tool: Tool, params: { depthMM: number; bridges?: BridgeSet; stockBottomZMM?: number; stripRampDeg?: number }, startZ: number): MotionSegment[] {
  // Inside cuts too: a strip into a hole's slug (planSlugStrips) holds it to the part. A
  // strip the network laid between parts never reaches a hole — it reaches OVERLAP_MM into
  // its part, and a hole's cut stands a cutter radius and more inside the outline.
  const b = params.bridges?.lines.length ? params.bridges : undefined
  if (!b) return segs
  const top = holdTopZ(startZ, params.depthMM, b.heightMM, params.stockBottomZMM)
  // The cutter's reach at the strip's top, measured up from the TIP — the bottom of the cut.
  return clampToBridges(segs, b, bridgeClearRadiusMM(tool, Math.max(0, top - (startZ - params.depthMM))), top, tabRampOf({ tabRampDeg: params.stripRampDeg }))
}

export function fitCircle(pts: Pt2[]): { cx: number; cy: number; r: number } | null {
  if (pts.length < 8) return null
  let sx = 0, sy = 0
  for (const [x, y] of pts) { sx += x; sy += y }
  const cx = sx / pts.length, cy = sy / pts.length
  const radii = pts.map(([x, y]) => Math.hypot(x - cx, y - cy))
  const r = radii.reduce((a, b) => a + b, 0) / radii.length
  if (r < 0.1) return null
  const variance = radii.reduce((acc, ri) => acc + (ri - r) ** 2, 0) / radii.length
  if (Math.sqrt(variance) / r > 0.01) return null
  // The EDGES must lie on the circle too, not just the vertices. Vertex statistics alone
  // are fooled whenever the vertices bunch up somewhere that happens to be equidistant
  // from the centre: a square hole with rounded corners is four dense corner arcs, all
  // ~26 mm from the middle, joined by straight sides that carry just their two endpoints
  // — and it passed as a circle of r = 26 in a 40 mm square, cutting far into the part.
  // A chord of a true circle sags inward by its sagitta, which stays under the flattening
  // tolerance; a straight side of a polygon sags by metres by comparison.
  const tol = Math.max(0.01 * r, 0.1)
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length]
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2
    if (Math.abs(Math.hypot(mx - cx, my - cy) - r) > tol) return null
  }
  return { cx, cy, r }
}

// Evaluate XY at arc-length fraction t across all subpaths — the same t TabLayer draws through
// tabPointAt (cam/tabPlacement).
export function designPathAtT(subpaths: Pt2[][], t: number): [number, number] | null {
  let totalLen = 0
  const segs: { pts: Pt2[]; startLen: number; segLen: number }[] = []
  for (const sp of subpaths) {
    const len = polylineLength(sp)
    segs.push({ pts: sp, startLen: totalLen, segLen: len })
    totalLen += len
  }
  if (totalLen < 1e-6) return null
  const target = t * totalLen
  for (const seg of segs) {
    if (target > seg.startLen + seg.segLen && seg !== segs[segs.length - 1]) continue
    let cum = seg.startLen
    for (let i = 1; i < seg.pts.length; i++) {
      const dx = seg.pts[i][0] - seg.pts[i - 1][0], dy = seg.pts[i][1] - seg.pts[i - 1][1]
      const el = Math.hypot(dx, dy)
      if (cum + el >= target || i === seg.pts.length - 1) {
        const u = el > 1e-10 ? Math.min(1, (target - cum) / el) : 0
        return [seg.pts[i - 1][0] + u * dx, seg.pts[i - 1][1] + u * dy]
      }
      cum += el
    }
  }
  return null
}

// Project (tx, ty) onto a polyline and return the arc-length of the nearest point.
export function nearestArcLen(pts: Pt2[], arcLens: number[], tx: number, ty: number): number {
  let bestDist = Infinity, bestLen = 0
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1][0], ay = pts[i - 1][1]
    const bx = pts[i][0], by = pts[i][1]
    const dx = bx - ax, dy = by - ay
    const len2 = dx * dx + dy * dy
    const u = len2 > 1e-10 ? Math.max(0, Math.min(1, ((tx - ax) * dx + (ty - ay) * dy) / len2)) : 0
    const dist = Math.hypot(tx - (ax + u * dx), ty - (ay + u * dy))
    if (dist < bestDist) {
      bestDist = dist
      bestLen = arcLens[i - 1] + u * (arcLens[i] - arcLens[i - 1])
    }
  }
  return bestLen
}

/** One pass along `pts` riding over every tab on a ramp — see "Ramping over tabs". */
function rampedPass(pts: Pt2[], zDepth: number, ranges: TabRange[], arcLens: number[], ramp: TabRamp): MotionSegment[] {
  const total = arcLens[arcLens.length - 1]
  const last = pts[pts.length - 1]
  // A closed loop: a tab near its end ramps across the start, and one near its start
  // across the end.
  const closed = pts.length > 2 && Math.hypot(last[0] - pts[0][0], last[1] - pts[0][1]) < 1e-6
  const shapes: RampShape[] = []
  for (const r of ranges) {
    for (const shift of closed ? [0, -total, total] : [0]) {
      const sh = tabRampShape({ start: r.start + shift, end: r.end + shift, tabZ: r.tabZ }, zDepth, ramp)
      if (sh) shapes.push(sh)
    }
  }
  const zAt = (s: number) => { let z = zDepth; for (const sh of shapes) z = Math.max(z, sh.zAt(s)); return z }
  const knots = shapes.flatMap((sh) => sh.knots).filter((s) => s > 1e-6 && s < total - 1e-6).sort((a, b) => a - b)
  const segs: MotionSegment[] = []
  let k = 0
  let prevS = 0
  for (let i = 1; i < pts.length; i++) {
    const s0 = arcLens[i - 1], s1 = arcLens[i]
    while (k < knots.length && knots[k] < s1 - 1e-6) {
      const s = knots[k++]
      if (s <= prevS + 1e-6) continue
      const t = s1 - s0 > 1e-10 ? (s - s0) / (s1 - s0) : 0
      segs.push({ x: pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), y: pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1]), z: zAt(s), rapid: false })
      prevS = s
    }
    segs.push({ x: pts[i][0], y: pts[i][1], z: zAt(s1), rapid: false })
    prevS = s1
  }
  return segs
}

// Generate segments for one polyline pass with tab support. With `ramp`, the tool rides
// over each tab on a slope instead of lifting straight up (see "Ramping over tabs").
export function polylinePassWithTabs(
  pts: Pt2[],
  zDepth: number,
  tabRanges: { start: number; end: number; tabZ: number }[],
  arcLens: number[],
  ramp?: TabRamp,
): MotionSegment[] {
  if (tabRanges.length === 0) {
    return pts.slice(1).map(([x, y]) => ({ x, y, z: zDepth, rapid: false }))
  }
  if (ramp) return rampedPass(pts, zDepth, tabRanges, arcLens, ramp)

  const total = arcLens[arcLens.length - 1]
  // OVERLAPPING ranges are merged, at the higher of their lifts: walked one after another,
  // the second started behind where the first had already taken the tool and drove it back
  // along the path. Tabs close together did it, and a bridge crossing a tabbed edge does.
  const sorted: { start: number; end: number; tabZ: number }[] = []
  for (const tr of [...tabRanges].sort((a, b) => a.start - b.start)) {
    const last = sorted[sorted.length - 1]
    if (last && tr.start <= last.end) { last.end = Math.max(last.end, tr.end); last.tabZ = Math.max(last.tabZ, tr.tabZ) }
    else sorted.push({ ...tr })
  }

  const segs: MotionSegment[] = []
  let curZ = zDepth
  let ptIdx = 1

  for (const tr of sorted) {
    const tabStart = Math.max(0, tr.start)
    const tabEnd = Math.min(total, tr.end)
    if (tabEnd <= tabStart) continue

    while (ptIdx < pts.length && arcLens[ptIdx] <= tabStart + 1e-6) {
      segs.push({ x: pts[ptIdx][0], y: pts[ptIdx][1], z: curZ, rapid: false })
      ptIdx++
    }

    const [ex, ey] = interpPt(pts, arcLens, tabStart)
    // A hold that covers the pass's first point starts the pass AT the tab top: the tool
    // may arrive from above (a ramp that rode over the same tab), and emitting the depth
    // point first plunged it into the tab before lifting it straight back out.
    if (tabStart > 1e-9) segs.push({ x: ex, y: ey, z: curZ, rapid: false })
    curZ = tr.tabZ
    segs.push({ x: ex, y: ey, z: curZ, rapid: false })

    while (ptIdx < pts.length && arcLens[ptIdx] < tabEnd - 1e-6) {
      segs.push({ x: pts[ptIdx][0], y: pts[ptIdx][1], z: curZ, rapid: false })
      ptIdx++
    }

    const [fx, fy] = interpPt(pts, arcLens, tabEnd)
    segs.push({ x: fx, y: fy, z: curZ, rapid: false })
    // A hold that runs past the pass's last point leaves the pass at the tab top: the pass
    // ends here, and plunging back to depth first cut into the tab just to retract out of it
    // (the cleanup after a ramp ends at the ramp's end, which can lie inside a tab's hold).
    if (tabEnd < total - 1e-9) {
      curZ = zDepth
      segs.push({ x: fx, y: fy, z: curZ, rapid: false })
    }
  }

  while (ptIdx < pts.length) {
    segs.push({ x: pts[ptIdx][0], y: pts[ptIdx][1], z: curZ, rapid: false })
    ptIdx++
  }

  return segs
}

// A ramp entry: descend z0 → z1 along the first `rampDist` of `pts` (12 steps, half feed),
// riding at a tab's top wherever the ramp crosses a tab's hold. The ramp runs between two
// pass depths, so on any pass deeper than a tab near the start it used to slope straight
// through it — the tab was gone before the main pass ever lifted for it. The tool goes
// straight up at a hold's start and straight down at its end, as `polylinePassWithTabs`
// does, with both points emitted exactly on the boundary so no straight move between two
// ramp steps can dip under the tab.
export function rampDescent(pts: Pt2[], lens: number[], rampDist: number, z0: number, z1: number, ranges: TabRange[]): MotionSegment[] {
  const STEPS = 12
  // The hold just before / just after arc length s (a boundary has one of each).
  const holdLeft = (s: number) => ranges.reduce((z, r) => (r.start < s - 1e-9 && s <= r.end + 1e-9 ? Math.max(z, r.tabZ) : z), -Infinity)
  const holdRight = (s: number) => ranges.reduce((z, r) => (r.start - 1e-9 <= s && s < r.end - 1e-9 ? Math.max(z, r.tabZ) : z), -Infinity)
  // Each knot keeps the fraction it was made from, so a ramp with no tab in it computes
  // exactly the Z values it always did.
  const knots: { s: number; t: number }[] = []
  for (let i = 1; i <= STEPS; i++) knots.push({ s: (i / STEPS) * rampDist, t: i / STEPS })
  for (const r of ranges) for (const s of [r.start, r.end]) if (s > 1e-9 && s < rampDist - 1e-9) knots.push({ s, t: s / rampDist })
  knots.sort((a, b) => a.s - b.s)
  const segs: MotionSegment[] = []
  let prev = 0
  for (const { s, t } of knots) {
    if (s - prev < 1e-9) continue
    prev = s
    const [x, y] = interpPt(pts, lens, s)
    const lz = z0 + (z1 - z0) * t
    const zl = Math.max(lz, holdLeft(s))
    segs.push({ x, y, z: zl, rapid: false, feedScale: 0.5 })
    // Inside the ramp a boundary changes the hold; at the ramp's end the next pass takes over.
    if (s < rampDist - 1e-9) {
      const zr = Math.max(lz, holdRight(s))
      if (Math.abs(zr - zl) > 1e-12) segs.push({ x, y, z: zr, rapid: false, feedScale: 0.5 })
    }
  }
  return segs
}

// A loop handed to tabRangesOn may be a rotated or re-closed copy of the one measured,
// so "the nearest loop" is decided to within this.
const TAB_RING_TOL_MM = 1e-3

/** Distance from a point to a polyline (closed: its closing edge counts too). */
export function distToPolyline(p: Pt2, pts: Pt2[], closed: boolean): number {
  let best = Infinity
  const n = pts.length
  if (n === 1) return Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1])
  for (let i = 1; i < n + (closed ? 1 : 0); i++) {
    const a = pts[i - 1], b = pts[i % n]
    best = Math.min(best, ptSegDistSq(p[0], p[1], a[0], a[1], b[0], b[1]))
  }
  return Math.sqrt(best)
}

// How far past each end of a tab the cutter's CENTRE must stay lifted: the tool's radius
// at the tab's height above its tip, which is as far as any part of it below the tab top
// reaches on the deepest pass. A taper's stored diameter is its tip, so that one is wider;
// every other tool is kept at its full radius (a V-bit or ball nose narrows below it,
// but the tabs they leave have always been sized by the full radius).
export function tabClearRadiusMM(tool: Tool, tab: Tab, aboveTipMM = tab.heightMM): number {
  return Math.max(tool.diameterMM / 2, toolRadiusAtHeight(tool, aboveTipMM))
}

/** One constant-Z pass along `pts` at the G-code writer's own 0.1 mm, circular runs as G2/G3. */
export function fitPassCoarse(pts: Pt2[], z: number): MotionSegment[] {
  return arcFitPolyline(pts, 0.1, ARC_FIT_MAX_SPAN)
    .map((s) => ({ x: s.x, y: s.y, z, rapid: false, ...(s.arc ? { arc: s.arc } : {}) }))
}

/**
 * The cut paths of a sided profile: the closed subpaths offset by `delta` (positive grows
 * them, negative shrinks), with sharp corners kept as mitres up to 4× the offset. Every
 * input is wound CCW first so the sign means the same thing for each, and Clipper unions
 * the results, so a subpath inside another is swallowed by an outside offset.
 */
export function offsetClosedSubpaths(closedSubs: Pt2[][], delta: number): Pt2[][] {
  return inflateClosed(closedSubs, delta, JoinType.Miter)
}

function inflateClosed(closedSubs: Pt2[][], delta: number, join: JoinType): Pt2[][] {
  const inputPaths = closedSubs
    .map(sp => stripClosingDuplicate(sp))
    .filter(sp => sp.length >= 3)
    .map(sp => {
      const ccw = signedArea(sp) >= 0 ? sp : [...sp].reverse()
      return ccw.map(([x, y]) => ({ x, y }))
    })
  return inflatePathsD(inputPaths, delta, join, EndType.Polygon, 4, 6, join === JoinType.Round ? 0.002 : 0)
    .map(p => stripClosingDuplicate(p.map(({ x, y }) => [x, y] as Pt2)))
    .filter(p => p.length >= 3)
}

/**
 * The paths a sided profile CUTS along: `offsetClosedSubpaths`, but outside a part the cutter
 * rolls round each sharp point instead of swinging out past it (rollPoints.ts).
 */
export function cutPathsOf(closedSubs: Pt2[][], delta: number): Pt2[][] {
  const mitred = offsetClosedSubpaths(closedSubs, delta)
  if (delta <= 0) return mitred
  const rolled = rollRoundPoints(mitred, closedSubs, delta)
  return rolled.complete ? rolled.rings : inflateClosed(closedSubs, delta, JoinType.Round)
}

export function generateProfile(
  d: string,
  tool: Tool,
  params: ProfileParams,
  tabs?: Tab[]
): MotionSegment[] {
  // Separate closed loops from open strokes (e.g. single-stroke / Hershey text):
  //  • closed loops feed splitSelfIntersecting — it needs ≥3 points and assumes a
  //    closed polygon — and the offset/winding logic below.
  //  • open strokes, including 2-point straight segments like an 'I' stem, are
  //    followed as-is for centerline cuts. They must NOT go through
  //    splitSelfIntersecting: it drops sub-3-point strokes (so they vanish, hence
  //    "No geometry found") and wraps a self-touching open stroke into a closed
  //    loop, adding a spurious end→start closing line.
  const flat = flattenPath(d, 0.05)
  const closedSubs = splitSelfIntersecting(flat.filter((sp) => !isOpenSubpath(sp)))
  const openSubs = flat.filter(isOpenSubpath)
  if (closedSubs.length === 0 && openSubs.length === 0) throw new Error('No geometry found in path')
  // Combined design geometry, used for tab arc-length placement.
  const designSubs = [...closedSubs, ...openSubs]

  const safeZ = params.safeHeightMM ?? 5

  const startZ = Math.min(0, params.startZMM ?? 0)

  // Offset by the tool's radius AT THE CUT SURFACE, not its nominal radius. With the
  // tip at full depth the wall a V-bit or ball nose leaves is a cone/ball surface, and
  // the widest point of that cut sits at startZ — so offsetting by the radius at height
  // `depthMM` above the tip is what makes the finished cut just touch the design line at
  // the surface. An end mill is unaffected (radius is constant with height), and a V-bit
  // or ball nose cutting past its full-diameter height falls back to the same value, so
  // ordinary through-profiles emit exactly the G-code they always did.
  //
  // Every pass shares this one offset: the cone/ball surface is fixed in XY, so shallower
  // passes simply leave a step outside it and the final pass sweeps the finished wall. The
  // radial bite the last pass takes is ~stepDown·tanθ, not the whole taper.
  //
  // A stock allowance rides on top of that offset, on the same side: the finished wall
  // is the offset plus the tool's radius back the other way, so moving the toolpath a
  // further `allowance` off the line moves the wall exactly `allowance` proud of it. A
  // centerline cut has no side for stock to be left on, so it ignores the allowance
  // rather than guessing a direction.
  const cutRadius = toolRadiusAtHeight(tool, params.depthMM)
  const allowance = params.allowanceMM ?? 0
  // A finishing pass moves every depth pass a further `finish` off the wall; the pass at
  // `allowance` itself is then cut once, at full depth, after all of them.
  const finish = params.side === 'centerline' ? 0 : Math.max(0, params.finishPassMM ?? 0)
  const sideDelta = (stock: number) =>
    params.side === 'outside' ? cutRadius + stock :
    params.side === 'inside' ? -(cutRadius + stock) : 0
  const rawDelta = sideDelta(allowance + finish)
  // A near-zero offset (a V-bit barely scratching the surface) is a centerline cut —
  // Clipper would otherwise be handed a degenerate inflate.
  const delta = Math.abs(rawDelta) < 1e-6 ? 0 : rawDelta


  const passes = zPasses(params.depthMM, params.stepDownMM, startZ)
  const segs: MotionSegment[] = []

  // Compute offset paths using Clipper2.
  // Normalize inputs to CCW so positive delta = expand, negative = shrink.
  // Clipper2 handles self-intersections automatically, eliminating the need for
  // the manual resolveOffsetLoops pass.
  interface OffsetPath { pts: Pt2[]; isOpen: boolean }
  let offsetPaths: OffsetPath[]
  // The loops the cut runs round: the design's own, each with a relief at the corners the
  // tool cannot reach when the operation asks for one. Tabs keep `designSubs`, the path as drawn.
  const relief = params.side === 'inside' || params.side === 'outside' ? reliefFor(params, cutRadius) : undefined
  const cutSubs = relief ? relieveRings(closedSubs, params.side === 'inside' ? 'in' : 'out', relief) : closedSubs
  // Set once the corners are rounded: the passes are then fitted HERE at a fine
  // tolerance and marked exact (see fitPass).
  // A relief puts a loop a few tenths across at the tip of each bone, which the coarse fit
  // would fold into a chord and so stop short of the corner: fitted fine too.
  let fineFit = cutSubs.length !== closedSubs.length || cutSubs.some((r, i) => r !== closedSubs[i])
  // The finishing pass's paths, when there is one.
  let finishPaths: Pt2[][] = []
  if (delta !== 0) {
    // Inside/outside offset only applies to closed loops; open strokes have no
    // interior, so they're left to centerline cuts.
    offsetPaths = cutPathsOf(cutSubs, delta).map(pts => ({ pts, isOpen: false }))
    // An inside offset that eats the whole shape returns nothing, and an op that emits no
    // segments looks identical to one that was never generated. Say which knob did it —
    // with an allowance in the mix "the tool is too big" is no longer the only answer.
    if (offsetPaths.length === 0 && openSubs.length === 0) {
      throw new Error(finish > 0
        ? 'Tool plus finishing pass is larger than the shape — make the finishing pass smaller, or turn it off'
        : allowance !== 0
          ? 'Tool plus allowance is larger than the shape'
          : 'Tool is larger than the shape')
    }
    // An open stroke has no interior, so there is no inside or outside of it to offset
    // to, and it is left out of the inflate above. Left at that it is simply DROPPED —
    // the op generates, reports nothing, and the stroke is never cut, which is only
    // discovered in the material. Name it instead, and name the cut that does work on
    // an open stroke.
    if (openSubs.length > 0) {
      const side = params.side === 'inside' ? 'inside' : 'outside'
      throw new Error(closedSubs.length === 0
        ? `Path is open — an ${side} profile needs a closed shape. Use a centerline profile to cut along it.`
        : `${openSubs.length} of ${designSubs.length} subpaths are open and cannot be offset — an ${side} profile needs closed shapes. `
          + 'Use a centerline profile, or split the path and profile the closed parts.')
    }
    // Round the sharp inside corners so the machine need not stop for them. Before the
    // passes are built, so every pass, the ramp and the tabs all follow the rounded path.
    if ((params.cornerToleranceMM ?? 0) > 0 && (params.side === 'inside' || params.side === 'outside')) {
      const rounded = roundInsideCorners(offsetPaths.map((o) => o.pts), params.side, params.cornerToleranceMM!)
      if (rounded.rhoMM > 0) {
        offsetPaths = rounded.rings.map((pts) => ({ pts, isOpen: false }))
        fineFit = true
      }
    }
    if (finish > 0) {
      // The finished wall's own path, rounded the same way as the depth passes'.
      finishPaths = cutPathsOf(cutSubs, sideDelta(allowance))
      if ((params.cornerToleranceMM ?? 0) > 0 && finishPaths.length > 0) {
        const rounded = roundInsideCorners(finishPaths, params.side as 'inside' | 'outside', params.cornerToleranceMM!)
        if (rounded.rhoMM > 0) { finishPaths = rounded.rings; fineFit = true }
      }
    }
  } else {
    // Centerline: follow every subpath exactly. Closed loops trace once (drop the
    // duplicate closing point); open strokes cut start → end with no closing line.
    offsetPaths = [
      ...closedSubs.map(sp => ({ pts: stripClosingDuplicate(sp), isOpen: false })),
      ...openSubs.map(sp => ({ pts: sp, isOpen: true })),
    ].filter(({ pts }) => pts.length >= 2)
  }

  // One constant-Z pass along `pts` (pts[0] is where the tool already is), with
  // circular runs as G2/G3. Normally fitted at the G-code writer's own 0.1 mm, which
  // refits it the same way anyway. With rounded corners that is too coarse: a rounding
  // arc a few tenths of a millimetre across bows by less than the fit's sagitta floor, or
  // gets swallowed into a fatter arc along with the straight beside it, and the 0.1 mm
  // thinning then folds it back into the kink it was made to remove. So the pass is
  // fitted at FINE_FIT_TOL_MM, its straight runs thinned at the same, and every segment
  // marked `exact` so the writer passes it through as given. 10 µm: a finer fit found
  // few true circles in real curves and wrote them as long G1 chains (2 µm cost a 2.5×
  // file with a third of the arcs); a coarser one let the thinning start folding corners
  // back into kinks (20 µm left 3.8% of an escape wheel's pass rubbing again). The path
  // may sit up to this much nearer the part than the tool radius — far below what a wood
  // or plastic job can tell.
  const FINE_FIT_TOL_MM = 0.01
  const fitPass = (pts: Pt2[], z: number): MotionSegment[] => {
    if (!fineFit) return fitPassCoarse(pts, z)
    return fitAndThin(pts, FINE_FIT_TOL_MM, ARC_FIT_MAX_SPAN).map((s) => (s.arc
      ? { x: s.x, y: s.y, z, rapid: false, arc: s.arc, exact: true }
      : { x: s.x, y: s.y, z, rapid: false, exact: true }))
  }

  // Climb with an M3 (CW) spindle puts the material on the RIGHT of travel:
  // inside profile → CCW, outside profile → CW. Conventional is the reverse.
  const wantCCW = (params.direction === 'climb') === (params.side === 'inside')

  // Where each tab falls on a cut path: the tab's point on the DESIGN path, projected onto
  // the offset path, held up for its length plus the tool's clearance either side.
  //
  // ONLY ON THE LOOP NEAREST THE TAB, among the loops of one set (the depth passes', or
  // the finishing passes'). A compound path — two parts in one imported path, a plate and
  // its holes — has a loop per subpath, and every loop used to take every tab at its own
  // nearest point, so one tab held up a part it was never put on.
  const tabPos = (tabs ?? []).map((tab) => designPathAtT(designSubs, tab.t))
  const tabRangesFor = (rings: { pts: Pt2[]; isOpen: boolean }[]) => {
    const nearest = tabPos.map((pos) => (pos ? Math.min(...rings.map((r) => distToPolyline(pos, r.pts, !r.isOpen))) : Infinity))
    return (pts: Pt2[], lens: number[]): TabRange[] => (tabs ?? []).flatMap((tab, i) => {
      const pos = tabPos[i]
      if (!pos || distToPolyline(pos, pts, false) > nearest[i] + TAB_RING_TOL_MM) return []
      const center = nearestArcLen(pts, lens, pos[0], pos[1])
      const tabZ = holdTopZ(startZ, params.depthMM, tab.heightMM, params.stockBottomZMM)
      const half = tab.lengthMM / 2 + tabClearRadiusMM(tool, tab, Math.max(0, tabZ - (startZ - params.depthMM)))
      return [{ start: center - half, end: center + half, tabZ }]
    })
  }
  const ctx: PathEmitContext = {
    tool, params, passes, safeZ, startZ, fineFit, fitPass, wantCCW,
    hasTabs: !!tabs && tabs.length > 0, tabRangesOn: tabRangesFor(offsetPaths),
  }
  for (const { pts, isOpen } of offsetPaths) emitProfilePath(segs, pts, isOpen, ctx)
  // The finishing pass comes after every depth pass of every path, so a part held by its
  // tabs is finished while it is still held. It goes down in the kerf they cut and blends onto
  // the wall (cam/finishLap); where there is no room for that it enters the way they did, a
  // plunge or a ramp, on the wall itself. A spring pass goes round again without lifting.
  if (finishPaths.length > 0) {
    const fullDepth = passes[passes.length - 1]
    const finishCtx: PathEmitContext = {
      ...ctx, passes: params.springPass ? [fullDepth, fullDepth] : [fullDepth],
      tabRangesOn: tabRangesFor(finishPaths.map((pts) => ({ pts, isOpen: false }))),
    }
    const kerf = offsetPaths.flatMap(({ pts, isOpen }) => kerfOf(pts, isOpen, ctx))
    for (const pts of finishPaths) if (!emitBlendedLap(segs, pts, kerf, finish, finishCtx)) emitProfilePath(segs, pts, false, finishCtx)
  }

  return withBridges(segs, tool, params, startZ)
}

// How far along a closed loop of length `total` the lifts covering its START reach: 0 when
// the start is clear, else just past the end of the run of lifts (wrapping) it sits in.
function liftEndCovering(ranges: { start: number; end: number }[], total: number): number {
  const sorted = ranges.flatMap((r) => (r.start < 0 ? [{ start: r.start + total, end: total }, { start: 0, end: r.end }] : [r]))
    .sort((a, b) => a.start - b.start)
  const covers = (s: number) => sorted.some((r) => s >= r.start - 1e-9 && s <= r.end + 1e-9)
  if (!covers(0) && !covers(total)) return 0
  let at = 0
  for (const r of sorted) if (r.start <= at + 1e-9 && r.end > at) at = r.end
  // The whole loop under lifts: nowhere clear to plunge, so leave it as it was.
  return at >= total - 1e-6 ? 0 : at + 1e-3
}

// The closed loop `closed` (first point repeated last, arc lengths `lens`) restarted `s`
// along it — the open ring, beginning at the new start.
export function loopFromArc(closed: Pt2[], lens: number[], s: number): Pt2[] {
  const start = interpPt(closed, lens, s)
  const out: Pt2[] = [start]
  for (let i = 1; i < closed.length; i++) if (lens[i] > s + 1e-9) out.push(closed[i])
  for (let i = 1; i < closed.length && lens[i] <= s + 1e-9; i++) out.push(closed[i])
  return out
}

/** A stretch of a cut path, by arc length, over which the tool rises to `tabZ`. */
export interface TabRange { start: number; end: number; tabZ: number }

/** Everything about a profile that is the same for every path it cuts. */
export interface PathEmitContext {
  tool: Tool
  params: ProfileParams
  /** Pass depths, shallowest first (`zPasses`). */
  passes: number[]
  safeZ: number
  startZ: number
  /** The passes were fitted fine and marked exact — see `fitPass` in generateProfile. */
  fineFit: boolean
  fitPass: (pts: Pt2[], z: number) => MotionSegment[]
  /** The winding a closed path is cut in. */
  wantCCW: boolean
  /** Whether any tab applies — a circle with tabs cannot take the true-arc fast path. */
  hasTabs: boolean
  /** The tab ranges on `pts` (a cut path in the order it will be cut, `lens` its arc lengths). */
  tabRangesOn: (pts: Pt2[], lens: number[]) => TabRange[]
}

/**
 * Append the cut of ONE already-offset path to `segs`: every depth pass, the ramp, the
 * tabs and the retract. A closed path is wound to `ctx.wantCCW` and starts nearest
 * `ctx.params.startNear`; an open one is cut from its first point, alternating direction
 * each pass so the tool plunges in place at each end instead of travelling back — unless
 * `openDirection` is 'oneWay'.
 *
 * generateProfile's own loop body, lifted out so a caller that made its cut paths some
 * other way (cam/sharedLineProfile.ts) cuts them exactly as a profile would.
 */
export function emitProfilePath(segs: MotionSegment[], rawPts: Pt2[], isOpen: boolean, ctx: PathEmitContext): void {
  const { tool, params, passes, safeZ, startZ, fineFit, fitPass, wantCCW } = ctx
  // Ramped tabs reach past their hold: far enough down to the deepest pass, at most.
  const ramp = tabRampOf(params)
  const reach = (tr: TabRange) => (ramp ? tabRampReachMM(tr.tabZ - passes[passes.length - 1], ramp) : 0)
  if (isOpen) {
    // Open path (centerline only): cut start → end, no winding or closing needed.
    const [sx, sy] = rawPts[0]
    const [ex, ey] = rawPts[rawPts.length - 1]
    const { lens: pathLens, total: pathTotal } = arcLengths(rawPts)

    const tabRanges = ctx.tabRangesOn(rawPts, pathLens)

    const oneWay = params.openDirection === 'oneWay'
    // ONE WAY: up from the far end and back to the start, then down the kerf at rapid to just
    // over what pass `pi - 1` cut there. Not where a tab stands over the start: the pass went
    // no deeper than its top, so that is fed from the surface. A holding strip is only cut round
    // afterwards (withBridges), so with any on the sheet the rapid stops over their top.
    const stripZ = params.bridges?.lines.length ? holdTopZ(startZ, params.depthMM, params.bridges.heightMM, params.stockBottomZMM) : -Infinity
    const backToStart = (pi: number) => {
      segs.push({ x: ex, y: ey, z: safeZ, rapid: true }, { x: sx, y: sy, z: safeZ, rapid: true })
      const approach = plungeApproach(sx, sy, safeZ)
      pushAll(segs, approach)
      const cutZ = passes[pi - 1], backZ = Math.max(cutZ, stripZ) + RECUT_CLEARANCE_MM
      const standing = tabRanges.some((tr) => cutZ < tr.tabZ && tr.start <= 1e-9 && tr.end > 1e-9)
      if (!standing && backZ < (approach[0]?.z ?? safeZ) - 1e-9) segs.push({ x: sx, y: sy, z: backZ, rapid: true })
    }

    if (params.rampIn) {
      // Ramp forward from the pass start on every pass (no backtrack to ramp entry).
      // Intermediate passes: ramp then cut rampEnd → far end; the next opposite-direction
      // pass returns to the start and naturally clears the ramp zone.
      // Last pass only: ramp, cleanup (rampEnd → start), then full cut start → far end.
      // One way: every pass as the last, so the next comes down on a start cut to depth.
      const rampDist = Math.min(2 * feedDiameterMM(tool), pathTotal * 0.45)
      const reversedPts = [...rawPts].reverse()
      const { lens: reversedLens } = arcLengths(reversedPts)
      const rampEndFwd = interpPt(rawPts, pathLens, rampDist)
      const rampEndBwd = interpPt(reversedPts, reversedLens, rampDist)
      const mainTotal = pathTotal - rampDist

      // Intermediate main sub-polylines: rampEnd → far end (arc-lengths offset by rampDist)
      const mainFwdPts: Pt2[] = [rampEndFwd]
      const mainFwdLens: number[] = [0]
      for (let i = 1; i < rawPts.length; i++) {
        if (pathLens[i] > rampDist + 1e-6) { mainFwdPts.push(rawPts[i]); mainFwdLens.push(pathLens[i] - rampDist) }
      }
      const mainBwdPts: Pt2[] = [rampEndBwd]
      const mainBwdLens: number[] = [0]
      for (let i = 1; i < reversedPts.length; i++) {
        if (reversedLens[i] > rampDist + 1e-6) { mainBwdPts.push(reversedPts[i]); mainBwdLens.push(reversedLens[i] - rampDist) }
      }

      segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
      segs.push({ x: sx, y: sy, z: startZ, rapid: true })

      for (let pi = 0; pi < passes.length; pi++) {
        const zDepth = passes[pi]
        const rampStartZ = pi === 0 ? startZ : passes[pi - 1]
        const forward = oneWay || pi % 2 === 0
        const pts = forward ? rawPts : reversedPts
        const lens = forward ? pathLens : reversedLens
        const rampEnd = forward ? rampEndFwd : rampEndBwd
        const clearsRamp = oneWay || pi === passes.length - 1
        const activeRanges = tabRanges.filter(tr => zDepth < tr.tabZ)
        // The tab ranges in THIS pass's direction of travel.
        const dirRanges = forward
          ? activeRanges
          : activeRanges.map(tr => ({ start: pathTotal - tr.end, end: pathTotal - tr.start, tabZ: tr.tabZ }))

        if (oneWay && pi > 0) {
          backToStart(pi)
          const hold = dirRanges.reduce((z, tr) => (tr.start <= 1e-9 && tr.end > 1e-9 ? Math.max(z, tr.tabZ) : z), rampStartZ)
          segs.push({ x: sx, y: sy, z: hold, rapid: false })
        }
        // Ramp forward from pts[0] to rampEnd, descending from rampStartZ to zDepth, over any tab
        pushAll(segs, rampDescent(pts, lens, rampDist, rampStartZ, zDepth, dirRanges))
        // Now at rampEnd (at zDepth, or at a tab's top if one covers it)

        if (clearsRamp) {
          // Cleanup: rampEnd → pts[0] at full depth to clear the ramp zone
          const cleanPts: Pt2[] = [rampEnd]
          const cleanLens: number[] = [0]
          for (let ci = pts.length - 1; ci >= 0; ci--) {
            if (lens[ci] < rampDist - 1e-6) {
              const prev = cleanPts[cleanPts.length - 1]
              cleanLens.push(cleanLens[cleanLens.length - 1] + Math.hypot(pts[ci][0] - prev[0], pts[ci][1] - prev[1]))
              cleanPts.push(pts[ci])
            }
          }
          const lastClean = cleanPts[cleanPts.length - 1]
          if (Math.hypot(lastClean[0] - pts[0][0], lastClean[1] - pts[0][1]) > 1e-6) {
            cleanLens.push(cleanLens[cleanLens.length - 1] + Math.hypot(lastClean[0] - pts[0][0], lastClean[1] - pts[0][1]))
            cleanPts.push(pts[0])
          }
          // The cleanup runs back over the ramp zone, so a tab there is held on it too
          // (clean arc length c is path position rampDist − c).
          const cleanRanges = dirRanges
            .map(tr => ({ start: rampDist - tr.end, end: rampDist - tr.start, tabZ: tr.tabZ }))
            .filter(tr => tr.end > 0 && tr.start < rampDist)
          pushAll(segs, polylinePassWithTabs(cleanPts, zDepth, cleanRanges, cleanLens))
          // Full cut from pts[0] to far end
          if (activeRanges.length === 0) {
            pushAll(segs, fitPassCoarse(pts, zDepth))
          } else {
            const effectiveRanges = forward
              ? activeRanges
              : activeRanges.map(tr => ({ start: pathTotal - tr.end, end: pathTotal - tr.start, tabZ: tr.tabZ }))
            pushAll(segs, polylinePassWithTabs(pts, zDepth, effectiveRanges, lens, ramp))
          }
        } else {
          // Intermediate: cut rampEnd → far end; ramp zone cleared by next opposite pass
          const mainPts = forward ? mainFwdPts : mainBwdPts
          const mainLens = forward ? mainFwdLens : mainBwdLens
          if (activeRanges.length === 0) {
            pushAll(segs, fitPassCoarse(mainPts, zDepth))
          } else {
            const mainTabRanges = forward
              ? activeRanges.map(tr => ({ start: tr.start - rampDist, end: tr.end - rampDist, tabZ: tr.tabZ })).filter(tr => tr.end + reach(tr) > 0 && tr.start - reach(tr) < mainTotal)
              : activeRanges.map(tr => ({ start: pathTotal - tr.end - rampDist, end: pathTotal - tr.start - rampDist, tabZ: tr.tabZ })).filter(tr => tr.end + reach(tr) > 0 && tr.start - reach(tr) < mainTotal)
            pushAll(segs, polylinePassWithTabs(mainPts, zDepth, mainTabRanges, mainLens, ramp))
          }
        }
      }

      const [retractX, retractY] = oneWay || passes.length % 2 === 1 ? [ex, ey] : [sx, sy]
      segs.push({ x: retractX, y: retractY, z: safeZ, rapid: true })
    } else {
      // Bidirectional passes: alternate direction each depth level so the tool
      // feed-plunges in place at each pass end instead of retracting to safe height.
      // One way: every pass from the start.
      const reversedPts = [...rawPts].reverse()
      const { lens: reversedLens } = arcLengths(reversedPts)
      segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
      pushAll(segs, plungeApproach(sx, sy, safeZ))
      for (let pi = 0; pi < passes.length; pi++) {
        const zDepth = passes[pi]
        const forward = oneWay || pi % 2 === 0
        const pts = forward ? rawPts : reversedPts
        const lens = forward ? pathLens : reversedLens
        const activeRanges = tabRanges.filter(tr => zDepth < tr.tabZ)
        if (oneWay && pi > 0) backToStart(pi)
        // Feed-plunge at current position (already here from end of previous pass; first pass
        // descends from the approach) — only as far as a tab's top when the pass starts on its hold,
        // which a tab at the end of a stroke puts every reversed pass's start on.
        const startHold = activeRanges.reduce((z, tr) => {
          const [a, b] = forward ? [tr.start, tr.end] : [pathTotal - tr.end, pathTotal - tr.start]
          return a <= 1e-9 && b > 1e-9 ? Math.max(z, tr.tabZ) : z
        }, zDepth)
        segs.push({ x: pts[0][0], y: pts[0][1], z: startHold, rapid: false })
        if (activeRanges.length === 0) {
          pushAll(segs, fitPassCoarse(pts, zDepth))
        } else {
          // For backward passes, mirror tab arc-length positions relative to path total
          const effectiveRanges = forward
            ? activeRanges
            : activeRanges.map(tr => ({ start: pathTotal - tr.end, end: pathTotal - tr.start, tabZ: tr.tabZ }))
          pushAll(segs, polylinePassWithTabs(pts, zDepth, effectiveRanges, lens, ramp))
        }
      }
      // Retract from wherever the final pass ended
      const [retractX, retractY] = oneWay || passes.length % 2 === 1 ? [ex, ey] : [sx, sy]
      segs.push({ x: retractX, y: retractY, z: safeZ, rapid: true })
    }
    return
  }

  const oriented = ensureWinding(rawPts, wantCCW)
  // Only take the true-arc circle fast-path when there are no tabs. The fast-path
  // emits the loop as one or two uninterrupted arcs, which can't carry the per-tab
  // Z-lifts. With tabs present we fall through to the generic closed-polygon path
  // (polylinePassWithTabs), which raises the tool over each tab; gcode.ts then
  // re-fits the tab-free spans back into G2/G3 arcs, so a tabbed circle still
  // exports as arcs between the tabs.
  const circle = ctx.hasTabs ? null : fitCircle(oriented)

  if (circle) {
    // Circle pass — emitted as true arcs (only when no tabs apply).
    const { cx, cy, r } = circle
    let sx: number, sy: number
    if (params.startNear) {
      const dx = params.startNear.x - cx, dy = params.startNear.y - cy
      const d = Math.hypot(dx, dy)
      sx = d < 1e-10 ? cx + r : cx + r * dx / d
      sy = d < 1e-10 ? cy     : cy + r * dy / d
    } else {
      sx = cx + r; sy = cy
    }
    const cw = !wantCCW

    if (params.rampIn) {
      // Helical entry: descend along the arc over a ramp wedge, complete the rest
      // of the circle at depth, then (final pass only) clear the wedge with a flat
      // finishing arc. Mirrors the closed-polygon ramp structure below.
      const circ = 2 * Math.PI * r
      const rampDist = Math.min(2 * feedDiameterMM(tool), circ * 0.45)
      const rampAngle = rampDist / r          // radians swept by the ramp
      const dir = cw ? -1 : 1
      const startAngle = Math.atan2(sy - cy, sx - cx)
      const rampEndAngle = startAngle + dir * rampAngle
      const rex = cx + r * Math.cos(rampEndAngle)
      const rey = cy + r * Math.sin(rampEndAngle)

      segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
      for (let pi = 0; pi < passes.length; pi++) {
        const zDepth = passes[pi]
        const rampStartZ = pi === 0 ? startZ : passes[pi - 1]
        // pi 0: rapid down to the surface; pi>0: already at depth (no lift), the
        // previous pass's circle ended back at sx at this depth.
        segs.push({ x: sx, y: sy, z: rampStartZ, rapid: true })
        // Helical ramp arc sx → rampEnd, descending rampStartZ → zDepth.
        segs.push({ x: rex, y: rey, z: zDepth, rapid: false, arc: { cx, cy, cw } })
        // Remainder of the circle at depth: rampEnd → sx the long way round.
        segs.push({ x: sx, y: sy, z: zDepth, rapid: false, arc: { cx, cy, cw } })
        // Final pass: clear the ramp wedge with a flat arc sx → rampEnd.
        if (pi === passes.length - 1) {
          segs.push({ x: rex, y: rey, z: zDepth, rapid: false, arc: { cx, cy, cw } })
        }
      }
      segs.push({ x: rex, y: rey, z: safeZ, rapid: true })
    } else {
      segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
      pushAll(segs, plungeApproach(sx, sy, safeZ))
      for (const zDepth of passes) {
        segs.push({ x: sx, y: sy, z: zDepth, rapid: false })
        segs.push({ x: sx, y: sy, z: zDepth, rapid: false, arc: { cx, cy, cw } })
      }
      segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
    }
  } else {
    let rotated = params.startNear
      ? rotatePolylineNear(oriented, params.startNear.x, params.startNear.y)
      : oriented

    // Append start point so the closing edge is a real segment (needed for tab arc-length math).
    let closed: Pt2[] = [...rotated, rotated[0]]
    let { lens } = arcLengths(closed)

    // Tab ranges over the full closed path (used by both ramp and non-ramp branches)
    let tabRanges = ctx.tabRangesOn(closed, lens)
    // THE PLUNGE MUST LAND OUTSIDE EVERY LIFT. The loop is plunged at its start and the lift
    // is only reached by cutting along it, so a tab or bridge over the start point was cut
    // into at full depth: a circle's start falls exactly where a bridge crosses it. Start
    // instead where the lifts covering the start end.
    const clearFrom = liftEndCovering(tabRanges.map((tr) => ({ start: tr.start - reach(tr), end: tr.end + reach(tr) })), lens[lens.length - 1])
    if (clearFrom > 0) {
      rotated = loopFromArc(closed, lens, clearFrom)
      closed = [...rotated, rotated[0]]
      ;({ lens } = arcLengths(closed))
      tabRanges = ctx.tabRangesOn(closed, lens)
    }
    const [sx, sy] = rotated[0]

    if (params.rampIn) {
      const rampLen = 2 * feedDiameterMM(tool)
      const { lens: rampLens, total } = arcLengths(closed)
      const rampDist = Math.min(rampLen, total * 0.45)
      const [rampEndX, rampEndY] = interpPt(closed, rampLens, rampDist)

      // Main cut sub-polyline: rampEnd → sx,sy (arc lengths offset by rampDist)
      const mainPts: Pt2[] = [[rampEndX, rampEndY]]
      const mainLens: number[] = [0]
      for (let i = 1; i < closed.length; i++) {
        if (rampLens[i] > rampDist + 1e-6) {
          mainPts.push(closed[i])
          mainLens.push(rampLens[i] - rampDist)
        }
      }
      const mainTotal = total - rampDist

      // Cleanup sub-polyline: sx,sy → rampEnd (covers the ramp entry zone)
      const cleanPts: Pt2[] = [[sx, sy]]
      const cleanLens: number[] = [0]
      for (let i = 1; i < closed.length; i++) {
        if (rampLens[i] <= rampDist - 1e-6) {
          cleanPts.push(closed[i])
          cleanLens.push(rampLens[i])
        } else {
          break
        }
      }
      cleanPts.push([rampEndX, rampEndY])
      cleanLens.push(rampDist)

      segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
      for (let pi = 0; pi < passes.length; pi++) {
        const zDepth = passes[pi]
        const rampStartZ = pi === 0 ? startZ : passes[pi - 1]

        // pi === 0: lower from safe height to surface; pi > 0: rapid at current depth to ramp start (no lift)
        segs.push({ x: sx, y: sy, z: rampStartZ, rapid: true })

        const activeRanges = tabRanges.filter(tr => zDepth < tr.tabZ)

        // Ramp in: descend from rampStartZ to zDepth while moving along path, over any tab
        pushAll(segs, rampDescent(closed, rampLens, rampDist, rampStartZ, zDepth, activeRanges))

        // Main cut with tab avoidance (tab arc-lengths are offset by rampDist)
        const mainTabRanges = activeRanges
          .map(tr => ({ start: tr.start - rampDist, end: tr.end - rampDist, tabZ: tr.tabZ }))
          .filter(tr => tr.end + reach(tr) > 0 && tr.start - reach(tr) < mainTotal)
        pushAll(segs, fineFit && mainTabRanges.length === 0
          ? fitPass(mainPts, zDepth)
          : polylinePassWithTabs(mainPts, zDepth, mainTabRanges, mainLens, ramp))

        // Cleanup pass: only on the final depth pass to clear the ramp entry zone.
        // Intermediate passes skip it — the next ramp descends through the same groove anyway.
        if (pi === passes.length - 1) {
          const cleanTabRanges = activeRanges.filter(tr => tr.end + reach(tr) > 0 && tr.start - reach(tr) < rampDist)
          pushAll(segs, fineFit && cleanTabRanges.length === 0
            ? fitPass(cleanPts, zDepth)
            : polylinePassWithTabs(cleanPts, zDepth, cleanTabRanges, cleanLens, ramp))
        }
      }
      segs.push({ x: rampEndX, y: rampEndY, z: safeZ, rapid: true })
    } else {
      segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
      pushAll(segs, plungeApproach(sx, sy, safeZ))
      for (const zDepth of passes) {
        segs.push({ x: sx, y: sy, z: zDepth, rapid: false })
        const activeRanges = tabRanges.filter((tr) => zDepth < tr.tabZ)
        if (activeRanges.length === 0) {
          pushAll(segs, fitPass(closed, zDepth))
        } else {
          const passSegs = polylinePassWithTabs(closed, zDepth, activeRanges, lens, ramp)
          pushAll(segs, passSegs)
        }
        segs.push({ x: sx, y: sy, z: zDepth, rapid: false })
      }
      segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
    }
  }
}
