import { useEffect, useState } from 'react'
import type { AnyOperation } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'
import { usePostProcessorStore, type PostProcessorProfile } from '../store/postProcessorStore'
import { useWorkpieceStore, machineMotionLimits } from '../store/workpieceStore'
import { generateGcodeWithOps } from '../cam/gcode'
import { parseGcode } from '../sim/gcodeParser'

export interface RunTimes {
  /** Seconds per operation id, as cam/opTime's opStageTimesS works them out. */
  total: Map<string, number>
  /** The part of a two-tool operation run before its tool change. */
  rough: Map<string, number>
  /** The whole program split by kind of move: feeding (cutting and plunging) and rapids. */
  cutS: number
  rapidS: number
}

const EMPTY: RunTimes = { total: new Map(), rough: new Map(), cutS: 0, rapidS: 0 }

/**
 * The same walk as cam/opTime's opStageTimesS — the program the export writes, parsed and
 * timed by the machine's planner, every move charged to the operation whose section it is
 * in — that also adds the moves up by kind, for the Toolpaths summary's Cutting and Rapids.
 * One generate and one parse for both, rather than one each.
 */
export function programTimes(operations: AnyOperation[], toolsById: Record<string, Tool>, profile: PostProcessorProfile): RunTimes {
  const total = new Map<string, number>()
  const rough = new Map<string, number>()
  let cutS = 0, rapidS = 0
  const { gcode, opStarts } = generateGcodeWithOps(operations, toolsById, 'estimate', profile)
  if (opStarts.length === 0) return { total, rough, cutS, rapidS }
  const { segments } = parseGcode(gcode, undefined, machineMotionLimits())
  let k = 0
  for (const seg of segments) {
    while (k + 1 < opStarts.length && seg.lineIdx >= opStarts[k + 1].line) k++
    const { opId: id, changeLine } = opStarts[k]
    total.set(id, (total.get(id) ?? 0) + seg.durationS)
    if (changeLine !== undefined && seg.lineIdx < changeLine) rough.set(id, (rough.get(id) ?? 0) + seg.durationS)
    if (seg.rapid) rapidS += seg.durationS; else cutS += seg.durationS
  }
  for (const { opId } of opStarts) if (!total.has(opId)) total.set(opId, 0)
  return { total, rough, cutS, rapidS }
}

/** Each operation's run time (and its roughing part), worked out a moment after the program
 *  or anything its feeds depend on last changed. Shared by the Program list, the compact
 *  program in the Design step and the inspector's estimate. */
export function useOpRunTimes(operations: AnyOperation[], tools: Tool[]): RunTimes {
  const profile = usePostProcessorStore((s) => s.profiles.find((p) => p.id === s.activeId))
  const material = useWorkpieceStore((s) => s.material)
  const rigidity = useWorkpieceStore((s) => s.machineRigidity)
  const maxFeed = useWorkpieceStore((s) => s.maxFeedMmMin)
  const minRpm = useWorkpieceStore((s) => s.minSpindleRpm)
  const maxRpm = useWorkpieceStore((s) => s.maxSpindleRpm)
  const autoFeed = useWorkpieceStore((s) => s.autoFeedEnabled)
  const [times, setTimes] = useState<RunTimes>(EMPTY)
  useEffect(() => {
    const t = setTimeout(() => {
      const toolsById = Object.fromEntries(tools.map((x) => [x.id, x]))
      setTimes(programTimes(operations, toolsById, usePostProcessorStore.getState().getActiveProfile()))
    }, 300)
    return () => clearTimeout(t)
  }, [operations, tools, profile, material, rigidity, maxFeed, minRpm, maxRpm, autoFeed])
  return times
}
