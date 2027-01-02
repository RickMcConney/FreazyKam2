import { reliefFor } from './cornerRelief'
import { GeometryTooSmallError } from './errors'
import type { HoleSpec } from './drill'
import { perfLog } from '../debug'
import { runInWorkerFor, WORK_CANCELLED } from '../workers/workerClient'
import { clearsWithVbit, pathIdsOf, pocketWallStockMM, useToolpathStore, withPending, type AnyOperation, type StepDownStamp } from '../store/toolpathStore'
import { usePathsStore } from '../store/pathsStore'
import { useToolStore, type Tool } from '../store/toolStore'
import { useWorkpieceStore, rapidRateMmMin } from '../store/workpieceStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { activeSpindleReversed, forSpindle } from './spindleHand'
import { profile3dDepthMM, modelBelowCut, MODEL_BELOW_CUT_MSG, type Profile3dParams } from './profile3d'
import { DEFAULT_RELIEF_MM } from './depthMapMesh'
import { heldTailMM, rotaryRunsAcross } from './rotary'
import { flattenPath, requireClosedSubpaths, type Pt2 } from './pathFlattener'
import { tabsForGeneration, tabRampDegOf } from '../store/tabStore'
import { tabPointAt } from './tabPlacement'
import { tabOutline } from './stlOutline'
import { holdTopZ } from './profile'
import { pointInPolygon } from './geom'
import { getBBox, extractCircles, extractRectInfo } from '../canvas/selectionUtils'
import { loadImageLuminance } from '../io/imageLuminance'
import { decodeStlMesh } from '../importers/stlImporter'
import { placeStlModel } from './stlPlacement'
import { effectiveStepDownMM, trochoidalEngagementFraction } from './feeds'
import { toolShapesOf } from './toolShapes'
import { depthFieldOf, depthFromPercent, stockLeftMM } from './stockDepth'
import { pocketEngagementFraction } from './pocket/strategyIds'
import { cornerRadiusMM, includedAngleDeg, isVCutter } from './geom'
import { clearingDepthMM, resolveStartZForOp } from './startHeight'
import type { DepthPasses } from './depthPasses'
import type { GenNote } from './notes'
import type { MachineRates } from './sharedLineProfile'
import { FALLBACK_RAPID_MM_MIN } from '../sim/motionPlanner'
import { useUIStore } from '../store/uiStore'

// ONE PLACE THAT TURNS A STORED OPERATION INTO ITS GENERATOR CALL.
//
// There used to be three copies per operation type: the automatic regenerate, and each
// form's Generate twice over (its edit branch and its new-op branch), each building the
// same argument object by hand from its own state. Every new parameter had to be threaded
// through all three and they drifted: the forms passed no holding tabs to profile and
// trochoidal (a re-Generate cut the part free), the new-op branches forgot the entry
// hint, the pocket edit branch never wrote `autoAngle` back, and a profile's start height
// was resolved with a cut margin the stamp compared against did not use.
//
// So a form now does what regenerate always did: WRITE the settings onto the operation,
// then generate from the operation. Whatever the toolpath was built from is, by
// construction, what the operation says — which is what an automatic regenerate, an
// export check and the undo history all assume.

/**
 * The worker key an inlay job runs under: ONE key for both halves of a linked pair.
 *
 * One generation produces both phases and writes BOTH ops (below). The pool serializes jobs
 * per key so a newer generation always lands after an older one — but keyed by the op id,
 * that held for the half that was asked for and not for the one written alongside it. A
 * stale generation of one half could finish after a fresh one of the other and write old
 * settings over both, marked done. Sharing the key puts every generation of the pair in one
 * queue. Pinned by `npx vite-node scripts/inlay-pair-race.mts`.
 */
export function inlayJobKey(op: { id: string; linkedOpId?: string }): string {
  return op.linkedOpId ? `inlay-pair:${[op.id, op.linkedOpId].sort()[0]}` : op.id
}

/** The machine as a shared-line profile prices it: rapid rate, acceleration and junction
 *  deviation, with the simulator's fallbacks where the profile leaves them unset. */
export function machineRates(): MachineRates {
  const s = useWorkpieceStore.getState()
  const { accelXYMmS2, junctionDeviationMM } = s
  const rapid = rapidRateMmMin(s)
  return {
    rapidMmMin: rapid > 0 ? rapid : FALLBACK_RAPID_MM_MIN,
    accelMmS2: accelXYMmS2 > 0 ? accelXYMmS2 : 200,
    junctionDeviationMM: junctionDeviationMM > 0 ? junctionDeviationMM : 0.01,
  }
}

/**
 * Put a generation's notes on the status bar — for callers that have no banner of their
 * own to say it in. No op-name prefix: StatusBar truncates, and a name like
 * 'Pocket: Path 1 (1/8" End Mill)' would consume the whole line before the note starts.
 */
export function showGenNotes(notes: GenNote[]): void {
  for (const note of notes) useUIStore.getState().showStatus(note.short, 'warn')
}

/** The same holes, in the same order — what a regenerate re-derives when nothing moved. */
function sameHoles(a: HoleSpec[], b: HoleSpec[] | undefined): boolean {
  return !!b && a.length === b.length
    && a.every((h, i) => h.cx === b[i].cx && h.cy === b[i].cy && h.radiusMM === b[i].radiusMM)
}

/** `op` with its depth worked out from its percentage, if it has one, for the start it has now. */
function withPercentDepth(op: AnyOperation, startZMM: number): AnyOperation {
  const key = depthFieldOf(op.type)
  if (!key || op.depthPercent === undefined) return op
  const left = stockLeftMM(useWorkpieceStore.getState().thicknessMM, startZMM)
  if (!(left > 0)) throw new Error('This starts at the bottom of the stock, so there is nothing left for a depth in percent. Give the depth as a length, or start it higher.')
  const mm = depthFromPercent(op.depthPercent, left)
  if (Math.abs((op as unknown as Record<string, number>)[key] - mm) < 1e-6) return op
  const { updateOperation, revalidateStartHeights } = useToolpathStore.getState()
  updateOperation(op.id, { [key]: mm, depthPercent: op.depthPercent } as Partial<AnyOperation>, { record: false })
  revalidateStartHeights()   // whatever stands on the floor this leaves
  return { ...op, [key]: mm } as AnyOperation
}

export interface GenerateOverrides {
  /** Shift-click on PocketForm: run the chosen strategy on a shape it would decline. Not a
   *  setting — an override of a measured verdict for this one Generate. */
  forceStrategy?: boolean
  /** True once a newer generation of this operation has been started. Checked before every
   *  write, so a result that lost the race is thrown away (as WORK_CANCELLED) instead of
   *  landing as `done` and setting the simulator off on a program about to be replaced.
   *  Needed beside cancelWork: some generations await on the main thread (an STL decode, a
   *  photo's pixels) before they reach a worker, where there is nothing to terminate. */
  superseded?: () => boolean
}

export interface GenerateResult {
  /** What the generator skipped or substituted (see cam/notes.ts) — a pocket strategy
   *  that fell back, a v-carve region or inlay sub-cut too small to cut. The CALLER says
   *  so: a form in its own banner, an automatic regenerate on the status bar. */
  notes: GenNote[]
}

/**
 * Generate operation `opId` from its own stored settings and write the result: its
 * segments (stamped by setSegments), and for an inlay the linked half as well.
 *
 * Throws on failure, cancellation included — the caller decides how to report it and
 * whether an operation it just created should be discarded. Resolves with no notes and
 * writes nothing when the operation no longer exists.
 */
export async function generateOperation(opId: string, overrides: GenerateOverrides = {}): Promise<GenerateResult> {
  const { operations, updateOperation, setSegments: writeSegments } = useToolpathStore.getState()
  const setSegments: typeof writeSegments = (id, segments, builtWith) => {
    if (overrides.superseded?.()) throw new Error(WORK_CANCELLED)
    writeSegments(id, segments, builtWith)
  }
  const { paths } = usePathsStore.getState()
  const { tools } = useToolStore.getState()
  const { safeHeightMM, widthMM: stockW, heightMM: stockH } = useWorkpieceStore.getState()
  // An M4 post turns the spindle anticlockwise, and every climb the other way (spindleHand.ts).
  const spindleReversed = activeSpindleReversed(usePostProcessorStore.getState())
  const notes: GenNote[] = []

  // Through the batch buffer, which is where a batch Generate puts the entry hint it has
  // just worked out for this op (see derived batches in toolpathStore).
  const found = operations.find((o) => o.id === opId)
  if (!found) return { notes }
  const stored = withPending(found)
  const tool = tools.find((t) => t.id === stored.toolId)
  // A form has already marked it generating: said, or it would go on saying so for ever.
  if (!tool) throw new Error('Its tool is no longer in the Tool Library. Pick another one.')

  // Re-resolved rather than stored: the whole point of holding a reference is that a
  // regenerate picks up a changed pocket depth (or a reorder) instead of replaying a
  // stale number. startInputForOp derives the footprint and cut margin from the op, so
  // this is the same value setSegments stamps and revalidateStartHeights compares against
  // — those three cannot disagree about what an op starts from.
  const startZMM = resolveStartZForOp(
    stored, operations, paths, { widthMM: stockW, heightMM: stockH }, tools,
  ).zMM
  // A depth in percent is of the stock left under that surface, which moves with the cuts before
  // this one: settled here, where the surface is known, and written back unrecorded.
  const op = withPercentDepth(stored, startZMM)
  // What these segments are built from, captured NOW — before the worker is awaited — and
  // handed to setSegments as the stamp. Stamping at write time instead recorded whatever
  // the other operations said by then, so a floor that moved during the generation was
  // written over segments cut from the old one (see setSegments).
  // Every auto step-down asked for below is recorded on the stamp as well, inputs and
  // answer, so a material change regenerates exactly the toolpaths it changes. A MANUAL
  // step-down is the user's number whatever the material, so it is not recorded.
  const stepDowns: StepDownStamp[] = []
  const stepDown = (t: Tool, userMM: number, depthMM: number, engagement?: number, manual?: boolean): number => {
    const mm = effectiveStepDownMM(t, userMM, depthMM, engagement, manual)
    if (!manual) stepDowns.push({ toolId: t.id, userMM, depthMM, ...(engagement !== undefined ? { engagement } : {}), mm })
    return mm
  }
  // THE CARVE ANGLE IS THE BIT'S, read here every time. The operation's `angleDeg` is a copy for
  // the summaries and the G-code comment, and only a form's Generate used to refresh it: with the
  // bit changed from 60° to 90° in the library, every regenerate went on carving for 60°, up to
  // 1.7 times too wide — and wrote 60° in the G-code, so the simulator showed it as right.
  const bitAngle = (bit: Tool | null | undefined, ...ids: (string | undefined)[]): number => {
    const { angleDeg: was } = op as { angleDeg: number }
    const angleDeg = bit && isVCutter(bit) ? includedAngleDeg(bit) : was
    const stale = operations.filter((o) => ids.includes(o.id) && (o as { angleDeg?: number }).angleDeg !== angleDeg)
    for (const o of stale) updateOperation(o.id, { angleDeg } as Partial<AnyOperation>, { record: false })
    return angleDeg
  }
  const toolsById = new Map(tools.map((t) => [t.id, t]))
  const builtWith = { entryHint: op.entryHint, safeHeightMM, startZMM, stepDowns, toolShapes: toolShapesOf(op, toolsById) }
  // The sheet's bridges (cam/bridges): every profile and trochoidal is held off them, inside
  // cuts too (`withBridges`). Their top stands a fixed height above the STOCK's
  // bottom (`holdTopZ`), and the clamp only raises moves below it — so a cut that never gets
  // down there (the label engravings on a sheet of parts) passes over as if they were not
  // there, and an ONION SKIN that does is held. This used to apply them only to a cut reaching
  // the stock's bottom, back when their top was measured from the cut: a 0.1 mm skin left
  // every strip cut away.
  const { bridges: sheetBridges, thicknessMM } = useWorkpieceStore.getState()
  const bridges = sheetBridges ?? undefined

  const _t0 = performance.now()

  if (op.type === 'profile' && op.sharedLines && op.pathIds?.length) {
    // OPTIMIZE PATH: one operation over every part, cut as one routed network (cam/sharedLineProfile).
    const parts = [op.pathId, ...op.pathIds].map((id) => {
      const path = paths.find((p) => p.id === id)
      if (!path) throw new Error('Source path not found')
      return { d: path.d, tabs: tabsForGeneration(id) }
    })
    const result = await runInWorkerFor(opId, 'generateSharedLineProfile', parts, tool, {
      side: op.side, depthMM: op.depthMM, stepDownMM: stepDown(tool, op.stepDownMM, op.depthMM, undefined, op.stepDownManual), direction: forSpindle(op.direction, spindleReversed),
      startNear: op.entryHint, rampIn: op.rampIn, safeHeightMM, allowanceMM: op.allowanceMM, startZMM, bridges,
      finishPassMM: op.finishPassMM, springPass: op.springPass,
      // The strips' ramp is theirs (BridgeSet `rampDeg`). A shared-line cut does not ramp
      // over its parts' tabs.
      stripRampDeg: bridges?.rampDeg,
      stockBottomZMM: -thicknessMM,
    }, machineRates(), { bridgeMaxMM: op.bridgeMaxMM ?? 0 })
    setSegments(opId, result.segments, builtWith)
    notes.push(...result.notes)

  } else if (op.type === 'profile') {
    const path = paths.find((p) => p.id === op.pathId)
    if (!path) throw new Error('Source path not found')
    setSegments(opId, await runInWorkerFor(opId, 'generateProfile', path.d, tool, {
      side: op.side, depthMM: op.depthMM, stepDownMM: stepDown(tool, op.stepDownMM, op.depthMM, undefined, op.stepDownManual), direction: forSpindle(op.direction, spindleReversed),
      openDirection: op.openDirection,
      startNear: op.entryHint, rampIn: op.rampIn, safeHeightMM,
      allowanceMM: op.allowanceMM,
      cornerToleranceMM: op.cornerToleranceMM,
      cornerRelief: op.cornerRelief, reliefShortPct: op.reliefShortPct,
      // Ramps belong to what is ridden over, not to the cut: the path's tabs (tabStore
      // `rampDeg`) and the sheet's strips (BridgeSet `rampDeg`).
      tabRampDeg: tabRampDegOf(tabsForGeneration(op.pathId)),
      stripRampDeg: bridges?.rampDeg,
      finishPassMM: op.finishPassMM, springPass: op.springPass,
      startZMM, bridges, stockBottomZMM: -thicknessMM,
    }, tabsForGeneration(op.pathId)), builtWith)

  } else if (op.type === 'pocket') {
    const boundary = paths.find((p) => p.id === op.pathId)
    if (!boundary) throw new Error('Boundary path not found')
    const islandDs = op.islandIds.flatMap((id) => {
      const p = paths.find((x) => x.id === id)
      return p ? [p.d] : []
    })
    const { finishing } = op
    // Bones sized for the tool that cuts the finished wall: the finishing tool, when there is one.
    const finishTool = finishing ? tools.find((t) => t.id === finishing.toolId) : undefined
    const relief = reliefFor(op, (finishTool ?? tool).diameterMM / 2)
    if (finishing && op.finishHalf) {
      // THE FINISHING HALF: its own tool over what the clearing half leaves. Both halves read
      // the same settings, so they agree about the stock between them.
      const clearTool = tools.find((t) => t.id === finishing.clearToolId)
      if (!clearTool) throw new Error('Clearing tool not found')
      const result = await runInWorkerFor(opId, 'generatePocketFinish', boundary.d, tool, clearTool, {
        depthMM: op.depthMM, islandDs, finishAllowanceMM: op.allowanceMM,
        wallStockMM: finishing.wallStockMM, floorStockMM: finishing.floorStockMM, floor: finishing.floor, walls: finishing.walls,
        strategy: finishing.strategy,
        stepDownMM: stepDown(tool, finishing.stepDownMM, op.depthMM, pocketEngagementFraction(finishing.strategy, finishing.stepoverPercent), finishing.stepDownManual),
        stepoverPercent: finishing.stepoverPercent, direction: forSpindle(op.direction, spindleReversed), fillDirection: forSpindle(finishing.fillDirection, spindleReversed),
        rampIn: op.rampIn, springPass: finishing.springPass, startZMM, safeHeightMM, relief,
      })
      setSegments(opId, result.segments, builtWith)
      notes.push(...result.notes)
    } else {
      const depthMM = clearingDepthMM(op)
      const job = depthMM === 0
        // No deeper than the floor stock: the finishing tool takes all of it, as below.
        ? Promise.resolve({ segments: [], notes: [] })
        : runInWorkerFor(opId, 'generatePocket', boundary.d, tool, {
        strategy: op.strategy ?? 'raster',
        // Short of the floor by what the finishing half takes off it.
        depthMM,
        stepDownMM: stepDown(tool, op.stepDownMM, op.depthMM, pocketEngagementFraction(op.strategy, op.stepoverPercent), op.stepDownManual),
        stepoverPercent: op.stepoverPercent, direction: forSpindle(op.direction, spindleReversed), fillDirection: forSpindle(op.fillDirection, spindleReversed),
        islandDs, angle: op.passAngleDeg, autoAngle: op.autoAngle, startNear: op.entryHint, rampIn: op.rampIn,
        finishAllowanceMM: finishing ? (op.allowanceMM ?? 0) + pocketWallStockMM(finishing) : op.allowanceMM,
        startZMM,
        safeHeightMM,
        relief,
        markWideCuts: true,
        ...(overrides.forceStrategy ? { forceStrategy: true } : {}),
      })
      // Nowhere the clearing tool fits is not a failure when a smaller one follows: that one
      // cuts all of it, and this half is empty (`nothingToCut`).
      const pocket = finishing
        ? await job.catch((e: unknown) => { if (e instanceof GeometryTooSmallError) return { segments: [], notes: [] }; throw e })
        : await job
      setSegments(opId, pocket.segments, builtWith)
      notes.push(...pocket.notes)
    }

  } else if (op.type === 'drill') {
    // Both modes re-read their holes from the source path when they have one, so a
    // hole that moves takes its drilling with it. `extractCircles` returns one per
    // SUBPATH: a pinion's pin ring is eight holes under one id, not one hole the
    // size of the ring.
    const srcPath = op.pathId ? paths.find((p) => p.id === op.pathId) : undefined
    const circles = srcPath ? extractCircles(srcPath) : []
    if (op.drillMode === 'helical') {
      let holes: HoleSpec[] = circles
      if (holes.length === 0) {
        // No source (deleted, or edited into something that is not round): fall back
        // to what the op stored — the list, or the single hole of an older op.
        holes = op.helicalHoles?.length
          ? op.helicalHoles
          : [{ cx: op.helicalCenterX ?? 0, cy: op.helicalCenterY ?? 0, radiusMM: (op.helicalRadius ?? 0) + tool.diameterMM / 2 }]
      } else if (!sameHoles(holes, op.helicalHoles)) {
        // Persist what was derived (yes, generation writes op params here): the edit
        // view displays it, and it is the fallback above once the source is gone.
        // Singular fields stay in step for the first hole so an older reader still
        // sees something sane.
        //
        // ONLY WHEN IT CHANGED. The form already stores the holes it read, so this is
        // normally a no-op — but a store write all the same, outside the derived batch,
        // and each one re-renders everything that draws the program. 378 holes drilled
        // after 1653 carved labels took 40 s, nearly all of it repainting the labels.
        updateOperation(opId, {
          helicalHoles: holes,
          helicalCenterX: holes[0].cx, helicalCenterY: holes[0].cy,
          helicalRadius: Math.max(0, holes[0].radiusMM - tool.diameterMM / 2),
        } as Parameters<typeof updateOperation>[1], { record: false })
      }
      setSegments(opId, await runInWorkerFor(opId, 'generateHelicalDrills', holes, tool, {
        depthMM: op.depthMM, stepDownMM: stepDown(tool, op.stepDownMM, op.depthMM, undefined, op.stepDownManual),
        startNear: op.entryHint, safeHeightMM, startZMM,
      }), builtWith)
    } else {
      // Derived, but NOT written back: `points` is the recorded payload of a
      // clicked-points peck op, so it stays out of DERIVED_OP_KEYS and writing it
      // here without recording would make the live op differ from its replay.
      // Nothing else reads it — segments are what cut — so recomputing each time is
      // enough.
      const points = circles.length > 0 ? circles.map((c) => ({ x: c.cx, y: c.cy })) : (op.points ?? [])
      setSegments(opId, await runInWorkerFor(opId, 'generatePeckDrill', points, tool, {
        depthMM: op.depthMM, stepDownMM: stepDown(tool, op.stepDownMM, op.depthMM, undefined, op.stepDownManual), startNear: op.entryHint, safeHeightMM, startZMM,
      }), builtWith)
    }

  } else if (op.type === 'surface') {
    const surfaceParams = {
      depthMM: op.depthMM, stepDownMM: stepDown(tool, op.stepDownMM, op.depthMM, undefined, op.stepDownManual),
      stepoverPercent: op.stepoverPercent, passAngleDeg: op.passAngleDeg,
      // In M3 terms, as every cut with a hand; mixed zigzags whichever way the spindle turns.
      direction: forSpindle(op.direction, spindleReversed),
      safeHeightMM,
    }
    if (op.boundary === 'path') {
      const shape = paths.find((p) => p.id === op.boundaryPathId)
      if (!shape) throw new Error('Boundary path not found')
      requireClosedSubpaths(flattenPath(shape.d, 0.05), { cut: 'surfacing inside it', remedy: 'Close the path, or pick another boundary.', noun: 'Boundary' })
      // The pass along the wall is climb, a pocket's own default, unless the passes say otherwise.
      const wall = op.direction === 'conventional' ? 'conventional' : 'climb'
      setSegments(opId, await runInWorkerFor(opId, 'generateSurfaceInShape', shape.d, tool, { ...surfaceParams, wallDirection: forSpindle(wall, spindleReversed) }), builtWith)
    } else {
      setSegments(opId, await runInWorkerFor(opId, 'generateSurface', tool, { widthMM: stockW, heightMM: stockH, ...surfaceParams }), builtWith)
    }

  } else if (op.type === 'vcarve') {
    const path = paths.find((p) => p.id === op.pathId)
    if (!path) throw new Error('Source path not found')
    const islandDs = op.islandIds.flatMap((id) => {
      const p = paths.find((x) => x.id === id)
      return p ? [p.d] : []
    })
    // generateVCarve measures depth from stock top (`zStartMM` shifts the datum down and
    // `maxDepthMM` caps the TOTAL) — that convention is load-bearing for the male-inlay
    // path, so the conversion from "depth below the start surface" happens here.
    const zStartMM = -startZMM
    // The V-bit's passes; an op without them carves to depth in one.
    const carvePasses = (vbit: Tool): DepthPasses => ({
      stepDownMM: (op.carveStepMM ?? 0) > 0 ? stepDown(vbit, op.carveStepMM!, op.maxDepthMM, undefined, !op.carveStepAuto) : 0,
      finishMM: op.carveFinishMM,
    })
    if (op.clearing && clearsWithVbit(op)) {
      // FLAT-BOTTOMED BY THE V-BIT ALONE: one op, one tool, no end mill. The bit is the op's
      // own tool — the ids inside `clearing` only say that it clears for itself.
      const result = await runInWorkerFor(opId, 'generateFlatVCarve', path.d, null, tool, {
        angleDeg: bitAngle(tool, opId), maxDepthMM: op.maxDepthMM, islandDs,
        stepDownMM: op.maxDepthMM, stepoverPercent: op.clearing.stepoverPercent,
        safeHeightMM, startZMM, vFloorStepMM: op.clearing.vFloorStepMM, passes: carvePasses(tool),
      }, 'vbit')
      setSegments(opId, result.segments, builtWith)
      notes.push(...result.notes)
    } else if (op.clearing) {
      // FLAT-BOTTOMED: this op is one half — the end mill's floor or the V-bit's walls —
      // and generates only that half. Both halves read the same settings, so they agree.
      const { clearing } = op
      const endmill = tools.find((t) => t.id === clearing.toolId)
      const vbit = tools.find((t) => t.id === clearing.vbitToolId)
      if (!endmill) throw new Error('Clearing tool not found')
      if (!vbit) throw new Error('V-bit tool not found')
      const clear = !!op.clearPass
      const result = await runInWorkerFor(opId, 'generateFlatVCarve', path.d, endmill, vbit, {
        angleDeg: bitAngle(vbit, opId), maxDepthMM: op.maxDepthMM, islandDs,
        // The end mill's. The V-bit's walls are worked out at full depth, and `passes` steps them.
        stepDownMM: clear ? stepDown(endmill, clearing.stepDownMM, op.maxDepthMM, undefined, op.stepDownManual) : op.maxDepthMM,
        stepoverPercent: clearing.stepoverPercent, rampIn: clearing.rampIn ?? true,
        safeHeightMM, startZMM,
        vFloorStepMM: clearing.vFloorStepMM, skipVFloor: clearing.skipVFloor,
        floorStrategy: clearing.floorStrategy, passes: clear ? undefined : carvePasses(vbit),
      }, clear ? 'endmill' : 'vbit')
      setSegments(opId, result.segments, builtWith)
      notes.push(...result.notes)
    } else {
      const vcarve = await runInWorkerFor(opId, 'generateVCarve', path.d, tool, {
        angleDeg: bitAngle(tool, opId), maxDepthMM: op.maxDepthMM + zStartMM, zStartMM, islandDs,
        startNear: op.entryHint, safeHeightMM, passes: carvePasses(tool),
      })
      setSegments(opId, vcarve.segments, builtWith)
      notes.push(...vcarve.notes)
    }

  } else if (op.type === 'photovcarve') {
    const imgPath = paths.find((p) => p.id === op.pathId)
    if (!imgPath) throw new Error('Image path not found')
    if (!imgPath.imageSrc) throw new Error('Path is not an image import')
    const rect = extractRectInfo(imgPath.d)
    if (!rect) throw new Error('This image is no longer a rectangle — undo the edit that reshaped it, or re-import the image')
    // Decoded here rather than in the worker: pixel decoding needs a canvas, and the
    // loader caches by data URL so a regenerate sweep decodes each photo once.
    const image = await loadImageLuminance(imgPath.imageSrc)
    setSegments(opId, await runInWorkerFor(opId, 'generatePhotoVCarve', image, rect, tool, {
      angleDeg: bitAngle(tool, opId), passAngleDeg: op.passAngleDeg,
      // Depths are relative to the surface the photo is carved into, so a picture in a
      // pocket floor cuts the same greyscale band there that it would on bare stock.
      minDepthMM: op.minDepthMM, maxDepthMM: op.maxDepthMM, zStartMM: startZMM, safeHeightMM,
    }), builtWith)

  } else if (op.type === 'profile3d') {
    const stlPath = paths.find((p) => p.id === op.pathId)
    if (!stlPath) throw new Error('Model path not found')
    // The model is an STL, or a picture read as a depth map (cam/depthMapMesh), which the
    // worker turns into a mesh and then carves by exactly the same code.
    const imageRect = stlPath.imageSrc ? extractRectInfo(stlPath.d) : null
    if (stlPath.imageSrc && !imageRect) throw new Error('This image is no longer a rectangle — undo the edit that reshaped it, or re-import the image')
    if (!stlPath.imageSrc && (!stlPath.stlSrc || !stlPath.stlModelBounds)) throw new Error('Path is not an STL or image import')
    const cncBbox = getBBox(stlPath.d)
    if (!cncBbox) throw new Error('Could not read the model outline — the model may be empty')
    // Turned to stand as its outline does (cam/stlPlacement.ts); untouched when it is not turned.
    const placedStl = stlPath.stlSrc && stlPath.stlModelBounds
      ? placeStlModel(decodeStlMesh(stlPath.stlSrc).positions, stlPath.stlModelBounds, stlPath.d, stlPath.modelUp)
      : null
    // Roughing runs with a ball nose, a bull nose or a flat end mill. A rough tool since deleted or retyped in the library is simply no roughing pass —
    // and then no roughing id either, so nothing downstream announces a tool that never
    // cuts. The G-code reads the handover from the segments anyway (initialToolId).
    const roughCandidate = op.roughingToolId ? tools.find((t) => t.id === op.roughingToolId) : undefined
    const roughingTool = roughCandidate?.type === 'ballnose' || roughCandidate?.type === 'bullnose' || roughCandidate?.type === 'endmill' ? roughCandidate : undefined
    // A model sunk below the stock top still stops above the stock's bottom.
    const depthMM = profile3dDepthMM(op.maxDepthMM, useWorkpieceStore.getState().thicknessMM)
    if (modelBelowCut(op.modelTopMM, depthMM)) throw new Error(MODEL_BELOW_CUT_MSG)
    let boundaryRings: Pt2[][] | undefined
    if (op.boundary === 'stock') {
      boundaryRings = [[[0, 0], [stockW, 0], [stockW, stockH], [0, stockH]]]
    } else if (op.boundary === 'path') {
      const bPath = paths.find((p) => p.id === op.boundaryPathId)
      if (!bPath) throw new Error('Boundary path not found')
      boundaryRings = flattenPath(bPath.d, 0.05).filter((r) => r.length >= 2)
      requireClosedSubpaths(boundaryRings, { cut: 'a 3D boundary', remedy: 'Close the path, or pick another boundary.', noun: 'Boundary' })
    } else if (op.boundary === 'outlineInside') {
      // The model's outline as a drawn limit: the tool's EDGE stays inside it, so the steep
      // side round the model is left standing for a 2D profile (not boundaryIsModel). An STL's
      // silhouette (which errs outward by a cell or so); a depth map's box.
      boundaryRings = stlPath.stlSrc
        ? tabOutline(stlPath).filter((r) => r.length >= 3)
        : flattenPath(stlPath.d, 0.05).filter((r) => r.length >= 3)
    } else if (op.boundary === 'outline' && stlPath.stlSrc) {
      // The model's own outline seen from above (cam/stlOutline): cut round a round model,
      // not square. It is the model's, so each tool runs its radius past it (boundaryIsModel).
      boundaryRings = tabOutline(stlPath).filter((r) => r.length >= 3)
    } else if (imageRect ? Math.abs(Math.sin(2 * imageRect.rotationDeg * Math.PI / 180)) > 1e-6 : placedStl?.turned) {
      // A turned picture's or model's box holds four corners it does not cover; bounded by
      // the box they would be cut down to the floor. The outline itself is the boundary instead.
      boundaryRings = [flattenPath(stlPath.d, 0.05)[0]]
    }
    const p3dParams: Profile3dParams = {
      stepoverPercent: op.stepoverPercent,
      // A 'waterline-sliced' op (an experiment, since removed) is cut as a waterline.
      // A depth map is raster only (waterline ran out of memory on one) — whatever was saved.
      finishStrategy: stlPath.imageSrc ? 'raster'
        : op.finishStrategy && op.finishStrategy !== 'raster' ? 'waterline' : op.finishStrategy,
      rasterAngleDeg: op.rasterAngleDeg,
      maxDepthMM: depthMM,
      roughingRadiusMM: roughingTool ? roughingTool.diameterMM / 2 : undefined,
      roughingFlat: roughingTool?.type === 'endmill',
      roughingCornerRadiusMM: roughingTool?.type === 'bullnose' ? cornerRadiusMM(roughingTool) : undefined,
      roughingStepoverPercent: op.roughingStepoverPercent,
      roughingStepDownMM: roughingTool != null && op.roughingStepDownMM != null
        ? stepDown(roughingTool, op.roughingStepDownMM, depthMM, undefined, op.stepDownManual)
        : op.roughingStepDownMM,
      roughingStockAllowanceMM: op.roughingStockAllowanceMM,
      roughingRasterAngleDeg: op.roughingRasterAngleDeg,
      finishDirection: op.finishDirection,
      roughingDirection: op.roughingDirection,
      skipFlatTolMM: op.skipFlatTolMM,
      rampIn: op.rampIn,
      roughingRampIn: op.roughingRampIn,
      // An M4 in the post's spindle-on line turns the spindle anticlockwise: climb and
      // conventional swap sides (passHand, cam/spindleHand.ts).
      spindleReverse: spindleReversed,
      roughingToolId: roughingTool?.id,
      finishingToolId: op.toolId,
      safeHeightMM,
      rapidMmMin: machineRates().rapidMmMin,
      rapidZMmMin: useWorkpieceStore.getState().maxRateZMmMin,
      roughingXyFeedMmMin: roughingTool?.xyFeedMmMin,
      roughingZFeedMmMin: roughingTool?.zFeedMmMin,
      modelTopMM: op.modelTopMM,
      boundaryRings,
      boundaryOpen: op.boundary === 'stock',
      // A turned model's outline stands in for its box: the tools run their radius past it.
      boundaryIsModel: op.boundary !== 'stock' && op.boundary !== 'path' && op.boundary !== 'outlineInside',
      // HOLDING TABS on the model's outline (cam/profile3dTabs): where each sits, which way
      // is IN to the model, and its top — its height off the STOCK's bottom, as every tab's
      // (`holdTopZ`), so a cut that stops short of the bottom has none.
      tabs: (() => {
        // The model's silhouette (cam/stlOutline), as the tabs were placed on.
        const outline = tabOutline(stlPath).filter((r) => r.length >= 3)
        return (tabsForGeneration(op.pathId) ?? []).flatMap((tab) => {
          const at = tabPointAt(outline, tab.t)
          if (!at) return []
          // In is the side of the outline its inside is on: try the left of travel.
          const left = outline.some((r) => pointInPolygon(at.x - at.ty * 0.01, at.y + at.tx * 0.01, r))
          const [nx, ny] = left ? [-at.ty, at.tx] : [at.ty, -at.tx]
          return [{ x: at.x, y: at.y, nx, ny, lengthMM: tab.lengthMM, topZ: holdTopZ(0, depthMM, tab.heightMM, -useWorkpieceStore.getState().thicknessMM) }]
        })
      })(),
    }
    if (stlPath.imageSrc && imageRect) {
      // Decoded on the main thread (it needs a canvas), cached by data URL.
      const image = await loadImageLuminance(stlPath.imageSrc)
      setSegments(opId, await runInWorkerFor(opId, 'generateProfile3dImage', image, imageRect,
        op.reliefDepthMM ?? DEFAULT_RELIEF_MM, !!op.invertDepth, tool, p3dParams), builtWith)
    } else {
      // Decoded once per model and shared (see decodeStlMesh); the worker call clones them.
      const { indices } = decodeStlMesh(stlPath.stlSrc!)
      setSegments(opId, await runInWorkerFor(opId, 'generateProfile3d', placedStl!.positions, indices, placedStl!.bounds, cncBbox, tool, p3dParams), builtWith)
    }

  } else if (op.type === 'rotary3d') {
    const { rotary, machineXDir } = useWorkpieceStore.getState()
    if (!rotary) throw new Error('A Rotary Carve needs rotary stock: set it in Project settings')
    const models = pathIdsOf(op).flatMap((id) => {
      const p = paths.find((x) => x.id === id)
      if (!p?.stlSrc || !p.stlModelBounds || !p.rotaryPlace) return []
      // Shared, and cloned by the worker call (decodeStlMesh).
      return [{ name: p.name, ...decodeStlMesh(p.stlSrc), bounds: p.stlModelBounds, place: p.rotaryPlace }]
    })
    const roughingTool = op.roughingToolId ? tools.find((t) => t.id === op.roughingToolId) : undefined
    if (op.roughingToolId && !roughingTool) throw new Error('Its roughing tool is no longer in the Tool Library. Pick another one.')
    const { shape, lengthMM, sizeMM, chuckMM, tailstock } = rotary
    const result = await runInWorkerFor(opId, 'generateRotaryCarve', models, tool, rotaryRunsAcross(rotary.axis, machineXDir), {
      bar: { shape, lengthMM, sizeMM, chuckMM, tailMM: heldTailMM(rotary), freeEnd: !tailstock },
      direction: op.direction, climb: forSpindle(op.finishDirection ?? 'conventional', spindleReversed) === 'climb',
      stepoverPercent: op.stepoverPercent, stemMM: op.stemMM, safeHeightMM,
      roughing: roughingTool ? {
        tool: roughingTool, stepoverPercent: op.roughingStepoverPercent ?? 40, allowanceMM: op.roughingStockAllowanceMM ?? 0.4,
        climb: forSpindle(op.roughingDirection ?? 'conventional', spindleReversed) === 'climb',
        stepDownMM: stepDown(roughingTool, op.roughingStepDownMM ?? 2, sizeMM / 2, undefined, op.stepDownManual),
      } : undefined,
    })
    setSegments(opId, result.segments, builtWith)
    notes.push(...result.notes)

  } else if (op.type === 'trochoidal') {
    const path = paths.find((p) => p.id === op.pathId)
    if (!path) throw new Error('Source path not found')
    setSegments(opId, await runInWorkerFor(opId, 'generateTrochoidal', path.d, tool, {
      side: op.side, depthMM: op.depthMM,
      stepDownMM: stepDown(tool, op.stepDownMM, op.depthMM, trochoidalEngagementFraction(tool, op.trochStepMM), op.stepDownManual),
      direction: forSpindle(op.direction, spindleReversed), trochStepMM: op.trochStepMM, trochRadiusMM: op.trochRadiusMM,
      finishingPass: op.finishingPass, rampIn: op.rampIn, startNear: op.entryHint, safeHeightMM, bridges,
      stockBottomZMM: -thicknessMM,
    }, tabsForGeneration(op.pathId)), builtWith)

  } else if (op.type === 'fluting') {
    const path = paths.find((p) => p.id === op.pathId)
    if (!path) throw new Error('Source path not found')
    setSegments(opId, await runInWorkerFor(opId, 'generateFluting', path.d, tool, {
      depthMM: op.depthMM,
      stepDownMM: stepDown(tool, op.stepDownMM, op.depthMM, undefined, op.stepDownManual),
      profile: op.profile, smooth: op.smooth, reverse: op.reverse, safeHeightMM, startZMM,
    }), builtWith)

  } else if (op.type === 'inlay') {
    const path = paths.find((p) => p.id === op.pathId)
    if (!path) throw new Error('Source path not found')
    // vbitToolId === 'none' (INLAY_NO_FINISH) → female roughing-only, no finish tool.
    const noFinish = op.vbitToolId === 'none'
    const vbitTool: Tool | null = noFinish ? null : (tools.find((t) => t.id === op.vbitToolId) ?? null)
    const pocketTool = tools.find((t) => t.id === op.pocketToolId)
    if (!noFinish && !vbitTool) throw new Error('V-bit tool not found')  // male/finish always needs it
    if (!pocketTool) throw new Error('Pocket/profile tool not found')
    // islandDs and islandPlugDs are indexed in parallel, so a deleted island drops both.
    const islandEntries = op.islandIds.flatMap((id, i) => {
      const p = paths.find((x) => x.id === id)
      if (!p) return []
      const plugs = (op.islandPlugIds?.[i] ?? []).flatMap((pid) => {
        const q = paths.find((x) => x.id === pid)
        return q ? [q.d] : []
      })
      return [{ d: p.d, plugs }]
    })
    const inlayParams = {
      angleDeg: bitAngle(vbitTool, opId, op.linkedOpId), pocketDepthMM: op.pocketDepthMM,
      stepDownMM: stepDown(pocketTool, op.stepDownMM, op.pocketDepthMM, undefined, op.stepDownManual), stepoverPercent: op.stepoverPercent,
      glueLineMM: op.glueLineMM, clearanceMM: op.clearanceMM,
      rampIn: op.rampIn, mirrorX: op.mirrorX, mirrorAxisX: op.mirrorAxisX, vFloorStepMM: op.vFloorStepMM,
      floorStrategy: op.floorStrategy,
      islandDs: islandEntries.map((e) => e.d),
      islandPlugDs: islandEntries.map((e) => e.plugs),
      // Male, inverted grouping: the background outline and the other plugs standing in
      // it. A deleted field simply drops the clearance rather than failing the op.
      fieldD: op.fieldId ? paths.find((p) => p.id === op.fieldId)?.d : undefined,
      fieldPlugDs: (op.fieldPlugIds ?? []).flatMap((id) => {
        const p = paths.find((x) => x.id === id)
        return p ? [p.d] : []
      }),
      // Male: the cut-out band, already in the machine frame. A deleted one is dropped.
      bandD: op.role === 'male' && op.bandId ? paths.find((p) => p.id === op.bandId)?.d : undefined,
      safeHeightMM,
    }
    // The linked half is built by this same call, so its stamp is taken now as well.
    const linkedAtStart = op.linkedOpId ? operations.find((o) => o.id === op.linkedOpId) : undefined
    const linkedBuiltWith = {
      entryHint: linkedAtStart?.entryHint, safeHeightMM, stepDowns,
      ...(linkedAtStart ? { toolShapes: toolShapesOf(linkedAtStart, toolsById) } : {}),
      startZMM: linkedAtStart
        ? resolveStartZForOp(linkedAtStart, operations, paths, { widthMM: stockW, heightMM: stockH }, tools).zMM
        : 0,
    }
    const result = op.role === 'female'
      ? await runInWorkerFor(inlayJobKey(op), 'generateInlayFemale', path.d, pocketTool, vbitTool, inlayParams)
      : await runInWorkerFor(inlayJobKey(op), 'generateInlayMale', path.d, pocketTool, vbitTool, inlayParams)
    setSegments(opId, op.phase === 'vbit' ? result.vbitSegs : result.endmillSegs, builtWith)
    notes.push(...result.notes)
    if (op.linkedOpId) {
      const linkedOp = useToolpathStore.getState().operations.find((o) => o.id === op.linkedOpId)
      if (linkedOp?.type === 'inlay') {
        setSegments(op.linkedOpId, op.phase === 'vbit' ? result.endmillSegs : result.vbitSegs, linkedBuiltWith)
      }
    }
  }

  // No generatedWith overwrite here: setSegments already stamps the entry hint, safe height
  // AND start height these segments were built from. The regenerate this replaced wrote
  // `{ entryHint, safeHeightMM }` over that stamp afterwards, which threw away startZMM —
  // so any op it regenerated off stock top read as drifted to the start optimizer and was
  // generated again on every simulate/export, and revalidateStartHeights never checked it.
  const _segs = useToolpathStore.getState().operations.find((o) => o.id === opId)?.segments.length ?? 0
  const _label = op.type === 'pocket' ? `pocket/${op.strategy ?? 'raster'}` : op.type
  perfLog(`[perf] toolpath-gen ${_label}: ${(performance.now() - _t0).toFixed(0)}ms → ${_segs} segs`)
  return { notes }
}
