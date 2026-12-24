import { opCell, opsAtSheetOrigins, opsOnCell, programSheetCount, sameCell, STOCK_CELL } from './sheets'
import { holdStatusNow } from '../tools/holdStatus'
import { dowelDepthMM } from './doubleSided'
import { tileCount, tileOps, tilingProblem } from './tiling'
import { reachesProgram, willReachProgram, isThroughCut, overrideFor } from './programOps'
import { sheetLayoutNow } from '../canvas/useSheets'
import { useToolpathStore, nothingToCut, type AnyOperation } from '../store/toolpathStore'
import { useToolStore } from '../store/toolStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useWorkpieceStore, fmtLen, zDatumOffsetMM, machineMotionLimits, type Material } from '../store/workpieceStore'
import { feedsForTool, fmtPercent, type FeedOverride, aimChipLoad, toolChipCeilingMM, CHIP_RUBBING_RATIO, CHIP_HEAVY_RATIO } from './feeds'
import { feedDiameterMM, maxCutRadiusMM } from './geom'
import { generateGcodeWithOps, initialToolId, programToolRuns, endBlockLowTravelMM } from './gcode'
import { movesToDrawing, toMachine } from './machineFrame'
import { parseGcode, segTool, toolTypeOf, feedDiameterOf, type ParsedGcode } from '../sim/gcodeParser'
import { lengthBelowSpeed } from '../sim/motionPlanner'
import { originWorldXY } from '../canvas/layers/WorkpieceLayer'
import { findRapidGouges } from '../sim/rapidGouge'
import { cutsIntoParts, repeatedCuts } from './overlapCheck'
import { usePathsStore } from '../store/pathsStore'
import { materialInfo } from '../store/materialStore'

export interface PreflightWarning {
  level: 'warn' | 'info'
  text: string
}

interface PreflightTool {
  name: string
  diameterMM: number
  rpm: number
}

export interface ExportPreflight {
  hasToolpaths: boolean
  units: 'mm' | 'in'
  machine: {
    profileName: string
    outputUnits: 'mm' | 'in'
    origin: string
    zOrigin: 'top' | 'bottom'
    safeHeightMM: number
    maxFeedMmMin: number
    minSpindleRpm: number
    maxSpindleRpm: number
    rigidity: number
    autoFeed: boolean
  }
  stock: { widthMM: number; heightMM: number; thicknessMM: number }
  job: {
    operationCount: number
    /** How many sheets of stock there are (cam/sheets) — more than one, and the export
     *  writes one file per sheet that has something to cut. */
    sheets: number
    /** How many of them have something to cut — the files that export writes. */
    sheetsWithCuts: number
    /** The programs are a tiled job's tiles (cam/tiling), not sheets. */
    tiled: boolean
    tools: PreflightTool[]
    /** Every tool LOAD of a one-program job in the order it runs: a tool the program comes
     *  back to is listed again. These are the files a split-by-tool export writes. Null
     *  when there are several programs (sheets, tiles), each with an order of its own. */
    toolSequence: PreflightTool[] | null
    spindleSpeeds: number[]
    extents: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number } | null
    deepestCutMM: number
    estimatedTimeS: number
  }
  warnings: PreflightWarning[]
}

interface RapidHit { opId: string; depthMM: number; x: number; y: number; sheet: number }
/** The rapids that cut, of each program last checked. Carving the whole stock is 3 s of a big job's
 *  check, and depends on the moves, the bits and the stock but on no feed or speed: a change of those
 *  takes the answer as it was. By operation, not by line: a speed adds lines to the program. */
const rapidHits: { key: unknown[]; hits: RapidHit[] }[] = []

// Gather a summary + safety warnings for the toolpaths about to be exported.
// Mirrors the operation filter used by generateGcode so the report matches the
// file that will actually be written.
export function buildExportPreflight(): ExportPreflight {
  // Each operation in the frame it is CUT in — its own sheet's (cam/sheets). Judged where
  // it lies on the canvas, every part below the first sheet reads as off the stock.
  // A TILED job (cam/tiling) is judged tile by tile, each at its own origin, as it will be
  // cut: the whole board at once would read as wider than the machine every time.
  const stored = useToolpathStore.getState().operations
  const stock = useWorkpieceStore.getState()
  const tiling = stock.tiling
  const tilePrograms = tiling
    ? Array.from({ length: tileCount(tiling) }, (_, k) => tileOps(
      stored.filter((op) => sameCell(opCell(op, stock), STOCK_CELL)), tiling, stock, k,
      (op) => op.generatedWith?.safeHeightMM ?? stock.safeHeightMM))
    : null
  const operations = tilePrograms ? tilePrograms.flat() : opsAtSheetOrigins(stored, stock)
  const sheets = tilePrograms ? tilePrograms.length : sheetLayoutNow().length
  const sheetsWithCuts = tilePrograms ? tilePrograms.filter((ops) => ops.some(reachesProgram)).length : programSheetCount(stored, stock)
  const { tools } = useToolStore.getState()
  const toolsById = Object.fromEntries(tools.map((t) => [t.id, t]))
  const profile = usePostProcessorStore.getState().getActiveProfile()
  const wp = useWorkpieceStore.getState()
  const {
    widthMM, heightMM, thicknessMM, origin, zOrigin, units, material,
    maxFeedMmMin, minSpindleRpm, maxSpindleRpm, safeHeightMM, machineRigidity, autoFeedEnabled,
    tableLimitWidthMM, tableLimitHeightMM, tableLimitDepthMM,
  } = wp
  const xDir = wp.machineXDir ?? 'right'
  // The table's width and height are as the drawing shows it; name each by the machine
  // axis that runs that way, which a turned machine swaps.
  const [wAxis, hAxis] = xDir === 'right' || xDir === 'left' ? ['X', 'Y'] : ['Y', 'X']

  const fmt = (mm: number) => fmtLen(mm, units, 1)
  // These warnings are read while deciding whether to run a job, so the grammar has to
  // hold at n = 1 rather than fall back to "operation(s)".
  const nS = (n: number) => (n === 1 ? '' : 's')
  const nIsAre = (n: number) => (n === 1 ? 'is' : 'are')

  const doneOps = operations.filter(reachesProgram)

  // A double-sided job's dowel holes go into the spoilboard ON PURPOSE (cam/doubleSided):
  // they are judged against their own allowance, never as the job cutting through.
  const ds = wp.doubleSided
  const dowelOp = ds?.dowelPathId
    ? doneOps.find((op) => op.type === 'drill' && (op as { pathId?: string }).pathId === ds.dowelPathId)
    : undefined
  // …and so do a tiled job's pin holes.
  const pinPathIds = new Set(tiling?.pinPathIds ?? [])
  const isRegistration = (op: AnyOperation) => op === dowelOp
    || (op.type === 'drill' && pinPathIds.has((op as { pathId?: string }).pathId ?? ''))
  let partMinZ = Infinity

  // Distinct tools in order of first use (roughing tool first for 3D profiles).
  const usedToolIds: string[] = []
  const addTool = (id?: string) => {
    if (id && toolsById[id] && !usedToolIds.includes(id)) usedToolIds.push(id)
  }
  for (const op of doneOps) {
    // The same rule the G-code follows: a roughing tool counts only if it roughed.
    addTool(initialToolId(op))
    addTool(op.toolId)
  }
  // …and every way each is RUN: an operation can override its tool's feed and speed, so one
  // tool may cut at several. Feeds are judged per use, tools are counted per tool.
  const toolUses: { id: string; over: FeedOverride }[] = []
  for (const op of doneOps) {
    for (const id of new Set([initialToolId(op), op.toolId])) {
      if (!toolsById[id]) continue
      const { feedPercent, spindlePercent } = overrideFor(op, id)
      const over = { feedPercent, spindlePercent }
      if (!toolUses.some((u) => u.id === id && u.over.feedPercent === over.feedPercent && u.over.spindlePercent === over.spindlePercent)) toolUses.push({ id, over })
    }
  }
  const describeTool = (id: string): PreflightTool => {
    const t = toolsById[id]
    return { name: t.name, diameterMM: t.diameterMM, rpm: feedsForTool(t, toolUses.find((u) => u.id === id)?.over).rpm }
  }
  const toolList: PreflightTool[] = usedToolIds.map(describeTool)
  const spindleSpeeds = [...new Set(toolUses.map((u) => feedsForTool(toolsById[u.id], u.over).rpm))].sort((a, b) => a - b)
  const tooFastTools = usedToolIds.filter((id) => toolUses.some((u) => u.id === id && feedsForTool(toolsById[id], u.over).spindleTooFast))

  // Extents in machine coordinates (relative to the work origin, matching the
  // exported G-code). Span is origin-independent so it's used for table checks.
  const org = originWorldXY(origin, widthMM, heightMM)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity
  // How far past the stock's edge a CUT goes, beyond what its own cutter needs: a centre up
  // to the tool's radius past the edge is the cutter's edge reaching it — an outside profile
  // round a part on the edge, or a 3D Profile clearing beside a model that fills its stock
  // (boundary "model" runs each tool its radius past the model's box) — and a rapid off the
  // stock, or any move above its top, touches nothing. Only a cut wholly off the stock says
  // the geometry is somewhere it should not be.
  let offStockMM = 0
  for (const op of doneOps) {
    // The WIDEST each cuts: a taper stores its tip.
    const r = Math.max(...[op.toolId, initialToolId(op)].map((id) => toolsById[id] ? maxCutRadiusMM(toolsById[id]) : 0))
    for (const s of op.segments) {
      if (s.rapid || s.z >= 0) continue
      const past = Math.max(-s.x, s.x - widthMM, -s.y, s.y - heightMM) - r
      if (past > offStockMM) offStockMM = past
    }
  }
  for (const op of doneOps) {
    for (const s of op.segments) {
      const mx = s.x - org.x, my = s.y - org.y
      if (mx < minX) minX = mx
      if (mx > maxX) maxX = mx
      if (my < minY) minY = my
      if (my > maxY) maxY = my
      if (s.z < minZ) minZ = s.z
      if (s.z > maxZ) maxZ = s.z
      if (!isRegistration(op) && s.z < partMinZ) partMinZ = s.z
    }
  }
  const hasExtents = doneOps.length > 0 && Number.isFinite(minX)
  const extents = hasExtents ? { minX, maxX, minY, maxY, minZ, maxZ } : null
  const deepestCutMM = hasExtents ? Math.max(0, -minZ) : 0
  const spanX = hasExtents ? maxX - minX : 0
  const spanY = hasExtents ? maxY - minY : 0

  // Run-time estimate: generate the G-code and run it through the same parser the
  // simulator uses, timed by the machine's planner (acceleration, cornering, max rates).
  // Tool-change pauses are not in it.
  //
  // ONE PROGRAM PER SHEET when there is more than one — what the machine is actually sent,
  // each starting at its sheet's corner — built and parsed ONCE and used by the estimate,
  // the slowed-cut check and the rapid check alike. Building a combined program as well
  // put every op through the writer and the parser twice, and priced a transit between
  // sheets that never happens.
  const sheetOps = tilePrograms ?? sheetLayoutNow().map((cell) => opsOnCell(stored, cell, stock))
  const multi = sheetsWithCuts > 1
  const program = doneOps.length > 0 && !multi ? generateGcodeWithOps(operations, toolsById, 'estimate', profile) : null
  const parsed = program ? parseGcode(program.gcode, undefined, machineMotionLimits()) : null
  const perSheet = doneOps.length > 0 && multi
    ? sheetOps.map((onCell) => {
      if (!onCell.some(reachesProgram)) return null
      const prog = generateGcodeWithOps(onCell, toolsById, 'estimate', profile)
      return { prog, parsed: parseGcode(prog.gcode, undefined, machineMotionLimits()) }
    })
    : null
  const estimatedTimeS = parsed ? parsed.totalTimeS : (perSheet ?? []).reduce((t, s) => t + (s ? s.parsed.totalTimeS : 0), 0)

  // Loads in the order the bits go in, program after program. The next sheet starting with
  // the bit already in the spindle is no change.
  const toolLoads = (multi ? sheetOps : [operations])
    .flatMap((ops) => programToolRuns(ops, toolsById).map((r) => r.toolId))
    .filter((id, i, all) => id !== all[i - 1])
  const toolChanges = Math.max(0, toolLoads.length - 1)

  const warnings: PreflightWarning[] = []

  // Operations that will NOT be in the file. `doneOps` is the export filter, so anything
  // an operation-shaped thing that isn't in it is silently missing from the job — a pocket
  // too small for its cutter leaves that detail uncut with nothing in the G-code to say
  // so. Imported G-code operations are never exported by design, so they aren't reported.
  const exportable = operations.filter((o) => o.type !== 'gcode')
  const named = (ops: typeof operations, max = 4) =>
    ops.slice(0, max).map((o) => o.name).join(', ') + (ops.length > max ? `, +${ops.length - max} more` : '')

  const failed = exportable.filter((o) => o.visible && o.status === 'error')
  if (failed.length > 0) {
    // One representative message: a run of failures over the same selection is almost
    // always the same cause (usually "too small for the selected tool diameter").
    const reason = failed.find((o) => o.errorMessage)?.errorMessage
    warnings.push({
      level: 'warn',
      text: `${failed.length} operation${nS(failed.length)} failed to generate and ${nIsAre(failed.length)} NOT in this file — ${named(failed)}.` +
        (reason ? ` First error: "${reason}".` : '') +
        ` Whatever ${failed.length === 1 ? 'it was' : 'they were'} meant to cut will be left uncut.`,
    })
  }

  // Out-of-date ops are regenerated by the export itself (optimizeStartPoints, in program
  // order) before the file is written — this report is built before that runs, so it says
  // what WILL happen rather than calling them missing.
  const stale = exportable.filter((o) => o.visible && o.status === 'needs-update')
  if (stale.length > 0) {
    warnings.push({
      level: 'info',
      text: `${stale.length} operation${nS(stale.length)} ${nIsAre(stale.length)} out of date and will be regenerated before the file is written — ${named(stale)}. ` +
        `If ${stale.length === 1 ? 'it fails' : 'any fails'} to regenerate, ${stale.length === 1 ? 'it is' : 'those are'} left out of the file.`,
    })
  }

  // An inlay half its partner already cuts completely (thin text: the V-bit's walls meet
  // and take the whole socket) is empty on PURPOSE. It is out of the file for the same
  // reason, and no tool change is emitted for it — but saying so as a warning, in the
  // words used for an op that failed, read as something having gone wrong.
  const noCut = exportable.filter((o) => o.visible && nothingToCut(o, operations))
  if (noCut.length > 0) {
    warnings.push({
      level: 'info',
      text: `${named(noCut)}: nothing to cut — the ${noCut.every((o) => o.type === 'pocket') ? 'finishing tool' : 'V-bit'} clears ${noCut.length === 1 ? 'it' : 'them'} completely, so ` +
        `${noCut.length === 1 ? 'it is' : 'they are'} not in this file and ${noCut.length === 1 ? 'its tool is' : 'their tools are'} not called for.`,
    })
  }

  const ungenerated = exportable.filter(
    (o) => o.visible && !nothingToCut(o, operations)
      && (o.status === 'pending' || o.status === 'generating' || (o.status === 'done' && o.segments.length === 0))
  )
  if (ungenerated.length > 0) {
    warnings.push({
      level: 'warn',
      text: `${ungenerated.length} operation${nS(ungenerated.length)} ${ungenerated.length === 1 ? 'has' : 'have'} no toolpath and ${nIsAre(ungenerated.length)} NOT in this file — ${named(ungenerated)}.`,
    })
  }

  const hiddenOps = exportable.filter((o) => !o.visible)
  if (hiddenOps.length > 0) {
    // Deliberate, so info rather than warn — but it still changes what gets cut.
    warnings.push({
      level: 'info',
      text: `${hiddenOps.length} hidden operation${nS(hiddenOps.length)} ${nIsAre(hiddenOps.length)} excluded from this file — ${named(hiddenOps)}.`,
    })
  }

  // A cut wholly off the stock — the bit cuts air, or whatever lies beside it.
  const tol = 0.01
  if (hasExtents && offStockMM > tol) {
    warnings.push({
      level: 'warn',
      text: `Toolpath extends outside the stock (${fmt(widthMM)} × ${fmt(heightMM)}). ` +
        `The tool will cut beyond the stock — reposition the geometry or enlarge the workpiece.`,
    })
  }

  if (spindleSpeeds.length > 1) {
    warnings.push({
      level: 'info',
      text: `This job uses ${spindleSpeeds.length} different spindle speeds (${spindleSpeeds.join(', ')} RPM). ` +
        `If your machine can't set spindle speed from G-code, set it by hand at each change.`,
    })
  }

  if (toolList.length > 1) {
    warnings.push({
      level: 'info',
      text: `This job uses ${toolList.length} tools — ${toolChanges} tool change${nS(toolChanges)} required. ` +
        `Swap the tool and re-zero Z when the program pauses.`,
    })
  }

  if (tableLimitWidthMM > 0 && spanX > tableLimitWidthMM) {
    warnings.push({ level: 'warn', text: `Toolpath ${wAxis} span ${fmt(spanX)} exceeds the table travel of ${fmt(tableLimitWidthMM)}.` })
  }
  if (tableLimitHeightMM > 0 && spanY > tableLimitHeightMM) {
    warnings.push({ level: 'warn', text: `Toolpath ${hAxis} span ${fmt(spanY)} exceeds the table travel of ${fmt(tableLimitHeightMM)}.` })
  }
  if (tableLimitDepthMM > 0 && deepestCutMM > tableLimitDepthMM) {
    warnings.push({ level: 'warn', text: `Deepest cut ${fmt(deepestCutMM)} exceeds the max Z travel of ${fmt(tableLimitDepthMM)}.` })
  }

  const deepestPartCutMM = Number.isFinite(partMinZ) ? Math.max(0, -partMinZ) : 0
  if (deepestPartCutMM > thicknessMM + 1e-3) {
    warnings.push({
      level: 'info',
      text: `Deepest cut ${fmt(deepestPartCutMM)} goes through the ${fmt(thicknessMM)} stock — use a spoilboard or tabs to hold the part.`,
    })
  }

  // The way home after the last cut, if the post brings the tool down first (its text is the
  // user's, so it is said rather than rewritten).
  const homeZ = doneOps.length > 0 ? endBlockLowTravelMM(profile.endGcode, profile.unitMode, safeHeightMM) : null
  if (homeZ !== null) {
    warnings.push({
      level: 'warn',
      text: `The end G-code of "${profile.name}" goes down to ${fmt(homeZ)} and then moves across the board, below the safe height of ${fmt(safeHeightMM)}: ` +
        `it can hit a clamp the job itself clears. In the post-processor's End G-code, write Z{safeZ} for that height.`,
    })
  }

  // A PART CUT FREE WITH NOTHING HOLDING IT (tools/holdStatus — the rule Hold-down's list
  // uses): on the last pass the cutter throws it, or it shifts into the bit and breaks it.
  // Easy to miss on the canvas, so it is said by name.
  const loose = holdStatusNow(willReachProgram).filter((h) => h.heldBy === 'none')
  if (loose.length > 0) {
    const names = loose.slice(0, 4).map((h) => h.path.name).join(', ') + (loose.length > 4 ? `, +${loose.length - 4} more` : '')
    warnings.push({
      level: 'warn',
      text: `${loose.length} part${nS(loose.length)} ${nIsAre(loose.length)} cut free with nothing holding ${loose.length === 1 ? 'it' : 'them'} (${names}) — ` +
        `the cutter can throw a loose part or break the bit. Add tabs or holding strips in Hold-down.`,
    })
  }

  // A CUT AFTER A THROUGH-CUT, on the same sheet: the through-cut frees its part, so what
  // comes after it is cut in a part that may have shifted (held or not, tabs give a little).
  // Another through-cut is fine there: that is the order the parts come free in.
  const cutAfterFree = sheetOps.flatMap((ops) => {
    const live = ops.filter(willReachProgram)
    const first = live.findIndex((o) => isThroughCut(o, thicknessMM))
    return first < 0 ? [] : live.slice(first + 1).filter((o) => !isThroughCut(o, thicknessMM))
  })
  if (cutAfterFree.length > 0) {
    warnings.push({
      level: 'warn',
      text: `${cutAfterFree.length} operation${nS(cutAfterFree.length)} ${cutAfterFree.length === 1 ? 'runs' : 'run'} after a through-cut — ${named(cutAfterFree)}. ` +
        `The part may have moved by then: put the through-cuts last.`,
    })
  }

  // CUTS THAT OVERLAP BY MISTAKE (cam/overlapCheck): one part's cut running into another part,
  // and the same cut made twice. Read where they lie on the canvas, as the paths are.
  const intoParts = cutsIntoParts(stored, usePathsStore.getState().paths, toolsById)
  if (intoParts.length > 0) {
    const n = intoParts.length
    warnings.push({
      level: 'warn',
      text: `Parts overlap or are too close together: ${intoParts.slice(0, 3).map((h) =>
        `the cut round ${h.byName} goes ${fmtLen(h.depthMM, units, 2)} into ${h.intoName}`).join('; ')}` +
        `${n > 3 ? `; +${n - 3} more` : ''}. Move them apart, or use a smaller tool.`,
    })
  }
  const repeated = repeatedCuts(stored)
  if (repeated.length > 0) {
    const n = repeated.length
    warnings.push({
      level: 'warn',
      text: `The same cut is made more than once: ${repeated.slice(0, 3).map((g) => named(g)).join('; ')}` +
        `${n > 3 ? `; +${n - 3} more` : ''}. A copy may be lying on top of its original: delete or hide the extra.`,
    })
  }

  if (tiling) {
    const problem = tilingProblem(tiling, stock)
    if (problem) warnings.push({ level: 'warn', text: problem })
    const pinsDrilled = pinPathIds.size > 0 && doneOps.some((op) => isRegistration(op))
    if (!pinsDrilled) {
      warnings.push({ level: 'warn', text: 'Tiled job with no pin holes drilled — the tiles will not line up. They drill themselves once an end mill fits the small hole: pick one in the Tiling form.' })
    }
    warnings.push({
      level: 'info',
      text: `Tiled: ${sheets} tiles, one file each. Put the pins in the first holes after tile 1; after each tile slide the board ${tiling.axis === 'y' ? 'along Y' : 'along X'} until the next holes drop onto the pins. Keep the XY and Z zero.`,
    })
  }

  if (ds) {
    const allowedMM = dowelDepthMM(ds, thicknessMM)
    if (!dowelOp) {
      warnings.push({ level: 'warn', text: 'Double-sided job with no dowel holes drilled — side B will not line up with side A. They drill themselves once an end mill fits the small hole: pick one in the Double-Sided form.' })
    } else {
      const dowelDepth = Math.max(0, -Math.min(...dowelOp.segments.map((s) => s.z)))
      if (dowelDepth > allowedMM + 1e-3) {
        warnings.push({ level: 'warn', text: `The dowel holes go ${fmt(dowelDepth - thicknessMM)} into the spoilboard, deeper than the ${fmt(ds.spoilDepthMM)} allowed.` })
      }
      // First on SIDE A: side B is its own program, cut after the flip.
      const firstOnA = stored.find((op) => reachesProgram(op) && sameCell(opCell(op, stock), STOCK_CELL))
      if (firstOnA?.id !== dowelOp.id) {
        warnings.push({ level: 'warn', text: 'The dowel holes are not the first cut — drill them before anything is cut loose, or the board can shift.' })
      }
    }
    warnings.push({
      level: 'info',
      text: `Double-sided: cut Side A, put the pins in the dowel holes, turn the board over ${ds.flip === 'left-right' ? 'left to right' : 'top to bottom'} onto them, then cut Side B. ` +
        `Keep the XY zero; ${zOrigin === 'top' ? 're-zero Z on the new top face' : 'Z is set from the spoilboard, so it stays'}.`,
    })
  }

  if (tooFastTools.length > 0) {
    warnings.push({
      level: 'warn',
      text: `The spindle can't run slow enough for the material's safe surface speed on ${tooFastTools.length} tool${nS(tooFastTools.length)} — ` +
        `risk of overheating/built-up edge. Use a smaller bit or a slower spindle.`,
    })
  }

  // Chip-load sanity per tool: judge the exported feed's chip load against the
  // rigidity-adjusted target the same way the simulator's gauge does. Chips that
  // are too large can break the bit or stall the spindle; chips that are too small
  // make the edge rub and overheat. (Drills cut by plunging, not feed-per-tooth
  // side load, so they're excluded.)
  const heavyTools: string[] = []
  const rubbingTools: string[] = []
  for (const { id, over } of toolUses) {
    const t = toolsById[id]
    if (t.type === 'drill') continue
    const f = feedsForTool(t, over)
    // Which of its uses, when an operation's override is what put it there.
    const label = [t.name, over.feedPercent !== undefined && `feed ${fmtPercent(over.feedPercent)}`, over.spindlePercent !== undefined && `spindle ${fmtPercent(over.spindlePercent)}`].filter(Boolean).join(' · ')
    const flutes = t.fluteCount > 0 ? t.fluteCount : 1
    if (f.rpm <= 0 || f.xyFeedMmMin <= 0) continue
    const aimFz = aimChipLoad(t.type, feedDiameterMM(t), material, machineRigidity, toolChipCeilingMM(t))
    if (aimFz <= 0) continue
    const ratio = (f.xyFeedMmMin / (f.rpm * flutes)) / aimFz
    if (ratio > CHIP_HEAVY_RATIO) heavyTools.push(label)
    else if (ratio < CHIP_RUBBING_RATIO) rubbingTools.push(label)
  }
  if (heavyTools.length > 0) {
    warnings.push({
      level: 'warn',
      text: `Chip load is too high on ${heavyTools.length} tool${nS(heavyTools.length)} (${heavyTools.join(', ')}) — ` +
        `the chips are too large for the programmed feed and speed, risking tool breakage or a stalled spindle. ` +
        `Lower the feed or raise the RPM${autoFeedEnabled ? '' : ' (or turn on auto feeds & speeds)'}.`,
    })
  }
  if (rubbingTools.length > 0) {
    warnings.push({
      level: 'warn',
      text: `Chip load is too low on ${rubbingTools.length} tool${nS(rubbingTools.length)} (${rubbingTools.join(', ')}) — ` +
        `the tool will rub instead of cut and run hot. ` +
        `Raise the feed or lower the RPM${autoFeedEnabled ? '' : ' (or turn on auto feeds & speeds)'}.`,
    })
  }

  // Chip load lost to the machine SLOWING DOWN: the programmed feed is right, but on a
  // corner-heavy cut the machine never reaches it, and the spindle doesn't slow with it.
  if ((parsed && program) || perSheet) {
    const runs = parsed && program
      ? [{ parsed, opStarts: program.opStarts }]
      : (perSheet ?? []).flatMap((s) => (s ? [{ parsed: s.parsed, opStarts: s.prog.opStarts }] : []))
    const slowed = slowedCutsAcross(runs, zDatumOffsetMM(zOrigin, thicknessMM), material, machineRigidity)
    if (slowed.length > 0) {
      const plastic = materialInfo(material).kind === 'plastic'
      const list = slowed.slice(0, 4).map((o) => {
        const name = operations.find((op) => op.id === o.opId)?.name ?? 'operation'
        return `${name} ${Math.round(o.fraction * 100)}%`
      }).join(', ') + (slowed.length > 4 ? `, +${slowed.length - 4} more` : '')
      warnings.push({
        level: 'warn',
        text: `The machine slows below a cutting chip on part of ${slowed.length} operation${nS(slowed.length)} (${list} of the cut) — ` +
          `corners and short moves it cannot reach full feed on, with the spindle still at full speed. ` +
          (plastic ? `In ${materialInfo(material).label} that is where it melts. ` : `That is where it burns. `) +
          // FIXES IN THE JOB, NEVER IN THE MACHINE. Acceleration and junction deviation are
          // the controller's tuning — set for what the machine can actually do — and raising
          // them to save a cut buys lost steps, ringing or a crash. Chip load is
          // feed ÷ (RPM × flutes), so at the slower real feed it comes back with less RPM or
          // fewer flutes; chips cleared away cannot rub and reheat.
          `Lower the RPM, use a tool with fewer flutes, or blow the chips clear.`,
      })
    }
  }

  // Rapids that cut (sim/rapidGouge.ts). Judged per SHEET: each sheet's program starts at
  // the same corner of fresh stock, so a combined program would judge one sheet's rapids
  // against another sheet's cuts.
  if (doneOps.length > 0) {
    const zOff = zDatumOffsetMM(zOrigin, thicknessMM)
    const org = originWorldXY(origin, widthMM, heightMM)
    const hits: RapidHit[] = []
    const moves = new Map(stored.map((o) => [o.id, o.segments]))
    const library = useToolStore.getState().tools, tilingNow = useWorkpieceStore.getState().tiling
    // One program per sheet — or per tile, on a tiled job.
    const programs = sheetOps
    programs.forEach((onCell, k) => {
      if (!onCell.some(reachesProgram)) return
      const built = perSheet ? perSheet[k] : parsed && program ? { prog: program, parsed } : null
      if (!built) return
      const { prog, parsed: p } = built
      const key: unknown[] = [library, profile, tilingNow, widthMM, heightMM, thicknessMM, origin, zOrigin, xDir,
        ...onCell.filter(reachesProgram).flatMap((op) => [op.id, moves.get(op.id)])]
      const had = rapidHits[k]
      if (had && had.key.length === key.length && had.key.every((v, i) => v === key[i])) { hits.push(...had.hits); return }
      const found: typeof hits = []
      // The check wants TOP-referenced Z, as the simulator holds it.
      // ...and on the drawing's axes, which the stock box is in (cam/machineFrame.ts).
      const segs = zOff || xDir !== 'right' ? p.segments.map((g) => ({ ...g, z: g.z - zOff, prevZ: g.prevZ - zOff })) : p.segments
      movesToDrawing(segs, xDir)
      for (const g of findRapidGouges(segs, p.toolStates, { widthMM, heightMM, thicknessMM, orgX: org.x, orgY: org.y })) {
        let j = 0
        while (j + 1 < prog.opStarts.length && g.lineIdx >= prog.opStarts[j + 1].line) j++
        // Reported in the PROGRAM's X/Y, so it can be found in the file and on the machine.
        const [x, y] = toMachine(g.x, g.y, xDir)
        found.push({ opId: prog.opStarts[j]?.opId ?? '', depthMM: g.depthMM, x, y, sheet: k + 1 })
      }
      rapidHits[k] = { key, hits: found }
      hits.push(...found)
    })
    if (hits.length > 0) {
      const deepest = [...hits].sort((a, b) => b.depthMM - a.depthMM)
      const where = (h: typeof hits[number]) =>
        `${fmt(h.depthMM)} deep in ${stored.find((o) => o.id === h.opId)?.name ?? 'the program'}` +
        `${programs.length > 1 ? ` on ${tilePrograms ? 'tile' : 'sheet'} ${h.sheet}` : ''} at X${h.x.toFixed(1)} Y${h.y.toFixed(1)}`
      warnings.push({
        level: 'warn',
        text: `${hits.length} rapid (G0) move${nS(hits.length)} run${hits.length === 1 ? 's' : ''} into stock at full speed — ` +
          `${deepest.slice(0, 3).map(where).join('; ')}${hits.length > 3 ? `; +${hits.length - 3} more` : ''}. ` +
          `It may be stock a later pass clears anyway, but the tool still takes that cut at rapid speed. ` +
          `Simulate in 3D: anything the finished part keeps is shown red.`,
      })
    }
  }

  // Inlay male/female overlap: a male plug and its female pocket must be cut at
  // separate spots on the stock. If both roles are present and their toolpaths
  // overlap in XY, the user likely ran "inlay in place" without moving the male
  // copy, so the plug sits on top of the pocket.
  type BB = { mnx: number; mny: number; mxx: number; mxy: number }
  const opBBox = (op: { segments: { x: number; y: number }[] }): BB | null => {
    let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity
    for (const s of op.segments) {
      if (s.x < mnx) mnx = s.x
      if (s.x > mxx) mxx = s.x
      if (s.y < mny) mny = s.y
      if (s.y > mxy) mxy = s.y
    }
    return Number.isFinite(mnx) ? { mnx, mny, mxx, mxy } : null
  }
  const bbOverlap = (a: BB, b: BB): boolean => {
    const ix = Math.min(a.mxx, b.mxx) - Math.max(a.mnx, b.mnx)
    const iy = Math.min(a.mxy, b.mxy) - Math.max(a.mny, b.mny)
    if (ix <= 0 || iy <= 0) return false
    const minArea = Math.min((a.mxx - a.mnx) * (a.mxy - a.mny), (b.mxx - b.mnx) * (b.mxy - b.mny))
    return minArea > 0 && (ix * iy) / minArea > 0.25
  }
  const femaleBoxes = doneOps.filter((o) => o.type === 'inlay' && o.role === 'female').map(opBBox)
  const maleBoxes = doneOps.filter((o) => o.type === 'inlay' && o.role === 'male').map(opBBox)
  const inlayOverlap = femaleBoxes.some((f) => f && maleBoxes.some((m) => m && bbOverlap(f, m)))
  if (inlayOverlap) {
    warnings.push({
      level: 'warn',
      text: `An inlay plug (male) and pocket (female) toolpath overlap on the stock — they must be cut at ` +
        `separate positions. If you used "inlay in place", duplicate the male part and move it clear of the ` +
        `female pocket before exporting.`,
    })
  }

  if (profile.unitMode !== units) {
    warnings.push({
      level: 'info',
      text: `Display units (${units}) differ from the post-processor output units (${profile.unitMode}). The file will be in ${profile.unitMode}.`,
    })
  }

  return {
    hasToolpaths: doneOps.length > 0,
    units,
    machine: {
      profileName: profile.name,
      outputUnits: profile.unitMode,
      origin,
      zOrigin,
      safeHeightMM,
      maxFeedMmMin,
      minSpindleRpm,
      maxSpindleRpm,
      rigidity: machineRigidity,
      autoFeed: autoFeedEnabled,
    },
    stock: { widthMM, heightMM, thicknessMM },
    job: {
      operationCount: doneOps.length,
      sheets,
      sheetsWithCuts,
      tiled: !!tiling,
      tools: toolList,
      toolSequence: multi ? null : toolLoads.map(describeTool),
      spindleSpeeds,
      extents,
      deepestCutMM,
      estimatedTimeS,
    },
    warnings,
  }
}

// An operation's cut is reported once this share of it runs too slow for its chip.
const SLOWED_SHARE = 0.15

/**
 * Operations whose steady side-cutting spends at least SLOWED_SHARE of its length slower
 * than the chip-load gauge's "rubbing" band, BECAUSE THE MACHINE SLOWS DOWN — moves whose
 * programmed feed is already too slow are the plain low-chip warning's business, not this.
 * Judged exactly as the simulator's gauge judges a move: in the material, not descending,
 * not a drill, against CHIP_RUBBING_RATIO × the aimed chip.
 */
export function slowedCuts(
  parsed: ParsedGcode,
  opStarts: { opId: string; line: number }[],
  zOffMM: number,
  material: Material,
  rigidity: number,
): { opId: string; fraction: number }[] {
  return slowedCutsAcross([{ parsed, opStarts }], zOffMM, material, rigidity)
}

/** `slowedCuts` over several programs at once — one per sheet or tile — summing each
 *  operation's judged and slowed length over all of them (a tiled op is cut in pieces). */
export function slowedCutsAcross(
  programs: { parsed: ParsedGcode; opStarts: { opId: string; line: number }[] }[],
  zOffMM: number,
  material: Material,
  rigidity: number,
): { opId: string; fraction: number }[] {
  const judged = new Map<string, number>()
  const slow = new Map<string, number>()
  for (const { parsed, opStarts } of programs) if (opStarts.length > 0) slowedTotals(parsed, opStarts, zOffMM, material, rigidity, judged, slow)
  const out: { opId: string; fraction: number }[] = []
  for (const { opStarts } of programs) for (const { opId } of opStarts) {
    const total = judged.get(opId) ?? 0
    const fraction = total > 0 ? (slow.get(opId) ?? 0) / total : 0
    if (fraction >= SLOWED_SHARE && !out.some((o) => o.opId === opId)) out.push({ opId, fraction })
  }
  return out
}

function slowedTotals(
  parsed: ParsedGcode,
  opStarts: { opId: string; line: number }[],
  zOffMM: number,
  material: Material,
  rigidity: number,
  judged: Map<string, number>,
  slow: Map<string, number>,
): void {
  let k = 0
  for (const seg of parsed.segments) {
    while (k + 1 < opStarts.length && seg.lineIdx >= opStarts[k + 1].line) k++
    if (seg.rapid || seg.acc === undefined) continue
    const z0 = seg.prevZ - zOffMM, z1 = seg.z - zOffMM
    if (z0 >= -0.001 || z1 >= -0.001 || z1 < z0 - 1e-3) continue
    const ts = segTool(seg, parsed.toolStates)
    const type = toolTypeOf(ts)
    if (type === 'drill' || !(ts.spindleRpm > 0) || !(ts.fluteCount > 0)) continue
    const perSec = (ts.spindleRpm * ts.fluteCount) / 60
    const vRub = CHIP_RUBBING_RATIO * aimChipLoad(type, feedDiameterOf(ts), material, rigidity, ts.toolChipCeilingMM) * perSec
    if (seg.feedRateMmMin / 60 < vRub) continue
    const L = Math.hypot(seg.x - seg.prevX, seg.y - seg.prevY, seg.z - seg.prevZ)
    const id = opStarts[k].opId
    judged.set(id, (judged.get(id) ?? 0) + L)
    const tr = { v0: seg.v0!, vc: seg.vc!, v1: seg.v1!, acc: seg.acc, durationS: seg.durationS }
    slow.set(id, (slow.get(id) ?? 0) + lengthBelowSpeed(tr, L, vRub))
  }
}
