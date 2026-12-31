import type { Tool, ToolType } from '../store/toolStore'
import { maxCutRadiusMM, feedDiameterMM } from './geom'
import { useWorkpieceStore, type Material } from '../store/workpieceStore'
import { clamp } from '../util/num'
import { materialInfo } from '../store/materialStore'
import * as chip from './chipLoad'

// ─── Centralized feed, spindle & step-down calculation ─────────────────────────
//
// Derives a cutting feed, plunge feed, spindle speed, and step-down from the
// material, the tool geometry, the machine rigidity, and a hard max-feed ceiling.
//
// Chip load (feed per tooth) = feed / (rpm * flutes) and does NOT depend on the
// axial depth of cut. It is the number that decides whether the edge CUTS or RUBS:
// too thin a chip and the edge skates, the heat stays in the cut, wood burns and
// plastic melts. So the chip is chosen first, from the material, and everything
// else bends around it:
//   • a light machine is protected by a lower FEED — reached by slowing the
//     spindle, which keeps the chip — and by a shallower step-down;
//   • the chip itself is trimmed for rigidity only as far as the material allows
//     (MIN_CHIP_FRACTION), which for a plastic is hardly at all.
// Step-down is chosen from machine rigidity + material hardness (bounded by tool
// diameter) and snapped to a whole division of the operation's intended total
// depth.
//
// All heuristic constants live here so they're easy to tune. The model produces
// sane starting numbers, not shop-certified values.

// Bits at or above this diameter may step down a full diameter; smaller bits are
// limited to half their diameter (they're far more fragile).
const SMALL_BIT_THRESHOLD_MM = 3.175 // 1/8"

// The fastest a machine of each rigidity should cut at, mm/min — a soft ceiling on
// the feed, below the machine's own hard `maxFeedMmMin`. When it binds, the SPINDLE
// slows so the chip is kept. Indexed by rigidity 1..5.
const RIGIDITY_FEED_CEILING_MM_MIN = [1200, 1800, 3000, 5000, 8000]
export function rigidityFeedCeilingMmMin(rigidity: number): number {
  return RIGIDITY_FEED_CEILING_MM_MIN[clamp(Math.round(rigidity), 1, 5) - 1]
}

// Cutting force grows with the material's hardness as well as with the chip, so the
// rigidity's feed ceiling is lowered by 1/√hardness in anything harder than the
// reference (hardness 1) — the same law the step-down already follows. Never raised in
// a soft one: the ceiling is what the gantry should be asked for, whatever it cuts.
// Without it the feed sat on the ceiling in every wood, and oak was cut as fast as
// cedar with only the spindle turning faster.
export function materialFeedFactor(material: Material): number {
  const h = materialInfo(material).hardness
  return h > 1 ? 1 / Math.sqrt(h) : 1
}
export function feedCeilingMmMin(rigidity: number, material: Material): number {
  return rigidityFeedCeilingMmMin(rigidity) * materialFeedFactor(material)
}

// Axial depth-of-cut aggressiveness by machine rigidity (before the material and
// diameter caps). R1–R3 take shallower passes than the old linear ramp so light
// machines aren't handed near-full-diameter step-downs. Indexed by rigidity 1..5.
const RIGIDITY_DEPTH_FACTOR = [0.3, 0.45, 0.6, 0.85, 1.0]

// THE CHIP-LOAD CEILING is the tool's RATED chip load (`Tool.chipLoadMM`), scaled to the
// material by `ratedChipInMaterialMM` — the maker's recommendation, fixed, never derived from the feed and rpm it is there to judge. The
// reference everything judges by is the LOWER of it and the material-and-size model:
// Auto Feeds aims there, and with Auto Feeds off the chip gauge and the export check
// warn when the user's own feed and rpm run the bit too hot or too cold against it.
// A published chip load is a recommendation rather than a hard limit, but a bit fed too
// slowly shows as rubbing on the gauge while one fed too hard breaks — so it is read as a
// ceiling. None for a drill (its chip is not a side-cutting one) or an unrated tool.
export function toolChipCeilingMM(tool: Tool): number | undefined {
  if (tool.type === 'drill') return undefined
  return tool.chipLoadMM !== undefined && tool.chipLoadMM > 0 ? tool.chipLoadMM : undefined
}

// The chip-load arithmetic (cam/chipLoad), by the material's name in the library.
export { rigidityChipFactor, chipDiameterScale, CHIP_RUBBING_RATIO, CHIP_HEAVY_RATIO } from './chipLoad'
export const ratedChipInMaterialMM = (ceilingMM: number, material: Material): number =>
  chip.ratedChipInMaterialMM(ceilingMM, materialInfo(material))
export const targetChipLoad = (toolType: ToolType, diameterMM: number, material: Material, ceilingMM?: number): number =>
  chip.targetChipLoad(toolType, diameterMM, materialInfo(material), ceilingMM)
export const aimChipLoad = (toolType: ToolType, diameterMM: number, material: Material, rigidity: number, ceilingMM?: number): number =>
  chip.aimChipLoad(toolType, diameterMM, materialInfo(material), rigidity, ceilingMM)
export const minChipLoad = (toolType: ToolType, diameterMM: number, material: Material, ceilingMM?: number): number =>
  chip.minChipLoad(toolType, diameterMM, materialInfo(material), ceilingMM)

// Auto feeds never thins below 0.8× the aim, above CHIP_RUBBING_RATIO, so its own output
// never trips the rubbing judgement.
const RUBBING_MARGIN = 0.8

interface FeedCalcInput {
  tool: Tool
  material: Material
  rigidity: number       // 1..5
  maxFeedMmMin: number
  minSpindleRpm: number  // machine's lowest usable spindle speed (clamp floor)
  maxSpindleRpm: number  // machine's top spindle speed — auto may raise rpm up to this
  userStepDownMM: number
  totalDepthMM: number   // operation's intended total depth — for whole-division of step-down
  enabled: boolean
  // Radial engagement as a fraction of tool diameter (WOC / D). 1 = full-width slotting
  // (a plain profile/contour cut), low values = HSM/trochoidal. Low engagement lets the
  // axial step-down go much deeper (toward the flute length) for the same tool load.
  // Omitted/undefined ⇒ treated as 1, so non-trochoidal operations are unaffected.
  radialEngagementFraction?: number
  /** The machine profile's Z Max Rate. A plunge is a pure Z move, so it can go no faster than Z can, and
   *  writing a faster F only claims a rate the machine never reaches (the readout said 1040
   *  on a machine whose Z tops out at 400). 0 or absent = not known: no cap. */
  maxRateZMmMin?: number
}

interface FeedCalcResult {
  xyFeedMmMin: number
  plungeMmMin: number
  stepDownMM: number
  rpm: number
  rpmAdjusted: boolean   // true when auto chose an rpm different from the tool's stored setting
  spindleTooFast: boolean // true when the machine's min rpm exceeds the material's safe Vc ceiling
}

// Same floor `geom.zPasses` applies to its own step.
const MIN_STEP_DOWN_MM = 0.01

function computeFeeds(input: FeedCalcInput): FeedCalcResult {
  const { tool, material, rigidity, maxFeedMmMin, minSpindleRpm, maxSpindleRpm, userStepDownMM, totalDepthMM, enabled, radialEngagementFraction } = input
  const maxFeed = maxFeedMmMin > 0 ? maxFeedMmMin : Infinity
  const maxPlunge = Math.min(maxFeed, input.maxRateZMmMin && input.maxRateZMmMin > 0 ? input.maxRateZMmMin : Infinity)

  // When auto-feed is off we keep the tool's own feeds/speed and the user's
  // step-down, but the machine's max feed is a hard limit that is always honored.
  if (!enabled) {
    return {
      xyFeedMmMin: Math.min(tool.xyFeedMmMin, maxFeed),
      plungeMmMin: Math.min(tool.zFeedMmMin, maxPlunge),
      // The user's value, but never one no pass can take. `geom.zPasses` has always
      // floored its step, but inlay and profile3d step themselves, and a 0 (a hand-edited
      // file, stale form defaults) looped them forever — a worker growing an array of
      // -0 passes until it ran out of memory. Every generator's step-down comes through
      // here, so the floor goes here once.
      stepDownMM: Number.isFinite(userStepDownMM) ? Math.max(MIN_STEP_DOWN_MM, Math.abs(userStepDownMM)) : MIN_STEP_DOWN_MM,
      rpm: tool.rpm,
      rpmAdjusted: false,
      spindleTooFast: false,
    }
  }

  const R = clamp(rigidity, 1, 5)
  const info = materialInfo(material)
  const hardness = info.hardness > 0 ? info.hardness : 1
  const flutes = tool.fluteCount > 0 ? tool.fluteCount : 1

  // The chip comes first: the material's own, trimmed for rigidity no further than
  // the material tolerates.
  const ceiling = toolChipCeilingMM(tool)
  const fzAim = aimChipLoad(tool.type, feedDiameterMM(tool), material, R, ceiling)

  // Spindle speed is a computed output, not taken from the tool: pick the rpm that
  // lets the feed reach the target feed at the aimed chip, bounded by the machine's
  // spindle range. The target is the machine's hard max feed, lowered to what this
  // rigidity should cut at in this material — so a light machine gets a slower SPINDLE and the same
  // chip, not a thinner chip at full rpm.
  const denom = fzAim * flutes
  const loRpm = minSpindleRpm > 0 ? minSpindleRpm : 1
  let hiRpm = Math.max(maxSpindleRpm, loRpm)
  const targetFeed = Math.min(maxFeed, feedCeilingMmMin(R, material))

  // A surface-speed (Vc) ceiling keeps the edge from overheating at the high RPMs
  // wood prefers: rpm = Vc / (π·d). This tightens the top of the rpm range (never
  // below the machine's own floor). If even the machine's minimum rpm spins faster
  // than the safe Vc — common on trim routers that idle high — we can't honor it,
  // so flag it so the UI can warn (use a smaller bit / VFD).
  let spindleTooFast = false
  // Surface speed peaks at the WIDEST diameter that cuts — a taper's, not its tip's.
  const vcDiaMM = 2 * maxCutRadiusMM(tool)
  const vcMax = info.maxSurfaceSpeedMMin
  if (vcMax && vcMax > 0 && vcDiaMM > 0) {
    // Floor so the whole-rpm result never rounds *above* the surface-speed ceiling
    // (Math.round on a fractional ceiling rpm would nudge Vc a hair over the limit).
    const vcRpm = Math.floor((vcMax * 1000) / (Math.PI * vcDiaMM))
    if (vcRpm < loRpm) spindleTooFast = true
    hiRpm = clamp(vcRpm, loRpm, hiRpm)
  }

  const idealRpm = denom > 0 ? targetFeed / denom : hiRpm
  const rpm = Math.round(clamp(idealRpm, loRpm, hiRpm))
  // When the spindle cannot go slow enough to meet the rigidity target, the chip may
  // thin toward the material's floor (never past the gauge's "rubbing" band), and
  // beyond that the feed runs over the target to keep it — the rigidity figure is
  // soft, a thin chip melts plastic. Only the machine's own max feed is hard, and
  // only it may thin the chip further.
  const fzFloor = Math.max(minChipLoad(tool.type, feedDiameterMM(tool), material, ceiling), RUBBING_MARGIN * fzAim)
  const fzRun = clamp(targetFeed / (flutes * rpm), fzFloor, fzAim)
  const xyFeed = Math.min(fzRun * flutes * rpm, maxFeed)
  const rpmAdjusted = rpm !== tool.rpm
  const plunge = Math.min(clamp(0.4 * xyFeed, 50, maxFeed), maxPlunge)

  // Step-down comes from machine rigidity + material hardness, capped by the tool
  // diameter — it can be shallower OR deeper than the user's guess.
  const capDiaMM = feedDiameterMM(tool)
  const diaCap = capDiaMM >= SMALL_BIT_THRESHOLD_MM ? capDiaMM : 0.5 * capDiaMM
  const rigidDepthFactor = RIGIDITY_DEPTH_FACTOR[clamp(Math.round(R), 1, 5) - 1]
  const matDepthFactor = clamp(1 / Math.sqrt(hardness), 0.4, 1.5)

  // Light radial engagement (HSM / trochoidal) permits a much deeper axial pass: the
  // cut is intermittent and the unengaged flute sheds heat, so depth of cut can climb
  // well past a diameter. Scale both the target DOC and its ceiling by an engagement
  // boost; full-slot cuts (engagement ≥ 1, e.g. a plain profile) get boost = 1 and the
  // original diameter-bounded behavior. The ceiling rises only toward the tool's usable
  // flute length (`maxDepthMM`), never beyond it.
  const engagement = clamp(radialEngagementFraction ?? 1, 0.05, 1)
  const depthBoost = clamp(Math.sqrt(1 / engagement), 1, 4)
  const fluteCap = tool.maxDepthMM > 0 ? Math.max(diaCap, tool.maxDepthMM) : diaCap
  const depthCap = clamp(diaCap * depthBoost, diaCap, fluteCap)
  const idealDoc = clamp(diaCap * rigidDepthFactor * matDepthFactor * depthBoost, 0.1, depthCap)

  // Favor a whole-number division of the intended total depth so passes come out
  // even (e.g. 10 mm @ ~2.7 ideal → 4 passes of 2.5 mm). Rounding to the nearest
  // pass count can overshoot idealDoc by up to ~50% (e.g. 4 mm @ 2.7 ideal rounds
  // to a single 4 mm pass), so cap the result: idealDoc is the rigidity/material
  // ceiling and may be exceeded only slightly for evenness before forcing another,
  // shallower pass. The engagement-aware depth cap is the hard upper bound.
  let stepDown = idealDoc
  if (totalDepthMM > 0) {
    const stepCap = Math.min(idealDoc * 1.1, depthCap)
    let passes = Math.max(1, Math.round(totalDepthMM / idealDoc))
    stepDown = totalDepthMM / passes
    while (stepDown > stepCap && passes < 1000) { passes += 1; stepDown = totalDepthMM / passes }
  }

  return { xyFeedMmMin: xyFeed, plungeMmMin: plunge, stepDownMM: stepDown, rpm, rpmAdjusted, spindleTooFast }
}

// ─── Store-reading convenience wrappers ────────────────────────────────────────

function calcForTool(tool: Tool, userStepDownMM: number, totalDepthMM: number, radialEngagementFraction?: number): FeedCalcResult {
  const { material, machineRigidity, maxFeedMmMin, minSpindleRpm, maxSpindleRpm, autoFeedEnabled, maxRateZMmMin } = useWorkpieceStore.getState()
  return computeFeeds({
    tool,
    material,
    rigidity: machineRigidity,
    maxFeedMmMin,
    maxRateZMmMin,
    minSpindleRpm,
    maxSpindleRpm,
    userStepDownMM,
    totalDepthMM,
    enabled: autoFeedEnabled,
    radialEngagementFraction,
  })
}

export interface ToolFeeds {
  xyFeedMmMin: number
  plungeMmMin: number
  rpm: number
  rpmAdjusted: boolean
  spindleTooFast: boolean
}

/** One operation's override of its tool's feeds (`BaseOperation`): percentages, absent = 100 —
 *  except the plunge's, which without one of its own goes with the feed. */
export interface FeedOverride { feedPercent?: number; spindlePercent?: number; plungePercent?: number }

/** The override that makes `plain` run at `wanted` (a value typed into the readout). Within
 *  `shown` of the plain figure it is exactly 100: typing back the number on screen, which is
 *  rounded, means no override. */
export const percentFor = (wanted: number, plain: number, shown = 0.5): number =>
  !(plain > 0) || Math.abs(wanted - plain) <= shown ? 100 : (wanted / plain) * 100

/** A percentage as it is written everywhere: whole from the sliders, a decimal when typed. */
export const fmtPercent = (pct: number): string => `${Number(pct.toFixed(1))} %`

const overrideFactor = (pct: number | undefined): number =>
  pct !== undefined && Number.isFinite(pct) && pct > 0 ? clamp(pct, 1, 1000) / 100 : 1

/** The spindle overrides this machine can honour for `tool`: its slowest and fastest speeds as
 *  whole percentages of the speed the tool runs at, rounded inward so neither end is held
 *  short. Always holds 100, even for a tool whose own rpm is outside the spindle's range. */
export function spindlePercentRange(tool: Tool): { min: number; max: number } {
  const { minSpindleRpm, maxSpindleRpm } = useWorkpieceStore.getState()
  const { rpm } = feedsForTool(tool)
  if (!(rpm > 0)) return { min: 100, max: 100 }
  const lo = minSpindleRpm > 0 ? minSpindleRpm : 0.5 * rpm
  const hi = maxSpindleRpm > 0 ? maxSpindleRpm : 1.5 * rpm
  return { min: Math.min(100, Math.ceil(lo / rpm * 100 - 1e-9)), max: Math.max(100, Math.floor(hi / rpm * 100 + 1e-9)) }
}

// Cutting/plunge feed + spindle speed for the current machine/material — used by
// gcode.ts. Step-down inputs are irrelevant to these outputs. `over` is the operation they
// are for: its factors go on LAST, over the automatic figures or the tool's own alike, and
// the machine's limits still hold — a factor never asks for more than the max feed or Z
// rate, nor a speed the spindle cannot turn.
export function feedsForTool(tool: Tool, over?: FeedOverride): ToolFeeds {
  const { xyFeedMmMin, plungeMmMin, rpm, rpmAdjusted, spindleTooFast } = calcForTool(tool, 0, 0)
  const base = { xyFeedMmMin, plungeMmMin, rpm, rpmAdjusted, spindleTooFast }
  const kF = overrideFactor(over?.feedPercent), kS = overrideFactor(over?.spindlePercent)
  const kP = overrideFactor(over?.plungePercent ?? over?.feedPercent)
  if (kF === 1 && kS === 1 && kP === 1) return base
  const { material, maxFeedMmMin, maxRateZMmMin, minSpindleRpm, maxSpindleRpm, autoFeedEnabled } = useWorkpieceStore.getState()
  const maxFeed = maxFeedMmMin > 0 ? maxFeedMmMin : Infinity
  const maxPlunge = Math.min(maxFeed, maxRateZMmMin && maxRateZMmMin > 0 ? maxRateZMmMin : Infinity)
  const out = { ...base, xyFeedMmMin: Math.min(xyFeedMmMin * kF, maxFeed), plungeMmMin: Math.min(plungeMmMin * kP, maxPlunge) }
  if (kS === 1) return out
  const lo = minSpindleRpm > 0 ? minSpindleRpm : 1
  out.rpm = Math.round(clamp(rpm * kS, lo, maxSpindleRpm > 0 ? Math.max(maxSpindleRpm, lo) : Infinity))
  // Auto kept the edge under the material's surface-speed ceiling; an override may not.
  const vcMax = materialInfo(material).maxSurfaceSpeedMMin
  const vcDiaMM = 2 * maxCutRadiusMM(tool)
  if (autoFeedEnabled && vcMax && vcMax > 0 && vcDiaMM > 0) {
    out.spindleTooFast = out.rpm > Math.floor((vcMax * 1000) / (Math.PI * vcDiaMM))
  }
  return out
}

/** The feed for a cut that takes more of the cutter's width than the stepover (`loadScale` on
 *  the move): `share` of the normal one, but never so slow that the bit rubs, nor under the
 *  chip its material needs. `feeds` is what the tool runs at now. With Auto Feeds off the
 *  feed is the user's own and stays as given. */
export function feedUnderLoad(tool: Tool, feeds: ToolFeeds, share: number): number {
  const { material, machineRigidity, autoFeedEnabled } = useWorkpieceStore.getState()
  const normal = feeds.xyFeedMmMin
  if (!autoFeedEnabled || !(share < 1)) return normal
  const ceiling = toolChipCeilingMM(tool), dia = feedDiameterMM(tool)
  const chipMM = Math.max(
    RUBBING_MARGIN * aimChipLoad(tool.type, dia, material, machineRigidity, ceiling),
    minChipLoad(tool.type, dia, material, ceiling),
  )
  // At RUBBING_MARGIN, not at the rubbing ratio itself: a line fed at exactly that dips under it
  // in every corner, and the export check then warns about the whole pocket. Rounded up, since
  // the program's F is a whole number.
  const floor = Math.ceil(chipMM * feeds.rpm * (tool.fluteCount > 0 ? tool.fluteCount : 1))
  return Math.min(normal, Math.max(normal * share, floor))
}

/** What Auto Feeds would cut `tool` at in `material` on this machine — for the Tool
 *  library's per-material table. Read-only: always the automatic figures, whether or not
 *  Auto Feeds is on, and nothing that cuts reads it. */
export function autoFeedsIn(tool: Tool, material: Material): ToolFeeds {
  const { machineRigidity, maxFeedMmMin, minSpindleRpm, maxSpindleRpm, maxRateZMmMin } = useWorkpieceStore.getState()
  const r = computeFeeds({ tool, material, rigidity: machineRigidity, maxFeedMmMin, maxRateZMmMin, minSpindleRpm, maxSpindleRpm, userStepDownMM: 0, totalDepthMM: 0, enabled: true })
  return { xyFeedMmMin: r.xyFeedMmMin, plungeMmMin: r.plungeMmMin, rpm: r.rpm, rpmAdjusted: r.rpmAdjusted, spindleTooFast: r.spindleTooFast }
}

// Effective step-down for a generator call — used at every toolpath call site.
// `totalDepthMM` is the operation's intended cut depth (for whole-division).
// `radialEngagementFraction` (WOC / D) lets low-engagement ops (trochoidal, an adaptive
// pocket) step deeper; omit it for full-slot operations (profile, etc.) to keep the
// diameter-bounded depth. `manual` = the user typed their own value over the auto one
// (`BaseOperation.stepDownManual`): it is used as given, Auto Feeds or not — the same
// floored value Auto Feeds off would use, so a 0 still cannot loop a generator forever.
export function effectiveStepDownMM(tool: Tool, userStepDownMM: number, totalDepthMM: number, radialEngagementFraction?: number, manual = false): number {
  if (manual) return Number.isFinite(userStepDownMM) ? Math.max(MIN_STEP_DOWN_MM, Math.abs(userStepDownMM)) : MIN_STEP_DOWN_MM
  return calcForTool(tool, userStepDownMM, totalDepthMM, radialEngagementFraction).stepDownMM
}

// Starting step-down for a form that has just been opened (or had its tool
// changed) — it seeds the manual field, and only survives when auto feeds are
// off, since `effectiveStepDownMM` recomputes it otherwise. Derived from the
// cutter rather than stored per tool: half a diameter is a conservative
// full-slot pass for a mill, and a drill pecks a full diameter at a time.
// Bounded by the usable flute length so the seed is never an impossible depth.
export function seedStepDownMM(tool?: Tool | null): number {
  if (!tool || !(tool.diameterMM > 0)) return 3
  const seed = tool.type === 'drill' ? tool.diameterMM : tool.diameterMM * 0.5
  return tool.maxDepthMM > 0 ? Math.min(seed, tool.maxDepthMM) : seed
}

// Radial engagement (WOC / D) of a trochoidal pass: the forward advance per loop
// (`trochStepMM`) is the material the tool bites into each revolution of the pattern.
export function trochoidalEngagementFraction(tool: Tool, trochStepMM: number): number {
  return tool.diameterMM > 0 ? trochStepMM / tool.diameterMM : 1
}
