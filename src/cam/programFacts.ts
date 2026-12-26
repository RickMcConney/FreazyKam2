// WHAT A WRITTEN PROGRAM SAYS ABOUT ITSELF: how long each operation runs, where the machine
// slows below a cutting chip, which rapids go into stock. All of it is read off the G-code
// text and the numbers handed in, never the stores, so it runs in a worker as it runs here
// (cam/programAnalysis decides which).
import type { MaterialInfo } from '../store/workpieceStore'
import type { OpStart } from './gcode'
import { aimChipLoad, CHIP_RUBBING_RATIO } from './chipLoad'
import { movesToDrawing, toMachine, type MachineXDir } from './machineFrame'
import { parseGcode, segTool, toolTypeOf, feedDiameterOf, type ParsedGcode, type SimSegment } from '../sim/gcodeParser'
import { lengthBelowSpeed, type MotionLimits } from '../sim/motionPlanner'
import { findRapidGouges } from '../sim/rapidGouge'
import { movesOntoBar, scanRotaryRapids } from '../sim/rotaryField'
import { runToEnd } from '../util/slices'
import type { RotaryFrame } from './rotary'

export interface StageTimes {
  /** Seconds per operation id. */
  total: Map<string, number>
  /** The part of a two-tool operation run before its tool change. */
  rough: Map<string, number>
  /** The whole program split by kind of move: feeding (cutting and plunging) and rapids. */
  cutS: number
  rapidS: number
}

/**
 * Every move charged to one operation. Segments come in line order, as do the sections, so
 * one walk assigns them all. A move in the post's start block (a retract some posts open
 * with) goes to the first op and one in its end block to the last, as the transit between
 * ops goes to the op it leads into: every second of the program belongs to exactly one op.
 */
export function stageTimes(segments: readonly SimSegment[], opStarts: readonly OpStart[]): StageTimes {
  const total = new Map<string, number>(), rough = new Map<string, number>()
  let cutS = 0, rapidS = 0, k = 0
  if (opStarts.length === 0) return { total, rough, cutS, rapidS }
  for (const seg of segments) {
    while (k + 1 < opStarts.length && seg.lineIdx >= opStarts[k + 1].line) k++
    const { opId: id, changeLine } = opStarts[k]
    total.set(id, (total.get(id) ?? 0) + seg.durationS)
    if (changeLine !== undefined && seg.lineIdx < changeLine) rough.set(id, (rough.get(id) ?? 0) + seg.durationS)
    if (seg.rapid) rapidS += seg.durationS; else cutS += seg.durationS
  }
  // An op whose section parsed to no motion still ran — as nothing.
  for (const { opId } of opStarts) if (!total.has(opId)) total.set(opId, 0)
  return { total, rough, cutS, rapidS }
}

/** What a chip is judged against. */
export interface ChipJudge { zOffMM: number; rotary?: boolean; material: MaterialInfo; rigidity: number }

/** Length of steady side-cutting per operation, and how much of it ran too slow for its chip. */
export interface SlowedLengths { judged: Map<string, number>; slow: Map<string, number> }

function slowedLengths(parsed: Pick<ParsedGcode, 'segments' | 'toolStates'>, opStarts: readonly OpStart[], { zOffMM, rotary, material, rigidity }: ChipJudge): SlowedLengths {
  const judged = new Map<string, number>(), slow = new Map<string, number>()
  // On a bar the A axis's own rate sets the pace near the centreline, which no feed can mend.
  if (opStarts.length === 0 || rotary) return { judged, slow }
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
  return { judged, slow }
}

// An operation's cut is reported once this share of it runs too slow for its chip.
const SLOWED_SHARE = 0.15

/**
 * Operations whose steady side-cutting spends at least SLOWED_SHARE of its length slower
 * than the chip-load gauge's "rubbing" band, BECAUSE THE MACHINE SLOWS DOWN — moves whose
 * programmed feed is already too slow are the plain low-chip warning's business, not this.
 * Judged exactly as the simulator's gauge judges a move: in the material, not descending,
 * not a drill, against CHIP_RUBBING_RATIO × the aimed chip. Over several programs — one per
 * sheet or tile — each operation's lengths are summed (a tiled op is cut in pieces).
 */
export function slowedCuts(programs: readonly SlowedLengths[]): { opId: string; fraction: number }[] {
  const judged = new Map<string, number>(), slow = new Map<string, number>()
  for (const p of programs) {
    for (const [id, l] of p.judged) judged.set(id, (judged.get(id) ?? 0) + l)
    for (const [id, l] of p.slow) slow.set(id, (slow.get(id) ?? 0) + l)
  }
  return [...judged].flatMap(([opId, total]) => {
    const fraction = total > 0 ? (slow.get(opId) ?? 0) / total : 0
    return fraction >= SLOWED_SHARE ? [{ opId, fraction }] : []
  })
}

export interface ProgramFacts extends StageTimes, SlowedLengths { totalTimeS: number }

/** Everything here is copied to the worker, so it is the text and numbers alone. */
export interface FactsJob { gcode: string; opStarts: OpStart[]; limits: MotionLimits; chip: ChipJudge }

export const parseFor = (job: FactsJob): ParsedGcode => parseGcode(job.gcode, undefined, job.limits)

export function programFacts(job: FactsJob, parsed = parseFor(job)): ProgramFacts {
  return { totalTimeS: parsed.totalTimeS, ...stageTimes(parsed.segments, job.opStarts), ...slowedLengths(parsed, job.opStarts, job.chip) }
}

/** A rapid that cuts: in which operation, how deep, and where on the machine. */
export interface RapidHit { opId: string; depthMM: number; x: number; y: number }

export interface RapidsJob {
  gcode: string
  opStarts: OpStart[]
  zOffMM: number
  xDir: MachineXDir
  /** The stock, and the work origin on it. */
  stock: { widthMM: number; heightMM: number; thicknessMM: number; orgX: number; orgY: number }
  /** Set for rotary stock, which is carved as a bar. */
  rotary?: RotaryFrame
}

/** The rapids that go into stock (sim/rapidGouge.ts), in the order they are made. */
export function programRapids({ gcode, opStarts, zOffMM, xDir, stock, rotary }: RapidsJob, p = parseGcode(gcode)): RapidHit[] {
  // The check wants TOP-referenced Z, as the simulator holds it...
  // ...and on the drawing's axes, which the stock box is in (cam/machineFrame.ts).
  const segs = zOffMM || xDir !== 'right' || rotary ? p.segments.map((g) => ({ ...g, z: g.z - zOffMM, prevZ: g.prevZ - zOffMM })) : p.segments
  movesToDrawing(segs, xDir)
  if (rotary) {
    movesOntoBar(segs, rotary)
    // Where the tool stands before the program moves it is not known, and is not in the wood.
    if (segs[0]) segs[0].prevZ = Math.max(segs[0].prevZ, 0)
  }
  return (rotary ? runToEnd(scanRotaryRapids(segs, p.toolStates, rotary)) : findRapidGouges(segs, p.toolStates, stock)).map((g) => {
    let j = 0
    while (j + 1 < opStarts.length && g.lineIdx >= opStarts[j + 1].line) j++
    // Reported in the PROGRAM's X/Y, so it can be found in the file and on the machine.
    const [x, y] = toMachine(g.x, g.y, xDir)
    return { opId: opStarts[j]?.opId ?? '', depthMM: g.depthMM, x, y }
  })
}
