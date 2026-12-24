import { pointInPolygon, interiorPoint, pushAll, stripClosingDuplicate, convexHull, zPasses, isVCutter, tipBallRadiusMM, vProfileHeightMM, vRadiusAtHeightMM, maxCutRadiusMM } from './geom'
import { GeometryTooSmallError } from './errors'
import { addNote } from './notes'
import { flattenPath, signedArea, splitSelfIntersecting, requireClosedSubpaths, sharesVertex, douglasPeucker, type Pt2 } from './pathFlattener'
import { edtSq } from './lib/edt'
import { generatePocket } from './pocket'
import type { PocketParams } from './pocket/shared'
import { estimateMinutes } from './sharedLineProfile'
import { generateVCarve } from './vcarve'
import { inDepthPasses, type DepthPasses } from './depthPasses'
import { joinVCarveRuns, linkTest, outlineDistance } from './vcarveRuns'
import { separateWall, walkWall } from './vcarveWall'
import { inflatePathsD, differenceD, intersectD, FillRule, JoinType, EndType } from 'clipper2-ts'
import { applyCornerTreatment } from '../tools/cornerTreatment'
import { polylineToD } from '../shapes/polyOps'
import type { MotionSegment } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'

/** How a flat-bottomed V-carve's end mill clears the floor. 'auto' generates both and keeps
 *  the one that runs quicker — see `pocketFloor`. */
export type FloorStrategy = 'auto' | 'raster' | 'contour'

export interface InlayParams {
  angleDeg: number           // V-bit full included angle
  pocketDepthMM: number      // depth of the flat-bottom pocket / inlay
  stepDownMM: number         // step-down for end mill roughing
  stepoverPercent: number    // stepover % for end mill roughing
  glueLineMM: number         // extra depth added to female pocket for glue space
  clearanceMM: number        // reduction of male bevel offsets for fit clearance
  islandDs: string[]         // hole paths inside the shape
  // Male only, one entry per islandDs entry: the paths nested DIRECTLY inside that island.
  // Those are the next nesting level's plugs — the male must leave them standing in the
  // hole it cuts, exactly as the Pocket form's "invert" grouping leaves its own islands
  // standing. Omitted/short = no nested plugs. The female ignores it: a nested group cuts
  // its own socket into the island it stands on, so nothing is needed there.
  islandPlugDs?: string[][]
  // Male only: the selected path this plug stands INSIDE — the outline of the background
  // the male board has to clear. An inverted grouping machines the levels the default
  // reading treats as holes, so the plug is a shape nested inside another selected path
  // and the wood between the two is background: leave it at full height and the male board
  // lands on the female's uncut face with the plug still a plug-depth clear of its socket.
  // Absent → the plug's surroundings are scrap the release profile alone frees (the
  // default, un-nested reading, where the boundary IS the outline of the male piece).
  fieldD?: string
  // Male only, with fieldD: the OTHER plugs standing in that same field. One operation
  // clears the field for all of them, so every one of them has to be kept out of it.
  fieldPlugDs?: string[]
  // Male only: the CUT-OUT outline the piece is freed along (plugCutoutD), already in the
  // machine frame — mirrored when the male is — so it is used as given, never mirrored
  // again. The male clears everything between its plugs and this line to the mating plane,
  // and leaves the line itself to a Profile the user puts on it, right through the sheet.
  // Absent → the plug's own shallow release ring, as before.
  bandD?: string
  rampIn?: boolean           // ramp/helical entry on roughing pockets instead of plunging
  // Female only: the spacing of the V-bit's loops on the floor the end mill cannot reach
  // (vFloorFinish). Absent → DEFAULT_V_FLOOR_STEP_MM.
  vFloorStepMM?: number
  // Female only: leave the floor the end mill cannot reach UNCLEARED — vFloorFinish laps
  // the floor's outline (the walls) and stops. A flat-bottomed V-carve's option: where a
  // floor is narrower than the end mill, those loops are most of the V-bit's time.
  vFloorSkipRest?: boolean
  // Flat-bottomed V-carve only: there is no end mill, so the V-bit's loops clear the WHOLE
  // floor rather than what a cutter of the roughing tool's radius would miss.
  vFloorAll?: boolean
  // Female, exact floor only (the flat-bottomed V-carve): how the end mill clears the floor.
  // Absent → 'raster', which every inlay keeps — see `strategy` in insideClear.
  floorStrategy?: FloorStrategy
  mirrorX?: boolean          // male only: mirror shape around vertical axis
  // Male only: the X of that axis. Turning the board over is one rigid motion for the
  // WHOLE part, so every operation cut from the same board must flip about the same line.
  // Omitted → this boundary's own centre, which is only right when it is the only group.
  mirrorAxisX?: number
  safeHeightMM?: number
}

// Offset a path by deltaMM. Self-intersecting input is split into simple loops
// first so Clipper2 receives well-formed polygons.
//
// `precision` is DECIMAL PLACES, not a distance — inflatePathsD's signature is
// (paths, delta, joinType, endType, miterLimit, precision, arcTolerance) and this argument
// lands in the precision slot. It was named `arcTolerance` here, which reads as millimetres
// and is off by orders of magnitude in both directions: 6 looks like a huge chord error and
// is actually µm precision, while a plausible-looking 0.01 quantizes to whole millimetres.
// `arcToleranceMM` is the real chord-error control for Round joins (0 = Clipper's default,
// delta/500); it is ignored for Miter.
function offsetPath(
  d: string, deltaMM: number, joinType: JoinType, precision: number, arcToleranceMM = 0,
): string | null {
  const subpaths = splitSelfIntersecting(flattenPath(d, 0.05))
  if (!subpaths.length) return null
  const inputPaths = subpaths.map(sp => toClip(ccwOpenRing(sp)))
  const result = inflatePathsD(inputPaths, deltaMM, joinType, EndType.Polygon, 4, precision, arcToleranceMM)
  if (!result.length) return null
  return ringsToD(result)
}

// A flattened subpath as an open CCW ring: the closing duplicate dropped, wound CCW.
function ccwOpenRing(sp: Pt2[]): Pt2[] {
  const pts = stripClosingDuplicate(sp)
  return signedArea(pts) < 0 ? [...pts].reverse() : pts
}

const toClip = (pts: Pt2[]) => pts.map(([x, y]) => ({ x, y }))

function offsetPathD(d: string, deltaMM: number): string | null {
  return offsetPath(d, deltaMM, JoinType.Miter, 6)
}

// CCW-oriented clipper rings for a d-string.
function toClipRings(s: string) {
  return splitSelfIntersecting(flattenPath(s, 0.05))
    .map(stripClosingDuplicate)
    .filter(pts => pts.length >= 3)
    .map(pts => toClip(ccwOpenRing(pts)))
}

// Clipper loops as a compound d-string, 4 decimals; loops under 3 points are dropped.
function ringsToD(result: { x: number; y: number }[][]): string | null {
  const cmds: string[] = []
  for (const loop of result) {
    if (loop.length < 3) continue
    cmds.push(`M${loop[0].x.toFixed(4)} ${loop[0].y.toFixed(4)}`)
    for (let i = 1; i < loop.length; i++) cmds.push(`L${loop[i].x.toFixed(4)} ${loop[i].y.toFixed(4)}`)
    cmds.push('Z')
  }
  return cmds.length ? cmds.join(' ') : null
}

// `d` minus every path in `clipDs`, as a compound d-string (CCW outers, CW holes — what
// classifySubpaths, and so generateVCarve, expects). null when nothing is left.
//
// Both of these return null rather than throwing when Clipper cannot do the job. They only
// ever REFINE a wall region that has a working un-refined form, so the caller's fallback
// costs a slightly wrong wall — whereas a throw here escapes insideClear and discards a
// socket whose pocket has already been computed, leaving the operation with no toolpath at
// all. Nothing about a boolean on decorative artwork is worth that.
function subtractD(d: string, clipDs: (string | null | undefined)[]): string | null {
  try {
    const subject = toClipRings(d)
    if (!subject.length) return null
    const clips = clipDs.flatMap(c => (c ? toClipRings(c) : []))
    if (!clips.length) return d
    return ringsToD(differenceD(subject, clips, FillRule.NonZero, 6))
  } catch { return null }
}

/** Whether `d` minus `clipDs` is genuinely EMPTY — what subtractD's null cannot say, since it
 *  also means Clipper failed. False when it cannot tell. */
function subtractIsEmpty(d: string, clipDs: (string | null | undefined)[]): boolean {
  try {
    const subject = toClipRings(d)
    const clips = clipDs.flatMap(c => (c ? toClipRings(c) : []))
    if (!subject.length || !clips.length) return false
    return differenceD(subject, clips, FillRule.NonZero, 6).every((r) => Math.abs(signedArea(r.map((p) => [p.x, p.y] as Pt2))) < 1e-4)
  } catch { return false }
}

/** `a` ∩ `b`, same compound-d convention as subtractD. */
function intersectPathD(a: string, b: string): string | null {
  try {
    const sa = toClipRings(a), sb = toClipRings(b)
    if (!sa.length || !sb.length) return null
    return ringsToD(intersectD(sa, sb, FillRule.NonZero, 6))
  } catch { return null }
}

// Full precision, with the arc tolerance the old 0.01 mm grid gave (0.25 units = 0.0025 mm).
// Rounded to 0.01 mm, the arcs came out with 0.01 mm hairpins in them, and the pocket's
// MITRED inset blows a hairpin up into a square spike up to a tool radius long: the floor
// clear round a grown protrusion zigzagged at every one (scratch/logotest).
function offsetPathRound(d: string, deltaMM: number): string | null {
  return offsetPath(d, deltaMM, JoinType.Round, 6, 0.0025)
}

// Offset a path by deltaMM, treating each sub-ring as an independent solid (each ring
// offset in its own Clipper call, so results are never unioned across rings). A
// self-intersecting boundary therefore keeps all its lobes on a positive/outward
// offset, which offsetPath would merge into one. Used for inlay socket offsets, where
// each lobe must stay a separate region (the same way generatePocket treats them).
function offsetEachRing(d: string, deltaMM: number, join: JoinType = JoinType.Miter): string | null {
  const loops: { x: number; y: number }[][] = []
  for (const ring of splitSelfIntersecting(flattenPath(d, 0.05))) {
    const pts = stripClosingDuplicate(ring)
    if (pts.length < 3) continue
    loops.push(...inflatePathsD([toClip(ccwOpenRing(pts))], deltaMM, join, EndType.Polygon, 4, 6))
  }
  return ringsToD(loops)
}

// Even-odd scanline fill of a set of rings into a cell mask. Counters nest once inside their
// letter, so even-odd gives letter-minus-counter with no containment test.
function fillRings(
  rings: Pt2[][], nx: number, ny: number, gx0: number, gy0: number, cell: number,
): Uint8Array {
  const mask = new Uint8Array(nx * ny)
  const xs: number[] = []
  for (let j = 0; j < ny; j++) {
    const py = gy0 + j * cell
    xs.length = 0
    for (const ring of rings) {
      for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
        const [x0, y0] = ring[k], [x1, y1] = ring[i]
        if ((y0 > py) === (y1 > py)) continue
        xs.push(x0 + ((py - y0) / (y1 - y0)) * (x1 - x0))
      }
    }
    if (xs.length < 2) continue
    xs.sort((a, b) => a - b)
    const row = j * nx
    for (let t = 0; t + 1 < xs.length; t += 2) {
      const i0 = Math.max(0, Math.ceil((xs[t] - gx0) / cell))
      const i1 = Math.min(nx - 1, Math.floor((xs[t + 1] - gx0) / cell))
      for (let i = i0; i <= i1; i++) mask[row + i] = 1
    }
  }
  return mask
}

/**
 * V-bit plunges that clear the stock inside a letter's COUNTERS that the roughing cutter
 * cannot reach.
 *
 * The wall trace leaves the plug's cone standing beside every letter edge — stock at
 * −D + u/tan(θ/2), u being the distance out from the outline. Everywhere the end mill can
 * get to, its pocket takes that away flat at −D and nothing is left. Where it cannot — a
 * counter too narrow to enter, or a corner tighter than its radius — the stock stays, the
 * female has untouched face against it, and every bit of it is interference.
 *
 * ── Only within a letter's bounding box ──────────────────────────────────────────────────
 * Every patch worth a plunge belongs to a letterform: the counters (A's triangle here is
 * narrower than a 1/8" cutter and never gets pocketed at all — enclosed by the letter, so
 * there is no second chance), and the tight outside corners where a stroke meets a bowl —
 * B's and G's junctions, E's and F's notches. All of them sit inside the letter's own
 * bounding box, so that is the test.
 *
 * The open background beyond those boxes is deliberately left alone. The V-bit runs BEFORE
 * the end mill (one tool change), so out there it would be plunging into full-depth solid
 * stock the pocket is about to remove anyway. Unrestricted, the patch test also flagged the
 * blank's own edge band and its four corners, which are far from any letter — and since the
 * allowed depth grows with distance from the letters, that came out as 146 plunges in open
 * stock, some at the bit's 5.5 mm limit in a 6 mm board. Inside a bounding box the same
 * bound is self-limiting: a patch the cutter cannot reach is by definition within a radius
 * of a letter, so nothing there can ask for more than D + R/tan(θ/2).
 *
 * ── The depth law ────────────────────────────────────────────────────────────────────────
 * A tip at q, depth z, cuts the point p down to −z + |p−q|/tan(θ/2). Two consequences:
 *
 *   SAFE:   the plug's wall must survive, and its nearest point is the outline itself, so
 *           z ≤ D + dist(q, outline)/tan(θ/2). At equality the cone lands exactly on the
 *           wall the trace already cut — it can touch it but never eat into it.
 *   USEFUL: at that same z, every p within dist(q, outline) of q is taken to −D or below.
 *
 * The bound and the reach are the same number, so one plunge at the deepest point of a
 * patch is the most any single plunge can do, and the depth is read straight off the
 * distance to the LETTER OUTLINE — never off the patch geometry. That is what makes this
 * gouge-proof: get the patch detection wrong and the worst case is a wasted plunge in
 * already-cut air. Deriving depth from a region boolean instead put 1038 mm² of B and D
 * through the letters when the boolean returned the wrong side.
 *
 * Cutting deeper than D inside a counter costs nothing — the assembly is planed back to
 * the female's face, so everything below the mating plane comes off anyway.
 *
 * Patches are found on a grid: a cell is reachable if some disc of the cutter's radius
 * covers it without touching a letter, i.e. the reachable set is the cutter-centre set
 * dilated by its own radius. Distances lose up to a cell to rasterization, so a cell's
 * diagonal is subtracted from every radius before it is used — the error can then only
 * make a plunge shallower and narrower, never deeper.
 */
function letterReliefPlunges(
  letterOuterDs: string[], letterCounterDs: string[],
  roughRadiusMM: number, plugDepthMM: number, wg: WallGeom, maxDepthMM: number,
): { x: number; y: number; z: number }[] {
  const tanHalf = wg.tanHalf
  const CELL = 0.1
  const outerRings = letterOuterDs.flatMap(s => flattenPath(s, 0.05)).filter(r => r.length >= 3)
  const counterRings = letterCounterDs.flatMap(s => flattenPath(s, 0.05)).filter(r => r.length >= 3)
  if (!outerRings.length) return []
  // One box per letter — the union of the boxes, NOT the box of the union, so the open
  // ground between letters is not swept in with them.
  const boxes = outerRings.map(r => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity
    for (const [x, y] of r) {
      if (x < a) a = x
      if (y < b) b = y
      if (x > c) c = x
      if (y > d) d = y
    }
    return { x0: a, y0: b, x1: c, y1: d }
  })

  // Grid spans the letters themselves, not the blank — nothing outside them is considered.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const r of outerRings) for (const [x, y] of r) {
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (x > x1) x1 = x
    if (y > y1) y1 = y
  }
  const pad = roughRadiusMM + 1
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad
  const nx = Math.ceil((x1 - x0) / CELL) + 1
  const ny = Math.ceil((y1 - y0) / CELL) + 1
  if (nx < 3 || ny < 3 || nx * ny > 8e6) return []

  const bbox = { x0, y0 }
  // Letter SOLID (outers minus counters) — what the plug is made of, and what every depth
  // is measured against. Even-odd handles the single level of nesting.
  const letters = fillRings([...outerRings, ...counterRings], nx, ny, bbox.x0, bbox.y0, CELL)
  // Candidate zone: inside some letter's bounding box. Counters are inside their letter's
  // box by construction, so this covers them as well as the tight outside corners.
  const inBox = new Uint8Array(nx * ny)
  for (const b of boxes) {
    const i0 = Math.max(0, Math.floor((b.x0 - bbox.x0) / CELL))
    const i1 = Math.min(nx - 1, Math.ceil((b.x1 - bbox.x0) / CELL))
    const j0 = Math.max(0, Math.floor((b.y0 - bbox.y0) / CELL))
    const j1 = Math.min(ny - 1, Math.ceil((b.y1 - bbox.y0) / CELL))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) inBox[j * nx + i] = 1
  }
  // Distance from every cell to the nearest letter cell. Inside a letter it is 0, which is
  // what keeps a plunge that lands on one at plug depth exactly.
  const distToLetter = edtSq(nx, ny, k => letters[k] !== 0)
  const rCells = roughRadiusMM / CELL

  // Where the cutter's CENTRE may sit: a radius clear of every letter. Not restricted to
  // the boxes — a cutter parked outside a box still sweeps into it, and missing that would
  // invent patches along every box edge.
  const centres = new Uint8Array(nx * ny)
  for (let k = 0; k < centres.length; k++) {
    if (!letters[k] && distToLetter[k] >= rCells * rCells) centres[k] = 1
  }
  const distToCentre = edtSq(nx, ny, k => centres[k] !== 0)

  // Leftover: background the cutter never swept, and proud enough to be worth a plunge.
  const SAFETY_MM = CELL * Math.SQRT2
  const MIN_RELIEF_MM = 0.05
  // The reach a MIN_RELIEF_MM-deep plunge actually clears — the tool's width at that
  // depth, which for a taper is its tip ball rather than a cone's depth × tanHalf.
  const minDistCells = (wg.halfWidthAt(MIN_RELIEF_MM) + SAFETY_MM) / CELL
  const open: number[] = []
  for (let k = 0; k < letters.length; k++) {
    if (letters[k] || !inBox[k]) continue
    if (distToCentre[k] <= rCells * rCells) continue
    if (distToLetter[k] <= minDistCells * minDistCells) continue
    open.push(k)
  }
  if (!open.length) return []
  // Deepest patch point first: it both reaches furthest and is the one standing proudest.
  open.sort((a, b) => distToLetter[b] - distToLetter[a])

  const done = new Uint8Array(nx * ny)
  const out: { x: number; y: number; z: number }[] = []
  for (const k of open) {
    if (done[k]) continue
    const i = k % nx, j = (k - i) / nx
    const reachMM = Math.max(0, Math.sqrt(distToLetter[k]) * CELL - SAFETY_MM)
    if (reachMM <= 0) continue
    // How far BELOW the mating plane the tip must go for the tool to be `reachMM` wide
    // there — f(reach), the inverse of halfWidthAt. A taper's tip ball makes this less
    // than the cone's reach/tan, so the plunge stops short of the plug wall rather than
    // shaving it.
    const z = -Math.min(plugDepthMM + vProfileHeightMM(reachMM, tanHalf, wg.tipR), maxDepthMM)
    out.push({ x: bbox.x0 + i * CELL, y: bbox.y0 + j * CELL, z })
    // This plunge takes everything within reachMM down to the mating plane or below.
    const rc = Math.ceil(reachMM / CELL), rc2 = (reachMM / CELL) * (reachMM / CELL)
    for (let dj = -rc; dj <= rc; dj++) {
      const jj = j + dj
      if (jj < 0 || jj >= ny) continue
      for (let di = -rc; di <= rc; di++) {
        const ii = i + di
        if (ii < 0 || ii >= nx) continue
        if (di * di + dj * dj <= rc2) done[jj * nx + ii] = 1
      }
    }
    if (out.length >= 2000) break
  }
  return out
}

// A sub-cut too small for its tool is skipped rather than failing the whole half — a
// counter narrower than the end mill, a wall band with nothing in it — but it is NOT
// silent any more: an inlay socket whose floor clear was skipped cannot seat its plug,
// and neither half looks wrong on the canvas. Anything else (a setting, a bug) rethrows.
function skipTooSmall(e: unknown, what: string): void {
  if (!(e instanceof GeometryTooSmallError)) throw e
  addNote({ kind: 'subcut-skipped', short: `Inlay: ${what} too small to cut` })
}

// Round all convex (outer) corners of path d to radius r using the corner tool.
function roundCornersForEndmill(d: string, r: number): string {
  if (r <= 0.001) return d
  return applyCornerTreatment(d, { type: 'outerRound', radiusMM: r })
}

// Extra radius added when rounding corners for the end-mill wall method, so the finish
// bit can reach fully into convex corners (it leaves a small flat at a perfect point
// otherwise). Arbitrary — just enough to cover typical end-mill imperfection without
// visibly rounding the final cut.
const CORNER_ROUND_EXTRA_MM = 1

// ─── Helpers ─────────────────────────────────────────────────────────────────


function ptsToD(pts: Pt2[]): string {
  return pts.length < 2 ? '' : polylineToD(pts, true)
}

// Split a multi-subpath d string into per-letter regions.
// Each outer subpath is returned as { outerD, islandDs[] } where islandDs are subpaths
// lying inside that outer ring (intrinsic holes like the counter of 'o' or 'a').
// Single-subpath paths return [].
// Exported for tests: a non-empty result switches generateInlayMale onto the raised-prism
// text algorithm entirely, so getting the grouping wrong changes far more than one counter.
export function splitRegions(d: string): { outerD: string; islandDs: string[] }[] {
  // A self-intersecting single path has exactly one M command. splitSelfIntersecting
  // will split it into multiple loops, but those are sub-rings of one shape — not
  // separate letters. Only treat as multi-region when the path has multiple explicit
  // subpaths (multiple M commands), i.e. text or intentionally compound shapes.
  if ((d.match(/M/g) ?? []).length <= 1) return []
  const subs = splitSelfIntersecting(flattenPath(d, 0.05))
  if (subs.length <= 1) return []

  const sorted = [...subs].sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))
  // One stand-in point per ring, computed once. NOT the centroid — a vertex mean only
  // lands inside a convex ring, and letterforms are the opposite of convex: a 'V', 'W',
  // 'Y' or 'X' has its mean out in the open air between the arms, so the ring read as
  // outside everything and a counter could be missed or a letter claimed by a neighbour.
  // See interiorPoint in cam/geom.ts. Vertex mean only for degenerate rings with no
  // interior for a scan line to find.
  const reps: Pt2[] = sorted.map(sp => interiorPoint([sp]) ??
    [sp.reduce((s, p) => s + p[0], 0) / sp.length, sp.reduce((s, p) => s + p[1], 0) / sp.length])
  const usedAsHole = new Set<number>()
  const regions: { outerD: string; outerPts: Pt2[]; islandDs: string[] }[] = []

  for (let i = 0; i < sorted.length; i++) {
    if (usedAsHole.has(i)) continue
    const outer = sorted[i]
    if (regions.some(r => pointInPolygon(reps[i][0], reps[i][1], r.outerPts))) {
      usedAsHole.add(i); continue
    }

    const holes: string[] = []
    for (let j = i + 1; j < sorted.length; j++) {
      if (usedAsHole.has(j)) continue
      const cand = sorted[j]
      // Touching loops (shared vertex) are siblings, not holes.
      if (!sharesVertex(cand, outer) && pointInPolygon(reps[j][0], reps[j][1], outer)) {
        holes.push(ptsToD(cand))
        usedAsHole.add(j)
      }
    }
    regions.push({ outerD: ptsToD(outer), outerPts: outer, islandDs: holes })
  }
  return regions.map(({ outerD, islandDs }) => ({ outerD, islandDs }))
}

// Grow a text socket outward by clearanceMM — the female's share of the fit gap.
//
// Clearance lives on the socket and only on the socket, exactly as it does for the
// ordinary (non-text) inlay in computeInlayFemaleOffsets: the plug stays nominal, holes
// grow, and the gap is never doubled across the joint. glueLineMM deliberately does NOT
// appear here — a V-carved socket already runs deeper than the plug can reach, because
// its depth is set by the stroke width it has to open out to, so there is nowhere for a
// glue allowance to be added that the plug would ever touch.
//
// This is a REGION dilation, not a per-ring offset. A counter is a hole in the letter,
// so growing the socket means the outer ring moves out by c while the counter moves IN
// by c. Offsetting every ring outward (offsetEachRing, which forces each ring CCW) would
// grow the counters too and eat away the very protrusion the male's counter has to land
// on. Returns null for c <= 0 — the caller then machines the nominal letters.
function growTextSocket(
  regions: { outerD: string; islandDs: string[] }[], clearanceMM: number,
): string | null {
  if (!(clearanceMM > 0)) return null
  const parts: string[] = []
  for (const r of regions) {
    parts.push(offsetPathD(r.outerD, clearanceMM) ?? r.outerD)
    // A counter narrower than 2c has nothing left after shrinking and the offset comes
    // back empty. Machining it nominal leaves the protrusion a touch tight rather than
    // dropping the counter altogether, which would carve straight through it.
    for (const iD of r.islandDs) parts.push(offsetPathD(iD, -clearanceMM) ?? iD)
  }
  return parts.length ? parts.join(' ') : null
}

// Centre X of a path's bounding box — the axis the male board is turned over about.
function centerX(d: string): number | null {
  const subs = flattenPath(d, 0.05).filter(s => s.length >= 3)
  if (!subs.length) return null
  let minX = Infinity, maxX = -Infinity
  for (const sub of subs) for (const [x] of sub) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
  }
  return (minX + maxX) / 2
}

// How many regions a path must split into before the V-bit inlay treats it as TEXT (a plain
// V-carve socket + raised-prism plug) rather than as ordinary boundaries with holes.
//
// It used to be "more than none", i.e. any path with two subpaths. But an SVG import is
// normally exactly that: one compound path whose first ring is the outline and whose others
// are its holes — a bat outline with four wing cut-outs is ONE region, not five letters.
// Those went down the text route, whose female is a V-carve with no pocket at all, so the
// roughing operation came out completely empty (bat_wings_outline: vbit 2610 segs, endmill
// 0). generatePocket has always classified compound input into outer + holes; the inlay
// now does the same, and only a path that really does split into several separate shapes
// still reads as text.
const MULTI_REGION_IS_TEXT = 1

/**
 * Whether a V-bit inlay of `regions` goes the TEXT route (a plain V-carve socket and a
 * raised-prism plug) — decided by SIZE, not just by count. That route is right for lettering
 * whose strokes the V-bit spans from wall to wall at the inlay depth: the carve's own depth
 * law forms the whole socket. A stroke wider than that has a floor the V-bit cannot reach,
 * and the V-carve, capped, leaves it standing — so a path with ANY such shape goes the
 * outline route for all of it, where every shape gets an end-mill floor and V-bit walls,
 * and one too thin for a floor falls back to the same plain V-carve on its own. "Wide" is
 * "has room for a disc of the bit's half-width at the inlay depth". Female and male both
 * ask this with the same parameters, so the two halves always take the same route.
 */
function readsAsText(
  regions: { outerD: string; islandDs: string[] }[], wallTool: Tool | null,
  params: Pick<InlayParams, 'angleDeg' | 'pocketDepthMM'>,
): boolean {
  if (!wallTool || !isVCutter(wallTool) || regions.length <= MULTI_REGION_IS_TEXT) return false
  const hw = wallGeom(wallTool, params.angleDeg).halfWidthAt(params.pocketDepthMM)
  return !regions.some((r) => regionFitsDisc(r, hw))
}

/** Does a disc of `radius` fit anywhere in the region (its outline less its holes)? */
function regionFitsDisc(r: { outerD: string; islandDs: string[] }, radius: number): boolean {
  try {
    const outer = toClipRings(r.outerD)
    const holes = r.islandDs.flatMap((d) => toClipRings(d))
    const solid = holes.length ? differenceD(outer, holes, FillRule.NonZero, 6) : outer
    const eroded = inflatePathsD(solid, -radius, JoinType.Round, EndType.Polygon, 2, 6)
    return eroded.some((ring) => Math.abs(signedArea(ring.map((p) => [p.x, p.y] as Pt2))) > 1e-3)
  } catch { return false }
}

// The boundary/island pairs an inlay operation should machine, one per region, with each
// region's own holes folded into its island list. `extraIslandDs` (the paths the user
// selected as islands) go to every region — they were chosen against the whole selection,
// and a region that doesn't contain one is unaffected by it.
function boundariesOf(
  d: string,
  regions: { outerD: string; islandDs: string[] }[],
  extraIslandDs: string[],
): { boundaryD: string; islandDs: string[]; extraFrom: number }[] {
  if (regions.length === 0) return [{ boundaryD: d, islandDs: extraIslandDs, extraFrom: 0 }]
  return regions.map(r => ({
    boundaryD: r.outerD,
    islandDs: [...r.islandDs, ...extraIslandDs],
    // Index in islandDs where extraIslandDs starts — the male needs it to keep
    // islandPlugDs aligned, since a region's own holes have no nested plugs.
    extraFrom: r.islandDs.length,
  }))
}

// The outer rings of a path, as separate d strings — one per region for a compound path
// (text, an SVG import), the path itself otherwise. Used where another operation's plug
// has to be kept out of this one's pocket: its holes are that operation's business, so
// only what it leaves standing matters here.
function outerRingDs(d: string): string[] {
  const regions = splitRegions(d)
  return regions.length ? regions.map(r => r.outerD) : [d]
}

// Mirror a path string around the vertical axis x = cx.
// Flattens to polylines so curves become linear approximations — fine for CAM.
//
// The axis is a parameter, never each path's own centre: turning the board over is ONE
// rigid motion for the whole part. Mirroring an island about its own centre leaves it
// where it was while the boundary around it moves, so every island landed in the wrong
// place on any design that isn't symmetric about each island.
function mirrorPathDAbout(d: string, cx: number): string {
  const subs = flattenPath(d, 0.05).filter(s => s.length >= 3)
  if (!subs.length) return d
  // Mirror X around cx; reverse each subpath to restore CCW winding (mirror flips chirality)
  return subs.map(sub =>
    ptsToD([...sub].reverse().map(([x, y]) => [2 * cx - x, y] as Pt2))
  ).join(' ')
}


/**
 * Whether a plug's cut-out IS its own outline, where it already lies on the canvas — one
 * shape, and either not mirrored or symmetric about the mirror axis. Then the cut-out needs
 * no path of its own: the through profile goes on the plug's own path (an outside profile of
 * a compound path follows only its outer ring, which is the band), and a second path drawn
 * exactly on top of the first is a trap — selected again for another operation, every line
 * is there twice.
 */
export function cutoutIsOwnOutline(d: string, mirrorAxisX: number | null): boolean {
  const outers = outerRingDs(d)
  if (outers.length > 1) return false
  if (mirrorAxisX === null) return true
  try {
    const a = toClipRings(outers[0] ?? d), b = toClipRings(mirrorPathDAbout(outers[0] ?? d, mirrorAxisX))
    const ringArea = (rs: { x: number; y: number }[][]) => rs.reduce((t, r) => t + Math.abs(signedArea(r.map((p) => [p.x, p.y] as Pt2))), 0)
    const whole = ringArea(a)
    const off = ringArea(differenceD(a, b, FillRule.NonZero, 6)) + ringArea(differenceD(b, a, FillRule.NonZero, 6))
    return whole > 0 && off < 1e-3 * whole
  } catch { return false }
}

/**
 * The CUT-OUT outline of a male plug: the line the plug's piece is freed from the sheet
 * along, in the machine frame (mirrored about `mirrorAxisX` when the male is mirrored, so
 * a Profile put on it lands round the mirrored plug). Like a rubber band stretched round
 * the plug:
 *  - one shape (a bowtie, a heart): the shape's own outline — nothing between it and the
 *    band to clear, so freeing it is one profile;
 *  - several (lettering): the convex hull of all of them, grown far enough that the
 *    roughing end mill clears the gaps between the letters and the band.
 * Null when there is nothing to wrap.
 */
export function plugCutoutD(d: string, roughToolDiaMM: number, mirrorAxisX: number | null): string | null {
  const md = mirrorAxisX === null ? d : mirrorPathDAbout(d, mirrorAxisX)
  const outers = outerRingDs(md)
  if (outers.length <= 1) {
    const subs = flattenPath(outers[0] ?? md, 0.05).filter((s) => s.length >= 3)
    const outer = subs.find((s) => signedArea(s) > 0) ?? subs[0]
    return outer ? ptsToD(signedArea(outer) < 0 ? [...outer].reverse() : outer) : null
  }
  const hull = convexHull(outers.flatMap((o) => flattenPath(o, 0.05).flat()))
  if (hull.length < 3) return null
  // Room for the end mill between the letters and the band, and a margin for its travel.
  return offsetPathRound(ptsToD(hull), 1.5 * Math.max(0, roughToolDiaMM) + 1)
}



// Trace a closed contour at successive Z depths without retracting between passes.
// The tool rapids to the start once, feed-plunges straight down to each depth in
// place (it always ends a pass back at the start point of a closed loop), and only
// lifts to safe Z after the final pass. This roughly halves rapid/air time versus a
// per-pass retract, and leaves a single plunge column on the visible seam instead of
// re-marking the same spot once per depth. Direction is kept constant across passes
// so the finish wall is cut consistently (climb/conventional) rather than alternating.
// When `rampLenMM` is given, each pass enters by ramping down along the contour over
// ~rampLenMM of travel (feed-reduced) instead of plunging straight in, then cuts the
// full perimeter at depth and re-cuts the ramped zone to clean the floor. This mirrors
// the ramp-in entry that generateProfile/generatePocket use. `undefined` → plunge in place.
function addContourStack(pts: Pt2[], passes: number[], segs: MotionSegment[], safeZ = 5, rampLenMM?: number) {
  if (pts.length < 2 || passes.length === 0) return
  // Normalize: drop a duplicate closing vertex so the loop is a clean vertex ring.
  let loop = pts
  if (loop.length > 2 && Math.hypot(loop[loop.length-1][0]-loop[0][0], loop[loop.length-1][1]-loop[0][1]) < 1e-6)
    loop = loop.slice(0, -1)
  const [sx, sy] = loop[0]
  const n = loop.length

  if (rampLenMM === undefined || rampLenMM <= 0 || n < 3) {
    segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
    for (const z of passes) {
      segs.push({ x: sx, y: sy, z, rapid: false })   // feed-plunge in place
      for (let i = 1; i < loop.length; i++) segs.push({ x: loop[i][0], y: loop[i][1], z, rapid: false })
      segs.push({ x: sx, y: sy, z, rapid: false })   // close loop back to start
    }
    segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
    return
  }

  // Cumulative arc length at each vertex (cum[0] = 0); total perimeter includes the
  // closing segment back to loop[0].
  const cum = [0]
  let total = 0
  for (let i = 1; i < n; i++) { total += Math.hypot(loop[i][0]-loop[i-1][0], loop[i][1]-loop[i-1][1]); cum.push(total) }
  total += Math.hypot(loop[0][0]-loop[n-1][0], loop[0][1]-loop[n-1][1])
  if (total < 1e-6) { segs.push({ x: sx, y: sy, z: safeZ, rapid: true }); return }
  const rampLen = Math.min(rampLenMM, total * 0.45)

  // Vertices spanned by the ramp: 1..rampLast (rampLast = first vertex at/after rampLen).
  let rampLast = 1
  for (let i = 1; i < n; i++) { rampLast = i; if (cum[i] >= rampLen) break }

  segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
  segs.push({ x: sx, y: sy, z: 0, rapid: true })   // rapid to surface at the start point
  let prevZ = 0
  for (const z of passes) {
    // Ramp: loop[0] (already here at prevZ) → loop[rampLast], descending prevZ → z.
    for (let i = 1; i <= rampLast; i++) {
      const f = Math.min(cum[i] / rampLen, 1)
      segs.push({ x: loop[i][0], y: loop[i][1], z: prevZ + (z - prevZ) * f, rapid: false, feedScale: 0.5 })
    }
    // Cut the rest of the perimeter at depth: loop[rampLast] → … → loop[0].
    for (let i = rampLast + 1; i < n; i++) segs.push({ x: loop[i][0], y: loop[i][1], z, rapid: false })
    segs.push({ x: sx, y: sy, z, rapid: false })
    // Re-cut the ramped zone at full depth, ending back at loop[0] for the next pass.
    for (let i = 1; i <= rampLast; i++) segs.push({ x: loop[i][0], y: loop[i][1], z, rapid: false })
    for (let i = rampLast - 1; i >= 1; i--) segs.push({ x: loop[i][0], y: loop[i][1], z, rapid: false })
    segs.push({ x: sx, y: sy, z, rapid: false })
    prevZ = z
  }
  segs.push({ x: sx, y: sy, z: safeZ, rapid: true })
}

// ─── V-bit floor finish ───────────────────────────────────────────────────────
//
// A V-bit wall is finished AT the floor, never below it. The medial-axis V-carve that forms
// the walls used to run its tip down to 1.5 × the socket depth in the middle of its band and
// deeper still at corners — which hid two things the floor needed: the wall near a convex
// corner (where the band's skeleton bends away from the wall and needs a deeper tip than the
// floor to reach it), and the floor's own corners (which the end mill's radius cannot reach).
// Cut deep, both came out clean, and the socket had a V-groove below its floor all round,
// invisible under a plug and very visible on a socket used as a pocket on its own.
//
// So the wall V-carve is capped at the floor, and this pass does the rest with the tip ON the
// floor, where the cone can never go deeper than wanted:
//   - one lap round the floor's own outline — the line one half-width in from every wall,
//     and round every protrusion — which forms each wall exactly, corners included;
//   - the floor the end mill cannot reach (the region less its opening by the end mill's
//     radius: sharp corners, narrow necks), cleared by the tip in loops `stepMM` apart.
//
// THE LOOP SPACING IS A SETTING, NOT A CUSP TARGET. It used to be worked out from a 0.03 mm
// ridge — 2 × 0.03 × tan(θ/2), so 0.035 mm for a 60° bit, ~85 loops across a 3 mm corner —
// which is finish-machining metal. In wood a ridge that thin is not even cut, it breaks
// away, and the pass took for ever. The ridge a step s leaves is s / (2 tan(θ/2)) high; the
// form shows it beside the glue gap, since a ridge under the glue gap cannot touch the plug.
// `floorD` is the floor the end mill was asked to clear (outline inset by the wall's
// half-width, less protrusions grown by it); `keepOutDs` are regions the cone must not reach
// at all (another cut's plugs), grown by the half-width here.
const FLOOR_CUSP_MM = 0.03
const LOOP_FIT_TOL_MM = 0.005
/** The V-bit floor loops' spacing when an operation does not say (see vFloorFinish). The
 *  widest that stayed as clean as the old 0.03 mm-cusp spacing in `scripts/inlay-fit.mts`
 *  with the default 0.2 mm glue gap and a 60° bit: 0.2 mm already left 0.02–0.03 mm of
 *  interference in corners, 0.25 mm up to 0.11 mm — the patch the last loop leaves in a
 *  corner's middle stands up to twice the ridge between loops. */
export const DEFAULT_V_FLOOR_STEP_MM = 0.15
/** The ridge a V-bit of half-angle tangent `tanHalf` leaves between tip passes `stepMM` apart. */
export const vFloorRidgeMM = (stepMM: number, tanHalf: number) => stepMM / (2 * Math.max(1e-9, tanHalf))

type ClipPath = { x: number; y: number }[]

/**
 * Does the straight move a → b stay inside `ring`? Both ends are taken to be inside (or
 * on) it; the move is refused if it crosses any edge of the ring, or if its middle is
 * outside — which catches a move running along the outside of a concave notch.
 */
function segmentInRing(a: Pt2, b: Pt2, ring: Pt2[]): boolean {
  const [ax, ay] = a, [bx, by] = b
  if (Math.hypot(bx - ax, by - ay) < 1e-9) return true
  const cross = (ox: number, oy: number, px: number, py: number, qx: number, qy: number) => (px - ox) * (qy - oy) - (py - oy) * (qx - ox)
  for (let i = 0; i < ring.length; i++) {
    const [cx, cy] = ring[i], [dx, dy] = ring[(i + 1) % ring.length]
    const d1 = cross(cx, cy, dx, dy, ax, ay), d2 = cross(cx, cy, dx, dy, bx, by)
    const d3 = cross(ax, ay, bx, by, cx, cy), d4 = cross(ax, ay, bx, by, dx, dy)
    if (((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9))) return false
  }
  return pointInPolygon((ax + bx) / 2, (ay + by) / 2, ring)
}

/** Does a → b stay out of `hole` — crossing none of its edges, its middle not inside it? */
function segmentClearOf(a: Pt2, b: Pt2, hole: Pt2[]): boolean {
  if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-9) return !pointInPolygon(a[0], a[1], hole)
  const cross = (ox: number, oy: number, px: number, py: number, qx: number, qy: number) => (px - ox) * (qy - oy) - (py - oy) * (qx - ox)
  for (let i = 0; i < hole.length; i++) {
    const [cx, cy] = hole[i], [dx, dy] = hole[(i + 1) % hole.length]
    const d1 = cross(cx, cy, dx, dy, a[0], a[1]), d2 = cross(cx, cy, dx, dy, b[0], b[1])
    const d3 = cross(a[0], a[1], b[0], b[1], cx, cy), d4 = cross(a[0], a[1], b[0], b[1], dx, dy)
    if (((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9))) return false
  }
  return !pointInPolygon((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, hole)
}

function vFloorFinish(
  // endmillR: Infinity = no end mill ran, so the whole floor is the V-bit's to clear.
  floorRings: ClipPath[], keepOutDs: string[], halfWidthMM: number, endmillR: number,
  stepMM: number, depthMM: number, safeZ: number,
  // false: the wall lap only — the floor the end mill missed is left standing.
  clearRest = true,
): { loops: MotionSegment[]; lap: MotionSegment[] } {
  const segs: MotionSegment[] = [], lap: MotionSegment[] = []
  if (floorRings.length === 0) return { loops: segs, lap }
  let floor = floorRings
  try {
    const keepOut = keepOutDs.flatMap((d) => toClipRings(d))
    if (keepOut.length) floor = differenceD(floor, inflatePathsD(keepOut, halfWidthMM, JoinType.Round, EndType.Polygon, 2, 6), FillRule.NonZero, 6)
  } catch { /* keep the unrefined floor */ }
  const z = -depthMM
  const area = (r: ClipPath) => signedArea(r.map((p) => [p.x, p.y] as Pt2))
  const perim = (r: ClipPath) => r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + Math.hypot(q.x - p.x, q.y - p.y) }, 0)
  const loopPts = (r: ClipPath): Pt2[] => r.map((p) => [p.x, p.y] as Pt2)

  // The walls: a lap of the floor's outline, outer rings and holes alike.
  for (const ring of floor) if (ring.length >= 3 && Math.abs(area(ring)) > 1e-4) addContourStack(loopPts(ring), [z], lap, safeZ)
  if (!clearRest) return { loops: segs, lap }

  // The floor the end mill cannot reach. Slivers thinner than the cusp are the opening's
  // own rounding, not stock.
  //
  // A PIECE KEEPS ITS HOLES. What the end mill misses round a protrusion — a lowercase e's
  // eye, standing in a socket too tight round it for the cutter — is a ring of floor with
  // the protrusion as its hole, and Clipper hands that back as an outer ring plus a hole
  // ring. Only the outer rings were kept, every loop was an inset of the outer ring alone,
  // and the loops ran straight across the protrusion at full depth: the eye of the e was
  // carved out of the socket, on a plain V-bit inlay of "Test". The holes now go into every
  // inset with their piece (so they grow as it shrinks), each is cut round as a loop like
  // the rest, and a link stays down only if it keeps out of them too.
  let missed: { outer: ClipPath; holes: ClipPath[] }[] = []
  try {
    const reach = !Number.isFinite(endmillR) ? [] : inflatePathsD(inflatePathsD(floor, -endmillR, JoinType.Round, EndType.Polygon, 2, 6), endmillR, JoinType.Round, EndType.Polygon, 2, 6)
    const raw = differenceD(floor, reach, FillRule.NonZero, 6).filter((r) => r.length >= 3)
    missed = raw.filter((r) => area(r) > 0).map((outer) => ({ outer, holes: [] as ClipPath[] }))
    for (const h of raw.filter((r) => area(r) < 0)) {
      const p = interiorPoint([loopPts(h)])
      const owner = p ? missed.find((m) => pointInPolygon(p[0], p[1], loopPts(m.outer))) : undefined
      if (owner) owner.holes.push(h)
    }
    missed = missed.filter((m) => {
      const a = area(m.outer) + m.holes.reduce((t, h) => t + area(h), 0)
      return 2 * a / Math.max(1e-9, perim(m.outer) + m.holes.reduce((t, h) => t + perim(h), 0)) > FLOOR_CUSP_MM
    })
  } catch { missed = [] }
  const step = Math.max(0.005, stepMM)
  const thin = (r: ClipPath) => douglasPeucker([...loopPts(r), loopPts(r)[0]], LOOP_FIT_TOL_MM).slice(0, -1).map(([x, y]) => ({ x, y }))
  for (const { outer: piece0, holes: holes0 } of missed) {
    // Offsets inward until nothing is left, each a loop at the floor, linked at depth — and
    // CUT FROM THE INNERMOST OUT, so the wall is met last, with only a step of stock on it.
    // Wall first meant the bit formed it buried to full depth in solid wood on both sides,
    // which left it rough.
    //
    // Every loop is offset from the PIECE, by k steps, never from the loop before it. A
    // round-joined offset adds an arc at every corner, so offsetting each loop from the
    // last made every loop longer than the one before — on a 500 mm rhino outline, with
    // hundreds of loops per corner, this one pass took 103 of the socket's 105 seconds
    // (now 0.2). Mitred, since an inward offset can only move a loop further INTO the
    // piece. The piece is thinned first, at a tolerance far under the cusp: the opening
    // that found it leaves dense arcs that are pure cost here.
    const piece = thin(piece0)
    if (piece.length < 3) continue
    const pieceRing = loopPts(piece)
    const holes = holes0.map(thin).filter((h) => h.length >= 3)
    const holeRings = holes.map(loopPts)
    const linkInPiece = (a: Pt2, b: Pt2) => segmentInRing(a, b, pieceRing) && holeRings.every((h) => segmentClearOf(a, b, h))
    // The loops level by level, each knowing the loop it lies inside. An inset of a
    // non-convex piece SPLITS — a letter's arm into its two ends — so one level can be
    // several loops, and they are cut branch by branch (depth first), not level by level.
    // `round`: a loop round a hole. It has nothing inside it but is no middle: the ground it stands
    // in is open by the time it is cut, the loops farther out from the hole being cut before it.
    type Node = { ring: Pt2[]; kids: Node[]; round?: boolean }
    const root: Node = { ring: pieceRing, kids: [] }
    let prev: Node[] = [root]
    // Ends when the inset is empty; the bound only has to outlast the widest floor a V-bit
    // is asked to clear by itself (at 400 a fine step stopped 20 mm in from the wall).
    for (let k = 1; k < 20000; k++) {
      // Outer loops AND the loops round the holes — the latter are walls of the cleared
      // ground as much as the former.
      const live = inflatePathsD([piece, ...holes], -k * step, JoinType.Miter, EndType.Polygon, 2, 6)
        .filter((r) => r.length >= 3 && Math.abs(area(r)) > 1e-6)
      if (!live.length) break
      const next: Node[] = []
      for (const r of live) {
        const ring = loopPts(r)
        const node: Node = { ring, kids: [], round: area(r) < 0 }
        const [px, py] = ring[0]
        ;(prev.find((n) => pointInPolygon(px, py, n.ring)) ?? prev[0]).kids.push(node)
        next.push(node)
      }
      prev = next
    }
    // A LINK STAYS DOWN ONLY WHERE IT STAYS IN THE PIECE. Loops used to be joined at depth
    // by a straight move from wherever one ended to wherever the next one's offset happened
    // to start — on a rotated letter that could be across its counter or into another
    // branch, a gouge through the face beside the inlay (12 mm long on a Text on Path "c").
    // Each loop now starts at its point nearest the tool, and the move there is fed at
    // depth only when it lies wholly inside the piece; otherwise the tool lifts and rapids.
    let at: Pt2 | null = null
    const emit = (ring: Pt2[], within: Pt2[] | null) => {
      let i0 = 0
      if (at) {
        let best = Infinity
        ring.forEach(([x, y], i) => { const d = (x - at![0]) ** 2 + (y - at![1]) ** 2; if (d < best) { best = d; i0 = i } })
      }
      const loop = [...ring.slice(i0), ...ring.slice(0, i0)]
      const start = loop[0]
      // A loop with none inside it OPENS a middle of its own, and the way there is solid wood. The tool
      // stays down across it only for a short hop inside the loop round both middles (`within`), all
      // of it farther from the wall than anything left to cut. A long one is a slot of its own, and
      // which middles got one was chance: three lobes of one rotor were cut three ways.
      if (!at || !linkInPiece(at, start) || (within
        && (Math.hypot(start[0] - at[0], start[1] - at[1]) > 4 * halfWidthMM || !segmentInRing(at, start, within)))) {
        if (at) segs.push({ x: at[0], y: at[1], z: safeZ, rapid: true })
        segs.push({ x: start[0], y: start[1], z: safeZ, rapid: true })
        segs.push({ x: start[0], y: start[1], z, rapid: false })
      }
      // EXACT, and thinned here at a tolerance well under the loop spacing. The loops are
      // closer together than the G-code writer's own 0.1 mm fit, and run end to end they
      // read to it as one wiggly line: it thinned 235 000 moves to 1 500 and the corners they
      // were clearing were never cut (a B's waist kept a 2.5 mm ridge).
      for (const [x, y] of douglasPeucker([...loop, loop[0]], LOOP_FIT_TOL_MM)) segs.push({ x, y, z, rapid: false, exact: true })
      at = start
    }
    // THE WIDEST MIDDLE FIRST. A piece has several — the two humps of a lobe, and a pocket in every
    // corner wide enough for a loop. Taken as Clipper listed them, a rotor's carve began in a corner
    // pocket, beside the wall, with the lobe still solid, and each of its three lobes went another way.
    const height = new Map<Node, number>()
    const measure = (n: Node): number => { let h = 0; for (const c of n.kids) h = Math.max(h, measure(c) + 1); height.set(n, h); return h }
    measure(root)
    const walk = (n: Node, parent: Node | null) => {
      const left = [...n.kids]
      while (left.length) {
        // Of middles about as wide as each other (three like lobes), the nearest.
        const most = Math.max(...left.map((c) => height.get(c)!))
        const away = (c: Node) => (at ? c.ring.reduce((m, [x, y]) => Math.min(m, Math.hypot(x - at![0], y - at![1])), Infinity) : -Math.abs(signedArea(c.ring)))
        const next = left.filter((c) => height.get(c)! >= 0.8 * most).reduce((a, b) => (away(b) < away(a) ? b : a))
        left.splice(left.indexOf(next), 1)
        walk(next, n)
      }
      emit(n.ring, n.kids.length === 0 && !n.round && parent ? parent.ring : null)
    }
    walk(root, null)
    if (at) segs.push({ x: at[0], y: at[1], z: safeZ, rapid: true })
  }
  return { loops: segs, lap }
}

function getOuters(d: string): Pt2[][] {
  const subs = flattenPath(d, 0.05).filter(s => s.length >= 3)
  const outers = subs.filter(s => signedArea(s) >= 0)
  return outers.length > 0 ? outers : subs
}

// ─── Female socket ────────────────────────────────────────────────────────────

// The wall tool's geometry in the ONE form this file needs it. Everything here used to
// be written out as `depth × tanHalf`, which is the half-width of a CONE at that depth —
// true for a V-bit and wrong for a taper, whose tip is a ball. `halfWidthAt` is the
// tool's actual cutting radius at a depth, and reduces to `depth × tanHalf` exactly when
// the tip radius is zero.
//
// The ANGLE comes from the operation (`params.angleDeg`) because the male and female
// halves of an inlay must agree on one; the TIP is a property of the grind and so always
// comes from the tool.
interface WallGeom {
  tanHalf: number
  tipR: number
  halfWidthAt: (depthMM: number) => number
  /** Depth at which the tool is buried to its widest cutting diameter — below it the
   *  wall would be cut by the shank, not the flute. */
  maxDepthMM: number
}

function wallGeom(tool: Tool, angleDeg: number): WallGeom {
  const tanHalf = Math.tan((angleDeg / 2) * (Math.PI / 180))
  if (tanHalf < 1e-6) throw new Error('Invalid V-bit angle')
  const tipR = tipBallRadiusMM(tool)
  return {
    tanHalf, tipR,
    halfWidthAt: (depthMM) => vRadiusAtHeightMM(depthMM, tanHalf, tipR),
    // A taper's usable length is stated outright (its Max Z); a V-bit's follows from
    // where its cone reaches full diameter.
    maxDepthMM: tool.type === 'taper'
      ? (tool.maxDepthMM > 0 ? tool.maxDepthMM : vProfileHeightMM(tipR, tanHalf, tipR))
      : (tool.diameterMM / 2) / tanHalf,
  }
}

// Compute the socket boundary + two inward offset paths for the female operation.
// Exported so the UI can add them to the canvas as debug paths.
//
// Clearance is applied here and only here: the socket is offset OUTWARD by clearanceMM
// (offset-then-inset), so the fit gap lives entirely on the socket side — holes grow,
// plugs stay nominal, and the gap is never doubled across a joint.
function computeInlayFemaleOffsets(
  d: string,
  params: Pick<InlayParams, 'angleDeg' | 'pocketDepthMM' | 'glueLineMM' | 'clearanceMM'>,
  tipR = 0,
  bandHalfWidths = 3,
): { socketD: string | null; pocketBoundaryD: string | null; vcarveIslandD: string | null } {
  const halfAngle = (params.angleDeg / 2) * (Math.PI / 180)
  const tanHalf = Math.tan(halfAngle)
  if (tanHalf < 1e-6) return { socketD: null, pocketBoundaryD: null, vcarveIslandD: null }
  // Offsets use the total socket depth so the V-carved walls reach the pocket floor
  // (glue gap included). fullWidth = 2 × halfWidth.
  const halfWidthMM = vRadiusAtHeightMM(params.pocketDepthMM + params.glueLineMM, tanHalf, tipR)
  const c = params.clearanceMM
  // Per-ring offsets (offsetEachRing) so a self-intersecting boundary keeps each lobe
  // separate on the outward socket offset — offsetPath would merge them and carve only
  // one side. The pocket-floor / V-carve-island insets are net-inward for normal
  // clearances and behave the same either way, but stay per-ring for consistency.
  const socketD = c !== 0 ? offsetEachRing(d, c) : d
  if (!socketD) return { socketD: null, pocketBoundaryD: null, vcarveIslandD: null }
  return {
    socketD,
    // The floor: everything a half-width in from the wall. ROUND-joined on the exact-floor
    // socket, since this is the line the V-bit's tip rides to form the walls (vFloorFinish).
    // At an inward point of the outline — a B's waist, where its bowls meet — a mitred inset
    // throws a spike four half-widths into the floor instead of an arc round the point, and
    // everything under that spike was in neither the pocket nor the floor finish: a 2.5 mm
    // ridge across the B's middle bar. The deep socket (the plug's holes) keeps its miter.
    pocketBoundaryD: offsetEachRing(d, c - halfWidthMM, bandHalfWidths <= 2 ? JoinType.Round : JoinType.Miter),
    // The wall V-carve's band. Two half-widths puts the band's medial axis exactly one
    // half-width off the wall along every straight run, so its tip lands ON the floor; three
    // (the plug's holes, whose floor is planed away) runs it half as deep again — see
    // insideClear's `exactFloor`.
    //
    // The two-half-width band's inner edge is ROUND-joined. At an inward point of the
    // outline (a B's waist, where its bowls meet) a mitred inset runs out to a sharp corner
    // well past two half-widths, the band is wider there, and its medial axis needs a tip
    // DEEPER than the floor to form the wall — which the floor cap then refuses, leaving the
    // waist's wall 1.4 mm proud. Round, the band is two half-widths wide everywhere and the
    // axis runs round the point at exactly one, on the floor. The deep band keeps its miter.
    vcarveIslandD:   offsetEachRing(d, c - halfWidthMM * bandHalfWidths, bandHalfWidths <= 2 ? JoinType.Round : JoinType.Miter),
  }
}

// ── Inlay primitives ──────────────────────────────────────────────────────────
//
// Every V-bit inlay reduces to two dual operations:
//
//   insideClear(boundary, protrusions) — a SOCKET. Pockets the interior (auto strategy) and
//     V-carves the walls sloping inward, leaving any protrusions standing proud.
//     Clearance lives here (see computeInlayFemaleOffsets): the socket grows outward
//     by clearanceMM so the mating plug fits.
//
//   outerCut(boundary) — a PLUG. V-carves the outline (tip on path) at each stepdown
//     and frees it from stock with an outward end-mill release profile. No clearance.
//
//   female(shape) = insideClear(outer, islands)
//   male(shape)   = outerCut(outer) + insideClear(eachIsland, [])
//
// i.e. the male part is the female part with the solid side flipped on every boundary.

// SOCKET. `roughTool` clears the flat bottom; `wallTool` forms the walls — a V-bit
// (medial-axis V-carve) or an end mill (corner-round + step-down finish contours).
// Result slots: vbitSegs = wall/finish-tool passes, endmillSegs = roughing passes.
//
// `plugDs` are regions left standing whose walls this call must NOT form: in the male
// part, a hole cut into the plug can have further plugs standing inside it (one nesting
// level further in), and each of those gets its own outerCut. They are kept out of the
// roughing pocket exactly like protrusions, but get no wall pass — a protrusion's wall
// slopes the opposite way to a plug's, so forming one here would cut the other away.
// THE SOCKET FLOOR, cleared as `choice` says. Raster is the inlay's own (see `strategy` in
// insideClear) and stays the default; the flat-bottomed V-carve may ask for CONTOUR, which
// follows the floor's outline in rings — on a floor that is a band round a shape (a logo's
// outline grown inward) raster crosses it in short rows with a link at each end, where rings
// run its length. AUTO generates both and keeps the quicker by estimateMinutes, with raster
// on a tie: the two cover the same floor (both finish on its outline and run rest cleanup),
// so run time is the only thing to choose on. Timed from the first move at safe height — the
// same entry for both — with a nominal rapid rate, since this only ranks two cuts of one floor.
const AUTO_RAPID_MM_MIN = 5000
function pocketFloor(d: string, tool: Tool, opts: PocketParams, choice: FloorStrategy): MotionSegment[] {
  if (choice !== 'auto') return generatePocket(d, tool, { ...opts, strategy: choice })
  const raster = generatePocket(d, tool, { ...opts, strategy: 'raster' })
  let contour: MotionSegment[]
  try { contour = generatePocket(d, tool, { ...opts, strategy: 'contour' }) } catch { return raster }
  if (!contour.length) return raster
  if (!raster.length) return contour
  const time = (segs: MotionSegment[]) =>
    estimateMinutes(segs, { x: segs[0].x, y: segs[0].y, z: opts.safeHeightMM ?? 5 }, tool, AUTO_RAPID_MM_MIN)
  return time(contour) < time(raster) ? contour : raster
}

async function insideClear(
  boundaryD: string, boundaryProtrusionDs: string[],
  roughTool: Tool, wallTool: Tool | null, params: InlayParams,
  plugDs: string[] = [],
  exactFloor = false,
  // Compute only one tool's passes (a flat-bottomed V-carve generates each half as its own
  // operation, so neither needs the other's work). Absent = both, as an inlay wants.
  only?: 'endmill' | 'vbit',
): Promise<InlaySplitResult> {
  const totalDepthMM = params.pocketDepthMM + params.glueLineMM

  // ── Clearance comes off the SOCKET, at its islands as much as at its outer wall ──
  //
  // computeInlayFemaleOffsets grows the outer boundary by clearanceMM. A protrusion is the
  // same joint seen from the other side — female material standing where the male has a
  // hole — so it shrinks by the same amount, and the socket gets bigger in both directions.
  //
  // The alternative, and what this used to do, was to leave protrusions nominal and grow
  // the MALE's hole instead (generateInlayMale passed clearance down to its island
  // inside-clears). Both give a gap of c, but that one takes it out of the plug: an 'O',
  // any closed letter, any ring is thinnest exactly at the counter, and the hole eats into
  // it from the inside. Plugs are the thin, fragile, VISIBLE half of an inlay and they stay
  // nominal — which also means the male part no longer depends on clearanceMM at all, so
  // one plug fits whatever fit-gap the socket was cut with, and the design line is rendered
  // at nominal size everywhere instead of nominal outside and oversize in the counters.
  //
  // Shrinking here covers every branch below, including the two that hand the pocket a
  // finishAllowanceMM of −c and pre-grow their islands by c to cancel it: pre-growing an
  // already-shrunk protrusion returns it to nominal, and the allowance then takes it to
  // −c, which is the size wanted. `plugDs` are NOT touched — those are the next nesting
  // level's plugs standing inside a male hole, and they are plug material too.
  const clearanceMM = params.clearanceMM
  const protrusionDs = clearanceMM > 0
    ? boundaryProtrusionDs.map((iD) => offsetPathD(iD, -clearanceMM) ?? iD)
    : boundaryProtrusionDs

  // Every socket pocket below runs plain 'raster', NOT the 'hybrid' strategy the Pocket
  // form calls "auto".
  //
  // An inlay is the one pocket where coverage beats cycle time by a wide margin: leftover
  // stock in the socket floor is not a cosmetic ridge, it is material the plug lands on,
  // and the joint then will not close at all. Hybrid splits the region into sub-areas,
  // rasters each at its own best angle and contours rings around the protrusions; measured
  // against the mating plug (sim/inlayFit.ts), the seams between those sub-areas kept
  // full-height wedges of stock a few tool-widths out from each island — invisible on the
  // canvas, and enough to hold the plug 2 mm proud:
  //
  //     circle island   8.58 mm² → 0.00      5-point star  2.04 → 0.02
  //     bat artwork    21.38 mm² → 0.36      (interference, hybrid → raster)
  //
  // Raster's scanlines run the whole region at one angle with no seams to leave. `angle: 0`
  // is a real pinned angle here, not a fallback. (Rest cleanup and the wall/island
  // finishing contours are the shared tail in pocket.ts and apply either way.)
  //
  // Every inlay pocket — the socket floor, a flat-walled socket, and the male's background,
  // counters, band, field and holes — may also run CONTOUR (`floorStrategy`, see
  // pocketFloor): still ONE strategy over the whole pocket, so no seams, finishing on the
  // same outline with the same rest cleanup. Judged with scripts/inlay-fit.mts (FLOOR=
  // contour / auto) over the built-in cases and every inlay project in scratch/, mirrored
  // and not: interference and overcut identical to raster, surface gaps within 0.1 mm².
  const strategy = 'raster' as const

  // ── No finish tool: pocket only (roughing socket, no wall-finish pass). ──
  // The pocket already emits a finishing contour ring at each Z (see pocket.ts),
  // so for a plain flat-walled socket the rough bit alone produces the final socket.
  // Corners are rounded to the ROUGHING tool (there's no finish tool to do it), matching
  // outerCut's no-finish male plug so the socket corners and plug corners agree.
  // Clearance still lives on the socket: finishAllowanceMM = −c grows the pocket outward
  // by c, and protrusions are pre-grown by c so the −c allowance nets them to nominal.
  if (wallTool === null) {
    const c = params.clearanceMM
    const roundedD = roundCornersForEndmill(boundaryD, roughTool.diameterMM + CORNER_ROUND_EXTRA_MM)
    // Plugs need the same treatment as protrusions here: walls are vertical either way,
    // and both must be pre-grown by c to cancel the pocket's finishAllowanceMM = −c.
    const pocketIslandDs = [...protrusionDs, ...plugDs].map(iD => {
      const roundedIsland = roundCornersForEndmill(iD, roughTool.diameterMM + CORNER_ROUND_EXTRA_MM)
      return c !== 0 ? (offsetPathRound(roundedIsland, c) ?? roundedIsland) : roundedIsland
    })
    const endmillSegs: MotionSegment[] = []
    try {
      pushAll(endmillSegs, pocketFloor(roundedD, roughTool, {
        strategy, depthMM: totalDepthMM, stepDownMM: params.stepDownMM,
        stepoverPercent: params.stepoverPercent, direction: 'climb',
        islandDs: pocketIslandDs, angle: 0, safeHeightMM: params.safeHeightMM,
        finishAllowanceMM: -c, rampIn: params.rampIn,
      }, params.floorStrategy ?? 'raster'))
    } catch (e) { skipTooSmall(e, 'socket clearing') }
    if (endmillSegs.length === 0)
      throw new GeometryTooSmallError('Inlay socket is too small for the selected tool')
    return { endmillSegs, vbitSegs: [] }
  }

  // ── V-cutter walls: raster pocket to the bevel-foot boundary + medial-axis V-carve. ──
  if (isVCutter(wallTool)) {
    const wg = wallGeom(wallTool, params.angleDeg)
    const halfWidthMM = wg.halfWidthAt(totalDepthMM)
    const fullWidthMM = halfWidthMM * 2

    // EXACT FLOOR (the female socket): the walls' V-bit never goes below the floor. A socket
    // is the half of an inlay that is still there when the job is done — and a socket cut on
    // its own is a pocket with sharp V-bit walls — so a groove under its floor shows. The
    // walls are carved in a band two half-widths wide, capped at the floor, and finished
    // by vFloorFinish. The plug's holes keep the deeper carve they always had: that floor
    // is planed away with the rest of the male's back once the inlay is glued, and their
    // sharp corners, which take the socket's sharp protrusions, want the extra depth.
    const wallCapMM = exactFloor ? totalDepthMM : 2.5 * totalDepthMM
    // A protrusion grown to its floor edge (a half-width) and to its wall band (two). On the
    // exact-floor socket both are ROUND: they are lines the tip rides at the floor, and a
    // mitred grow squares a protrusion's corner off at √2 × the distance — cutting the floor
    // just past every corner out of the pocket and the floor finish alike, and widening the
    // band there past what the floor cap allows. A counter's corner near the socket wall
    // left 1.6 mm standing. The deep socket keeps its miter.
    const growProtrusion = (iD: string, by: number) => exactFloor ? offsetPathRound(iD, by) : offsetPathD(iD, by)
    const offs = computeInlayFemaleOffsets(boundaryD, params, wg.tipR, exactFloor ? 2 : 3)
    const { socketD, pocketBoundaryD } = offs
    // The deep band (three half-widths, the plug's holes) does not fit in a shape that still
    // has a floor: carved whole, its walls need a tip further from them than the bit can
    // reach. A 12 mm O's counter hole is 9.8 mm across — the middle would want 5 mm of reach
    // at the surface from a 6.35 mm bit — and the wall nearest the O's stroke was never cut:
    // the plug stood 0.9 mm proud of it. The two-half-width band the socket uses fits, and
    // forms the wall with the tip on the floor.
    //
    // Only where that is the trouble — some of the shape further from its wall than the bit
    // reaches. A taper reaches far (its Max Z), and on a taper's hole the narrow band
    // overruled the hole's own trace and stood 3 mm proud in a 12 mm ABO.
    const beyondReach = (d: string) => {
      try { return inflatePathsD(toClipRings(d), -maxCutRadiusMM(wallTool), JoinType.Round, EndType.Polygon, 2, 6).length > 0 }
      catch { return false }
    }
    const vcarveIslandD = offs.vcarveIslandD ?? (!exactFloor && pocketBoundaryD && socketD && beyondReach(socketD)
      ? computeInlayFemaleOffsets(boundaryD, params, wg.tipR, 2).vcarveIslandD : null)

    // Socket too thin for a FLOOR (nothing one half-width in from its wall) → plain
    // medial-axis V-carve, no pocket: every point of it is within the V-bit's reach.
    //
    // Only then. A shape too narrow for the wall BAND's inner edge (two half-widths in) but
    // with room for a floor used to land here too, and a plain carve of it runs out of bit
    // before the middle: a 12 × 30 mm triangle left 2 mm of its long wall uncut and its
    // middle cut below the floor, which is exactly the "large letter" that would not take
    // its plug. Such a shape is carved whole (below, with no band edge) over a pocketed floor.
    if (!socketD || !pocketBoundaryD) {
      if (only === 'endmill') return { vbitSegs: [], endmillSegs: [] }
      const vbitSegs = await generateVCarve(socketD ?? boundaryD, wallTool, {
        angleDeg: params.angleDeg,
        maxDepthMM: wg.maxDepthMM,
        islandDs: protrusionDs,
        safeHeightMM: params.safeHeightMM,
      })
      if (!vbitSegs.length) throw new GeometryTooSmallError('Inlay socket is too small for the selected tools')
      return { vbitSegs, endmillSegs: [] }
    }

    const pocketSegs: MotionSegment[] = []
    const vcarveSegs: MotionSegment[] = []

    // A protrusion widens downward (its wall is V-carved from the top), so the pocket has
    // to stop halfWidth outside it. A plug is the other way round — it is widest at the
    // floor, exactly on its own path — so it is kept out at nominal size.
    const islandPocketDs = [
      ...protrusionDs.map(iD => growProtrusion(iD, halfWidthMM)),
      ...plugDs,
    ].filter((s): s is string => s !== null)
    try {
      // On the exact-floor socket the floor goes to the pocket ALREADY CUT round its islands
      // — one outline with holes — rather than as a boundary plus islands. An island grown
      // to its floor edge overlaps the boundary wherever it stands within a band's width of
      // the socket wall, and handed over that way the pocket dropped the boundary's whole
      // finishing ring: along a plain straight wall beside a counter the end mill stopped
      // 0.8 mm short of the floor's edge, and the plug stood 1.7 mm proud on it.
      const floorD = exactFloor && islandPocketDs.length ? subtractD(pocketBoundaryD, islandPocketDs) : null
      // NO FLOOR LEFT: the protrusions, grown to their floor edges, cover all of it between
      // them — a 12 mm B, whose two counters reach the floor's whole outline. subtractD says
      // null for that as for a failure, and the fallback handed the pocket the boundary with
      // the counters as islands, each crossing its wall; the end mill cut straight through the
      // upper counter, 3.2 mm deep. Nothing to pocket: the walls' V-carve forms the socket.
      const noFloor = floorD === null && exactFloor && islandPocketDs.length > 0 && subtractIsEmpty(pocketBoundaryD, islandPocketDs)
      if (!noFloor && only !== 'vbit') pushAll(pocketSegs, pocketFloor(floorD ?? pocketBoundaryD, roughTool, {
        strategy, depthMM: totalDepthMM, stepDownMM: params.stepDownMM,
        stepoverPercent: params.stepoverPercent, direction: 'climb',
        islandDs: floorD ? [] : islandPocketDs, angle: 0, safeHeightMM: params.safeHeightMM,
        rampIn: params.rampIn,
      }, params.floorStrategy ?? 'raster'))
    } catch (e) { skipTooSmall(e, 'socket floor clearing') }

    // V-carve the outer wall: socketD down to the flat-bottom boundary (vcarveIslandD),
    // MINUS anything standing in that band. The band is 3 × halfWidth wide (8.7 mm for a
    // 60° bit at 5 mm), so a protrusion that comes closer to the socket wall than that
    // lies inside it — and a plain difference is the only way the medial axis learns it is
    // there. Without the subtraction the wall pass carved straight across the protrusion,
    // to 1.5 × the socket depth, wherever two features sat closer together than the band
    // (scratch/inlaytest.fkam: 175 mm² of protrusion tops shaved off).
    // Falls back to the unsubtracted band (socket edge → flat floor, protrusions ignored)
    // if the difference comes back empty — a wall that overruns a protrusion is wrong, but
    // no wall at all is worse, and this way the refinement can never cost segments.
    // Only the end mill's passes wanted: the floor is done, and the walls are another op's.
    if (only === 'endmill') return { endmillSegs: pocketSegs, vbitSegs: [] }

    // THE FLOOR BEFORE THE WALLS: the floor's loops open the middle, then the band carve and
    // the lap of the floor's outline form the walls, with air on one side of the bit.
    let lap: MotionSegment[] = []
    if (exactFloor) try {
      const floorRings = differenceD(
        toClipRings(pocketBoundaryD),
        protrusionDs.map((iD) => growProtrusion(iD, halfWidthMM)).filter((x): x is string => !!x).flatMap((x) => toClipRings(x)),
        FillRule.NonZero, 6,
      )
      const finish = vFloorFinish(floorRings, plugDs, halfWidthMM, params.vFloorAll ? Infinity : roughTool.diameterMM / 2,
        params.vFloorStepMM ?? DEFAULT_V_FLOOR_STEP_MM, totalDepthMM, params.safeHeightMM ?? 5, !params.vFloorSkipRest)
      pushAll(vcarveSegs, finish.loops)
      lap = finish.lap
    } catch (e) { skipTooSmall(e, 'socket floor finish') }

    const wallRegionD = subtractD(socketD, [vcarveIslandD, ...protrusionDs, ...plugDs])
    try {
      pushAll(vcarveSegs, await generateVCarve(wallRegionD ?? socketD, wallTool, {
        angleDeg: params.angleDeg, maxDepthMM: wallCapMM,
        islandDs: wallRegionD || !vcarveIslandD ? [] : [vcarveIslandD], safeHeightMM: params.safeHeightMM,
        // The exact floor's lap (vFloorFinish, below) runs the tip round the floor's outline,
        // which is where this band's skeleton sits at the cap: cut it once, not twice.
        skipCapped: exactFloor,
        // Only when the floor loops run: with them off, nothing else clears a corner's floor.
        bandFloorEdgeD: params.vFloorSkipRest ? undefined : vcarveIslandD ?? undefined,
      }))
    } catch (e) { skipTooSmall(e, 'socket wall V-carve') }

    // V-carve each protrusion's annular wall (nominal — clearance is on the socket only).
    // The annulus is fullWidth (2 × halfWidth) proud of the protrusion, which is easily
    // wider than the gap to whatever is next to it, so it is clipped to the socket and
    // differenced against everything else standing in it. Unclipped it carved a groove
    // outside the socket wall entirely, and shaved the tops off neighbouring protrusions.
    for (const iD of protrusionDs) {
      const islandVCarveOuterD = growProtrusion(iD, fullWidthMM)
      if (!islandVCarveOuterD) continue
      const clipped = intersectPathD(islandVCarveOuterD, socketD) ?? islandVCarveOuterD
      const bandD = subtractD(clipped, [iD, ...protrusionDs.filter(o => o !== iD), ...plugDs])
      try {
        // Same fallback as the socket wall: unclipped annulus rather than no wall.
        //
        // The cap is the socket wall's (`wallCapMM`). It was 2.5 × the socket depth everywhere,
        // because a medial-axis V-carve capped short of an edge's far end used to cut that
        // whole edge SHALLOW: the machine drives Z straight between the two emitted ends, and
        // only the far one was clamped. At a protrusion corner the skeleton runs out along the
        // bisector to fullWidth/(1 + sin α) — up to twice the depth a straight wall needs — so
        // starinstar.fkam, capped at the socket depth, left 1.4 mm of stock at all five points
        // of its inner star. generateVCarve now splits an edge where it crosses the cap, so the
        // law holds to the cap and the cut is flat beyond it, and the female caps at its floor
        // (see `exactFloor`). Cutting deeper here could not reach the protrusion anyway: a
        // V-carve's cut rises to zero at its own region boundary.
        pushAll(vcarveSegs, await generateVCarve(bandD ?? islandVCarveOuterD, wallTool, {
          angleDeg: params.angleDeg, maxDepthMM: wallCapMM,
          islandDs: bandD ? [] : [iD], safeHeightMM: params.safeHeightMM,
          skipCapped: exactFloor,
          bandFloorEdgeD: params.vFloorSkipRest ? undefined : islandVCarveOuterD,
        }))
      } catch (e) { skipTooSmall(e, 'protrusion wall V-carve') }
    }

    // Last, the walls with the tip ON the floor — see vFloorFinish.
    pushAll(vcarveSegs, lap)

    if ((only === 'vbit' ? vcarveSegs.length : pocketSegs.length + vcarveSegs.length) === 0)
      throw new GeometryTooSmallError('Inlay socket is too small for the selected tools')
    return { endmillSegs: pocketSegs, vbitSegs: vcarveSegs }
  }

  // ── End-mill walls: round corners, raster pocket, step-down finish contours. ──
  const safeZ = params.safeHeightMM ?? 5
  const finishR = wallTool.diameterMM / 2
  const c = params.clearanceMM
  const passes = zPasses(totalDepthMM, params.stepDownMM)

  // Round corners so the finish bit reaches convex corners.
  const roundedD = roundCornersForEndmill(boundaryD, wallTool.diameterMM + CORNER_ROUND_EXTRA_MM)
  // Socket wall = rounded outline grown outward by clearance (clearance lives on the
  // socket only). The pocket grows itself by clearance via finishAllowanceMM = −c (done
  // per-ring inside generatePocket, so self-intersecting boundaries stay intact rather
  // than merging). The finish contour is the wall offset inward by the tool radius:
  // offset(roundedD, c − finishR) — a net inward offset for normal clearances, so it
  // doesn't merge self-intersecting loops either.
  const finishContourD = offsetPathRound(roundedD, c - finishR)
  if (!finishContourD) throw new GeometryTooSmallError('Inlay socket is too small for the selected tools')

  // Protrusions: rounded; pre-grown by clearance so the pocket's −c allowance nets back
  // to nominal (clearance stays on the socket, not the protrusion). Finish-contoured
  // with the tool running finishR outside the nominal protrusion.
  const pocketIslandDs: string[] = []
  const protrusionFinishDs: string[] = []
  for (const iD of protrusionDs) {
    const roundedIsland = roundCornersForEndmill(iD, wallTool.diameterMM + CORNER_ROUND_EXTRA_MM)
    pocketIslandDs.push(c !== 0 ? (offsetPathRound(roundedIsland, c) ?? roundedIsland) : roundedIsland)
    const contour = offsetPathRound(roundedIsland, finishR)
    if (contour) protrusionFinishDs.push(contour)
  }
  // Plugs: kept out of the pocket, no finish contour — their wall is their own op's.
  for (const pD of plugDs) {
    const roundedPlug = roundCornersForEndmill(pD, wallTool.diameterMM + CORNER_ROUND_EXTRA_MM)
    pocketIslandDs.push(c !== 0 ? (offsetPathRound(roundedPlug, c) ?? roundedPlug) : roundedPlug)
  }

  const endmillSegs: MotionSegment[] = []
  try {
    pushAll(endmillSegs, pocketFloor(roundedD, roughTool, {
      strategy, depthMM: totalDepthMM, stepDownMM: params.stepDownMM,
      stepoverPercent: params.stepoverPercent, direction: 'climb',
      islandDs: pocketIslandDs, angle: 0, safeHeightMM: params.safeHeightMM,
      finishAllowanceMM: -c, rampIn: params.rampIn,
    }, params.floorStrategy ?? 'raster'))
  } catch (e) { skipTooSmall(e, 'socket clearing') }

  const wallRampLen = params.rampIn ? 2 * wallTool.diameterMM : undefined
  const vbitSegs: MotionSegment[] = []
  for (const pts of getOuters(finishContourD)) addContourStack(pts, passes, vbitSegs, safeZ, wallRampLen)
  for (const cD of protrusionFinishDs)
    for (const pts of getOuters(cD)) addContourStack(pts, passes, vbitSegs, safeZ, wallRampLen)

  if (endmillSegs.length === 0 && vbitSegs.length === 0)
    throw new GeometryTooSmallError('Inlay socket is too small for the selected tools')
  return { endmillSegs, vbitSegs }
}

// PLUG. Frees a raised feature, with no clearance (the plug stays nominal). For a V-bit
// the outline is traced (tip on path) and the surrounding stock freed by a roughing
// release profile; for an end mill a single outside finish profile forms the wall and
// frees the plug at once. vbitSegs = wall/finish-tool passes, endmillSegs = roughing.
// Where a V-cutter rides to form a PLUG's wall: how far OUTSIDE the plug's line its axis
// runs, and how far below the mating plane its tip goes.
//
// The socket's wall is V-carved, which places the tool so its cone passes through the
// outline at the face — the socket is the true cone, whatever is on the tip. The plug's wall
// has to be that same cone. A V-bit gets it with its apex on the line at the mating plane.
// A taper does not: its cone is tangent to a tip ball, and extended it meets the axis
// vConeOffsetMM BELOW the ball's bottom (2.4 mm for a 1 mm tip at 10° a side), so with the
// ball on the line the whole cone stands off·tanθ inside it. The plug came out 0.42 mm
// narrow all the way up its wall, and the joint stood open 2.9 mm deep round every edge —
// a surface gap round the whole plug, on a plain square.
//
// So the ball's TANGENT point rides the line at the mating plane instead: the axis r·cosθ
// outside it and the tip r(1 − sinθ) below it, which is exactly where the cone begins. From
// there up the wall is the socket's cone. The extra depth is in the male's background,
// beside the plug, which is above the finished face once the boards are together — planed
// away with the rest of the male's back. A V-bit (r = 0) rides exactly as before.
function plugTrace(wg: WallGeom): { outsetMM: number; extraDepthMM: number } {
  if (wg.tipR <= 0) return { outsetMM: 0, extraDepthMM: 0 }
  const sec = Math.sqrt(1 + wg.tanHalf * wg.tanHalf)
  return { outsetMM: wg.tipR / sec, extraDepthMM: wg.tipR * (1 - wg.tanHalf / sec) }
}

// THE PLUG'S RIDGE, cut down to a taper's groove. plugTrace makes every plug wall the
// socket's cone — right wherever the socket has a floor. Where it has none (a stroke the bit
// spans wall to wall) the socket is a plain V-carve, and on a taper its bottom is the tip
// BALL: the groove is vConeOffsetMM shallower than its own cone walls would meet. The plug's
// two walls do meet there, so its ridge stood that much proud of the groove — 3 mm of
// interference on a 12 mm Roboto ABO, worst exactly on each stroke's centreline. (With the
// tip on the line, as the plug used to be traced, the ridge happened to come out the
// groove's depth, and the walls were 0.4 mm narrow instead; a V-bit has neither problem.)
//
// So the socket's own V-carve is run over the plug and turned about the mating plane: where
// it put the tip h deep, this puts the tip at −D + h, which takes the ridge down to the
// groove. Lowered by 2·r(1 − sinθ) more, because within r·cosθ of the centreline the groove
// is the ball's curve, the plug's cut is the same curve the other way up, and the wall trace
// does not reach in there; twice the ball's depth at that radius clears it. Never below the
// mating plane, which would be a hole in the face. Wherever the groove is deeper than the
// plug is tall (h ≥ D + that margin) it cuts nothing, so a shape with a floor is untouched.
// All the extra it removes sits at the bottom of the socket, under the glue.
//
// It also runs the tip ON the line round every sharp INWARD corner of the plug's outline (a
// B's waist): the cone trace rides outside the line, and at such a corner its path cannot
// get near enough, leaving a sliver of plug a ball wide and a cone-offset tall that the
// socket's corner cuts straight through (2.5 mm proud on a 30 mm B). On the line the tip
// cuts at least the socket's cone everywhere beside it.
const PLUG_CORNER_MIN_TURN_DEG = 30
const PLUG_FACE_KEEP_MM = 0.25
async function plugRidgeTrim(
  outerDs: string[], holeDs: string[], tool: Tool, wg: WallGeom, params: InlayParams,
): Promise<MotionSegment[]> {
  if (wg.tipR <= 0) return []
  const D = params.pocketDepthMM
  const safeZ = params.safeHeightMM ?? 5
  const margin = 2 * plugTrace(wg).extraDepthMM
  const out: MotionSegment[] = []

  const solidD = holeDs.length ? subtractD(outerDs.join(' '), holeDs) : outerDs.join(' ')
  if (solidD) {
    try {
      const carve = await generateVCarve(solidD, tool, {
        angleDeg: params.angleDeg, maxDepthMM: D + margin, islandDs: [], safeHeightMM: params.safeHeightMM,
      })
      // Where the groove is shallow (the ends of a stroke, a corner's bisector) the margin
      // would take the tip to the mating plane and leave the plug no height at all — a
      // pinhole in the face at every corner of a plain square. The plug is never cut lower
      // there than the groove itself is deep, up to PLUG_FACE_KEEP_MM.
      const turned = carve.map((g) => {
        if (g.z > 1e-9) return g
        const h = -g.z
        return { ...g, z: Math.min(0, -D + Math.max(h - margin, Math.min(h, PLUG_FACE_KEEP_MM))) }
      })
      if (turned.some((g) => !g.rapid && g.z < -1e-3)) pushAll(out, turned)
    } catch (e) { skipTooSmall(e, 'plug ridge trim') }
  }

  // Sharp inward corners of the plug: on an outer ring (CCW, plug inside) a right turn; on a
  // hole (CCW, plug outside) a left one. At each, the tip runs ON the line for a stretch
  // either side — the old trace, locally. The cone trace rides an outset outside the line,
  // and at an inward corner its path cannot come nearer the corner than that, nor nearer
  // the edges for a while either side of it: a single plunge on the corner cleared the
  // corner and left plug standing 0.6–1 mm along each edge (up to 1.9 mm proud on a WAVE's
  // W/A join). How far: until the outset trace is back within reach of the line — the
  // outset over tan of half the corner's turn, plus the ball's width.
  const trace = plugTrace(wg)
  const minTurn = Math.sin(PLUG_CORNER_MIN_TURN_DEG * Math.PI / 180)
  const corners = (d: string, plugInside: boolean) => getOuters(d).flatMap((ring) => {
    // Consecutive repeats dropped first: a font's outline can carry the SAME point twice at
    // exactly the corner that matters (a 30 mm B's waist), and a zero-length edge hid the turn.
    const pts = ccwOpenRing(ring).filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-6)
    const n = pts.length, hits: Pt2[][] = []
    // Walk `len` along the ring from vertex i, forwards (dir 1) or backwards (-1).
    const walk = (i: number, dir: 1 | -1, len: number): Pt2[] => {
      const path: Pt2[] = []
      let k = i, left = len
      while (left > 1e-9 && path.length < n) {
        const a = pts[k], b = pts[(k + dir + n) % n]
        const l = Math.hypot(b[0] - a[0], b[1] - a[1])
        if (l >= left) { path.push([a[0] + (b[0] - a[0]) * left / l, a[1] + (b[1] - a[1]) * left / l]); break }
        path.push(b); left -= l; k = (k + dir + n) % n
      }
      return path
    }
    for (let i = 0; i < n; i++) {
      const a = pts[(i + n - 1) % n], b = pts[i], c = pts[(i + 1) % n]
      const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1]
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy)
      if (lu < 1e-9 || lv < 1e-9) continue
      const sinTurn = (ux * vy - uy * vx) / (lu * lv)
      if (!(plugInside ? sinTurn < -minTurn : sinTurn > minTurn)) continue
      const turn = Math.atan2(Math.abs(ux * vy - uy * vx), ux * vx + uy * vy)
      const reach = trace.outsetMM / Math.max(0.05, Math.tan((Math.PI - turn) / 2)) + wg.tipR
      hits.push([...walk(i, -1, reach).reverse(), b, ...walk(i, 1, reach)])
    }
    return hits
  })
  for (const line of [...outerDs.flatMap((d) => corners(d, true)), ...holeDs.flatMap((d) => corners(d, false))]) {
    const [x0, y0] = line[0]
    out.push({ x: x0, y: y0, z: safeZ, rapid: true })
    let forward = true
    for (const z of zPasses(D, params.stepDownMM)) {
      const run = forward ? line : [...line].reverse()
      out.push({ x: run[0][0], y: run[0][1], z, rapid: false })
      for (const [x, y] of run.slice(1)) out.push({ x, y, z, rapid: false })
      forward = !forward
    }
    const [xe, ye] = forward ? line[0] : line[line.length - 1]
    out.push({ x: xe, y: ye, z: safeZ, rapid: true })
  }
  return out
}

function outerCut(boundaryD: string, roughTool: Tool, wallTool: Tool | null, params: InlayParams): InlaySplitResult {
  const safeZ = params.safeHeightMM ?? 5
  const passes = zPasses(params.pocketDepthMM, params.stepDownMM)

  // No finish tool: free the plug with a single flat-walled outside profile cut by the
  // roughing end mill itself (corners rounded to its radius). Segments go in endmillSegs.
  if (wallTool === null) {
    const r = roughTool.diameterMM / 2
    const roundedD = roundCornersForEndmill(boundaryD, roughTool.diameterMM + CORNER_ROUND_EXTRA_MM)
    const outsideProfileD = offsetPathRound(roundedD, r)
    const endmillSegs: MotionSegment[] = []
    const rampLen = params.rampIn ? 2 * roughTool.diameterMM : undefined
    if (outsideProfileD)
      for (const outer of getOuters(outsideProfileD)) addContourStack(outer, passes, endmillSegs, safeZ, rampLen)
    return { vbitSegs: [], endmillSegs }
  }

  if (!isVCutter(wallTool)) {
    // End mill: round corners, then one outside profile (finishR outside the wall).
    const finishR = wallTool.diameterMM / 2
    const roundedD = roundCornersForEndmill(boundaryD, wallTool.diameterMM + CORNER_ROUND_EXTRA_MM)
    const outsideProfileD = offsetPathRound(roundedD, finishR)
    const vbitSegs: MotionSegment[] = []
    const rampLen = params.rampIn ? 2 * wallTool.diameterMM : undefined
    if (outsideProfileD)
      for (const outer of getOuters(outsideProfileD)) addContourStack(outer, passes, vbitSegs, safeZ, rampLen)
    return { vbitSegs, endmillSegs: [] }
  }

  // V-cutter: trace the outline + roughing release profile to free the plug. Ridden so the
  // CONE meets the outline at the mating plane (plugTrace) — the tip itself for a V-bit, the
  // ball's tangent point for a taper.
  const trace = plugTrace(wallGeom(wallTool, params.angleDeg))
  const traceD = trace.outsetMM > 0 ? (offsetPathRound(boundaryD, trace.outsetMM) ?? boundaryD) : boundaryD
  const tracePasses = trace.extraDepthMM > 0 ? zPasses(params.pocketDepthMM + trace.extraDepthMM, params.stepDownMM) : passes
  const vbitSegs: MotionSegment[] = []
  for (const pts of getOuters(traceD)) addContourStack(pts, tracePasses, vbitSegs, safeZ)
  const endmillSegs: MotionSegment[] = []
  const releaseD = offsetPathD(boundaryD, roughTool.diameterMM / 2)
  const rampLen = params.rampIn ? 2 * roughTool.diameterMM : undefined
  if (releaseD) for (const outer of getOuters(releaseD)) addContourStack(outer, passes, endmillSegs, safeZ, rampLen)
  return { vbitSegs, endmillSegs }
}

/**
 * Female socket = insideClear(outline, islands): pocket the interior and form the walls
 * (V-bit V-carve or end-mill finish contour), leaving any islands standing as protrusions.
 * `endmill` is the roughing tool, `vbit` the wall tool (its .type selects the wall method).
 * `vbit === null` skips the wall pass entirely → a plain flat-walled roughing-only socket.
 */
/**
 * Both halves of an inlay bound a REGION — the socket is a pocket, the plug is the
 * solid that fills it — so an open path is meaningless to either. Checked once at each
 * entry point, before `splitRegions` closes everything implicitly, and covering the
 * islands too: an open island is a hole of the wrong shape in one half and a
 * protrusion of the wrong shape in the other, and the pair then cannot seat.
 */
function requireClosedInlay(d: string, params: InlayParams, half: 'socket' | 'plug'): void {
  const cut = `an inlay ${half}`
  const remedy = 'Close the path — an inlay needs a shape with an inside and an outside.'
  requireClosedSubpaths(flattenPath(d, 0.05), { cut, remedy })
  for (const iD of params.islandDs) {
    requireClosedSubpaths(flattenPath(iD, 0.05), { cut, noun: 'Island path', remedy })
  }
}

export async function generateInlayFemale(
  d: string,
  endmill: Tool,
  vbit: Tool | null,
  params: InlayParams
): Promise<InlaySplitResult> {
  requireClosedInlay(d, params, 'socket')
  const regions = splitRegions(d)

  // Text with a V-bit: plain VCarve over the whole path (the VCarve alone forms the
  // socket; no flat pocket). Depth at full engagement = r / tan(half). Paired with the
  // raised-prism male, so both halves must agree on when this fires — see the note on
  // MULTI_REGION_IS_TEXT.
  if (vbit && isVCutter(vbit) && readsAsText(regions, vbit, params)) {
    const wg = wallGeom(vbit, params.angleDeg)
    const vbitSegs = await generateVCarve(growTextSocket(regions, params.clearanceMM) ?? d, vbit, {
      angleDeg: params.angleDeg,
      maxDepthMM: wg.maxDepthMM,
      islandDs: params.islandDs,
      safeHeightMM: params.safeHeightMM,
    })
    if (!vbitSegs.length) throw new GeometryTooSmallError('Inlay socket is too small for the selected tools')
    return { vbitSegs, endmillSegs: [] }
  }

  // One socket per region: the outline, with its own holes plus any selected islands
  // standing as protrusions. A region too small for the tools is skipped rather than
  // failing the operation — the same treatment the male gives its islands — but if that
  // leaves nothing at all the caller still hears about it.
  const out: InlaySplitResult = { vbitSegs: [], endmillSegs: [] }
  const boundaries = boundariesOf(d, regions, params.islandDs)
  let lastErr: unknown = null
  for (const { boundaryD, islandDs } of boundaries) {
    try {
      const r = await insideClear(boundaryD, islandDs, endmill, vbit, params, [], true)
      pushAll(out.vbitSegs, r.vbitSegs)
      pushAll(out.endmillSegs, r.endmillSegs)
    } catch (e) {
      if (boundaries.length === 1 || !(e instanceof GeometryTooSmallError)) throw e
      addNote({ kind: 'subcut-skipped', short: 'Inlay: a socket region too small to cut' })
      lastErr = e
    }
  }
  if (out.vbitSegs.length === 0 && out.endmillSegs.length === 0)
    throw (lastErr ?? new Error('Inlay socket is too small for the selected tools'))
  return out
}

// ─── Flat-bottomed V-carve ───────────────────────────────────────────────────

export interface FlatVCarveParams {
  angleDeg: number       // V-bit included angle (from the tool)
  maxDepthMM: number     // the FLAT depth, below the surface the carve starts on
  islandDs: string[]
  stepDownMM: number     // the end mill's
  stepoverPercent: number
  rampIn?: boolean
  safeHeightMM?: number
  // The surface the carve starts on (≤ 0; a pocket floor). Every cutting Z is shifted down
  // by it; moves at safe height stay there.
  startZMM?: number
  // The V-bit's loops on the floor the end mill cannot reach: their spacing (absent →
  // DEFAULT_V_FLOOR_STEP_MM), or none at all (skipVFloor — the walls are still lapped, and
  // a floor narrower than the end mill is left as the V-bit's walls leave it).
  vFloorStepMM?: number
  skipVFloor?: boolean
  // How the end mill clears the floor. Absent → 'raster', as every op saved before the
  // choice existed was cut.
  floorStrategy?: FloorStrategy
  // The V-BIT's passes (cam/depthPasses); the end mill has its own step-down. Absent = one.
  passes?: DepthPasses
}

/**
 * A V-CARVE WITH A FLAT BOTTOM, cleared by an end mill — what a plain medial-axis carve of
 * a shape wider than the V-bit cannot do: capped at Max Depth it rides the skeleton flat
 * at the cap and leaves everything between the skeleton and the floor's edge standing.
 *
 * It is the female inlay's socket with no fit gap and no glue line: the end mill pockets
 * everything more than a V-bit half-width (at the flat depth) in from the walls, and the
 * V-bit forms the sloped walls down to that floor and finishes the floor's corners the end
 * mill cannot reach (insideClear's exact floor — never below it, unlike a plug's holes).
 * Narrow parts of the shape get no floor and are carved by the V-bit alone, exactly as an
 * ordinary V-carve would carve them.
 *
 * With `endmill` null the V-bit clears the whole floor itself: its floor loops
 * (vFloorFinish) cover all of it, so a small area needs no tool change. That is one
 * operation, the 'vbit' half; the end mill's is empty.
 *
 * The two tools are two operations, so each call returns ONE tool's passes: `only` says
 * which. A shape (or region) entirely too narrow for a floor gives the end mill nothing —
 * an empty result, not an error.
 */
export async function generateFlatVCarve(
  d: string,
  endmill: Tool | null,
  vbit: Tool,
  params: FlatVCarveParams,
  only: 'endmill' | 'vbit',
): Promise<MotionSegment[]> {
  const cut = 'a v-carve'
  const remedy = 'Close the path, or carve the stroke with a centerline Profile.'
  requireClosedSubpaths(flattenPath(d, 0.05), { cut, remedy })
  for (const iD of params.islandDs) requireClosedSubpaths(flattenPath(iD, 0.05), { cut, noun: 'Island path', remedy })
  if (!isVCutter(vbit)) throw new Error('V-Carve requires a V-bit or taper tool')
  if (!(params.maxDepthMM > 0)) throw new Error('V-Carve depth must be greater than zero')

  const inlayParams: InlayParams = {
    angleDeg: params.angleDeg, pocketDepthMM: params.maxDepthMM,
    stepDownMM: params.stepDownMM, stepoverPercent: params.stepoverPercent,
    glueLineMM: 0, clearanceMM: 0, islandDs: params.islandDs,
    rampIn: params.rampIn, safeHeightMM: params.safeHeightMM,
    vFloorStepMM: params.vFloorStepMM, vFloorSkipRest: !!endmill && params.skipVFloor, vFloorAll: !endmill,
    floorStrategy: params.floorStrategy,
  }
  if (!endmill && only === 'endmill') return []
  let out: MotionSegment[] = []
  const boundaries = boundariesOf(d, splitRegions(d), params.islandDs)
  let lastErr: unknown = null
  for (const { boundaryD, islandDs } of boundaries) {
    try {
      const r = await insideClear(boundaryD, islandDs, endmill ?? vbit, vbit, inlayParams, [], true, only)
      pushAll(out, only === 'endmill' ? r.endmillSegs : r.vbitSegs)
    } catch (e) {
      if (boundaries.length === 1 || !(e instanceof GeometryTooSmallError)) throw e
      addNote({ kind: 'subcut-skipped', short: 'V-Carve: a region too small to cut' })
      lastErr = e
    }
  }
  if (only === 'vbit' && out.length === 0)
    throw (lastErr ?? new GeometryTooSmallError('V-Carve: the shape is too small for the selected tools'))

  // The V-bit's path in two parts (cam/vcarveWall): the clearing first — its loops and bands
  // as one path wherever it can stay down, ordered from the ground farthest from the drawn
  // outline out (cam/vcarveRuns) — then the moves that form the wall, last, as one continuous
  // walk per connected wall, so no lift or re-entry lands on the finished edge.
  if (only === 'vbit') {
    const wg = wallGeom(vbit, params.angleDeg)
    const safe = params.safeHeightMM ?? 5
    const outline = [d, ...params.islandDs].flatMap((s) => flattenPath(s, 0.05)).filter((r) => r.length >= 3)
    // The outline AS THE CARVE WAS MADE FROM IT (flattened at 0.05 mm, like every generator
    // here), not the true curve: a lap round a curved lobe follows that polygon, and against a
    // finer flattening every other point stood 0.03–0.05 mm off the wall — past WALL_TOL_MM — so
    // a heart's curved lap fell to the clearing and its wall came out in pieces.
    const dist = outlineDistance(outline)
    const { clearing, wall } = separateWall(out, wg.tanHalf, wg.tipR, safe, dist)
    const cleared = clearing.some((s) => !s.rapid) ? joinVCarveRuns(clearing, wg.tanHalf, wg.tipR, safe, outline, wall, !endmill) : []
    // The clearing ends with a lift; the wall may carry straight on from where it stood instead.
    if (cleared.length && cleared[cleared.length - 1].rapid) cleared.pop()
    const end = cleared.length ? cleared[cleared.length - 1] : null
    const all: [MotionSegment, MotionSegment][] = [...wall]
    for (let i = 1; i < cleared.length; i++) if (!cleared[i].rapid && !cleared[i - 1].rapid) all.push([cleared[i - 1], cleared[i]])
    out = [...cleared, ...walkWall(wall, safe, dist, end, linkTest(all, wg.tanHalf, wg.tipR))]
  }

  // Down onto the surface the carve starts from. Moves at safe height (and tool-change
  // markers) stay where they are; everything below it is relative to the start surface.
  const dz = params.startZMM ?? 0
  const safeZ = params.safeHeightMM ?? 5
  const placed = dz === 0 ? out : out.map((s) => s.toolChange || s.z >= safeZ - 1e-9 ? s : { ...s, z: s.z + dz })
  // Each pass stays down along what an earlier one finished: the wall is one pass at every depth.
  return only === 'vbit' ? inDepthPasses(placed, params.passes, dz, safeZ, true) : placed
}

// ─── Male plug ────────────────────────────────────────────────────────────────

export interface InlaySplitResult {
  vbitSegs: MotionSegment[]
  endmillSegs: MotionSegment[]
}

/**
 * Male text-plug algorithm — Virtual Z-Plane Shift.
 *
 * Called for multi-subpath paths (text, multi-letter shapes) where each letter
 * subpath acts as a raised prism on the plug face.
 *
 * Core principle:
 *   The V-carve runs directly on each letter boundary (not inverted), with the bit
 *   apex on the MATING plane — plugDepth below the male board's face — so the wall it
 *   leaves is the exact cone complement of the female's V-carved wall.
 *
 *   Z = plugDepthMM   (constant, every letter, every point on its boundary)
 *
 * The end mill clears the recessed background (bbox minus letter outers) to
 * pocketDepthMM, pockets any letter counters (e.g. inside of 'O') to the same
 * depth, and profiles the bounding-box perimeter to free the plug from stock.
 * glueLineMM is not applied to the male plug — it only affects the female socket,
 * and neither is clearanceMM (the socket carries the whole fit gap).
 *
 * ── Why the depth is constant ────────────────────────────────────────────────────
 * Write both boards top-referenced, with s = distance INSIDE the letter and D = the
 * plug depth. The female is a V-carve, F = −min(s/tan(θ/2), Dmax). Tracing the male's
 * outline with the tip at −Z leaves M = min(0, −Z + s/tan(θ/2)) inside the letter and
 * −D outside it, once the background pocket has run. Turning the board over, the two
 * solids may not overlap: F + M + D ≤ 0. At Z = D that is an identity — 0 on every
 * wall and on the land outside the letters, negative (a harmless void) only where the
 * socket is deeper than the plug can reach. So the plug does fit a V-carve, exactly.
 *
 * Any other Z is a straight loss:
 *   Z > D  undercuts the plug by (Z−D)·tan(θ/2) per side and sinks a moat around each
 *          letter deeper than the background, so the boards cannot even meet at the
 *          face. A stroke narrower than 2(Z−D)·tan(θ/2) is cut away completely.
 *   Z < D  leaves the plug (D−Z) proud — it wedges, and you plane it flush. Recoverable,
 *          which is why the V-bit's reach clamp below errs in that direction.
 *
 * This used to run Z = modalMATradius/tan(θ/2), i.e. the female's own depth rule. On
 * scratch/abcdefg.fkam that put Z at 3.5–4.0 mm against a D of 2 mm: 38% of the
 * footprint cut up to 1.85 mm too deep, every 3.2 mm stroke reduced to 1.5 mm, and a
 * 1 mm-deep moat round every letter. It read as "no interference" in the fit audit
 * because an undersized plug never interferes — it just rattles.
 */
async function generateInlayMaleText(
  d: string,
  profileTool: Tool,
  vbitTool: Tool,
  params: InlayParams,
): Promise<InlaySplitResult> {
  const safeZ = params.safeHeightMM ?? 5
  // The operation's shared axis, as the outline route uses — so a cut-out band computed
  // about it (plugCutoutD) lands round these letters.
  const workingD = params.mirrorX ? mirrorPathDAbout(d, params.mirrorAxisX ?? centerX(d) ?? 0) : d

  const wg = wallGeom(vbitTool, params.angleDeg)

  // Z_max: depth when the bit is fully engaged at its widest cutting radius. Below it
  // the wall would be cut by the shank, not the flute, so the plug depth is clamped to
  // it — leaving the plug proud rather than undersized (see the note above).
  const vbitMaxDepthMM = wg.maxDepthMM
  const wallDepthMM = Math.min(params.pocketDepthMM, vbitMaxDepthMM)

  // Split into per-letter regions (outer ring + intrinsic counter-holes like 'O', 'A').
  const regions = splitRegions(workingD)
  if (regions.length === 0) throw new Error('Text path produced no letter regions')

  const letterOuterDs  = regions.map(r => r.outerD)
  const letterCounterDs = regions.flatMap(r => r.islandDs)

  // Compute bounding box of all letter outer rings.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const od of letterOuterDs) {
    for (const sub of flattenPath(od, 0.05)) {
      for (const [x, y] of sub) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  if (!isFinite(minX)) throw new Error('Cannot compute bounding box for text path')

  // Margin: wide enough for the bit at max engagement + end mill diameter clearance.
  const margin = Math.max(wg.halfWidthAt(vbitMaxDepthMM) * 2, profileTool.diameterMM, 2.0)
  minX -= margin; minY -= margin; maxX += margin; maxY += margin

  // Bounding box polygon (CCW in CNC Y-up).
  const bboxPts: Pt2[] = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]
  const bboxD = ptsToD(bboxPts)

  const vbitSegs: MotionSegment[] = []
  const endmillSegs: MotionSegment[] = []

  // ── V-bit pass ─────────────────────────────────────────────────────────────
  // Trace every letter boundary — the outer ring and each counter — with the tip on the
  // mating plane, forming the raised prism's bevelled wall. Counters get the same trace:
  // a counter is a hole in the plug that receives the female's standing protrusion, and
  // its wall slopes the same way for the same reason. Stepped down like every other
  // contour stack, since a 60° bit at full plug depth is 2.3 mm of engagement in one bite.
  // Ridden as outerCut rides it (plugTrace): outward of the plug, which is out of a letter's
  // outer ring and INTO each counter. A taper's letters are then trimmed down to the socket's
  // ball-bottomed groove (plugRidgeTrim) — text-route letters have no socket floor at all.
  const trace = plugTrace(wg)
  const wallPasses = zPasses(wallDepthMM + trace.extraDepthMM, params.stepDownMM)
  const ridden = (ringD: string, sign: 1 | -1) =>
    trace.outsetMM > 0 ? (offsetPathRound(ringD, sign * trace.outsetMM) ?? ringD) : ringD
  for (const r of regions) {
    for (const pts of getOuters(ridden(r.outerD, 1))) addContourStack(pts, wallPasses, vbitSegs, safeZ)
    for (const iD of r.islandDs)
      for (const pts of getOuters(ridden(iD, -1))) addContourStack(pts, wallPasses, vbitSegs, safeZ)
    pushAll(vbitSegs, await plugRidgeTrim([r.outerD], r.islandDs, vbitTool, wg, { ...params, pocketDepthMM: wallDepthMM }))
  }

  // ── V-bit letter relief ────────────────────────────────────────────────────
  // One plunge per patch inside a letter's bounding box the roughing cutter cannot reach — see
  // letterReliefPlunges for the depth law that keeps these off the plug wall, and for why
  // the search is confined to the letters' own bounding boxes.
  for (const p of letterReliefPlunges(
    letterOuterDs, letterCounterDs,
    profileTool.diameterMM / 2, wallDepthMM, wg, vbitMaxDepthMM,
  )) {
    vbitSegs.push({ x: p.x, y: p.y, z: safeZ, rapid: true })
    vbitSegs.push({ x: p.x, y: p.y, z: p.z, rapid: false })
    vbitSegs.push({ x: p.x, y: p.y, z: safeZ, rapid: true })
  }

  // ── End mill background pocket ──────────────────────────────────────────────
  // Clear the background (inside bboxD, outside letter outer rings) to inlay depth.
  // generatePocket automatically respects the tool radius when approaching islands.
  // ONE strategy for the same reason as the socket in insideClear — raster, or contour per
  // `floorStrategy` (pocketFloor): this background is the mating face of the plug, and a
  // wedge of stock left at a strategy seam holds the whole letter block off the female.
  try {
    // With a cut-out band, the background is everything inside it — the user frees the
    // piece along the band with a profile of their own. Without one, the invented box.
    pushAll(endmillSegs, pocketFloor(params.bandD ?? bboxD, profileTool, {
      strategy:       'raster',
      depthMM:        params.pocketDepthMM,
      stepDownMM:     params.stepDownMM,
      stepoverPercent: params.stepoverPercent,
      direction:      'climb',
      islandDs:       letterOuterDs,
      angle:          0,
      safeHeightMM:   params.safeHeightMM,
      rampIn:         params.rampIn,
    }, params.floorStrategy ?? 'raster'))
  } catch (e) { skipTooSmall(e, 'plug background clearing') }

  // ── End mill counter pockets ────────────────────────────────────────────────
  // Letter counters (e.g. the void inside 'O') must be recessed to inlay depth
  // so they match the female socket's protruding counter islands. Island-free and small,
  // so a raster over the whole counter is both the simplest and the most complete answer.
  for (const counterD of letterCounterDs) {
    try {
      pushAll(endmillSegs, pocketFloor(counterD, profileTool, {
        strategy:       'raster',
        depthMM:        params.pocketDepthMM,
        stepDownMM:     params.stepDownMM,
        stepoverPercent: params.stepoverPercent,
        direction:      'climb',
        islandDs:       [],
        angle:          0,
        safeHeightMM:   params.safeHeightMM,
        rampIn:         params.rampIn,
      }, params.floorStrategy ?? 'raster'))
    } catch (e) { skipTooSmall(e, 'counter clearing') }
  }

  // ── Release profile ─────────────────────────────────────────────────────────
  // Profile the bounding box perimeter to inlay depth to free the plug from stock.
  //
  // Offset by HALF a radius, not a full one. At a full radius the cutter's edge only just
  // touches the bbox line, so it never reaches the four fillets the background pocket has
  // to leave standing in the blank's own corners — a round tool cannot get into a square
  // corner, and those lumps sit at full height on the mating face and hold the whole plug
  // off the female. Coming in half a radius sweeps everything within R/2 of each wall, and
  // a 90° corner fillet only reaches R(1−1/√2) ≈ 0.29 R from either wall, so it goes
  // completely. The blank simply ends up R/2 smaller all round, which costs nothing: this
  // rectangle is one this function invented to carry the letters, not part of the design.
  //
  // Not with a cut-out band: the user's profile of the band frees the piece, and the band
  // is a hull grown by 1.5 cutters with round joins, so its corners are wider than the
  // cutter and the background pocket leaves no fillets in them to sweep.
  const releaseOffset = profileTool.diameterMM / 4
  const releaseD = params.bandD ? null : offsetPathD(bboxD, releaseOffset)
  if (releaseD) {
    const releasePasses = zPasses(params.pocketDepthMM, params.stepDownMM)
    const rampLen = params.rampIn ? 2 * profileTool.diameterMM : undefined
    for (const pts of getOuters(releaseD)) {
      addContourStack(pts, releasePasses, endmillSegs, safeZ, rampLen)
    }
  }

  if (vbitSegs.length === 0 && endmillSegs.length === 0)
    throw new GeometryTooSmallError('Inlay text plug is too small for the selected tools')
  return { vbitSegs, endmillSegs }
}

/**
 * Male plug = outerCut(outer boundary) + insideClear(each island).
 *   - The border is a plug: V-carve the outline + end-mill release profile (outerCut).
 *   - Each island is a hole = a socket that receives the mating female protrusion, so
 *     it's an inside-clear (the same primitive the female socket uses).
 * This is the female operation with the solid side flipped on every boundary.
 *
 * Multi-subpath paths (text) use the Virtual Z-Plane Shift algorithm (generateInlayMaleText),
 * which treats letters as raised prisms cut from a bounding box.
 *
 * Returns segments split by tool so callers can create one operation per tool, enabling
 * all V-bit passes to run before any end mill passes (one tool change total).
 */
export async function generateInlayMale(
  d: string,
  profileTool: Tool,
  vbitTool: Tool | null,
  params: InlayParams
): Promise<InlaySplitResult> {
  requireClosedInlay(d, params, 'plug')
  // Text with a V-bit: Virtual Z-Plane Shift (raised-letter prisms). Gated the same way
  // as the female's V-carve socket — see MULTI_REGION_IS_TEXT.
  const regions = splitRegions(d)
  if (vbitTool && isVCutter(vbitTool) && readsAsText(regions, vbitTool, params)) {
    return generateInlayMaleText(d, profileTool, vbitTool, params)
  }

  // Turning the male board over is ONE rigid motion, so every path mirrors about the same
  // axis — the boundary's centre — not about its own.
  const mirrorAxis = params.mirrorX ? (params.mirrorAxisX ?? centerX(d)) : null
  const mirror = (s: string) => mirrorAxis === null ? s : mirrorPathDAbout(s, mirrorAxis)
  const vbitSegs: MotionSegment[] = []
  const endmillSegs: MotionSegment[] = []

  // SEVERAL PLUGS AND NO CUT-OUT: the wood between them has to come down too. Each plug's own
  // release ring frees only a cutter's width round it, and everything between the letters
  // stays at full height — once the board is turned over it lands on the female's face a
  // plug-depth short, and no letter reaches its socket. Lettering used to be spared that by
  // going the text route (letters on a cleared box) whatever its size; since the route is
  // chosen by stroke width, text with strokes wide enough for a floor comes here instead,
  // and a TEST at 40 mm left 516 mm² standing between and round its letters. So the plug
  // gets the cut-out the form would offer (plugCutoutD — the rubber band round them all),
  // cleared out to it below, and a release ring along it to free the piece, as the text
  // route does round its box. A user's own cut-out replaces all of this, as before.
  const autoBandD = !params.bandD && !params.fieldD && outerRingDs(d).length > 1
    ? plugCutoutD(d, profileTool.diameterMM, mirrorAxis) : null
  if (autoBandD) params = { ...params, bandD: autoBandD }

  // How far the hole's V-carved wall narrows over the plug depth: the CONE's run, D·tanθ —
  // not halfWidthAt(D), the tool's radius at that height. Those agree for a V-bit; a taper's
  // radius carries its ball's offset as well (off·tanθ, 0.42 mm for a 1 mm tip at 10°), and
  // a V-carved wall is the cone alone, so growing by the radius left every hole that much too
  // wide at the finished face — a ring of surface gap round each island. See plugTrace.
  const wallG = vbitTool && isVCutter(vbitTool) ? wallGeom(vbitTool, params.angleDeg) : null
  // How far the hole's V-carved wall narrows over the plug depth: the CONE's run, D·tanθ —
  // not halfWidthAt(D), the tool's radius at that height. Those agree for a V-bit; a taper's
  // radius carries its ball's offset as well (off·tanθ, 0.42 mm for a 1 mm tip at 10°), and
  // a V-carved wall is the cone alone, so growing by the radius left every hole that much too
  // wide at the finished face — a ring of surface gap round each island. See plugTrace.
  const halfWidthMM = wallG ? params.pocketDepthMM * wallG.tanHalf : 0

  // Each island is a hole in the plug that receives the mating female protrusion, so it's
  // an inside-clear. clearanceMM enlarges it so the protrusion fits (and its medial-axis
  // V-carve clears the tips a round end mill can't reach). glueLine belongs only to the
  // real female socket, not the male.
  //
  // The hole's boundary is the island grown by halfWidth, because the male's V-carve
  // reference plane is the MATING plane — halfWidth/tan = plugDepth below the male board's
  // face — not the face itself. insideClear puts its socket's top opening on the boundary
  // it is given and narrows it by halfWidth over the depth; pre-growing by halfWidth lands
  // the narrow end, at full depth, exactly on the island. That is the surface the female
  // protrusion's own wall mates with: the protrusion widens downward from the island line
  // at exactly the same rate the hole widens upward from it.
  //
  // Without the shift the hole was cut as if the island line lay on the male's FACE, so it
  // came out halfWidth too small at every depth and the plug jammed on the protrusion —
  // 4.65 mm of interference on a plain square-with-a-round-island at 5 mm deep.
  const islandPlugDs = params.islandPlugDs ?? []
  // Every ring this operation leaves standing as plug material, in the mirrored frame —
  // what the field clearance below has to machine around.
  const standingDs: string[] = []
  for (const { boundaryD, islandDs, extraFrom } of boundariesOf(d, regions, params.islandDs)) {
    standingDs.push(mirror(boundaryD))
    // Plug border: outer-cut (no clearance — the plug stays nominal).
    const border = outerCut(mirror(boundaryD), profileTool, vbitTool, params)
    // A taper's plug, cone-traced, stands taller than the socket where the socket has no
    // floor — trimmed to it here, with its sharp inward corners taken out (plugRidgeTrim).
    if (wallG) pushAll(vbitSegs, await plugRidgeTrim([mirror(boundaryD)], islandDs.map(mirror), vbitTool!, wallG, params))
    pushAll(vbitSegs, border.vbitSegs)
    // A V-bit plug's end-mill pass is only a RELEASE ring round it, to plug depth. With a
    // cut-out band the background is cleared out to the band instead (below), and the band's
    // own profile — the user's — frees the piece. A flat-walled plug's end-mill pass is its
    // WALL, and stays.
    if (!(params.bandD && vbitTool && isVCutter(vbitTool))) pushAll(endmillSegs, border.endmillSegs)

    for (let i = 0; i < islandDs.length; i++) {
      const islandD = mirror(islandDs[i])
      const holeD = halfWidthMM > 0 ? (offsetPathD(islandD, halfWidthMM) ?? islandD) : islandD
      // Paths nested inside this island are the next level's plugs; they stand in the hole
      // and their own male operation forms their walls. islandPlugDs is indexed against
      // params.islandDs, which starts at extraFrom here — a region's own holes are geometry,
      // not selected paths, so they never carry nested plugs.
      const plugDs = (i >= extraFrom ? islandPlugDs[i - extraFrom] ?? [] : []).map(mirror)
      try {
        // clearanceMM: 0 — the socket side carries the whole fit gap, and for this joint
        // that is the female's protrusion (shrunk in insideClear), not this hole. Growing
        // both would double the gap; growing this one alone would thin the plug that
        // surrounds it. glueLineMM: 0 for the same reason it always was — glue depth
        // belongs to the real socket floor, not to the male.
        const socket = await insideClear(holeD, [], profileTool, vbitTool,
          { ...params, glueLineMM: 0, clearanceMM: 0 }, plugDs)
        pushAll(vbitSegs, socket.vbitSegs)
        pushAll(endmillSegs, socket.endmillSegs)
        // A taper's hole is also TRACED, as the plug's outline is (plugTrace), into the hole:
        // the hole's V-carve puts the cone right at the male's face, but a hole narrow enough
        // to have no floor is V-carved with the tip ball at its bottom, too shallow at the
        // mating plane — the counter of a 12 mm B left the plug standing full height over the
        // protrusion's edge (3 mm of interference). Traced, the hole's wall is the protrusion's
        // cone from the mating plane up, whatever the width. A V-bit needs none of it.
        if (wallG && wallG.tipR > 0) {
          const trace = plugTrace(wallG)
          const ringD = offsetPathRound(islandD, -trace.outsetMM) ?? islandD
          const passes = zPasses(params.pocketDepthMM + trace.extraDepthMM, params.stepDownMM)
          for (const pts of getOuters(ringD)) addContourStack(pts, passes, vbitSegs, params.safeHeightMM ?? 5)
        }
      } catch (e) { skipTooSmall(e, 'plug hole') }
    }
  }

  // ── Cut-out band clearance ──────────────────────────────────────────────────
  //
  // Everything between the plugs and the band comes down to the mating plane, for the same
  // reason the field's does below: the female face is untouched out there, and any stock
  // left standing holds the plug off its socket. A band that IS the plug's outline (one
  // shape) leaves nothing to clear — the pocket comes back empty and that is the answer.
  const bandRest = params.bandD && !params.fieldD ? subtractD(params.bandD, standingDs) : null
  const bandRestArea = bandRest ? flattenPath(bandRest, 0.05).reduce((a, sub) => a + signedArea(sub), 0) : 0
  if (params.bandD && !params.fieldD && bandRestArea > 1) {
    try {
      pushAll(endmillSegs, pocketFloor(params.bandD, profileTool, {
        strategy: 'raster', depthMM: params.pocketDepthMM, stepDownMM: params.stepDownMM,
        stepoverPercent: params.stepoverPercent, direction: 'climb',
        islandDs: standingDs, angle: 0, safeHeightMM: params.safeHeightMM, rampIn: params.rampIn,
      }, params.floorStrategy ?? 'raster'))
    } catch (e) { skipTooSmall(e, 'cut-out clearing') }
  }
  // The release ring round an invented cut-out — half a radius out, like the text route's
  // round its box, so the cutter also sweeps whatever the pocket leaves along the band.
  if (autoBandD) {
    const releaseD = offsetPathD(autoBandD, profileTool.diameterMM / 4)
    const rampLen = params.rampIn ? 2 * profileTool.diameterMM : undefined
    const passes = zPasses(params.pocketDepthMM, params.stepDownMM)
    if (releaseD) for (const pts of getOuters(releaseD)) addContourStack(pts, passes, endmillSegs, params.safeHeightMM ?? 5, rampLen)
  }

  // ── Field clearance ─────────────────────────────────────────────────────────
  //
  // The plug stands inside another selected path (an inverted grouping — see fieldD).
  // Everything between the two is background and has to come down to the mating plane:
  // the female board is untouched face out there, so any stock left standing holds the
  // whole male board off it and the plug never reaches its socket. This is the same
  // construction the raised-prism text plug uses, with the user's own outline in place of
  // the bounding box it has to invent.
  //
  // Islands are the plugs at NOMINAL size. The V-carve traces each plug outline with the
  // tip on the mating plane, so plug material only ever lies inside that line (it narrows
  // going up, which is what makes it the socket's complement once the board is turned
  // over) — a vertical pocket that stops on the line cannot touch it, and the bevel above
  // the line is the V-bit's own work.
  if (params.fieldD) {
    const safeZ = params.safeHeightMM ?? 5
    const fieldD = mirror(params.fieldD)
    const plugDs = [
      ...standingDs,
      ...(params.fieldPlugDs ?? []).flatMap(outerRingDs).map(mirror),
    ]
    try {
      pushAll(endmillSegs, pocketFloor(fieldD, profileTool, {
        // One strategy (raster, or contour per `floorStrategy`) for the reason insideClear
        // keeps one in its socket: this background is the male's mating land, and a wedge
        // of stock left at a strategy seam holds the whole plug off the female.
        strategy:        'raster',
        depthMM:         params.pocketDepthMM,
        stepDownMM:      params.stepDownMM,
        stepoverPercent: params.stepoverPercent,
        direction:       'climb',
        islandDs:        plugDs,
        angle:           0,
        safeHeightMM:    params.safeHeightMM,
        rampIn:          params.rampIn,
      }, params.floorStrategy ?? 'raster'))
    } catch (e) { skipTooSmall(e, 'field clearing') }

    // Release profile — frees the male piece the way outerCut's does for an un-nested
    // plug, since the field outline is this piece's own perimeter. Offset by HALF a
    // radius so it also sweeps the fillets the pocket has to leave in the field's own
    // corners: a round tool cannot get into a square corner, and those lumps sit at full
    // height on the mating land. A 90° fillet only reaches R(1−1/√2) ≈ 0.29 R from either
    // wall, so R/2 takes it completely; the piece simply ends up R/2 smaller all round,
    // which costs nothing out here — the land is background, not design.
    const releaseD = offsetPathD(fieldD, profileTool.diameterMM / 4)
    if (releaseD) {
      const rampLen = params.rampIn ? 2 * profileTool.diameterMM : undefined
      const passes = zPasses(params.pocketDepthMM, params.stepDownMM)
      for (const pts of getOuters(releaseD)) addContourStack(pts, passes, endmillSegs, safeZ, rampLen)
    }
  }

  if (vbitSegs.length === 0 && endmillSegs.length === 0)
    throw new GeometryTooSmallError('Inlay plug is too small for the selected tools')
  return { vbitSegs, endmillSegs }
}
