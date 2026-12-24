import { generateGcodeWithOps } from './gcode'
import { parseGcode } from '../sim/gcodeParser'
import type { AnyOperation } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'
import type { PostProcessorProfile } from '../store/postProcessorStore'
import { machineMotionLimits } from '../store/workpieceStore'
import type { MotionLimits } from '../sim/motionPlanner'
import { hms } from '../util/time'
import { stageTimes, type StageTimes } from './programFacts'

/**
 * How long each operation runs, in seconds, keyed by op id (review2 F9).
 *
 * The export dialog's total says how long the JOB takes; this says WHICH operation it is
 * spending it on. Same estimate — the program the export writes, through the parser the
 * simulator uses, timed by the machine's planner (acceleration, cornering, max rates) —
 * cut up by where each operation's section of the program starts. That is what makes the
 * parts add up to the whole: every move is charged to exactly one op, including the
 * transit into it from wherever the previous one finished. Timing each op as a program of
 * its own charged every one of them a rapid out from the origin instead, and on a clock
 * with 78 small operations the parts came to 8.8 min against a 3.8 min job.
 *
 * Ops that are not in the exported program (hidden, not generated, failed, empty,
 * imported G-code) are absent from the map. Tool-change pauses are not timed — the parser
 * cannot know how long a person takes to swap a bit.
 */
export function opRunTimesS(
  operations: AnyOperation[],
  toolsById: Record<string, Tool>,
  profile: PostProcessorProfile,
  limits: MotionLimits = machineMotionLimits(),
): Map<string, number> {
  return opStageTimesS(operations, toolsById, profile, limits).total
}

/** The same, with the part of it a two-tool operation (a 3D profile that roughs with another
 *  bit) spends before its tool change, so each tool can be charged its own — and the program
 *  split into cutting and rapids. The walk is `stageTimes` (cam/programFacts), which the live
 *  readouts use too. */
export function opStageTimesS(
  operations: AnyOperation[],
  toolsById: Record<string, Tool>,
  profile: PostProcessorProfile,
  limits: MotionLimits = machineMotionLimits(),
): StageTimes {
  const { gcode, opStarts } = generateGcodeWithOps(operations, toolsById, 'estimate', profile)
  return stageTimes(opStarts.length > 0 ? parseGcode(gcode, undefined, limits).segments : [], opStarts)
}

/** A run time as the app writes it everywhere: `~1h 5m`, `~3m 12s`, `~40s`, or `—`. */
export function fmtDuration(s: number): string {
  if (s <= 0) return '—'
  const { h, m, s: sec } = hms(Math.round(s))
  if (h > 0) return `~${h}h ${m}m`
  if (m > 0) return `~${m}m ${sec}s`
  return `~${sec}s`
}

/** The same, short enough for a chip: `40s`, `3m`, `1h 5m`, or '' for nothing to show. */
export function fmtDurationShort(s: number): string {
  if (!(s > 0)) return ''
  const t = Math.round(s)
  if (t < 60) return `${t}s`
  const m = Math.round(t / 60)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}
