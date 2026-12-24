import { useUIStore } from '../store/uiStore'
import { afterSettled } from '../util/settled'
import { cellKey, sameCell } from '../cam/sheets'
import { reachesProgram } from '../cam/programOps'
import { generateGcodeWithOps } from '../cam/gcode'
import { buildGcodeInputs } from '../io/gcodeExport'
import { useProjectStore } from '../store/projectStore'
import { useSimStore } from '../store/simStore'
import { useWorkpieceStore, type WorkpieceState } from '../store/workpieceStore'
import { useToolStore } from '../store/toolStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { materialInfo, useMaterialStore } from '../store/materialStore'
import { spindleInfo } from '../store/spindle'
import { useSpindleStore } from '../store/spindleStore'
import { useToolpathStore, type AnyOperation } from '../store/toolpathStore'

/**
 * Keep the simulator in step with the program while its controls are on screen.
 *
 * Once the player is up, it is answering a question about the whole program — so an
 * operation that is regenerated, retimed, hidden, reordered or deleted while it sits there
 * makes what it shows wrong, and re-pressing Simulate is the user doing bookkeeping the app
 * can do itself. When the program settles, this rebuilds the G-code and reloads it; the
 * reload parks the clock at the end (see `simStore.loadGcode`), so the player comes back
 * showing the finished part, exactly as a manual Simulate would.
 *
 * Nothing happens unless the simulator is showing a program the app generated —
 * `autoReload` is set by `loadGcode`, cleared by `clearSim` and by an imported .gcode file
 * (which nothing here could rebuild), and survives the `invalidateSim` that regeneration
 * does to the stale program, which is the whole reason that flag exists.
 *
 * Two things keep it from thrashing:
 *  - it never rebuilds while any operation is `pending`/`generating`. A form that creates
 *    26 pockets marks them all pending up front, so the burst is one rebuild at the end,
 *    not 26. The store write that finishes the last one re-schedules us.
 *  - the rebuild is keyed on what actually reaches the G-code (which done+visible ops, in
 *    order, with which tool and which segments). Editing a setting without regenerating
 *    leaves the emitted program identical, so it reloads nothing.
 */

// Time to wait after the last operations change before rebuilding. Long enough that a
// gesture writing several ops in a row costs one rebuild, short enough to feel immediate.
const SETTLE_MS = 200

// The parts of an operation the emitted G-code is built from — the same ops generateGcode
// walks, in the same order, including its skip of imported G-code ops. Segments are
// compared by identity: store updates replace op objects rather than mutating them, so a
// regenerated op arrives with a fresh array and an untouched one does not.
export function programKey(ops: AnyOperation[]): unknown[] {
  const key: unknown[] = []
  // The TOOL, not just its id: a tool's feed, rpm and chip load are written into the
  // program, and an edit to one replaces its object (toolStore), so identity is enough.
  const tools = new Map(useToolStore.getState().tools.map((t) => [t.id, t]))
  for (const op of ops) {
    if (!reachesProgram(op)) continue
    key.push(op.id, op.name, op.toolId, tools.get(op.toolId), op.segments, op.feedPercent, op.spindlePercent, op.plungePercent,
      op.type === 'profile3d' ? op.roughingToolId : undefined,
      op.type === 'profile3d' && op.roughingToolId ? tools.get(op.roughingToolId) : undefined,
      op.type === 'profile3d' ? JSON.stringify(op.roughingFeeds) : undefined)
  }
  // …and what the WRITER reads from the stock and machine settings rather than from the
  // operations: the origin and datum every coordinate is stated from, and what the feeds and
  // speeds are worked out from. Keyed on the ops
  // alone, changing the material with auto feeds on rebuilt nothing, and the simulator
  // went on playing the old feeds.
  if (key.length > 0) {
    const w = useWorkpieceStore.getState()
    key.push('writer', ...WRITER_INPUTS.map((k) => w[k]))
    // The post-processor whole: an edit to a profile replaces its object, as a tool's does.
    key.push(usePostProcessorStore.getState().getActiveProfile())
    // The material's and the spindle's numbers as the libraries have them now: an edit
    // there changes the feeds (and the dial comments) under the same ids.
    key.push(JSON.stringify(materialInfo(w.material)), JSON.stringify(spindleInfo(w.spindleType)))
  }
  // Which sheet is playing is part of the program too, when a nest spread the parts over
  // several (cam/sheets): choosing another is choosing another program.
  if (key.length > 0) key.push('sheet', cellKey(useUIStore.getState().activeSheet))
  // …and which TILE, on a tiled job (cam/tiling), and where the seams are.
  const tiling = useWorkpieceStore.getState().tiling
  if (key.length > 0 && tiling) key.push('tile', useUIStore.getState().activeTile, tiling)
  return key
}

// EVERY stock and machine setting that ends up in the G-code: the ones cam/gcode.ts reads
// (origin, stock size, Z datum, safe height, axis direction, the machine's name) and the ones
// cam/feeds.ts works the feeds and speeds out from. A setting read there and missing here
// leaves the simulator playing the old program: with the origin moved, the 2D trail was drawn
// half a stock away from the parts.
const WRITER_INPUTS = [
  'origin', 'widthMM', 'heightMM', 'thicknessMM', 'zOrigin', 'safeHeightMM', 'machineName', 'maxRateZMmMin',
  'material', 'machineRigidity', 'autoFeedEnabled', 'maxFeedMmMin', 'minSpindleRpm', 'maxSpindleRpm',
  'spindleType', 'customDialRpm', 'machineXDir',
] as const satisfies readonly (keyof WorkpieceState)[]

function sameKey(a: unknown[], b: unknown[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

let callOff: (() => void) | null = null
let building = false
let dirty = false
let lastKey: unknown[] = []

function schedule() {
  // Armed only while the player is showing a generated program — an imported one, or none
  // at all, means leave the simulator alone.
  if (!useSimStore.getState().autoReload) return
  callOff?.()
  callOff = afterSettled(SETTLE_MS, () => { callOff = null; void rebuild() })
}

async function rebuild(): Promise<void> {
  if (building) { dirty = true; return }
  const sim = useSimStore.getState()
  if (!sim.autoReload) return

  const ops = useToolpathStore.getState().operations
  // Still working: the store write that settles the last operation brings us back.
  if (ops.some((o) => o.status === 'pending' || o.status === 'generating')) return

  const key = programKey(ops)
  // Nothing left to simulate (every operation deleted or hidden): put the player away
  // rather than loading an empty program, and stop arming reloads for it.
  if (key.length === 0) {
    lastKey = key
    useSimStore.getState().clearSim()
    return
  }
  if (sim.gcode && sameKey(key, lastKey)) return

  building = true
  try {
    const { operations, toolsById, profile, cell, tile } = await buildGcodeInputs()
    // buildGcodeInputs awaits optimizeStartPoints, which can regenerate operations whose
    // entry point moved. If it did, that store write has re-scheduled us and the ops it
    // started are in flight — drop this build rather than emitting a half-generated one.
    if (operations.some((o) => o.status === 'pending' || o.status === 'generating')) return
    const { gcode, opStarts } = generateGcodeWithOps(operations, toolsById, useProjectStore.getState().name, profile)
    useSimStore.getState().loadGcode(gcode, { sheet: cell, tile, opStarts })
  } catch {
    // A failed rebuild is not worth a status message: the operations panel already shows
    // whatever went wrong with the operation, and the player simply stays as it was.
  } finally {
    building = false
    if (dirty) { dirty = false; schedule() }
  }
}

/** Install the subscriptions. Returns an unsubscribe for React's effect cleanup. */
export function installSimAutoReload(): () => void {
  const unsubOps = useToolpathStore.subscribe(schedule)
  // A tool edit, or a change to what the feeds are worked out from, is a different program.
  const unsubTools = useToolStore.subscribe((t, p) => { if (t.tools !== p.tools) schedule() })
  const unsubFeeds = useWorkpieceStore.subscribe((w, p) => { if (WRITER_INPUTS.some((k) => w[k] !== p[k])) schedule() })
  const unsubPost = usePostProcessorStore.subscribe(schedule)
  const unsubMaterials = useMaterialStore.subscribe(schedule)
  const unsubSpindles = useSpindleStore.subscribe(schedule)
  const unsubSheet = useUIStore.subscribe((u, p) => { if (!sameCell(u.activeSheet, p.activeSheet) || u.activeTile !== p.activeTile) schedule() })
  // Every load — ours, the Simulate button, an imported .gcode file — is the point the
  // player's contents match the program, so it defines what "unchanged" means from here.
  const unsubSim = useSimStore.subscribe((s, prev) => {
    if (s.gcode !== prev.gcode && s.gcode) {
      lastKey = programKey(useToolpathStore.getState().operations)
    }
  })
  // The machine's motion settings time the program (sim/motionPlanner.ts), so a change to
  // them re-times whatever is loaded — imported G-code too, since only the timing moves.
  // Debounced: they are typed into a field one keystroke at a time.
  let retimer: ReturnType<typeof setTimeout> | null = null
  const unsubMotion = useWorkpieceStore.subscribe((w, p) => {
    // A seam moved or tiling turned on/off is another set of programs.
    if (w.tiling !== p.tiling) schedule()
    if (w.accelXYMmS2 === p.accelXYMmS2 && w.accelZMmS2 === p.accelZMmS2 &&
        w.maxRateZMmMin === p.maxRateZMmMin && w.junctionDeviationMM === p.junctionDeviationMM &&
        w.maxFeedMmMin === p.maxFeedMmMin && w.rapidRateXYMmMin === p.rapidRateXYMmMin) return
    if (retimer) clearTimeout(retimer)
    retimer = setTimeout(() => {
      retimer = null
      const sim = useSimStore.getState()
      if (sim.gcode) sim.loadGcode(sim.gcode, sim.autoReload ? { sheet: sim.sheet, tile: sim.tile ?? undefined, opStarts: sim.opStarts } : { autoReload: false })
    }, SETTLE_MS)
  })
  return () => {
    unsubOps()
    unsubTools()
    unsubFeeds()
    unsubPost()
    unsubMaterials()
    unsubSpindles()
    unsubSheet()
    unsubSim()
    unsubMotion()
    if (retimer) clearTimeout(retimer)
    callOff?.(); callOff = null
  }
}
