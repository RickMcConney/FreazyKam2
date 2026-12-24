// THE CHIP A CUT SHOULD MAKE: the arithmetic alone, from a tool's type and size and a material's
// numbers. Apart from cam/feeds, which looks the material up in the library, so that a worker
// can judge a program (cam/programFacts) without carrying every store in the app.
import type { ToolType } from '../store/toolStore'
import type { MaterialInfo, MaterialKind } from '../store/workpieceStore'
import { clamp } from '../util/num'

// The chip a tool type takes relative to a square end mill of the same diameter.
const REFERENCE_DIAMETER_MM = 6
const CHIP_LOAD_FACTOR: Record<ToolType, number> = {
  endmill: 1,
  ballnose: 0.8,
  // Between the two it generalises: a flat-bottomed cutter whose corners are rounded.
  bullnose: 0.9,
  // The knife edge of a V-bit is the most fragile cutter here.
  vbit: 0.6,
  // A taper is a small, well-supported cutter whose flute is backed by the cone — it
  // takes a lighter chip than a straight end mill of its mean diameter but is not as
  // fragile as the knife edge of a V-bit.
  taper: 0.7,
  drill: 1,
}

// How far below the intrinsic chip each machine rigidity would like to run — a
// lighter chip is a lighter cutting force on a flexible gantry. Indexed by
// rigidity 1..5. Never applied past the material's floor (MIN_CHIP_FRACTION).
const RIGIDITY_CHIP_FACTOR = [0.6, 0.7, 0.8, 0.95, 1.05]
export function rigidityChipFactor(rigidity: number): number {
  return RIGIDITY_CHIP_FACTOR[clamp(Math.round(rigidity), 1, 5) - 1]
}

// The thinnest chip, as a fraction of the intrinsic one, a material tolerates
// before the edge rubs. Plastics melt and weld back into the slot, so they barely
// give any of their chip up; a metal work-hardens and builds up an edge; a wood
// just burns a little. This floor — not the rigidity factor — is what the old
// hardness-only model lacked: it thinned a 3 mm single-flute bit in Delrin to
// 0.01 mm/tooth at 19,000 rpm, and the Delrin melted.
const MIN_CHIP_FRACTION: Record<MaterialKind, number> = {
  wood: 0.5,
  plastic: 0.85,
  metal: 0.7,
}

// How a bit's chip scales with its size, relative to REFERENCE_DIAMETER_MM. In proportion
// to the diameter from 1/8" up (capped at 2×), and FASTER than that below it: a small bit
// is weaker for its size, so its chip falls as Ø^1.5. Maker charts show it — IDC's 1/16"
// takes a third of their 1/8"'s chip, not half. This used to be floored at 0.3× instead,
// so every bit under 1.8 mm was fed as a 1.8 mm bit: a 1/32" downcut in maple at 1159
// mm/min where its maker says 254 — a broken bit.
const SMALL_BIT_KNEE_MM = 3.175
const SMALL_BIT_EXPONENT = 1.5
export function chipDiameterScale(diameterMM: number): number {
  if (diameterMM >= SMALL_BIT_KNEE_MM) return Math.min(diameterMM / REFERENCE_DIAMETER_MM, 2)
  const d = Math.max(0, diameterMM)
  return (SMALL_BIT_KNEE_MM / REFERENCE_DIAMETER_MM) * Math.pow(d / SMALL_BIT_KNEE_MM, SMALL_BIT_EXPONENT)
}

// A maker quotes ONE chip load per bit, and it is a hardwood figure — IDC's, and the
// factory tools' numbers derived from them, are. Read as a ceiling in every material it
// erased the material entirely: the 1/4" end mill's 0.047 mm sits under what any wood
// would take, so cedar and maple ran the same feed at the same rpm — and cedar ran a
// chip a third of its own, which is the chip that burns. So the rating is scaled by the
// material's chip against hardwood's (RATING_REFERENCE_CHIP_MM): oak and maple get the
// maker's number as it stands, a harder or metal stock less, and a softer one more —
// but never more than RATING_MAX_SCALE over it, so a soft material cannot talk a bit
// far past what its maker rated.
const RATING_REFERENCE_CHIP_MM = 0.10
const RATING_MAX_SCALE = 1.3
export function ratedChipInMaterialMM(ceilingMM: number, material: MaterialInfo): number {
  return ceilingMM * Math.min(material.chipLoadMM / RATING_REFERENCE_CHIP_MM, RATING_MAX_SCALE)
}

// Intrinsic recommended chip load (mm per tooth) for a tool in a given material —
// a property of the tool type + diameter + material only (this is what manufacturer
// chip-load charts give). Machine rigidity does NOT enter here. `ceilingMM` is the
// tool's own chip-load ceiling (`toolChipCeilingMM`): the chip never goes above it,
// whatever the material would take. Everything else — the rigidity-trimmed aim, the
// rubbing floor — is derived from this, so the ceiling reaches all of them.
export function targetChipLoad(toolType: ToolType, diameterMM: number, material: MaterialInfo, ceilingMM?: number): number {
  const fz = material.chipLoadMM * (CHIP_LOAD_FACTOR[toolType] ?? 1) * chipDiameterScale(diameterMM)
  return ceilingMM !== undefined && ceilingMM > 0 ? Math.min(fz, ratedChipInMaterialMM(ceilingMM, material)) : fz
}

// The chip auto feeds actually aims for on this machine: the intrinsic chip trimmed
// for rigidity, but never below the material's floor. Shared by the feed calc, the
// simulator's gauge and the export preflight, so all three judge against one aim.
export function aimChipLoad(toolType: ToolType, diameterMM: number, material: MaterialInfo, rigidity: number, ceilingMM?: number): number {
  const aim = Math.max(
    targetChipLoad(toolType, diameterMM, material, ceilingMM) * rigidityChipFactor(rigidity),
    minChipLoad(toolType, diameterMM, material, ceilingMM),
  )
  // A stiff machine's rigidity factor runs ABOVE 1; it still may not take the bit past
  // the tool's own ceiling.
  return ceilingMM !== undefined && ceilingMM > 0 ? Math.min(aim, ratedChipInMaterialMM(ceilingMM, material)) : aim
}

// The thinnest chip this tool should ever run in this material before it rubs.
export function minChipLoad(toolType: ToolType, diameterMM: number, material: MaterialInfo, ceilingMM?: number): number {
  return targetChipLoad(toolType, diameterMM, material, ceilingMM) * MIN_CHIP_FRACTION[material.kind]
}

/** The chip-load gauge's two edges, as fractions of the aimed chip: under RUBBING the cut
 *  rubs (too hot), over HEAVY the chips are too large. The simulator's gauge, its heat
 *  map and the export check all judge by these — one pair, so they cannot drift apart. */
export const CHIP_RUBBING_RATIO = 0.75
export const CHIP_HEAVY_RATIO = 1.4
