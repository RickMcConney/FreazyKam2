import { useUIStore } from '../store/uiStore'
import { afterSettled } from '../util/settled'
import { cellKey, sameCell } from '../cam/sheets'
import { programKey as writtenKey, sameKey, WRITER_INPUTS } from '../cam/programKey'
import { generateGcodeWithOps } from '../cam/gcode'
import { buildGcodeInputs } from '../io/gcodeExport'
import { useProjectStore } from '../store/projectStore'
import { useSimStore } from '../store/simStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useToolStore } from '../store/toolStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useMaterialStore } from '../store/materialStore'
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

/** What the player is showing: the program (cam/programKey), and which one of the job's it is. */
export function programKey(ops: AnyOperation[]): unknown[] {
  const key = writtenKey(ops)
  if (key.length === 0) return key
  // Which sheet is playing is part of it too, when a nest spread the parts over several
  // (cam/sheets): choosing another is choosing another program.
  key.push('sheet', cellKey(useUIStore.getState().activeSheet))
  // …and which TILE, on a tiled job (cam/tiling), and where the seams are.
  const tiling = useWorkpieceStore.getState().tiling
  if (tiling) key.push('tile', useUIStore.getState().activeTile, tiling)
  return key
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
        w.maxRateADegMin === p.maxRateADegMin && w.accelADegS2 === p.accelADegS2 &&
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
