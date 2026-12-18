// What the simulation is doing AT THE PLAYHEAD: the move, where the tool is, how fast it
// really goes, and whether the chip it cuts is in the sweet spot. One reading shared by the
// player (its read-out and warnings) and the Simulate step's operation card, so the two
// never disagree. (Lifted out of SimulationPlayer, unchanged.)
import { useSimStore } from '../store/simStore'
import { useWorkpieceStore, MM_PER_INCH, feedValue, feedUnit } from '../store/workpieceStore'
import type { ToolType } from '../store/toolStore'
import { targetChipLoad, aimChipLoad, CHIP_RUBBING_RATIO, CHIP_HEAVY_RATIO } from '../cam/feeds'
import { getCurrentSegIdx, interpolatePos, segTool, segFeedAt, toolTypeOf, feedDiameterOf } from './gcodeParser'
import { materialInfo, useMaterialLibrary } from '../store/materialStore'

// Chip-load bands: actual / target ratio → colour + meaning.
export const CHIP_STATUS = {
  rubbing: { color: '#ef4444', label: 'rubbing · too hot' },   // too low
  good:    { color: '#22c55e', label: 'sweet spot' },
  heavy:   { color: '#3b82f6', label: 'chips too large' },     // too high
  none:    { color: '#9ca3af', label: '' },
} as const

export function chipStatus(actual: number | null, target: number): keyof typeof CHIP_STATUS {
  if (actual === null || target <= 0) return 'none'
  const r = actual / target
  if (r < CHIP_RUBBING_RATIO) return 'rubbing'
  if (r > CHIP_HEAVY_RATIO) return 'heavy'
  return 'good'
}

// Read-outs follow the toolbar mm/in toggle, like every other length in the app — not
// the units the program declares. simStore holds everything in mm.
export const progLen = (mm: number, inch: boolean) => (inch ? (mm / MM_PER_INCH).toFixed(4) : mm.toFixed(3))
export const progFz = (mm: number, inch: boolean) => (inch ? (mm / MM_PER_INCH).toFixed(4) : mm.toFixed(3))
// Surface speed in the idiom of the display units: SFM in inch mode, m/min in metric.
const FT_PER_M = 3.28084
export const progSurf = (mMin: number, inch: boolean) =>
  inch ? `${Math.round(mMin * FT_PER_M)} ft/min` : `${Math.round(mMin)} m/min`

/** Re-renders on every clock tick: use it where the numbers are on show. */
export function useSimInstant() {
  useMaterialLibrary()   // the chip is judged against the material's numbers
  const elapsedTimeS = useSimStore((s) => s.elapsedTimeS)
  const segments = useSimStore((s) => s.segments)
  const toolStates = useSimStore((s) => s.toolStates)
  const units = useWorkpieceStore((s) => s.units)
  const ft = useWorkpieceStore((s) => s.feedTime)
  const material = useWorkpieceStore((s) => s.material)
  const machineRigidity = useWorkpieceStore((s) => s.machineRigidity)
  const minSpindleRpm = useWorkpieceStore((s) => s.minSpindleRpm)
  const inch = units === 'in'
  const progFeed = (mmMin: number) => feedValue(mmMin, units, ft)
  const fUnit = feedUnit(units, ft)

  const segIdx = getCurrentSegIdx(segments, elapsedTimeS)
  const curSeg = segIdx >= 0 ? segments[segIdx] : null
  const pos = interpolatePos(segments, elapsedTimeS)
  const currentLineNum = curSeg ? curSeg.lineIdx + 1 : 0

  // Spindle speed (read from the G-code) + chip-load feedback for the current move.
  const ts = curSeg ? segTool(curSeg, toolStates) : null
  const spindleRpm = ts?.spindleRpm ?? 0
  // A drill is judged as the end mill it is shaped like.
  const toolType: ToolType = ts ? (toolTypeOf(ts) === 'drill' ? 'endmill' : toolTypeOf(ts)) : 'endmill'
  const feedDiaMM = ts ? feedDiameterOf(ts) : 0
  const targetFz = ts ? targetChipLoad(toolType, feedDiaMM, material, ts.toolChipCeilingMM) : 0
  // Chip-load colour applies only to steady side-cutting: the tip below the material top
  // and not descending (ramps, plunges and helical entries run a reduced feed on purpose).
  const descending = !!curSeg && curSeg.z < curSeg.prevZ - 1e-3
  const cutting = !!curSeg && !curSeg.rapid && !curSeg.travel && !!pos && pos.z < -0.001 && !descending
  // The speed the machine is REALLY moving at this instant (sim/motionPlanner.ts).
  const actualFeed = curSeg ? segFeedAt(curSeg, elapsedTimeS) : 0
  const actualFz = ts && cutting && spindleRpm > 0 && ts.fluteCount > 0
    ? actualFeed / (spindleRpm * ts.fluteCount)
    : null
  // Display the intrinsic target, judge against the rigidity-adjusted aim.
  const aimFz = ts ? aimChipLoad(toolType, feedDiaMM, material, machineRigidity, ts.toolChipCeilingMM) : 0
  const status = chipStatus(actualFz, aimFz)
  const chip = CHIP_STATUS[status]
  const sweetFeed = ts ? Math.round(aimFz * spindleRpm * ts.fluteCount) : 0
  // Rubbing only because the machine is slowing (a corner, a short move) while the F word
  // is fine: no feed advice, which would come and go at every corner.
  const programmedFz = actualFz !== null && curSeg ? curSeg.feedRateMmMin / (spindleRpm * ts!.fluteCount) : null
  const slowingDown = status === 'rubbing' && chipStatus(programmedFz, aimFz) !== 'rubbing'
  const suggestion =
    slowingDown ? '' :
    status === 'rubbing' && sweetFeed > 0 ? `raise feed to ~${progFeed(sweetFeed)} ${fUnit} (or lower RPM / fewer flutes)` :
    status === 'heavy'   && sweetFeed > 0 ? `lower feed to ~${progFeed(sweetFeed)} ${fUnit} (or raise RPM / more flutes)` : ''

  // Surface-speed (Vc) check: metals carry a safe cutting-speed ceiling.
  const vcCeilingMMin = materialInfo(material).maxSurfaceSpeedMMin
  const dia = ts?.toolDiameterMM ?? 0
  const surfaceSpeedMMin = dia > 0 && spindleRpm > 0 ? (Math.PI * dia * spindleRpm) / 1000 : 0
  const spindleTooFast = !!vcCeilingMMin && Math.round(surfaceSpeedMMin) > vcCeilingMMin
  const safeRpm = vcCeilingMMin && dia > 0 ? Math.floor((vcCeilingMMin * 1000) / (Math.PI * dia)) : 0
  const maxBitMM = vcCeilingMMin && minSpindleRpm > 0 ? (vcCeilingMMin * 1000) / (Math.PI * minSpindleRpm) : 0
  const machineConstrained = spindleTooFast && safeRpm > 0 && safeRpm < minSpindleRpm
  const spindleHint = !spindleTooFast ? '' : machineConstrained
    ? `${materialInfo(material).label} should stay under ${progSurf(vcCeilingMMin!, inch)}, but a Ø${progLen(dia, inch)} ${units} tool reaches that at ${safeRpm} RPM — below your machine's ${minSpindleRpm} RPM minimum. The spindle can't slow down enough, so lowering RPM won't help: use a tool ≤ ${progLen(maxBitMM, inch)} ${units}, or fit a spindle that runs slower.`
    : `${materialInfo(material).label} should stay under ${progSurf(vcCeilingMMin!, inch)}. Lower the spindle to ≤ ${safeRpm} RPM for this Ø${progLen(dia, inch)} ${units} tool (or turn on auto feeds & speeds to set it automatically).`

  return {
    inch, units, fUnit, progFeed,
    segIdx, curSeg, pos, currentLineNum, ts, spindleRpm,
    actualFeed, actualFz, targetFz, status, chip, suggestion,
    surfaceSpeedMMin, spindleTooFast, spindleHint,
  }
}
