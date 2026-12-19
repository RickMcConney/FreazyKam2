import { ptSegDist, type Pt2 } from '../pathFlattener'
import { type PocketPlan, type PocketPlanner, buildOffsetLevels, compoundFinishRings, emitLinkedContourRings, growRing } from './shared'

// Which end of the offset family the cut opens at.
//
// 'innermost' is the ordinary pocket: the region is solid, so the cut has to open where the
// offsets converge — the medial axis — and work outward, each pass then having cleared
// material on one side.
//
// 'outermost' is for a region whose OUTSIDE is already cleared: the surroundings of an
// island once the open area around it has been rastered. There the cut opens against that
// cleared edge and works inward toward the island, so every pass — including the first —
// has cleared material on its outer side and takes exactly one stepover. Opening at the
// medial axis instead would slot full width into the middle of the annulus.
export type ContourOrder = 'innermost' | 'outermost'

const perimeterOf = (ring: Pt2[]) =>
  ring.reduce((sum, p, i) => { const q = ring[(i + 1) % ring.length]; return sum + Math.hypot(q[0] - p[0], q[1] - p[1]) }, 0)

/**
 * Leave out the specks an offset family ends in where its sides converge, when the rings
 * around them already clear the spot.
 *
 * Where three walls meet, the last inset can be a triangle a fraction of a millimetre
 * across. Cut innermost-first, each is a ramp down, a wiggle and a lift before the real ring
 * beside it — three of them opened a logo's floor — for stock the next ring out takes anyway.
 *
 * Measured, not assumed: no point of the speck, inside included, may lie further than the
 * tool's radius from a ring that stays (an interior point is at most perimeter/2π from the
 * speck's own outline). Over about half stepover the middle really is out of reach, and the
 * ring stays. Only rings shorter than the tool's diameter are asked: a longer one, covered or
 * not, opens the middle so the next ring does not cut full width along it.
 */
export function dropCoveredSpecks(inner: Pt2[][], finish: Pt2[][], toolRadius: number): Pt2[][] {
  const perims = inner.map(perimeterOf)
  const isSpeck = perims.map((p) => p < 2 * toolRadius)
  if (!isSpeck.includes(true)) return inner
  const staying = [...inner.filter((_, i) => !isSpeck[i]), ...finish]
  const distToStaying = (x: number, y: number) => {
    let best = Infinity
    for (const r of staying) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      best = Math.min(best, ptSegDist(x, y, r[j][0], r[j][1], r[i][0], r[i][1]))
    }
    return best
  }
  return inner.filter((ring, i) => {
    if (!isSpeck[i]) return true
    const reach = toolRadius - perims[i] / (2 * Math.PI) - 0.02   // 0.02: the rings' own flattening
    return !ring.every(([x, y], k) => {
      const [nx, ny] = ring[(k + 1) % ring.length]
      // Every point of an edge is within a quarter of it of an end or its middle.
      const slack = Math.hypot(nx - x, ny - y) / 4
      return distToStaying(x, y) + slack <= reach && distToStaying((x + nx) / 2, (y + ny) / 2) + slack <= reach
    })
  })
}

export const makeContourPlanner = (order: ContourOrder): PocketPlanner =>
  (boundary, islands, tool, params): PocketPlan | null => {
  const safeZ = params.safeHeightMM ?? 5
  const stepoverMM = tool.diameterMM * (params.stepoverPercent / 100)
  const toolRadius = tool.diameterMM / 2
  const wantCCW = params.direction === 'climb' // inside cut: climb (M3) = CCW travel
  const rampDist = params.rampIn ? 2 * tool.diameterMM : undefined

  const levels = buildOffsetLevels(boundary, islands, toolRadius, stepoverMM, wantCCW)
  if (levels.length === 0) return null

  // levels[0] is the same geometry as the shared finishing ring, but buildOffsetLevels
  // winds every loop the same way; compoundFinishRings winds island (hole) loops opposite
  // so climb stays climb on an island wall. Take the finish ring from there.
  const finishRings = compoundFinishRings(boundary, islands, toolRadius, wantCCW)

  // Cut innermost rings first, finishing ring last for a clean wall finish — or, for an
  // already-cleared surround, straight down the family from the outside in.
  const innerRings = order === 'innermost'
    ? dropCoveredSpecks(levels.slice(1).reverse().flat(), finishRings, toolRadius)
    : levels.slice(1).flat()

  // Obstacles for travel-safety checks: the finishing rings bound the tool zone.
  const islandObstacles = islands.map(isl => growRing(isl, toolRadius)).filter(o => o.length >= 3)
  const travelObstacles = {
    edgeObstacles: [...finishRings, ...islandObstacles],
    solidObstacles: islandObstacles,
    containment: finishRings,
  }

  return {
    finishRings,
    travelObstacles,
    ...(order === 'innermost' ? { depthFirstRings: innerRings } : {}),
    // startInnermost: innerRings is ordered innermost-level-first, and ring order follows the
    // nesting, not proximity. The cut opens at the innermost ring and walks outward; an outer
    // ring is skipped while it still contains an uncut ring, so when a region runs out at a
    // medial-axis merge the cut drops back to the innermost ring still pending (the next
    // medial-axis junction) and works outward from there. Left to proximity, a startNear hint or
    // the carried-over position from the previous depth level opens an outer contour of a region
    // whose middle is still solid — a full-width slot.
    emitCuts: (z: number, prevZ: number, incomingPos: Pt2 | null, segs) =>
      emitLinkedContourRings(innerRings, z, travelObstacles, segs, params.startNear, rampDist,
        prevZ, safeZ, tool.diameterMM, incomingPos,
        order === 'outermost',            // strict order: the family IS the cutting sequence
        order === 'innermost'),           // nesting-driven order for a solid region
  }
}

export const planContourPocket = makeContourPlanner('innermost')
export const planContourOutermost = makeContourPlanner('outermost')
