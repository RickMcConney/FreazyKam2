// Pocket clearing — public entry point, strategy dispatch and the depth loop.
//
// The strategies live one-per-file under ./pocket/; everything they share
// (geometry/travel-safety helpers, ramp + helix entry, offset-ring building,
// contour-ring linking, the sub-stage profiler) is in ./pocket/shared.ts.
//
// Each strategy is a PLANNER: it resolves its geometry once per boundary and returns
// a PocketPlan whose emitCuts replays that geometry at each depth level (see the
// contract in ./pocket/shared.ts). This file owns the depth loop and the tail every
// strategy shares — rest cleanup, then the wall/island finishing contours.
//
// This file stays the module everything imports — several scripts/ harnesses
// import '../src/cam/pocket.ts' by explicit path.
import { GeometryTooSmallError } from './errors'
import { addNote, type GenNote } from './notes'
import { flattenPath, splitSelfIntersecting, requireClosedSubpaths, douglasPeucker, type Pt2 } from './pathFlattener'
import { zPasses, pointInPolygon, classifySubpaths } from './geom'
import { reportProgress, subProgress } from './progress'
import { relieveRing, relieveRings, type ReliefParams } from './cornerRelief'
import type { MotionSegment } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'
import {
  _perfReset, _perfLog, _timed, closedPath, cutPathsAtDepth, emitLinkedContourRings, offsetRing,
  offsetRingPieces, assignHoles, splitAtToolWaist, restCleanupRings, POCKET_FLATTEN_TOL_MM,
  isTravelSafe, MICRO_LIFT_MM, type TravelSafetyObstacles,
  type PocketParams, type PocketPlanner, type PocketStrategy,
} from './pocket/shared'
import { planRasterPocket } from './pocket/raster'
import { planContourPocket } from './pocket/contour'
import { planFieldSpiralPocket, takeUnsuitableRatio } from './pocket/fieldSpiral'
import { planAdaptiveFCPocket } from './pocket/adaptiveFC'
import { currentPocketStrategy } from './pocket/strategyIds'
import { planHybridPocket } from './pocket/hybrid'
import { markWideCuts } from './pocket/engagement'

export type { PocketStrategy, PocketParams } from './pocket/shared'

const PLANNERS: Record<PocketStrategy, PocketPlanner> = {
  raster: planRasterPocket,
  contour: planContourPocket,
  morph: planFieldSpiralPocket,
  adaptive: planAdaptiveFCPocket,
  hybrid: planHybridPocket,
}

// Where a declined strategy lands. Hybrid is the general-purpose choice: raster over the
// open ground, contour around the islands, and it is what a user would have picked.
const DECLINE_FALLBACK: PocketStrategy = 'hybrid'

/** A non-fatal note from a pocket generation — see `cam/notes.ts`, which it now shares
 *  with every other generator. Kept as a name because the form and opJob import it. */
export type PocketNote = GenNote

// ─── Public API ────────────────────────────────────────────────────────────────

/** A pocket's areas as drawn: each outline with the holes its own path cuts in it, and every
 *  selected island, all moved by `allowance` (positive leaves stock on every wall). */
export function resolvePocketRegions(boundaryD: string, islandDs: string[], allowance: number, relief?: ReliefParams): {
  regions: { outer: Pt2[]; holes: Pt2[][] }[]
  islands: Pt2[][]
} {
  const flat = flattenPath(boundaryD, POCKET_FLATTEN_TOL_MM)
  // A pocket clears an AREA, and an open subpath does not bound one. Left to itself
  // `splitSelfIntersecting` closes it mouth-to-mouth and everything downstream then
  // clears a region the user never drew — a U-shaped path came out as a filled square,
  // with no error and a toolpath that looks perfectly reasonable on the canvas. Named
  // before any of that, since it is the only point where the two can still be told apart.
  requireClosedSubpaths(flat, {
    cut: 'a pocket',
    remedy: 'Close the path, or use a centerline profile to cut a groove along it.',
  })
  const rings = splitSelfIntersecting(flat)
  if (rings.length === 0) throw new GeometryTooSmallError('No geometry found in boundary path')

  // One path can carry several subpaths, and a subpath nested inside another is a HOLE,
  // not a pocket of its own — the counters of R/B/O in a text object are the everyday
  // case. Without this every counter was pocketed as a separate boundary and its parent
  // glyph was pocketed as if solid, so the counters got machined away. (Splitting the
  // text into separate paths worked because then the form's containment grouping saw
  // them and passed them as islandDs.) Cut order stays subpath order, so glyph-to-glyph
  // travel is unchanged.
  let regions = classifySubpaths(rings, { preserveOrder: true })

  let islands: Pt2[][] = []
  for (const islandD of islandDs) {
    const islandFlat = flattenPath(islandD, POCKET_FLATTEN_TOL_MM)
    // An island is uncut material inside the pocket, so it bounds an area too — an open
    // one leaves stock in a shape nobody asked for, in the middle of the cut.
    requireClosedSubpaths(islandFlat, {
      cut: 'a pocket', noun: 'Island path',
      remedy: 'Close the path, or take it out of the islands.',
    })
    for (const ip of splitSelfIntersecting(islandFlat)) {
      if (ip.length >= 3) islands.push(ip)
    }
  }

  // CORNER RELIEF on the walls as drawn, before any allowance moves them: the pocket's own
  // outline gets its bones on the inside, every hole and island on its outside (where the
  // tool is). The allowance then offsets the relieved walls like any others, so a clearing
  // half that leaves stock on the walls leaves it in the bones too, for the finishing half.
  if (relief) {
    regions = regions.map((r) => {
      const outer = relieveRing(r.outer, 'in', relief)
      return { outer: outer.length === 1 ? outer[0] : r.outer, holes: relieveRings(r.holes, 'out', relief) }
    })
    islands = relieveRings(islands, 'out', relief)
  }

  // Finish allowance applied per resolved ring (positive insets the boundary + grows
  // islands; negative grows the pocket). Per-ring keeps self-intersecting regions
  // separate, unlike offsetting the raw path as one unit. Holes derived from the
  // boundary's own subpaths are walls of the pocket too, so they grow like islands.
  if (allowance !== 0) {
    regions = regions.flatMap(r => {
      // EVERY piece: the allowance inset splits a neck narrower than twice the allowance,
      // and keeping one piece dropped the other lobe whole — no strategy cut it at all.
      const outers = offsetRingPieces(r.outer, -allowance)
      if (outers.length === 0) return []
      const holes = r.holes.flatMap(h => { const o = offsetRing(h, allowance); return o.length >= 3 ? [o] : [] })
      return outers.length === 1 ? [{ outer: outers[0], holes }] : assignHoles(outers, holes)
    })
    islands = islands.flatMap(isl => { const r = offsetRing(isl, allowance); return r.length >= 3 ? [r] : [] })
    if (regions.length === 0) throw new GeometryTooSmallError('Pocket allowance collapsed the boundary')
  }
  return { regions, islands }
}

/** What stands in one region: its own holes and the islands that lie in it. Null when an island
 *  covers the whole region, so there is nothing in it to cut. */
export function islandsWithin(region: { outer: Pt2[]; holes: Pt2[][] }, islands: Pt2[][]): Pt2[][] | null {
  const boundary = region.outer
  // Only pass islands that lie inside this boundary sub-ring. When both the boundary
  // and island paths are self-intersecting they each split into multiple sub-rings;
  // passing a sub-ring from the wrong boundary region as a CW hole corrupts the Clipper
  // compound polygon used by contour and adaptive (stray CW holes outside the CCW
  // boundary create phantom filled regions that offset incorrectly).
  //
  // Tested per VERTEX, not by centroid: a C-shaped island's centroid lies outside the
  // island itself and can fall outside the boundary too, which dropped the island from
  // the pocket entirely and machined straight through it.
  //
  // The region's own nested subpaths are holes by construction, so they join the
  // explicitly-selected islands that fall inside this boundary.
  const local = [
    ...region.holes,
    ...islands.filter(isl => isl.some(([x, y]) => pointInPolygon(x, y, boundary))),
  ]
  // An island that ENCLOSES the boundary has no vertex inside it and fails the test above,
  // but it covers the whole region: there is nothing here to cut. Dropped, it took the
  // opposite meaning — keep nothing — and the area it was there to protect was machined
  // away. The inlay socket of a thin-stroked 'O' is exactly that: its counter, grown by the
  // V-bit's half-width, is bigger than the floor inset from the outer wall, so the floor
  // pocket cleared the counter the plug's hole was meant to land on. Only the whole-region
  // case: an island merely CROSSING the boundary still goes the old way, since handing it
  // over would put a hole across the region's own wall (see above).
  return islands.some(isl => boundary.every(([x, y]) => pointInPolygon(x, y, isl))) ? null : local
}

export function generatePocket(
  boundaryD: string,
  tool: Tool,
  params: PocketParams,
): MotionSegment[] {
  const stepoverMM = tool.diameterMM * (params.stepoverPercent / 100)
  if (stepoverMM < 0.01) throw new Error('Stepover too small')

  let { regions, islands } = resolvePocketRegions(boundaryD, params.islandDs, params.finishAllowanceMM ?? 0, params.relief)

  // A region the tool cannot get across (a neck narrower than the cutter) is two pockets.
  // See splitAtToolWaist; a region that does not split comes back untouched.
  regions = regions.flatMap(r => splitAtToolWaist(r.outer, r.holes, tool.diameterMM / 2))

  // Legacy ids from older saved projects/forms. The offset-ring spiral ('spiral', once
  // 'spiralOffset') was dropped in 2026-07 — it left stock even at 50% stepover — so those
  // operations regenerate as 'morph', the curvilinear spiral that replaced it. The
  // raster-marching adaptive ('adaptive2') and the interim 'adaptiveFC' id regenerate as
  // 'adaptive', FreeCAD's algorithm, which replaced it in 2026-10.
  const rawStrategy = (params.strategy ?? 'raster') as string
  const remapped = currentPocketStrategy(rawStrategy)
  const strategy: PocketStrategy = remapped in PLANNERS ? (remapped as PocketStrategy) : 'raster'
  const startZ = Math.min(0, params.startZMM ?? 0)
  const zLevels = zPasses(params.depthMM, params.stepDownMM, startZ)
  const segs: MotionSegment[] = []

  const safeZ = params.safeHeightMM ?? 5
  const toolRadius = tool.diameterMM / 2
  const wantCCW = params.direction === 'climb'
  const rampDist = params.rampIn ? 2 * tool.diameterMM : undefined

  _perfReset()
  // Progress is split per boundary; within one, planning gets the lion's share because
  // that is where the field solve and the adaptive march live, and the depth levels are
  // just replays of the plan.
  reportProgress(0, 'Planning')
  const PLAN_SHARE = 0.8
  let lastPos: Pt2 | null = null
  let skippedRegions = 0
  // Separate areas are cut NEAREST FIRST from wherever the tool stands (the entry hint for the
  // first), each to full depth before the next — not in the order the outline listed them.
  regions = [...regions]
  for (let bi = 0; bi < regions.length; bi++) {
    const from: Pt2 | null = lastPos ?? (params.startNear ? [params.startNear.x, params.startNear.y] : null)
    if (from) {
      const gap = (r: { outer: Pt2[] }) => r.outer.reduce((m, [x, y]) => Math.min(m, (x - from[0]) ** 2 + (y - from[1]) ** 2), Infinity)
      let best = bi
      for (let k = bi + 1; k < regions.length; k++) if (gap(regions[k]) < gap(regions[best])) best = k
      if (best !== bi) [regions[bi], regions[best]] = [regions[best], regions[bi]]
    }
    const boundary = regions[bi].outer
    const bLo = bi / regions.length
    const bHi = (bi + 1) / regions.length
    const bSpan = bHi - bLo
    const localIslands = islandsWithin(regions[bi], islands)
    if (!localIslands) continue

    let plan = _timed('plan', () => PLANNERS[strategy](boundary, localIslands, tool, params,
      subProgress(bLo, bLo + bSpan * PLAN_SHARE, 'Planning')))

    // A strategy may DECLINE a shape it does not suit, rather than spend minutes building a
    // path nobody would run (see REDUNDANCY_LIMIT in pocket/fieldSpiral). Declining is not
    // failing: fall back so the region is still cleared, but say so — the user picked the
    // other strategy on purpose, and silently machining something else is how a surprise
    // ends up on the spindle.
    const declined = takeUnsuitableRatio()
    if (!plan && declined > 0 && strategy !== DECLINE_FALLBACK) {
      // Kept short on purpose: StatusBar is one truncating line, so anything past ~55
      // characters is invisible and the shift-click hint is the part that must survive.
      // ">" because the march stops the moment the verdict is settled, so the figure is the
      // threshold it crossed, not the total it would have reached (5.0x on the dog against
      // the 2.0x quoted); finishing the march for an exact number would cost the user the
      // wait this gate exists to save.
      addNote({ kind: 'strategy-fallback', short: 'Reverted to Auto, Shift click to force' })
      plan = _timed('plan', () => PLANNERS[DECLINE_FALLBACK](boundary, localIslands, tool, params,
        subProgress(bLo, bLo + bSpan * PLAN_SHARE, 'Planning')))
    }
    if (!plan) { skippedRegions++; continue }
    const regionStart = segs.length

    // Every depth level cuts an IDENTICAL 2D path. Each level is emitted with no incoming
    // position, so ring order, start vertices and the links between them are chosen from
    // the same starting reference every time, and the tool goes back to that fixed start
    // between levels (micro-lifted over the floor just cut when the move is clear — see
    // linkLevel — else via safe Z) rather than carrying its position over. Two things fall out of that: the operator sees the
    // same pattern repeated at each depth instead of a different one per level, and — the
    // reason it is done this way — what the path COVERS is the same at every level, so
    // rest detection is a property of the pocket rather than of the level. Carrying the
    // position over instead shifted the links per level, and a sliver one level's link
    // happened to sweep could survive at another (pocketCoverage's 90%-stepover case lost
    // a full step-down of depth over 26 audit cells that way). (levelByLevel, below.)

    // A POCKET THAT IS ONLY RINGS MAY BE CUT RING BY RING, each to full depth. A letter only a
    // little wider than the cutter has no fill: its floor is a thin wall ring per piece of it,
    // and a small ring wherever a corner is wider than that ring sweeps (a rest ring, or the
    // contour strategy's own inner ring). Level by level the tool went small ring, lift, wall
    // ring, lift, small ring again — two lifts a level where one per ring will do: each ring
    // steps down from where the level above ended on it (emitLinkedContourRings ramps on from
    // the tool, so nothing is linked). Not always better — a wide pocket of many nested rings would lift between
    // every ring instead of once a level — so both are made, and the one with fewer retracts
    // is kept (the usual order on a tie). Inner rings stay innermost first, rest rings before
    // wall rings, as level by level.
    const retracts = (out: MotionSegment[]) =>
      out.reduce((n, s, i) => n + (s.rapid && s.z >= safeZ - 1e-9 && i > 0 && !(out[i - 1].rapid && out[i - 1].z >= safeZ - 1e-9) ? 1 : 0), 0)
    let ringGroups: { rings: Pt2[][]; inOrder: boolean }[] | null = null
    if (!plan.selfFinishing) {
      const probe: MotionSegment[] = []
      plan.emitCuts(zLevels[0], startZ, null, probe)
      const inner = probe.some((s) => !s.rapid) ? plan.depthFirstRings : []
      if (inner) {
        const rest = restCleanupRings(boundary, localIslands, toolRadius, [...inner, ...plan.finishRings].map(closedPath), wantCCW)
        ringGroups = [{ rings: inner, inOrder: true }, { rings: rest, inOrder: false }, { rings: plan.finishRings, inOrder: false }]
      }
    }
    const cutRingByRing = (segs: MotionSegment[], lastPos: Pt2 | null): Pt2 | null => {
      for (const { rings, inOrder } of ringGroups!) {
        const pending = [...rings]
        while (pending.length) {
          let k = 0
          const from: Pt2 | null = lastPos ?? (params.startNear ? [params.startNear.x, params.startNear.y] : null)
          if (from && !inOrder) {
            const gap = (r: Pt2[]) => r.reduce((m, [x, y]) => Math.min(m, (x - from[0]) ** 2 + (y - from[1]) ** 2), Infinity)
            for (let j = 1; j < pending.length; j++) if (gap(pending[j]) < gap(pending[k])) k = j
          }
          const ring = pending.splice(k, 1)[0]
          if (lastPos) segs.push({ x: lastPos[0], y: lastPos[1], z: safeZ, rapid: true })
          let at: Pt2 | null = null
          for (let zi = 0; zi < zLevels.length; zi++) {
            const z = zLevels[zi], prevZ = zi === 0 ? startZ : zLevels[zi - 1]
            at = emitLinkedContourRings([ring], z, plan.travelObstacles, segs, params.startNear,
              rampDist, prevZ, safeZ, tool.diameterMM, at, false, false, prevZ) ?? at
          }
          lastPos = at ?? lastPos
        }
      }
      return lastPos
    }
    const levelByLevel = (segs: MotionSegment[], lastPos: Pt2 | null): Pt2 | null => {
      let restRings: Pt2[][] | null = null
      for (let zi = 0; zi < zLevels.length; zi++) {
        reportProgress(bLo + bSpan * (PLAN_SHARE + (1 - PLAN_SHARE) * (zi / zLevels.length)),
          zLevels.length > 1 ? `Depth ${zi + 1}/${zLevels.length}` : 'Cutting')
        const z = zLevels[zi]
        // The surface the level descends from: the previous level, or the operation's own
        // start surface for the first one (stock top unless it begins in an existing pocket).
        const prevZ = zi === 0 ? startZ : zLevels[zi - 1]
        // Clear of the work before repositioning to this level's fixed start point — a full
        // retract, or a micro-lift over the level just cut when the move is clear (below).
        const levelFrom = lastPos
        const segStart = segs.length
        lastPos = _timed('emitCuts', () => plan.emitCuts(z, prevZ, null, segs)) ?? lastPos
        if (levelFrom) linkLevel(segs, segStart, levelFrom, zi > 0 ? prevZ : null, safeZ, plan.travelObstacles)
        if (plan.selfFinishing) continue

        const roughed = segs.length > segStart
        if (restRings === null) {
          // The finishing rings the tail is about to cut must count as covered, or the
          // untouched wall allowance reads as leftover stock.
          restRings = _timed('restCleanupRings', () => restCleanupRings(boundary, localIslands, toolRadius,
            [...cutPathsAtDepth(segs, segStart, z), ...plan.finishRings.map(closedPath)], wantCCW))
        }

        // Stock the strategy's passes couldn't reach, cut AFTER them and before the wall
        // pass: by now everything around each patch is clear, so it's a light skim instead
        // of the full-width plunge it would be going first. See restCleanupRings.
        const rest = restRings
        if (rest.length > 0) {
          lastPos = _timed('emitRest', () => emitLinkedContourRings(rest, z, plan.travelObstacles, segs, params.startNear,
            rampDist, roughed ? z : prevZ, safeZ, tool.diameterMM, lastPos, false, false, prevZ))
        }
        lastPos = _timed('emitFinish', () => emitLinkedContourRings(plan.finishRings, z, plan.travelObstacles, segs, params.startNear,
          rampDist, roughed || rest.length > 0 ? z : prevZ, safeZ, tool.diameterMM, lastPos, false, false, prevZ))
      }
      return lastPos
    }
    const normal: MotionSegment[] = []
    const normalEnd = levelByLevel(normal, lastPos)
    let chosen = normal, chosenEnd = normalEnd
    if (ringGroups) {
      const rings: MotionSegment[] = []
      const ringsEnd = cutRingByRing(rings, lastPos)
      if (retracts(rings) < retracts(normal)) { chosen = rings; chosenEnd = ringsEnd }
    }
    for (const s of chosen) segs.push(s)
    lastPos = chosenEnd ?? lastPos

    // AN AREA TOO NARROW FOR THE TOOL IS CUT NOT AT ALL, and until this was counted
    // nothing said so: a planner hands back a plan for it that emits no cuts (or no plan
    // at all, above), the other areas are cut, and the op reports success. Only an error
    // when it is EVERY area (below); otherwise the user is told this part was not cut.
    // Rapids do not count — a level's retract is emitted whether or not it cut.
    let cut = false
    for (let i = regionStart; i < segs.length && !cut; i++) if (!segs[i].rapid) cut = true
    if (!cut) skippedRegions++
  }

  if (segs.length === 0) throw new GeometryTooSmallError('Pocket area is too small for the selected tool diameter')
  if (skippedRegions > 0) {
    addNote({ kind: 'region-skipped', short: `${skippedRegions} of ${regions.length} pocket areas too narrow for the tool` })
  }

  // Single retract at the end after all depth levels.
  if (lastPos) segs.push({ x: lastPos[0], y: lastPos[1], z: safeZ, rapid: true })

  reportProgress(1)
  let result = _timed('simplifyMotion', () => simplifyMotion(segs, 0.01))
  if (params.markWideCuts && strategy !== 'adaptive') {
    result = _timed('markWideCuts', () => markWideCuts(result, toolRadius, params.stepoverPercent / 100))
  }
  _perfLog(strategy)
  return tool.type === 'endmill' ? result : landShortOfRidges(result)
}

/** How far above a floor a round-tipped tool stops rapiding — the 3D Profile's entry
 *  clearance. Covers the ridges of a ball nose's passes up to about 70% stepover at Ø6. */
const RIDGE_CLEARANCE_MM = 1

/**
 * A G0 straight down onto a cut floor, stopped RIDGE_CLEARANCE_MM short and fed the rest.
 *
 * Every strategy rapids down to the floor the level above left, and that floor is flat only
 * under an end mill. A ball nose leaves a ridge between passes (0.44 mm for a Ø6.5 at 50%),
 * so coming down anywhere but on an old pass ran the tip into one at rapid speed — between
 * levels, and worst between two pockets, where a finer one starts on a coarser one's floor.
 * Done here, over the finished motion, so no strategy's own entry can miss it. The stock top
 * (Z0) has no ridges and is left alone.
 */
export function landShortOfRidges(segs: MotionSegment[]): MotionSegment[] {
  const out: MotionSegment[] = []
  for (const s of segs) {
    const p = out[out.length - 1]
    const down = p && s.rapid && s.x === p.x && s.y === p.y && s.z < p.z && s.z < -1e-6
    if (!down) { out.push(s); continue }
    const stop = s.z + RIDGE_CLEARANCE_MM
    if (stop < p.z) out.push({ ...s, z: stop })
    out.push({ x: s.x, y: s.y, z: s.z, rapid: false })
  }
  return out
}

// The move from where one depth level ended to where the next one starts. Every level is
// emitted from no incoming position, so it opens by hovering at safe height over its start
// (the strategy's own approach: one or more rapids at safeZ, then its descent). Between two
// levels of the SAME region the floor at `prevZ` was cut everywhere the tool can stand —
// roughing, rest and wall pass — so a straight move the design clears (`isTravelSafe`, the
// same test every link at depth uses) can ride MICRO_LIFT_MM over that floor instead of
// going to safe height and back: the hover prefix is replaced by the lift and a travel move,
// and the level's descent then starts 0.5 mm above `prevZ` rather than from safeZ. The
// level's path itself is untouched, so every level still cuts the identical pattern.
// `prevZ` null (the first level of a region, after another region or nothing) always
// retracts: the ground between two regions is uncut stock.
export function linkLevel(
  segs: MotionSegment[], levelStart: number, from: Pt2, prevZ: number | null,
  safeZ: number, obstacles: TravelSafetyObstacles,
) {
  const retract: MotionSegment = { x: from[0], y: from[1], z: safeZ, rapid: true }
  let k = levelStart
  while (k < segs.length && segs[k].rapid && segs[k].z === safeZ) k++
  const liftZ = prevZ === null ? safeZ : Math.min(safeZ, prevZ + MICRO_LIFT_MM)
  if (prevZ === null || k === levelStart || liftZ >= safeZ) { segs.splice(levelStart, 0, retract); return }
  const start: Pt2 = [segs[k - 1].x, segs[k - 1].y]
  if (!isTravelSafe(from, start, obstacles)) { segs.splice(levelStart, 0, retract); return }
  segs.splice(levelStart, k - levelStart,
    { x: from[0], y: from[1], z: liftZ, rapid: false, travel: true },
    { x: start[0], y: start[1], z: liftZ, rapid: false, travel: true })
}

// Collapse collinear runs of motion: within each maximal run of consecutive segments
// that share a move type (same z, rapid, travel, feedScale; no arc/toolChange) the XY
// path is reduced with Douglas–Peucker, so a straight edge traced as many resampled
// points becomes just its endpoints. Ramps/helixes (varying z), arcs and tool changes
// break a run and are never merged, so depth moves stay intact. `tolMM` bounds the
// deviation (tiny — collinear cleanup only). douglasPeucker returns the SAME point
// objects it kept, so we recover their segment indices by reference and keep those
// segments unchanged (each kept segment already carries the correct move attributes).
function simplifyMotion(segs: MotionSegment[], tolMM: number): MotionSegment[] {
  const n = segs.length
  if (n <= 2) return segs
  // Two consecutive moves can share a straight run only if identical in every attribute
  // that affects machining, and at the same Z (so the XY reduction is planar).
  const sameRun = (a: MotionSegment, b: MotionSegment): boolean =>
    !a.arc && !b.arc && !a.toolChange && !b.toolChange &&
    !!a.rapid === !!b.rapid && !!a.travel === !!b.travel &&
    a.feedScale === b.feedScale && a.z === b.z

  // A pure-Z move (plunge/lift) shares XY with the point before it, so Douglas–Peucker —
  // which measures XY deviation only — reads it as zero-deviation and deletes it, turning a
  // rapid-to-position + plunge into one diagonal dive from safe Z into the cut. Pinning it as
  // a run boundary keeps the descent intact (reconstructArcs guards the same case downstream).
  const verticalMove = (i: number) =>
    Math.abs(segs[i].x - segs[i - 1].x) < 1e-6 && Math.abs(segs[i].y - segs[i - 1].y) < 1e-6

  const keep = new Uint8Array(n)
  keep[0] = keep[n - 1] = 1
  // Run boundaries: a point whose incoming and outgoing moves differ in type.
  const bounds: number[] = [0]
  for (let i = 1; i < n - 1; i++) {
    if (verticalMove(i) || !sameRun(segs[i], segs[i + 1])) { keep[i] = 1; bounds.push(i) }
  }
  bounds.push(n - 1)

  for (let h = 0; h + 1 < bounds.length; h++) {
    const s = bounds[h], e = bounds[h + 1]
    if (e - s <= 1) continue
    const runPts: Pt2[] = []
    for (let k = s; k <= e; k++) runPts.push([segs[k].x, segs[k].y])
    const simp = douglasPeucker(runPts, tolMM)
    let sp = 0
    for (let k = 0; k < runPts.length && sp < simp.length; k++) {
      if (runPts[k] === simp[sp]) { keep[s + k] = 1; sp++ }
    }
  }

  return segs.filter((_, i) => keep[i])
}


