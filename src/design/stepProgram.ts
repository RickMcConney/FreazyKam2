// ← / → THROUGH THE PROGRAM (issue #17). In Design, while an operation's form is open, they
// open the one before or after it in the cut order. In Simulate they move the playhead to
// the start of the operation before or after the one playing — as the player's step
// buttons do between tool changes. Anywhere else they are not theirs (in Design they nudge).
import { useUIStore, formMayClose } from '../store/uiStore'
import { useToolpathStore, type AnyOperation } from '../store/toolpathStore'
import { useSimStore } from '../store/simStore'
import { opRanges } from '../sim/simOps'
import { stepTime } from '../sim/gcodeParser'
import { openOperation } from './OpTags'

/** A step back this close after an operation's start goes to the one before it, as the
 *  player's back button does: the first press would otherwise only restart it. */
const BACK_GRACE_S = 1

/** The operation after (dir 1) or before (-1) `id` that has a form. Pure, for testing. */
export function neighbourOp(ops: AnyOperation[], id: string, dir: 1 | -1): AnyOperation | null {
  const i = ops.findIndex((o) => o.id === id)
  if (i < 0) return null
  for (let k = i + dir; k >= 0 && k < ops.length; k += dir) if (ops[k].type !== 'gcode') return ops[k]
  return null
}

/** Does the step; false when the arrow is not the program's here (it is left alone). */
export function stepProgram(dir: 1 | -1): boolean {
  const ui = useUIStore.getState()
  if (ui.step === 'simulate') {
    const sim = useSimStore.getState()
    if (!sim.gcode) return false
    const starts = opRanges(sim.opStarts, sim.segments, sim.totalTimeS).map((r) => r.startS)
    if (!starts.length) return false
    const t = stepTime(starts, sim.elapsedTimeS, dir, sim.totalTimeS, dir < 0 && sim.playing ? BACK_GRACE_S * sim.speed : 0)
    sim.seekToTime(t)
    return true
  }
  if (ui.step === 'design' && ui.machineFormActive && ui.editOpId) {
    const next = neighbourOp(useToolpathStore.getState().operations, ui.editOpId, dir)
    if (next && formMayClose()) openOperation(next)
    return true
  }
  return false
}
