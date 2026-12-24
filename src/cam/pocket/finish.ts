// The FINISHING half of a two-tool pocket: what the clearing tool left, cut with a bit (and a
// stepover) of its own. The clearing half is an ordinary `generatePocket` that stays
// `wallStockMM` off the walls and, when the floor is finished too, `floorStockMM` off the floor.
//
//  1. CORNERS: everything the clearing tool could not reach — inside corners, and any passage
//     too narrow for it — cleared level by level at this tool's own step-down.
//  2. FLOOR (optional): the whole floor once more, at this tool's stepover.
//  3. WALLS: one lap at full depth, taking off what was left on them.
// With the walls off (`walls: false`) only 2 is cut, over the whole floor right up to the walls:
// the clearing half then leaves nothing on them.
//
// THE LAP MUST NEVER MEET MORE THAN A SKIM. It runs the whole wall at full depth, so wherever
// nothing cleared ahead of it, it would cut a slot the whole pocket deep. How much it takes at a
// point is bounded by how far that point is from the nearest place this tool could stand while
// still holding off the walls (the cutter there is the same disc, moved by that much), so that
// distance is measured all the way round (`lapIsSkim`). A passage the tool only just fits fails
// it: that area is cut right up to its walls in step 1 instead, level by level, and gets no lap.
import type { ReliefParams } from '../cornerRelief'
import { inflatePathsD, differenceD, intersectD, unionD, JoinType, EndType, FillRule, type PathsD } from 'clipper2-ts'
import { GeometryTooSmallError } from '../errors'
import { addNote, takeNotes } from '../notes'
import { toCP, fromCP } from '../clipperAdapters'
import { ensureWinding, ptSegDist, type Pt2 } from '../pathFlattener'
import { generatePocket, islandsWithin, landShortOfRidges, resolvePocketRegions } from '../pocket'
import { compoundFinishRings, emitLinkedContourRings, splitAtToolWaist, type PocketStrategy } from './shared'
import { buildPocketClearance } from './clearance'
import type { MotionSegment } from '../../store/toolpathStore'
import type { CuttingDirection, PassDirection, Tool } from '../../store/toolStore'

export interface PocketFinishParams {
  depthMM: number
  islandDs: string[]
  /** Where the FINISHED wall lands, as a pocket's own allowance. */
  finishAllowanceMM?: number
  /** What the clearing half left on the walls, and on the floor. */
  wallStockMM: number
  floorStockMM: number
  /** Go over the whole floor. Without it only the corners and walls are cut. */
  floor: boolean
  /** Cut the corners and the walls. False: the floor only (and `floor` is taken as on).
   *  Unset: true. */
  walls?: boolean
  strategy: PocketStrategy
  stepDownMM: number
  stepoverPercent: number
  direction: CuttingDirection
  /** The rows of a rastered floor, as a pocket's own. */
  fillDirection?: PassDirection
  rampIn?: boolean
  /** Go round the walls twice: the second lap takes off what the tool's deflection left. */
  springPass?: boolean
  startNear?: { x: number; y: number }
  startZMM?: number
  safeHeightMM?: number
  /** Corner relief, as a pocket's own (cam/cornerRelief). */
  relief?: ReliefParams
}

const stringifyRings = (rings: Pt2[][]) => rings.map((ring) => `M${ring.map(([x, y]) => `${x},${y}`).join(' L')} Z`).join(' ')

/** A leftover thinner than this is the rounding of one offset against another, not stock. */
const SLIVER_MM = 0.05

const grow = (paths: PathsD, by: number, join = JoinType.Round): PathsD =>
  (by === 0 || paths.length === 0 ? paths : inflatePathsD(paths, by, join, EndType.Polygon, join === JoinType.Miter ? 4 : 2, 6))

/** The radius of the flat a tool leaves under it: nothing for a ball, all of it for an end mill. */
const flatRadiusMM = (tool: Tool) => tool.type === 'ballnose' ? 0
  : Math.max(0, tool.diameterMM / 2 - (tool.type === 'bullnose' ? tool.cornerRadiusMM ?? 0 : 0))

function lapIsSkim(lap: Pt2[][], standable: Pt2[][], stockMM: number, toolRadius: number): boolean {
  if (standable.length === 0) return false
  // A wall takes the stock, a corner more: stock / sin of half its angle.
  const limit = Math.max(1.5 * stockMM, Math.min(4 * stockMM, toolRadius / 2))
  const near = (x: number, y: number) => standable.some((ring) => ring.some((a, i) => {
    const b = ring[(i + 1) % ring.length]
    return ptSegDist(x, y, a[0], a[1], b[0], b[1]) <= limit
  }))
  return lap.every((ring) => ring.every((a, i) => {
    const b = ring[(i + 1) % ring.length]
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (toolRadius / 4)))
    for (let s = 0; s < steps; s++) if (!near(a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps)) return false
    return true
  }))
}

export function generatePocketFinish(
  boundaryD: string,
  tool: Tool,
  clearTool: Tool,
  params: PocketFinishParams,
): MotionSegment[] {
  const r = tool.diameterMM / 2
  const walls = params.walls !== false
  const wall = walls ? Math.max(0, params.wallStockMM) : 0
  const floorStock = params.floor || !walls ? Math.min(Math.max(0, params.floorStockMM), params.depthMM) : 0
  const startZ = Math.min(0, params.startZMM ?? 0)
  const bottomZ = startZ - params.depthMM
  const safeZ = params.safeHeightMM ?? 5
  const wantCCW = params.direction === 'climb'
  const rampDist = params.rampIn ? 2 * tool.diameterMM : undefined
  const common = {
    stepoverPercent: params.stepoverPercent, direction: params.direction, fillDirection: params.fillDirection, islandDs: [], angle: 0,
    startNear: params.startNear, rampIn: params.rampIn, safeHeightMM: params.safeHeightMM,
  }

  const { regions, islands } = resolvePocketRegions(boundaryD, params.islandDs, params.finishAllowanceMM ?? 0, params.relief)
  const corners: MotionSegment[] = [], floors: MotionSegment[] = [], laps: MotionSegment[] = []
  let tooNarrow = 0, cut = 0

  for (const whole of regions) {
    const standing = islandsWithin(whole, islands)
    if (!standing) continue
    const area: PathsD = [toCP(ensureWinding(whole.outer, true)), ...standing.map((h) => toCP(ensureWinding(h, false)))]

    // ── Floor only ──
    // The clearing half cut to the walls and stopped the floor stock short: this tool goes
    // over the whole floor, its own wall ring included, and nothing above it.
    if (!walls) {
      if (floorStock <= 0) continue
      const before = takeNotes()
      try {
        floors.push(...generatePocket(stringifyRings(area.map(fromCP)), tool, {
          ...common, strategy: params.strategy, depthMM: floorStock, stepDownMM: params.stepDownMM, startZMM: bottomZ + floorStock,
        }))
        cut++
      } catch (e) {
        if (!(e instanceof GeometryTooSmallError)) throw e
        tooNarrow++
      } finally {
        takeNotes()
        before.forEach(addNote)
      }
      continue
    }

    // The lap goes round each part of the area this tool can get to.
    const parts = splitAtToolWaist(whole.outer, standing, r)
    const lapRings = parts.flatMap((p) => compoundFinishRings(p.outer, p.holes, r, wantCCW))
    if (lapRings.length === 0) { tooNarrow++; continue }
    const standable = grow(area, -(r + wall), JoinType.Miter).map(fromCP)
    const skim = lapIsSkim(lapRings, standable, wall, r)

    // ── Corners ──
    // What this tool can reach short of the walls' stock, less what the clearing tool took —
    // each asked twice, of both alike: of the whole cutter, and of the flat under it. A ball or
    // a bull nose leaves the foot of every wall rounded, which a tool with a flatter tip can
    // square off and one like it cannot: measured against this tool's whole width, a ball nose
    // finishing its own pocket went round every wall four times a level, cutting air.
    const target = skim ? grow(area, -wall, JoinType.Miter) : area
    const stood = grow(target, -r), clearStood = grow(area, -(wall + clearTool.diameterMM / 2))
    const leftBy = (reach: number, clearReach: number) =>
      differenceD(grow(stood, reach), grow(clearStood, clearReach), FillRule.NonZero, 6)
    const missed = leftBy(r, clearTool.diameterMM / 2)
    const rounded = tool.type === 'endmill' && clearTool.type === 'endmill' ? []
      : leftBy(flatRadiusMM(tool), flatRadiusMM(clearTool))
    const left = grow(grow(rounded.length === 0 ? missed : unionD(missed, rounded, FillRule.NonZero, 6), -SLIVER_MM / 2), SLIVER_MM / 2)
    // Room for the tool to stand beside each piece, on ground already cleared.
    const patches = left.length === 0 ? [] : intersectD(target, grow(left, 2 * r + 2 * SLIVER_MM), FillRule.NonZero, 6)
    // What this tool is asked to cut must never read as an error or a note of its own: a patch
    // that comes to nothing is one the walls or the floor take anyway.
    const pocket = (paths: PathsD, strategy: PocketStrategy, depthMM: number, stepDownMM: number, startZMM: number): MotionSegment[] => {
      if (paths.length === 0 || depthMM < 1e-6) return []
      const before = takeNotes()
      try {
        return generatePocket(stringifyRings(paths.map(fromCP)), tool, { ...common, strategy, depthMM, stepDownMM, startZMM })
      } catch (e) {
        if (!(e instanceof GeometryTooSmallError)) throw e
        return []
      } finally {
        takeNotes()
        before.forEach(addNote)
      }
    }
    corners.push(...pocket(patches, 'contour', params.depthMM - floorStock, params.stepDownMM, startZ))

    // ── Floor ──
    if (floorStock > 0) floors.push(...pocket(target, params.strategy, floorStock, params.stepDownMM, bottomZ + floorStock))

    // ── Walls ──
    if (!skim) { tooNarrow++; cut++; continue }
    const obstacles = { field: { field: buildPocketClearance(whole.outer, standing), clearanceMM: r }, edgeObstacles: [] }
    let at: Pt2 | null = null
    for (let lap = 0; lap < (params.springPass ? 2 : 1); lap++) {
      // Entered from the start surface: down through the kerf beside the wall, which the
      // stock left on it only grazes.
      at = emitLinkedContourRings(lapRings, bottomZ, obstacles, laps, params.startNear, rampDist, bottomZ, safeZ,
        tool.diameterMM, at, false, false, startZ)
    }
    if (at) laps.push({ x: at[0], y: at[1], z: safeZ, rapid: true })
    cut++
  }

  if (cut === 0) throw new GeometryTooSmallError('Pocket area is too small for the finishing tool')
  if (tooNarrow > 0) {
    addNote({ kind: 'subcut-skipped', short: `${tooNarrow} of ${regions.length} areas too narrow for a finishing ${walls ? 'lap' : 'pass'}` })
  }
  const segs = [...corners, ...floors, ...laps]
  // Ridges under this tool, or under the one before it, are not ground to rapid onto.
  return tool.type === 'endmill' && clearTool.type === 'endmill' ? segs : landShortOfRidges(segs)
}
