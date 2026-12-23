// Spindle / router speed reference. Many hobby CNCs run a fixed-speed-dial trim
// router rather than a continuously-variable VFD spindle, so the G-code RPM has to
// be translated to the physical dial setting the operator actually turns.
//
// THE CHARTS ARE THE MAKERS' MANUALS. A detent is replaced by a measured speed only
// when the manual's figure is clearly too high and at least two reports agree (issue
// #30); one reading is not enough, and neither is a chart nobody can trace.
//   • DeWalt DW6xx: DWP611 (US) and D26200 (EU, 230 V) share one chart, 16,000–27,000.
//     It replaced 16,200 / 17,700 / 19,450 / 21,100 / 23,500 / 26,900, which no manual
//     gives and nobody measured. Before that the table ran on to 30,000 (a Makita's top
//     speed), so dial 4–6 read 12–18% fast and every chip came out that much thicker.
//   • Makita RT07: RT0700C and RT0701C, 10,000–30,000; within ~4% of a tachometer at
//     every detent. The EU RT0702C runs on to 34,000 and has its own chart.
//   • Kobalt K7TR-03, the V1 Engineering community's LowRider and MPCNC router: the manual
//     says 35,000 at dial 6, but two owners measured about 30,400 (forum.v1e.com/t/40492/90,
//     forums.maslowcnc.com/t/19497), so dial 6 is the measured speed.
//   • Kress / AMB 1050 FME-1 and FME-P (Stepcraft, Sorotec), 5,000–25,000, and the older
//     Kress 800 / 1050 FME, 10,000–29,000: both tables are in the same Kress manual.
//   • Bosch Colt PR20EVS / PRC320, 16,000–35,000. One tachometer reading came out ~20%
//     low at dial 1–3; one is not two, so the chart stands.
// Controller-set spindles (a VFD, a 3018's PWM motor, a Sienci AutoSpin) are continuously
// variable, so they carry no dial table — the raw RPM is the whole story for them, inside
// Min/Max Spindle. Any other router goes in the spindle library with its manual's chart,
// so a new router never needs a release.
//
// Beside these built-ins, the user's own spindles live in the spindle library
// (spindleStore.ts), under ids of their own: a SpindleType is either. `spindleInfo` reads
// both, so nothing below has to tell them apart. ('custom' is the library's forerunner;
// App moves a 'custom' router into the library on start — migrateCustomSpindle.)

import { thousands } from '../thousands'
import { useSpindleStore, MIN_DETENTS, type SpindleKind } from './spindleStore'

export type BuiltinSpindle = 'vfd' | 'manual' | 'dewalt-compact' | 'makita-rt07' | 'makita-rt0702c' | 'kobalt-k7tr'
  | 'kress-fme1' | 'kress-fme' | 'bosch-colt' | 'custom'
export type SpindleType = BuiltinSpindle | (string & {})

interface DialPoint { setting: number; rpm: number }

export interface SpindleInfo {
  label: string
  /** How its speed is set: by the controller, on a numbered dial, or by hand. */
  kind: SpindleKind
  /** Dial detent → RPM, ascending by RPM. Absent for continuously-variable spindles. */
  dial?: DialPoint[]
  /** The dial table is the user's own (`customDialRpm`), not a published chart. */
  custom?: boolean
}

/** Detents on a custom router's dial — 1 to 6, as on every router charted here. */
export const CUSTOM_DIAL_SETTINGS = 6
/** A custom router's speeds before the user enters their own — a generic 10k–30k compact router. */
export const DEFAULT_CUSTOM_DIAL_RPM = [10000, 14000, 18000, 22000, 26000, 30000]

/** A dial chart from its speeds, detent 1 upward. */
const chart = (...rpm: number[]): DialPoint[] => rpm.map((r, i) => ({ setting: i + 1, rpm: r }))

/** The built-ins, in the order the Spindle / Router list shows them. Sources: the header. */
export const SPINDLE_INFO: Record<BuiltinSpindle, SpindleInfo> = {
  vfd: { label: 'Controller-set spindle (VFD / PWM)', kind: 'vfd' },
  manual: { label: 'Manual / fixed speed', kind: 'fixed' },
  'dewalt-compact': { label: 'DeWalt DW6xx (DWP611 / D26200)', kind: 'dial', dial: chart(16000, 18200, 20400, 22600, 24800, 27000) },
  'makita-rt07': { label: 'Makita RT07 (RT0700C / RT0701C)', kind: 'dial', dial: chart(10000, 12000, 17000, 22000, 27000, 30000) },
  'makita-rt0702c': { label: 'Makita RT0702C', kind: 'dial', dial: chart(10000, 12000, 17000, 22000, 27000, 34000) },
  'kobalt-k7tr': { label: 'Kobalt K7TR-03', kind: 'dial', dial: chart(10000, 14000, 18000, 22000, 26000, 30400) },
  'kress-fme1': { label: 'Kress / AMB 1050 FME-1 (FME-P)', kind: 'dial', dial: chart(5000, 7700, 12500, 16500, 21000, 25000) },
  'kress-fme': { label: 'Kress 800 / 1050 FME', kind: 'dial', dial: chart(10000, 12600, 17000, 21000, 25000, 29000) },
  'bosch-colt': { label: 'Bosch Colt (PR20EVS / PRC320)', kind: 'dial', dial: chart(16000, 18000, 20000, 22500, 26500, 35000) },
  custom: { label: 'Custom router (own dial chart)', kind: 'dial', custom: true },
}

export const BUILTIN_SPINDLES = Object.keys(SPINDLE_INFO) as BuiltinSpindle[]
export const isBuiltinSpindle = (t: string): t is BuiltinSpindle => t in SPINDLE_INFO

/** Whether a dial chart is usable: at least two finite, positive speeds rising with the dial. */
export function dialValid(rpm: readonly number[]): boolean {
  return rpm.length >= MIN_DETENTS
    && rpm.every((r) => Number.isFinite(r) && r > 0)
    && rpm.every((r, i) => i === 0 || r > rpm[i - 1])
}

/** A spindle's description, built-in or from the library. One this browser does not know
 *  (deleted, or from another computer) reads as a VFD: it claims no dial and no range. */
export function spindleInfo(type: SpindleType): SpindleInfo {
  if (isBuiltinSpindle(type)) return SPINDLE_INFO[type]
  const d = useSpindleStore.getState().spindles.find((x) => x.id === type)
  if (!d) return { label: 'Unknown spindle', kind: 'vfd' }
  const dial = d.kind === 'dial' && d.dialRpm && dialValid(d.dialRpm)
    ? d.dialRpm.map((rpm, i) => ({ setting: i + 1, rpm }))
    : undefined
  return { label: d.name, kind: d.kind, ...(dial ? { dial } : {}) }
}

/** Whether the spindle's speed is set by hand, so the controller's spindle override does nothing. */
export function spindleSetByHand(type: SpindleType): boolean {
  return spindleInfo(type).kind !== 'vfd'
}

/** Whether this spindle's speed is set on a numbered dial (a custom router always is). */
export function spindleHasDial(type: SpindleType): boolean {
  const info = spindleInfo(type)
  return !!(info.dial || info.custom || info.kind === 'dial')
}

/** Whether a custom dial is usable: one finite, positive speed per detent, rising with the dial. */
export function customDialValid(rpm: readonly number[]): boolean {
  return rpm.length === CUSTOM_DIAL_SETTINGS
    && rpm.every((r) => Number.isFinite(r) && r > 0)
    && rpm.every((r, i) => i === 0 || r > rpm[i - 1])
}

/** A stored custom dial as the store keeps it: six finite numbers, else the default. */
export function normalizeCustomDial(v: unknown): number[] {
  return Array.isArray(v) && v.length === CUSTOM_DIAL_SETTINGS && v.every((r) => typeof r === 'number' && Number.isFinite(r))
    ? [...v]
    : [...DEFAULT_CUSTOM_DIAL_RPM]
}

/** The dial table in force, or null when there is none — a VFD, or a custom dial whose
 *  speeds do not rise with the setting (interpolating one would give a wrong dial). */
export function spindleDialTable(type: SpindleType, customDialRpm?: readonly number[]): DialPoint[] | null {
  const info = spindleInfo(type)
  if (info.dial) return info.dial
  if (!info.custom || !customDialRpm || !customDialValid(customDialRpm)) return null
  return customDialRpm.map((rpm, i) => ({ setting: i + 1, rpm }))
}

/** The rpm range a dial router can actually run — its slowest and fastest detents. */
export function spindleDialRange(type: SpindleType, customDialRpm?: readonly number[]): { min: number; max: number } | null {
  const d = spindleDialTable(type, customDialRpm)
  return d ? { min: d[0].rpm, max: d[d.length - 1].rpm } : null
}

/** The rpm range choosing this spindle sets: a dial router's slowest and fastest detents,
 *  a library spindle's own range; null for a built-in without one (keep what is set). */
export function spindleRpmRange(type: SpindleType, customDialRpm?: readonly number[]): { min: number; max: number } | null {
  const dial = spindleDialRange(type, customDialRpm)
  if (dial || isBuiltinSpindle(type)) return dial
  const d = useSpindleStore.getState().spindles.find((x) => x.id === type)
  return d ? { min: d.minRpm, max: d.maxRpm } : null
}

/** A stored spindle range held inside a CHARTED router's dial range. The range is set
 *  only when the router is chosen, so a setup saved against an old chart kept its old
 *  top speed; this is applied on load. A range the user narrowed stays narrowed. A custom
 *  router's chart is the user's own and is left alone, as is a VFD's. */
export function clampToChartedRange(type: SpindleType, minRpm: number, maxRpm: number): { minSpindleRpm: number; maxSpindleRpm: number } {
  const d = isBuiltinSpindle(type) ? SPINDLE_INFO[type].dial : undefined
  if (!d) return { minSpindleRpm: minRpm, maxSpindleRpm: maxRpm }
  const lo = d[0].rpm, hi = d[d.length - 1].rpm
  const max = Math.min(Math.max(maxRpm, lo), hi)
  return { minSpindleRpm: Math.min(Math.max(minRpm, lo), max), maxSpindleRpm: max }
}

// Interpolated dial setting for a target RPM (e.g. 18600 → 2.5 on the DeWalt). RPM
// below the slowest / above the fastest detent clamps to the end setting. Returns
// null for spindles without a dial table or a non-positive RPM.
function spindleDial(type: SpindleType, rpm: number, customDialRpm?: readonly number[]): number | null {
  const d = spindleDialTable(type, customDialRpm)
  if (!d || rpm <= 0) return null
  if (rpm <= d[0].rpm) return d[0].setting
  if (rpm >= d[d.length - 1].rpm) return d[d.length - 1].setting
  for (let i = 0; i < d.length - 1; i++) {
    const a = d[i], b = d[i + 1]
    if (rpm >= a.rpm && rpm <= b.rpm) {
      const t = (rpm - a.rpm) / (b.rpm - a.rpm)
      return a.setting + t * (b.setting - a.setting)
    }
  }
  return null
}

// Short label for the dial setting, rounded to the nearest half-detent that a router
// dial can actually be set to (e.g. "dial 2.5"). Null when not applicable.
export function spindleDialLabel(type: SpindleType, rpm: number, customDialRpm?: readonly number[]): string | null {
  const setting = spindleDialSetting(type, rpm, customDialRpm)
  return setting == null ? null : `dial ${setting}`
}

/** The dial setting for `rpm`, to the half detent; null for a spindle without a dial. */
export function spindleDialSetting(type: SpindleType, rpm: number, customDialRpm?: readonly number[]): number | null {
  const dial = spindleDial(type, rpm, customDialRpm)
  return dial == null ? null : Math.round(dial * 2) / 2
}

/** A speed as the operator sets it: "Dial 2.5 · 18 600 rpm", or the rpm alone without a dial. */
export function spindleSpeedText(type: SpindleType, rpm: number, customDialRpm?: readonly number[]): string {
  const dial = spindleDialSetting(type, rpm, customDialRpm)
  const text = `${thousands(rpm)} rpm`
  return dial == null ? text : `Dial ${dial} · ${text}`
}
