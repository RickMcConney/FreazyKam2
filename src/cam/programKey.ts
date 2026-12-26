// WHAT A PROGRAM IS WRITTEN FROM, as a list compared entry by entry: the same list, the same
// G-code. The simulator reloads when it changes (sim/simAutoReload), and the run times and the
// export check keep their answers while it does not (cam/programAnalysis).
import type { AnyOperation } from '../store/toolpathStore'
import { useWorkpieceStore, type WorkpieceState } from '../store/workpieceStore'
import { useToolStore } from '../store/toolStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { materialInfo } from '../store/materialStore'
import { spindleInfo } from '../store/spindle'
import { reachesProgram, roughsAndFinishes } from './programOps'

/** EVERY stock and machine setting that ends up in the G-code: the ones cam/gcode.ts reads
 *  (origin, stock size, Z datum, safe height, axis direction, the machine's name) and the ones
 *  cam/feeds.ts works the feeds and speeds out from. A setting read there and missing here
 *  leaves the simulator playing the old program: with the origin moved, the 2D trail was drawn
 *  half a stock away from the parts. */
export const WRITER_INPUTS = [
  'origin', 'widthMM', 'heightMM', 'thicknessMM', 'zOrigin', 'safeHeightMM', 'machineName', 'maxRateZMmMin', 'maxRateADegMin',
  'material', 'machineRigidity', 'autoFeedEnabled', 'maxFeedMmMin', 'minSpindleRpm', 'maxSpindleRpm',
  'spindleType', 'customDialRpm', 'machineXDir', 'rotary',
] as const satisfies readonly (keyof WorkpieceState)[]

/**
 * The program of `ops`, or [] when none of them reaches it. The operations' parts are those the
 * writer walks, in the order it walks them; toolpaths and tools are compared by identity, since
 * the stores replace them rather than change them.
 */
export function programKey(ops: readonly AnyOperation[]): unknown[] {
  const key: unknown[] = []
  // The TOOL, not just its id: a tool's feed, rpm and chip load are written into the
  // program, and an edit to one replaces its object (toolStore), so identity is enough.
  const tools = new Map(useToolStore.getState().tools.map((t) => [t.id, t]))
  for (const op of ops) {
    if (!reachesProgram(op)) continue
    key.push(op.id, op.name, op.toolId, tools.get(op.toolId), op.segments, op.feedPercent, op.spindlePercent, op.plungePercent,
      roughsAndFinishes(op) ? op.roughingToolId : undefined,
      roughsAndFinishes(op) && op.roughingToolId ? tools.get(op.roughingToolId) : undefined,
      roughsAndFinishes(op) ? JSON.stringify(op.roughingFeeds) : undefined)
  }
  if (key.length === 0) return key
  // …and what the WRITER reads from the stock and machine settings rather than from the
  // operations: the origin and datum every coordinate is stated from, and what the feeds and
  // speeds are worked out from. Keyed on the ops alone, changing the material with auto feeds
  // on rebuilt nothing, and the simulator went on playing the old feeds.
  const w = useWorkpieceStore.getState()
  key.push('writer', ...WRITER_INPUTS.map((k) => w[k]))
  // The post-processor whole: an edit to a profile replaces its object, as a tool's does.
  key.push(usePostProcessorStore.getState().getActiveProfile())
  // The material's and the spindle's numbers as the libraries have them now: an edit
  // there changes the feeds (and the dial comments) under the same ids.
  key.push(JSON.stringify(materialInfo(w.material)), JSON.stringify(spindleInfo(w.spindleType)))
  return key
}

export const sameKey = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i])
