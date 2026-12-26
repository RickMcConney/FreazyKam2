import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { MotionLimits } from '../sim/motionPlanner'
import { nextMachineXDir, turnedOrigin, type MachineXDir, type OriginPosition } from '../cam/machineFrame'
import { useTimelineStore } from '../timeline/timelineStore'
import type { WorkpieceEventChanges } from '../timeline/events'
import { DEFAULT_CUSTOM_DIAL_RPM, normalizeCustomDial, spindleRpmRange, clampToChartedRange, type SpindleType } from './spindle'
import { normalizeDoubleSided, type DoubleSided } from '../cam/doubleSided'
import { normalizeTiling, type Tiling } from '../cam/tiling'
import { normalizeBridges, type BridgeSet } from '../cam/bridges'
import { normalizeRotary, rotaryBox, rotaryZOffsetMM, wrongStock, type RotaryStock } from '../cam/rotary'
import { setFormGate } from './uiStore'

export type Units = 'mm' | 'in'

export type { OriginPosition }

export const ORIGIN_NAME: Record<OriginPosition, string> = {
  'top-left': 'Top left', 'top-center': 'Top centre', 'top-right': 'Top right',
  'mid-left': 'Left middle', center: 'Centre', 'mid-right': 'Right middle',
  'bottom-left': 'Bottom left', 'bottom-center': 'Bottom centre', 'bottom-right': 'Bottom right',
}

// Where Z=0 sits on the stock. 'top' (default) = Z=0 at the top surface, cuts go
// negative. 'bottom' = Z=0 at the stock bottom, so the top surface is at +thickness.
// Internally all toolpath Z stays top-referenced; this only shifts the emitted G-code
// (and the 3D datum readout) by the stock thickness. See zDatumOffsetMM.
export type ZOrigin = 'top' | 'bottom'

// Machine-Z offset to add to top-referenced segment Z to express it in the chosen Z
// datum: 0 for top-of-stock, +thickness for bottom-of-stock. The Z analog of
// originWorldXY (src/canvas/layers/WorkpieceLayer.tsx) for the XY origin.
export function zDatumOffsetMM(zOrigin: ZOrigin, thicknessMM: number): number {
  return zOrigin === 'bottom' ? thicknessMM : 0
}

/** The same for the stock as it is, a bar included: what a toolpath's Z is raised by in the program. */
export const stockZOffsetMM = (s: { zOrigin: ZOrigin; thicknessMM: number; rotary: RotaryStock | null }): number =>
  s.rotary ? rotaryZOffsetMM(s.rotary) : zDatumOffsetMM(s.zOrigin, s.thicknessMM)

/** The materials FreazyKam comes with. Their numbers can be edited in the Material library
 *  (store/materialStore.ts keeps the edits), but they are always there. */
export type BuiltinMaterial =
  | 'pine' | 'cedar' | 'basswood' | 'oak' | 'maple' | 'walnut' | 'cherry'
  | 'mdf' | 'plywood' | 'hdpe' | 'delrin' | 'acrylic' | 'aluminum' | 'brass' | 'other'

/** The stock's material: a built-in one by its name, or one of the user's own by its id
 *  (store/materialStore.ts). Read its numbers with `materialInfo`, never by indexing
 *  MATERIAL_INFO, which holds only the built-ins as they ship. */
export type Material = BuiltinMaterial | (string & {})

// What a material does with heat and a thin chip — the one thing a single hardness
// number could not say. A wood tolerates a light chip (it burns, slowly); a plastic
// does not: below its chip load the edge rubs, the heat has nowhere to go but the
// cut, and the plastic melts and welds back into the slot. A metal sits between.
export type MaterialKind = 'wood' | 'plastic' | 'metal'

export interface MaterialInfo {
  label: string
  kind: MaterialKind
  /** Cutting resistance, relative to MDF at 0.8 (named `hardness` for old files). */
  hardness: number
  chipLoadMM: number
  maxSurfaceSpeedMMin?: number
  /** The TEXTURE a material is drawn with: the built-in whose grain or finish the 3D view
   *  shows, and whose colour it has unless `color` says otherwise. Absent: a built-in looks
   *  like itself, a user's own material like Other. */
  look?: BuiltinMaterial
  /** Its own COLOUR, '#rrggbb', over the texture's: black MDF, a dyed plywood, red acrylic.
   *  Absent: the texture's own colour. Drawing only — it never changes how it is cut. */
  color?: string
}

// Single source of truth for the materials list and the numbers auto feeds &
// speeds derive from (cam/feeds.ts). Used by the WorkpiecePanel dropdown too.
//
// chipLoadMM: the recommended chip load (mm per tooth) for a 6 mm carbide end mill
// — the figure a manufacturer's chip-load chart gives, before the machine enters.
// The feed calculation scales it by tool type and diameter, and trims it for a
// light machine only as far as the material allows (see MIN_CHIP_FRACTION in
// feeds.ts: a plastic's chip is barely trimmed at all). Sources: Onsrud / Amana
// routing charts — softwood and MDF ≈ 0.006"/tooth on a 1/4" 2-flute, hardwood
// 0.004–0.005", HDPE 0.007–0.010", acetal (Delrin) 0.005–0.007" on a single-flute
// O-flute, acrylic 0.004–0.006", aluminium dry on a hobby machine 0.001–0.003",
// leaded brass a little less.
//
// hardness: the CUTTING RESISTANCE, as the library labels it — how hard the material is
// to cut, relative to MDF at 0.8. The field keeps its old name so files and settings stay
// readable. It is not a hardness scale (Janka, Shore and Brinell each measure something
// else, and none covers wood, plastic and metal together). It no longer sets the chip —
// only the step-down (higher = shallower passes), the feed ceiling above 1 (see
// materialFeedFactor in feeds.ts) and the dropdown order.
// The values are set from cutting experience, as a progression in steps of about 0.1 from
// easiest to hardest to cut, so a user with trouble can move a material a step up or down.
// Janka (The Wood Database) is a rough guide for the woods only, and they do not follow
// it: walnut sits below cherry on purpose, as it machines easily while cherry tends to
// split when pushed. Delrin machines
// cleanly and dry, level with plywood; acrylic is brittle and chips or crazes
// under a deep pass, so it sits a step above.
//
// maxSurfaceSpeedMMin (optional): a cutting-speed (Vc) ceiling in m/min, used to
// cap spindle RPM so the edge doesn't overheat. Woods omit it. Values are
// conservative dry-cutting limits for carbide on a hobby machine (no flood
// coolant): aluminum tolerates higher Vc thanks to its high thermal conductivity;
// free-machining brass runs hotter at the edge (lower conductivity, higher cutting
// force) so it gets a lower ceiling. Delrin softens around 175 °C, so it is capped
// at the top of its published carbide range (500–1500 SFM ≈ 150–450 m/min). That
// only bites on bits of about 6 mm and up at full router speed. Acrylic softens
// sooner still (glass transition ~105 °C) and its routing settings top out around
// 18,000 rpm on a 1/4" bit, so it is capped at 360 m/min. A Vc ceiling does NOT
// stop a plastic melting on its own — a thin chip at any rpm does that — which is
// why the chip load above is the number that matters for them.
export const MATERIAL_INFO: Record<BuiltinMaterial, MaterialInfo> = {
  pine: { label: 'Pine', kind: 'wood', hardness: 0.6, chipLoadMM: 0.15 },
  cedar: { label: 'Cedar', kind: 'wood', hardness: 0.5, chipLoadMM: 0.15 },
  basswood: { label: 'Basswood', kind: 'wood', hardness: 0.65, chipLoadMM: 0.15 }, // soft and even-grained; carving and model stock
  oak: { label: 'Oak', kind: 'wood', hardness: 1.4, chipLoadMM: 0.10 },
  maple: { label: 'Maple', kind: 'wood', hardness: 1.3, chipLoadMM: 0.10 },
  walnut: { label: 'Walnut', kind: 'wood', hardness: 1.1, chipLoadMM: 0.11 },
  cherry: { label: 'Cherry', kind: 'wood', hardness: 1.2, chipLoadMM: 0.11 },
  mdf: { label: 'MDF', kind: 'wood', hardness: 0.8, chipLoadMM: 0.15 },
  plywood: { label: 'Plywood', kind: 'wood', hardness: 0.9, chipLoadMM: 0.12 },
  hdpe: { label: 'HDPE', kind: 'plastic', hardness: 0.7, chipLoadMM: 0.20 },
  delrin: { label: 'Delrin', kind: 'plastic', hardness: 0.9, chipLoadMM: 0.16, maxSurfaceSpeedMMin: 450 }, // acetal/POM; carbide 150–450 m/min
  acrylic: { label: 'Acrylic', kind: 'plastic', hardness: 1.0, chipLoadMM: 0.12, maxSurfaceSpeedMMin: 360 }, // PMMA; ≈18k rpm on a 1/4" bit
  aluminum: { label: 'Aluminum', kind: 'metal', hardness: 2.5, chipLoadMM: 0.05, maxSurfaceSpeedMMin: 150 }, // dry carbide range 150–250
  brass: { label: 'Brass', kind: 'metal', hardness: 2.8, chipLoadMM: 0.04, maxSurfaceSpeedMMin: 100 }, // leaded C360; dry carbide range 100–150
  other: { label: 'Other', kind: 'wood', hardness: 1.0, chipLoadMM: 0.10 },
}

export const BUILTIN_MATERIALS = Object.keys(MATERIAL_INFO) as BuiltinMaterial[]
export const isBuiltinMaterial = (m: string): m is BuiltinMaterial => m in MATERIAL_INFO

export const MM_PER_INCH = 25.4

export const toMM = (value: number, units: Units): number =>
  units === 'in' ? value * MM_PER_INCH : value

export const fromMM = (value: number, units: Units): number =>
  units === 'in' ? +(value / MM_PER_INCH).toFixed(4) : +value.toFixed(3)

// `fromMM`/`toMM` move the number; these format it WITH its unit. Every length a form
// prints read-only — a resolved start Z, a groove width, a tool diameter in a dropdown —
// goes through `fmtLen`, so a figure the user can only read is written the same way as
// one they can type into.
// The number alone, at the right precision for its unit — for a field that puts its unit
// in a separate element (every editable one does, so a read-only twin beside it must too).
export const lenValue = (mm: number, units: Units, mmDigits = 2): string =>
  units === 'in' ? (mm / MM_PER_INCH).toFixed(3) : mm.toFixed(mmDigits)

export const fmtLen = (mm: number, units: Units, mmDigits = 2): string =>
  units === 'in' ? `${lenValue(mm, units)}"` : `${lenValue(mm, units, mmDigits)} mm`

// FEEDS: stored in mm/min (the F word's own unit, which FluidNC and Grbl only speak), shown
// per minute or per SECOND by the toolbar's /min–/s toggle (`feedTime`). Display only, like
// mm/in — the G-code is per minute whatever this says. Every feed on screen, typed or read,
// goes through these four, so the two toggles combine in one place.
export type FeedTime = 'min' | 's'

export const feedUnit = (units: Units, ft: FeedTime): string =>
  `${units === 'in' ? 'in' : 'mm'}/${ft === 's' ? 's' : 'min'}`

/** A stored mm/min feed as a field value in the display units. */
export const feedFromMM = (mmPerMin: number, units: Units, ft: FeedTime): number =>
  fromMM(ft === 's' ? mmPerMin / 60 : mmPerMin, units)

/** A typed feed in the display units, back to mm/min. */
export const feedToMM = (value: number, units: Units, ft: FeedTime): number =>
  toMM(value, units) * (ft === 's' ? 60 : 1)

/** The number alone, at a precision that reads well for its unit (1000 mm/min = 16.7 mm/s = 0.66 in/s). */
export const feedValue = (mmPerMin: number, units: Units, ft: FeedTime): string => {
  const v = (ft === 's' ? mmPerMin / 60 : mmPerMin) / (units === 'in' ? MM_PER_INCH : 1)
  if (ft === 'min') return units === 'in' ? v.toFixed(1) : String(Math.round(v))
  return units === 'in' ? v.toFixed(2) : v.toFixed(1)
}

export const fmtFeed = (mmPerMin: number, units: Units, ft: FeedTime): string =>
  `${feedValue(mmPerMin, units, ft)} ${feedUnit(units, ft)}`

// Arrow-key step for a feed field: the per-minute step in mm, carried into the display
// unit and snapped to a 1-2-5 number, so a per-second field nudges by 0.5 mm/s rather
// than by 0.8333.
export const feedStep = (stepMmMin: number, units: Units, ft: FeedTime): number => {
  const target = (ft === 's' ? stepMmMin / 60 : stepMmMin) / (units === 'in' ? MM_PER_INCH : 1)
  const decade = 10 ** Math.floor(Math.log10(target))
  const m = target / decade
  return +((m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * decade).toPrecision(1)
}

// Arrow-key step for a length field in inch mode. A converted mm step is an unusable
// number to nudge by (0.5 mm = 0.0197"), so snap to the nearest 1-2-5 inch step instead —
// the field still holds any value the user types, this only sizes the arrow keys.
const INCH_STEPS = [0.001, 0.002, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25]
export const inchStepFor = (stepMM: number): number => {
  const target = stepMM / MM_PER_INCH
  return INCH_STEPS.reduce((best, s) => (Math.abs(s - target) < Math.abs(best - target) ? s : best))
}

// The bounds and arrow-key step of a field that SHOWS a length in the user's units but
// takes them in MM (a count — teeth, spokes — passes `integer` and is not converted).
// A field handed an mm minimum unconverted reads it in the display unit: an inch-mode
// `min={10}` was a 10-INCH floor, so one stepper click took a 40 mm track to 254 mm.
// One place does it, for LengthInput (machine forms) and NumInput (draw panels) alike.
export function displayFieldBounds(
  units: Units,
  b: { min?: number; max?: number; step?: number; integer?: boolean },
): { min?: number; max?: number; step: number } {
  if (b.integer) return { min: b.min, max: b.max, step: b.step ?? 1 }
  return {
    min: b.min === undefined ? undefined : fromMM(b.min, units),
    max: b.max === undefined ? undefined : fromMM(b.max, units),
    step: b.step === undefined ? (units === 'in' ? 0.0625 : 1) : units === 'in' ? inchStepFor(b.step) : b.step,
  }
}

export interface WorkpieceState {
  widthMM: number
  heightMM: number
  thicknessMM: number
  units: Units
  origin: OriginPosition
  zOrigin: ZOrigin
  material: Material
  tableLimitWidthMM: number
  tableLimitHeightMM: number
  tableLimitDepthMM: number
  safeHeightMM: number
  /** What the user calls their machine ("Shapeoko", "the garage router"); empty: unnamed.
   *  A machine setting, kept in this browser and in .fkset files, never in a project. */
  machineName: string
  machineRigidity: number      // 1 (hobby) … 5 (commercial CNC)
  maxFeedMmMin: number         // hard ceiling the machine can sustain — never exceeded
  minSpindleRpm: number        // machine's lowest usable spindle speed (clamp floor)
  maxSpindleRpm: number        // machine's top spindle speed — auto may raise rpm up to this
  // How the machine's own planner moves (copy from the controller's config — FluidNC
  // `acceleration_mm_per_sec2`, `max_rate_mm_per_min`, `junction_deviation_mm`; Grbl
  // $120–$122, $112, $11). The simulator, its chip-load gauge and every run-time estimate
  // use them to find the speed the machine REALLY reaches (sim/motionPlanner.ts). An
  // acceleration of 0 turns that off: every move then runs at its programmed feed.
  accelXYMmS2: number
  accelZMmS2: number
  // The controller's X/Y max rate — what a G0 runs at, since the program gives a rapid no F
  // (FluidNC `max_rate_mm_per_min`, Grbl $110). 0 = not set: the same as maxFeedMmMin, as
  // every estimate assumed before this existed. Read it through `rapidRateMmMin`.
  rapidRateXYMmMin: number
  maxRateZMmMin: number
  /** The rotary's A axis, in DEGREES: its max rate per minute and its acceleration per second
   *  squared (FluidNC writes both as mm, but an axis of degrees has degrees in them). */
  maxRateADegMin: number
  accelADegS2: number
  junctionDeviationMM: number
  spindleType: SpindleType     // router/spindle model — drives the RPM→dial readout
  // Which way the machine's +X runs on the drawing (cam/machineFrame.ts). The G-code is
  // turned to match on the way out and turned back wherever it is laid over the drawing.
  machineXDir: MachineXDir
  customDialRpm: number[]      // a 'custom' router's speed at dial 1..6, from its manual
  autoFeedEnabled: boolean     // when true, feeds/step-down are computed (cam/feeds.ts)
  // Feeds shown per minute or per second (toolbar toggle). Display only and this
  // browser's preference — not the project's, not the G-code's.
  feedTime: FeedTime
  // A double-sided job's flip and dowel pins (cam/doubleSided.ts), or null for an ordinary
  // one. Part of the document, so it is on the timeline and in the .fkam.
  doubleSided: DoubleSided | null
  // A tiled job's seams and pins (cam/tiling.ts), or null. Document state, like doubleSided.
  tiling: Tiling | null
  // The sheet's bridges (cam/bridges.ts), or null. Document state, like doubleSided.
  bridges: BridgeSet | null
  // A bar turned by the A axis (cam/rotary.ts), or null for a flat board. Document state. The
  // stock's size, origin and Z datum above are worked out from it while it is set.
  rotary: RotaryStock | null
  /** The last rotary stock used in this browser, for the next time it is switched on. */
  lastRotary: RotaryStock | null
  setWidth: (mm: number) => void
  setHeight: (mm: number) => void
  setThickness: (mm: number) => void
  setUnits: (u: Units) => void
  setOrigin: (o: OriginPosition) => void
  setZOrigin: (o: ZOrigin) => void
  setMaterial: (m: Material) => void
  setTableLimitWidth: (mm: number) => void
  setTableLimitHeight: (mm: number) => void
  setTableLimitDepth: (mm: number) => void
  setSafeHeight: (mm: number) => void
  setMachineName: (name: string) => void
  setMachineRigidity: (r: number) => void
  setMaxFeed: (mm: number) => void
  setMinSpindleRpm: (rpm: number) => void
  setMaxSpindleRpm: (rpm: number) => void
  setSpindleType: (t: SpindleType) => void
  setMachineXDir: (d: MachineXDir) => void
  /** Turn the machine's axes a quarter turn AND the stock, its origin and the table
   *  limits with them (`turnedOrigin`), so the machine sees the same table. For an empty
   *  drawing only — the caller checks; parts on the stock would not turn with it. */
  turnSetup: () => void
  setCustomDialRpm: (rpm: number[]) => void
  setAccelXY: (mmS2: number) => void
  setAccelZ: (mmS2: number) => void
  setMaxRateZ: (mmMin: number) => void
  setRapidRateXY: (mmMin: number) => void
  setMaxRateA: (degMin: number) => void
  setAccelA: (degS2: number) => void
  setJunctionDeviation: (mm: number) => void
  setAutoFeedEnabled: (v: boolean) => void
  setFeedTime: (ft: FeedTime) => void
  setDoubleSided: (ds: DoubleSided | null) => void
  setTiling: (t: Tiling | null) => void
  setBridges: (b: BridgeSet | null) => void
  /** Make the stock rotary, change it, or (null) give back the flat board it was. One undo step. */
  setRotary: (r: RotaryStock | null) => void
}

const ROTARY_OWNS: ReadonlySet<keyof WorkpieceEventChanges> = new Set(['widthMM', 'heightMM', 'thicknessMM', 'origin', 'zOrigin'] as const)

/** The stock's size without its unit, each length written by `n`: 300 × 200 × 18, or a bar's Ø50 × 200. */
export function stockSizeText(s: Pick<WorkpieceState, 'widthMM' | 'heightMM' | 'thicknessMM' | 'rotary'>, n: (mm: number) => string): string {
  const r = s.rotary
  if (r) return r.shape === 'round' ? `Ø${n(r.sizeMM)} × ${n(r.lengthMM)}` : `${n(r.sizeMM)} × ${n(r.sizeMM)} × ${n(r.lengthMM)}`
  return `${n(s.widthMM)} × ${n(s.heightMM)} × ${n(s.thicknessMM)}`
}

export const useWorkpieceStore = create<WorkpieceState>()(
  persist(
    (set, get) => {
      // Project-scoped setters record a workpiece.set timeline event (skipped
      // when the value is unchanged, so form re-commits don't spam the log).
      // Machine-local setters below (table limits, rigidity, feeds, spindle,
      // safe height) stay OFF the timeline — they're machine config, not
      // project history. Scrub restores bypass these via setState directly.
      const setProj = <K extends keyof WorkpieceEventChanges>(key: K, value: Required<WorkpieceEventChanges>[K]) => {
        if (get()[key] === value) return
        // A rotary stock's box is worked out from it (cam/rotary.ts), never set by itself.
        if (get().rotary && ROTARY_OWNS.has(key)) return
        set({ [key]: value } as Partial<WorkpieceState>)
        useTimelineStore.getState().record({ kind: 'workpiece.set', changes: { [key]: value } })
      }
      return ({
      widthMM: 300,
      heightMM: 200,
      thicknessMM: 18,
      units: 'mm',
      origin: 'bottom-left',
      zOrigin: 'top',
      material: 'mdf',
      tableLimitWidthMM: 800,
      tableLimitHeightMM: 600,
      tableLimitDepthMM: 70,
      safeHeightMM: 5,
      machineName: '',
      machineRigidity: 3,
      maxFeedMmMin: 3000,
      minSpindleRpm: 8000,
      maxSpindleRpm: 24000,
      spindleType: 'vfd',
      machineXDir: 'right',
      customDialRpm: [...DEFAULT_CUSTOM_DIAL_RPM],
      // Typical of a hobby machine on Grbl/FluidNC; the user's own config replaces them.
      accelXYMmS2: 200,
      accelZMmS2: 50,
      rapidRateXYMmMin: 0,
      maxRateZMmMin: 600,
      maxRateADegMin: 3600,
      accelADegS2: 200,
      junctionDeviationMM: 0.01,
      // On: the chip load, spindle speed and step-down then follow the tool, the material
      // and the machine, which is what the guide tells a new user to rely on.
      autoFeedEnabled: true,
      feedTime: 'min',
      doubleSided: null,
      tiling: null,
      bridges: null,
      rotary: null,
      lastRotary: null,
      setWidth: (mm) => setProj('widthMM', mm),
      setHeight: (mm) => setProj('heightMM', mm),
      setThickness: (mm) => setProj('thicknessMM', mm),
      setUnits: (u) => setProj('units', u),
      setOrigin: (o) => setProj('origin', o),
      setZOrigin: (o) => setProj('zOrigin', o),
      setMaterial: (m) => setProj('material', m),
      setDoubleSided: (ds) => setProj('doubleSided', ds),
      setTiling: (t) => setProj('tiling', t),
      setBridges: (b) => setProj('bridges', b),
      setRotary: (next) => {
        const st = get()
        if (next === st.rotary) return
        // Made whole: a field added since it was written takes its default.
        const rotary = normalizeRotary(next)
        const box = rotary ? rotaryBox(rotary, st.machineXDir) : st.rotary!.flat
        const changes = { rotary, ...box }
        set({ ...changes, ...(rotary ? { lastRotary: rotary } : {}) })
        useTimelineStore.getState().record({ kind: 'workpiece.set', changes })
      },
      setTableLimitWidth: (mm) => set({ tableLimitWidthMM: mm }),
      setTableLimitHeight: (mm) => set({ tableLimitHeightMM: mm }),
      setTableLimitDepth: (mm) => set({ tableLimitDepthMM: mm }),
      setSafeHeight: (mm) => set({ safeHeightMM: mm }),
      setMachineName: (name) => set({ machineName: name.trim() }),
      setMachineRigidity: (r) => set({ machineRigidity: Math.max(1, Math.min(5, Math.round(r))) }),
      setMaxFeed: (mm) => set({ maxFeedMmMin: mm }),
      setMinSpindleRpm: (rpm) => set({ minSpindleRpm: rpm }),
      setMaxSpindleRpm: (rpm) => set({ maxSpindleRpm: rpm }),
      // A dial router can only run between its slowest and fastest detents, so choosing
      // one (or editing a custom one's chart) sets the spindle range auto feeds works in.
      // Without it a DeWalt kept the 8k–24k default and was handed speeds below dial 1.
      // The range stays editable afterwards — narrowing it is how to keep a router off
      // its top speed. A VFD or manual spindle leaves the range as it was.
      setSpindleType: (t) => set({ spindleType: t, ...dialRangeOf(t, get().customDialRpm) }),
      // A bar lies along a MACHINE axis, so turning the axes turns it on the drawing.
      setMachineXDir: (d) => { const r = get().rotary; set({ machineXDir: d, ...(r ? rotaryBox(r, d) : {}) }) },
      turnSetup: () => {
        const st = get()
        const changes = { widthMM: st.heightMM, heightMM: st.widthMM, origin: turnedOrigin(st.origin) }
        set({
          ...changes,
          machineXDir: nextMachineXDir(st.machineXDir),
          tableLimitWidthMM: st.tableLimitHeightMM,
          tableLimitHeightMM: st.tableLimitWidthMM,
        })
        // ONE undo step for the stock half (the axes and table limits are machine settings,
        // never on the timeline).
        useTimelineStore.getState().record({ kind: 'workpiece.set', changes })
      },
      setCustomDialRpm: (rpm) => set({
        customDialRpm: [...rpm],
        ...(get().spindleType === 'custom' ? dialRangeOf('custom', rpm) : {}),
      }),
      setAccelXY: (v) => set({ accelXYMmS2: Math.max(0, v) }),
      setAccelZ: (v) => set({ accelZMmS2: Math.max(0, v) }),
      setMaxRateZ: (v) => set({ maxRateZMmMin: Math.max(0, v) }),
      setMaxRateA: (v) => set({ maxRateADegMin: Math.max(1, v) }),
      setAccelA: (v) => set({ accelADegS2: Math.max(0, v) }),
      setRapidRateXY: (v) => set({ rapidRateXYMmMin: Math.max(0, v) }),
      setJunctionDeviation: (v) => set({ junctionDeviationMM: Math.max(0, v) }),
      setAutoFeedEnabled: (v) => set({ autoFeedEnabled: v }),
      setFeedTime: (ft) => set({ feedTime: ft }),
      })
    },
    {
      name: 'freazykam-workpiece',
      merge: mergePersistedWorkpiece,
    }
  )
)

// Flat-board forms stay shut on a bar, and the bar's on a board, however they are asked for.
setFormGate((form) => wrongStock(form, !!useWorkpieceStore.getState().rotary))

// Settings stored by an older build read the way this one expects: a double-sided setting,
// and a spindle range saved against an older dial chart.
export function mergePersistedWorkpiece<S extends WorkpieceState>(persisted: unknown, current: S): S {
  const p = (persisted ?? {}) as Partial<WorkpieceState>
  const merged = { ...current, ...p }
  return {
    ...merged,
    ...clampToChartedRange(merged.spindleType, merged.minSpindleRpm, merged.maxSpindleRpm),
    rotary: normalizeRotary(p.rotary), lastRotary: normalizeRotary(p.lastRotary),
    doubleSided: normalizeDoubleSided(p.doubleSided), tiling: normalizeTiling(p.tiling),
    bridges: normalizeBridges(p.bridges),
    customDialRpm: normalizeCustomDial(p.customDialRpm),
  }
}

function dialRangeOf(t: SpindleType, customDialRpm: number[]): Partial<WorkpieceState> {
  const range = spindleRpmRange(t, customDialRpm)
  return range ? { minSpindleRpm: range.min, maxSpindleRpm: range.max } : {}
}

/** The speed a rapid runs at across X/Y — the controller's max rate, or Max Feed Rate when
 *  that is not set. Max Feed Rate is a ceiling on the feeds this app WRITES; a G0 has no F
 *  word and runs at whatever the controller allows, which may well be faster. */
export function rapidRateMmMin(s: { rapidRateXYMmMin: number; maxFeedMmMin: number }): number {
  return s.rapidRateXYMmMin > 0 ? s.rapidRateXYMmMin : s.maxFeedMmMin
}

/** The machine's motion limits as the planner (sim/motionPlanner.ts) takes them. Its X/Y
 *  max rate is the controller's — what rapids run at and what any feed is held to. */
export function machineMotionLimits(): MotionLimits {
  const s = useWorkpieceStore.getState()
  return {
    accelXYMmS2: s.accelXYMmS2,
    accelZMmS2: s.accelZMmS2,
    maxRateXYMmMin: rapidRateMmMin(s),
    maxRateZMmMin: s.maxRateZMmMin,
    maxRateADegMin: s.maxRateADegMin,
    accelADegS2: s.accelADegS2,
    junctionDeviationMM: s.junctionDeviationMM,
  }
}
