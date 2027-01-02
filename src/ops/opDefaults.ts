// What a NEW operation starts from, per form — the fallback each form merges the user's
// saved form defaults over (`mergeWithDefaults`). Plain functions, no React, so the MCP
// bridge (mcp/commands.ts) creates an operation from exactly what the form would have
// shown: the same seed values, and the same rules for which tools an op may use.

import { DEFAULT_RELIEF_SHORT_PCT, type ReliefSetting } from '../cam/cornerRelief'
import type { Tool, ToolType, CuttingDirection, OpenDirection, PassDirection } from '../store/toolStore'
import type { CutSide } from '../store/toolpathStore'
import type { StartFrom } from '../cam/startHeight'
import type { PocketStrategy } from '../cam/pocket'
import { seedStepDownMM } from '../cam/feeds'
import { mergeWithDefaults } from '../store/formDefaultsStore'
import type { ImportedPath } from '../store/pathsStore'
import type { CircleInfo } from '../canvas/selectionUtils'
import type { BatchItem } from './batchGenerate'
import type { Profile3dOperation, Rotary3dOperation } from '../store/toolpathStore'
import { isVCutter } from '../cam/geom'
import { DEFAULT_RELIEF_MM } from '../cam/depthMapMesh'
import { DEFAULT_V_FLOOR_STEP_MM, type FloorStrategy } from '../cam/inlay'
import type { FluteBreakpoint } from '../cam/fluting'

/**
 * A NEW operation's form: what the user last used over the factory `defaults`, except what belonged to
 * that job. A start height pinned for it could put this one below uncut stock, and a step-down typed
 * for it is not one for this cut, so the start and every `…Manual` flag go back to auto.
 */
export function newOpForm<T extends Record<string, unknown>>(saved: Record<string, unknown> | null, defaults: T, tools: Tool[]): T {
  const form: Record<string, unknown> = { ...mergeWithDefaults(saved, defaults, tools) }
  for (const k of Object.keys(form)) if (k.endsWith('Manual')) form[k] = false
  if ('startFrom' in defaults) form.startFrom = { mode: 'auto' }
  return form as T
}

// Which tool types an operation can physically be cut with. A drill only plunges —
// it has no usable side-cutting edge — so it can never follow a profile or a
// trochoid; surfacing wants a flat bottom across the whole face, which a ball nose
// or V-bit can't leave. A form filters its dropdown with `toolsOfType` AND runs its
// initial id through `pickToolId`: saved form defaults and older projects can name
// a tool the op has no business using, and filtering alone would leave the select
// blank while Generate quietly went ahead with that tool.
export function toolsOfType(tools: Tool[], types: readonly ToolType[]): Tool[] {
  return tools.filter((t) => types.includes(t.type))
}

export function pickToolId(preferred: string | undefined, allowed: Tool[]): string {
  return allowed.some((t) => t.id === preferred) ? preferred! : (allowed[0]?.id ?? '')
}

// A profile follows the path with the side of the tool, so it needs a side-cutting
// edge — a drill has none. Tapered tools stay: the taper hint explains the wall a
// V-bit or ball nose leaves.
export const PROFILE_TOOL_TYPES: readonly ToolType[] = ['endmill', 'bullnose', 'ballnose', 'vbit', 'taper']
export const POCKET_TOOL_TYPES: readonly ToolType[] = ['endmill', 'bullnose', 'ballnose']
export const VCARVE_TOOL_TYPES: readonly ToolType[] = ['vbit', 'taper']

// A bridge long enough to join parts packed a few cutters apart, short enough that a
// stray one across a big gap of good stock is not on offer.
export const DEFAULT_BRIDGE_MAX_MM = 20

// A new profile rounds its inside corners, by at most this much. Large enough that the
// rounding arcs survive the G-code writer as G2/G3 (it fits arcs to 0.1 mm and needs a
// radius over 0.1 mm to do it) even at a 60° corner, where the arc's radius equals the
// deviation; small enough that the bottom of a corner barely changes.
export const DEFAULT_CORNER_TOLERANCE_MM = 0.2
// Shallow, because a ramp moves at Z's rate / sin(angle) at most, and Z is the slow axis on a
// hobby machine: 400 mm/min of Z still lets a 15° ramp run at over 1500 mm/min.
export const DEFAULT_TAB_RAMP_DEG = 15

// Stock the depth passes leave for the finishing pass: enough that the last pass cuts
// everywhere on the wall, past the tool's deflection and the depth passes' step lines,
// light enough to leave a clean wall.
export const DEFAULT_FINISH_PASS_MM = 0.3

// What a pocket's clearing tool leaves on the floor when the finishing tool goes over it, and how
// far apart that tool's passes are: closer than clearing, since the marks are what it is for.
export const DEFAULT_FLOOR_STOCK_MM = 0.2
export const DEFAULT_POCKET_FINISH_STEPOVER = 25
// A V-carve's is measured in depth: what it takes off the wall is this × sin(half the angle),
// so 0.3 is 0.15 mm on a 60° bit.
export const DEFAULT_CARVE_FINISH_MM = 0.3

export function profileFormDefaults(defaultTool: Tool | undefined, thicknessMM: number) {
  return {
    toolId: defaultTool?.id ?? '',
    side: 'outside' as CutSide,
    // A profile typically cuts the part free, so default to the full stock
    // thickness rather than the tool's max flute depth.
    depthMM: thicknessMM > 0 ? thicknessMM : (defaultTool?.maxDepthMM ?? 10),
    depthPercent: undefined as number | undefined,
    stepDownMM: seedStepDownMM(defaultTool),
    stepDownManual: false,
    direction: 'climb' as CuttingDirection,
    openDirection: 'mixed' as OpenDirection,
    rampIn: true,
    allowanceMM: 0,
    roundCorners: true,
    cornerToleranceMM: DEFAULT_CORNER_TOLERANCE_MM,
    finishPass: false,
    finishPassMM: DEFAULT_FINISH_PASS_MM,
    springPass: false,
    sharedLines: false,
    bridgeGaps: false,
    bridgeMaxMM: DEFAULT_BRIDGE_MAX_MM,
    cornerRelief: 'none' as ReliefSetting,
    reliefShortPct: DEFAULT_RELIEF_SHORT_PCT,
    // Deliberately not carried over from the saved defaults — see PocketForm.
    startFrom: { mode: 'auto' } as StartFrom,
  }
}

// ─── A profile's saved settings are kept PER CUT SIDE ─────────────────────────
// Inside, outside and centerline are different jobs, not one job three ways: a centerline
// cut is lettering with a V-bit 1 mm deep, an outside one is cutting the part free with an
// end mill at the stock's thickness. One saved set made every switch between them a re-pick
// of the tool and a re-type of the depth. So each side keeps its own (`profile:<side>`), and
// the plain `profile` key still holds the last Generate — which is how a new form knows
// which side to open on.

export const PROFILE_KEY = 'profile'
export const profileSideKey = (side: CutSide) => `${PROFILE_KEY}:${side}`

/** The keys a Generate saves the profile form under: the last-used, and its side's own. */
export const profileSaveKeys = (form: { side: CutSide }) => [PROFILE_KEY, profileSideKey(form.side)]

/**
 * The saved settings for `side`, or for the side last generated when none is named; null when
 * that side has never been generated. Settings saved before they were kept per side belong to
 * the side they were saved on, so nobody's last profile is lost by the change.
 */
export function savedProfileFor(
  load: (key: string) => Record<string, unknown> | null,
  side?: CutSide,
): Record<string, unknown> | null {
  const last = load(PROFILE_KEY)
  const s = side ?? (last?.side as CutSide | undefined)
  if (!s) return null
  return load(profileSideKey(s)) ?? (last?.side === s ? last : null)
}

export function pocketFormDefaults(defaultTool: Tool | undefined, thicknessMM: number) {
  return {
    toolId: defaultTool?.id ?? '',
    // 'hybrid' — shown as "Auto". Note this is only the default for a FIRST pocket: the
    // form-defaults store replays whatever was last used after that.
    strategy: 'hybrid' as PocketStrategy,
    // Default to the full stock thickness; the tool's max Z is only a warning.
    depthMM: thicknessMM > 0 ? thicknessMM : (defaultTool?.maxDepthMM ?? 10),
    depthPercent: undefined as number | undefined,
    stepDownMM: seedStepDownMM(defaultTool),
    stepDownManual: false,
    stepoverPercent: 40,
    passAngleDeg: 0,
    autoAngle: true,
    direction: 'climb' as CuttingDirection,
    fillDirection: 'mixed' as PassDirection,
    rampIn: true,
    allowanceMM: 0,
    cornerRelief: 'none' as ReliefSetting,
    reliefShortPct: DEFAULT_RELIEF_SHORT_PCT,
    // No finishing tool: an ordinary one-tool pocket. Picking one is remembered with the rest.
    finishToolId: '',
    finishStepDownMM: seedStepDownMM(defaultTool),
    finishStepDownManual: false,
    finishStepoverPercent: DEFAULT_POCKET_FINISH_STEPOVER,
    finishStrategy: 'hybrid' as PocketStrategy,
    finishFillDirection: 'mixed' as PassDirection,
    // Corners and walls only. The floor is an extra: with a small tool it is most of the time.
    finishFloor: false,
    finishWalls: true,
    wallStockMM: DEFAULT_FINISH_PASS_MM,
    floorStockMM: DEFAULT_FLOOR_STOCK_MM,
    springPass: false,
    // Never restored from the saved form defaults: a start reference belongs to the
    // operation it was chosen for, and replaying an old one onto a new pocket is exactly
    // the "silently starts 2 mm down over solid stock" case this design exists to avoid.
    startFrom: { mode: 'auto' } as StartFrom,
    // Not restored from the saved defaults either, and for the same reason: it belongs to
    // the selection it was chosen for. Replaying an inverted pocket onto an un-nested
    // selection would silently produce no operations at all.
    invert: false,
  }
}

// The end mill's floor-clearing choice, shared by the V-Carve form's clearing tool and the
// Inlay form's female socket (both are cam/inlay pocketFloor).
export const FLOOR_STRATEGIES: readonly FloorStrategy[] = ['auto', 'raster', 'contour']
export const FLOOR_STRATEGY_LABEL: Record<FloorStrategy, string> = { auto: 'Auto', raster: 'Raster', contour: 'Contour' }
export const FLOOR_STRATEGY_NOTES: Record<FloorStrategy, string> = {
  auto: 'Each shape gets whichever of raster and contour runs quicker on it.',
  raster: 'Straight rows across the floor.',
  contour: 'Rings that follow the floor\'s outline — best where the floor is a band round a shape.',
}

export function vcarveFormDefaults(defaultTool: Tool | undefined, thicknessMM: number, defaultEndmill?: Tool) {
  return {
    toolId: defaultTool?.id ?? '',
    // Default to the full stock thickness; the tool's max Z is only a warning.
    maxDepthMM: thicknessMM > 0 ? thicknessMM : (defaultTool?.maxDepthMM ?? 10),
    depthPercent: undefined as number | undefined,
    // No clearing tool: a plain V-carve, as before the option existed. Picking one is
    // remembered with the rest of the form's defaults.
    clearToolId: '',
    stepDownMM: seedStepDownMM(defaultEndmill),
    stepDownManual: false,
    stepoverPercent: 40,
    // The V-bit clears the floor the end mill cannot reach, loops this far apart.
    vFloorClear: true,
    vFloorStepMM: DEFAULT_V_FLOOR_STEP_MM,
    // The end mill's floor: the quicker of raster and contour, per boundary.
    floorStrategy: 'auto' as FloorStrategy,
    // The end mill ramps into each pass — what the clearing did before it was a choice.
    rampIn: true,
    // The V-bit takes the whole depth in one pass, and no finishing pass, unless asked.
    carveSteps: false,
    carveStepMM: seedStepDownMM(defaultTool),
    carveStepManual: false,
    carveFinish: false,
    carveFinishMM: DEFAULT_CARVE_FINISH_MM,
    // Deliberately not carried over from the saved defaults — see PocketForm.
    startFrom: { mode: 'auto' } as StartFrom,
  }
}

// Peck plunges straight down the axis, so any tool that can plunge is fair game — a drill
// bit above all. Helical bores the hole with the SIDE of the tool while it ramps, which
// is an end mill's job: a drill bit has no side edge (the form already refused to
// generate one), and a V-bit or ball nose would cut a cone or a rounded bottom rather
// than a straight-walled hole.
export const HELICAL_TOOL_TYPES: readonly ToolType[] = ['endmill']

export function drillFormDefaults(defaultTool: Tool | undefined, thicknessMM: number) {
  return {
    toolId: defaultTool?.id ?? '',
    drillMode: 'peck' as 'peck' | 'helical',
    startFrom: { mode: 'auto' as const } as StartFrom,
    // Default to the full stock thickness; the tool's max Z is only a warning.
    depthMM: thicknessMM > 0 ? thicknessMM : (defaultTool?.maxDepthMM ?? 10),
    depthPercent: undefined as number | undefined,
    stepDownMM: seedStepDownMM(defaultTool),
    stepDownManual: false,
  }
}

/**
 * One path's holes as a drill batch item, read the way `mode` reads them — one op per
 * path. The holes ride as FIELDS, not settings: editing a batch rewrites its depth and
 * tool, but every op keeps the holes it was built from.
 */
export function drillPathItem(path: ImportedPath, holes: CircleInfo[], tool: Tool, mode: 'peck' | 'helical'): BatchItem {
  return mode === 'helical' ? {
    key: path.id,
    name: `Helical Drill: ${path.name} (${tool.name})${holes.length > 1 ? ` ×${holes.length}` : ''}`,
    fields: {
      drillMode: 'helical', points: [], pathId: path.id, helicalHoles: holes,
      helicalCenterX: holes[0].cx, helicalCenterY: holes[0].cy,
      helicalRadius: Math.max(0, holes[0].radiusMM - tool.diameterMM / 2),
    },
  } : {
    key: path.id,
    name: `Peck Drill: ${path.name} (${tool.name}) ×${holes.length}`,
    fields: { drillMode: 'peck', points: holes.map((h) => ({ x: h.cx, y: h.cy })), pathId: path.id },
  }
}

// Trochoidal cuts the whole width with the side of the tool — a drill can't, and a
// V-bit's width changes with depth, so the trochoid radius wouldn't mean anything.
export const TROCHOIDAL_TOOL_TYPES: readonly ToolType[] = ['endmill', 'bullnose', 'ballnose']

export function trochoidalFormDefaults(defaultTool: Tool | undefined, thicknessMM: number) {
  return {
    toolId: defaultTool?.id ?? '',
    side: 'outside' as CutSide,
    // Default to the full stock thickness; the tool's max Z is only a warning.
    depthMM: thicknessMM > 0 ? thicknessMM : (defaultTool?.maxDepthMM ?? 10),
    depthPercent: undefined as number | undefined,
    stepDownMM: seedStepDownMM(defaultTool),
    stepDownManual: false,
    direction: 'climb' as CuttingDirection,
    trochStepMM: (defaultTool?.diameterMM ?? 6) * 0.15,
    trochRadiusMM: (defaultTool?.diameterMM ?? 6) * 0.5,
    finishingPass: true,
    rampIn: true,
  }
}

/** The loop sizes a trochoidal re-seeds when its tool changes — both scale with the cutter. */
export function trochoidalToolSeeds(tool: Tool) {
  return {
    trochStepMM: parseFloat((tool.diameterMM * 0.15).toFixed(3)),
    trochRadiusMM: parseFloat((tool.diameterMM * 0.5).toFixed(3)),
  }
}

// Fluting cuts ON the line, so the groove's section is the tool's own: a V-bit or taper
// leaves a V, a ball nose a round-bottomed flute. A flat end mill would leave a square
// step wherever the depth changes, so it is not offered.
export const FLUTING_TOOL_TYPES: readonly ToolType[] = ['vbit', 'taper', 'ballnose']

/** A new flute: full depth through the middle, tapering out to nothing at both ends. */
export const DEFAULT_FLUTE_PROFILE: FluteBreakpoint[] = [
  { t: 0, depth: 0 }, { t: 0.2, depth: 1 }, { t: 0.8, depth: 1 }, { t: 1, depth: 0 },
]

/** A stored or saved profile, or the default one when it is not a usable list of breakpoints. */
export function flutingProfileOf(v: unknown): FluteBreakpoint[] {
  const ok = Array.isArray(v) && v.length >= 2 &&
    v.every((p) => p && typeof p === 'object' && Number.isFinite(p.t) && Number.isFinite(p.depth))
  return ok ? (v as FluteBreakpoint[]).map((p) => ({ t: p.t, depth: p.depth })) : DEFAULT_FLUTE_PROFILE
}

export function flutingFormDefaults(defaultTool: Tool | undefined) {
  return {
    toolId: defaultTool?.id ?? '',
    // A flute is a decorative groove, not a cut through: a few mm, capped by the bit.
    depthMM: Math.min(3, defaultTool?.maxDepthMM ?? 3),
    depthPercent: undefined as number | undefined,
    stepDownMM: seedStepDownMM(defaultTool),
    stepDownManual: false,
    profile: DEFAULT_FLUTE_PROFILE,
    smooth: true,
    reverse: false,
    startFrom: { mode: 'auto' } as StartFrom,
  }
}

// Surfacing has to leave a flat face across the whole slab, so it's end mills only:
// a ball nose leaves scallops between passes and a V-bit leaves ridges.
export const SURFACE_TOOL_TYPES: readonly ToolType[] = ['endmill']

export function surfaceFormDefaults(defaultTool: Tool | undefined) {
  return {
    toolId: defaultTool?.id ?? '',
    depthMM: seedStepDownMM(defaultTool),
    depthPercent: undefined as number | undefined,
    stepDownMM: seedStepDownMM(defaultTool),
    stepDownManual: false,
    stepoverPercent: 40,
    passAngleDeg: 0,
    direction: 'mixed' as PassDirection,
    boundary: 'stock' as 'stock' | 'path',
    boundaryPathId: '',
  }
}

/** What a Surface covers, as its operation holds it: nothing at all for the whole stock, as one
 *  saved before there was a choice. Its name says which shape it is held to. */
export function surfaceBoundaryFields(shape: ImportedPath | undefined, tool: Tool) {
  return {
    name: shape ? `Surface: ${shape.name} (${tool.name})` : `Surface (${tool.name})`,
    settings: { boundary: shape ? 'path' as const : undefined, boundaryPathId: shape?.id },
  }
}

// ─── Photo V-Carve ───────────────────────────────────────────────────────────────

// V-bits only — the groove width the line spacing is derived from is 2·d·tan(θ/2), which
// exists only for a cone. See VCarveForm on the dropped fall-back to every tool.
export const PHOTO_VCARVE_TOOL_TYPES: readonly ToolType[] = ['vbit']

export function photoVcarveFormDefaults(defaultTool: Tool | undefined, firstImageId: string) {
  return {
    toolId: defaultTool?.id ?? '',
    pathId: firstImageId,
    passAngleDeg: 0,
    // White cuts nothing, black cuts 0.6 mm. Shallow on purpose: the depth sets the line
    // spacing, so this is the resolution control — 0.6 mm on a 60° bit gives 0.69 mm lines.
    minDepthMM: 0,
    maxDepthMM: 0.6,
    // Deliberately not carried over from the saved defaults — see PocketForm.
    startFrom: { mode: 'auto' } as StartFrom,
  }
}

// Raster lines are undirected — 200° and 20° lay down the same lines — so every angle has an
// equivalent in [0, 180), which is the range the slider offers.
export function norm180(deg: number) {
  const d = ((deg % 180) + 180) % 180
  return Math.round(d / 5) * 5 % 180
}

// ─── 3D Profile ──────────────────────────────────────────────────────────────────

// The end mill last, so a new 3D Profile still picks a ball nose first when there is one.
export const PROFILE3D_FINISH_TOOL_TYPES: readonly ToolType[] = ['ballnose', 'bullnose', 'taper', 'endmill']
export const PROFILE3D_ROUGH_TOOL_TYPES: readonly ToolType[] = ['ballnose', 'bullnose', 'endmill']

export interface Profile3dSettings {
  toolId: string
  stepoverPercent: number
  finishStrategy: 'raster' | 'waterline'
  boundary: 'model' | 'outline' | 'outlineInside' | 'stock' | 'path'
  boundaryPathId: string
  modelTopMM: number
  rasterAngleDeg: number
  maxDepthMM: number
  /** The depth as a % of the stock (BaseOperation.depthPercent); `maxDepthMM` follows it. */
  depthPercent?: number
  pathId: string
  reliefDepthMM: number         // depth map only
  invertDepth: boolean          // depth map only: dark is high
  roughingToolId: string        // '' = no roughing pass
  roughingStepoverPercent: number
  roughingStepDownMM: number
  /** The roughing step-down was typed over the auto one (BaseOperation.stepDownManual — the
   *  roughing pass is this operation's only step-down). */
  stepDownManual: boolean
  roughingStockAllowanceMM: number
  roughingRasterAngleDeg: number | ''  // '' = auto (finishing angle + 90)
  finishDirection: PassDirection
  roughingDirection: PassDirection
  /** 0 = off: only ground at the stock top is skipped. */
  skipFlatTolMM: number
  /** The finish (carving) ramps in; `roughingRampIn` the roughing. */
  rampIn: boolean
  roughingRampIn: boolean
}

/** What "Skip finished top" turns on at: a mesh's flat face is often a few hundredths of a
 *  millimetre off true, which this covers without leaving anything a finish would show. */
export const DEFAULT_SKIP_FLAT_TOL_MM = 0.05

export function profile3dFormDefaults(defaultTool: Tool | undefined, thicknessMM: number, firstModelId: string) {
  return {
    toolId: defaultTool?.id ?? '',
    stepoverPercent: 20,
    finishStrategy: 'raster' as 'raster' | 'waterline',
    boundary: 'model' as 'model' | 'outline' | 'outlineInside' | 'stock' | 'path',
    boundaryPathId: '',
    modelTopMM: 0,
    rasterAngleDeg: 0,
    // Default to the full stock thickness; the tool's max Z is only a warning.
    maxDepthMM: thicknessMM > 0 ? thicknessMM : (defaultTool?.maxDepthMM ?? 10),
    depthPercent: undefined as number | undefined,
    pathId: firstModelId,
    reliefDepthMM: DEFAULT_RELIEF_MM,
    invertDepth: false,
    roughingToolId: '',
    roughingStepoverPercent: 60,
    roughingStepDownMM: 2,
    stepDownManual: false,
    roughingStockAllowanceMM: 0.3,
    roughingRasterAngleDeg: '' as number | '',
    finishDirection: 'mixed' as PassDirection,
    roughingDirection: 'mixed' as PassDirection,
    skipFlatTolMM: 0,
    rampIn: true,
    roughingRampIn: true,
  }
}

/**
 * An existing 3D Profile read back as settings — what its form reopens on, and what an edit
 * starts from. A field the op does not carry (roughing on one made without it) takes the
 * form's fallback: a blank roughing stepover would mean no roughing pass at all.
 */
export function profile3dSettingsOf(op: Profile3dOperation): Profile3dSettings {
  return {
    toolId: op.toolId,
    stepoverPercent: op.stepoverPercent,
    finishStrategy: op.finishStrategy === 'raster' || !op.finishStrategy ? 'raster' : 'waterline',
    boundary: op.boundary ?? 'model',
    boundaryPathId: op.boundaryPathId ?? '',
    modelTopMM: op.modelTopMM ?? 0,
    rasterAngleDeg: op.rasterAngleDeg,
    maxDepthMM: op.maxDepthMM,
    depthPercent: op.depthPercent,
    pathId: op.pathId,
    reliefDepthMM: op.reliefDepthMM ?? DEFAULT_RELIEF_MM,
    invertDepth: !!op.invertDepth,
    roughingToolId: op.roughingToolId ?? '',
    roughingStepoverPercent: op.roughingStepoverPercent ?? 60,
    roughingStepDownMM: op.roughingStepDownMM ?? 2,
    stepDownManual: op.stepDownManual ?? false,
    roughingStockAllowanceMM: op.roughingStockAllowanceMM ?? 0.3,
    roughingRasterAngleDeg: op.roughingRasterAngleDeg ?? '',
    finishDirection: op.finishDirection ?? 'mixed',
    roughingDirection: op.roughingDirection ?? 'mixed',
    skipFlatTolMM: op.skipFlatTolMM ?? 0,
    // An op saved before the option plunged, and reopens saying so.
    rampIn: op.rampIn ?? false,
    // One box set both passes before each tool had its own.
    roughingRampIn: op.roughingRampIn ?? op.rampIn ?? false,
  }
}

/**
 * The operation a 3D Profile's settings make, for the model `path`. Written the same way
 * whether it is new or edited: an unused roughing or boundary field is cleared, not left
 * behind from an earlier setting. A depth map is always rastered.
 */
export function profile3dOpFields(form: Profile3dSettings, path: ImportedPath, finish: Tool, roughing: Tool | undefined) {
  const isDepthMap = !!path.imageSrc
  const hasRoughing = !!form.roughingToolId
  return {
    name: hasRoughing
      ? `3D Profile: ${path.name} (rough: ${roughing?.name ?? ''} / finish: ${finish.name})`
      : `3D Profile: ${path.name} (${finish.name})`,
    toolId: form.toolId,
    pathId: path.id,
    reliefDepthMM: isDepthMap ? form.reliefDepthMM : undefined,
    invertDepth: isDepthMap && form.invertDepth ? true : undefined,
    stepoverPercent: form.stepoverPercent,
    finishStrategy: isDepthMap ? 'raster' as const : form.finishStrategy,
    boundary: form.boundary,
    boundaryPathId: form.boundary === 'path' ? form.boundaryPathId : undefined,
    modelTopMM: form.modelTopMM > 0 ? form.modelTopMM : undefined,
    rasterAngleDeg: form.rasterAngleDeg,
    maxDepthMM: form.maxDepthMM,
    depthPercent: form.depthPercent,
    roughingToolId: hasRoughing ? form.roughingToolId : undefined,
    roughingStepoverPercent: hasRoughing ? form.roughingStepoverPercent : undefined,
    roughingStepDownMM: hasRoughing ? form.roughingStepDownMM : undefined,
    stepDownManual: hasRoughing && form.stepDownManual ? true : undefined,
    roughingStockAllowanceMM: hasRoughing ? form.roughingStockAllowanceMM : undefined,
    roughingRasterAngleDeg: hasRoughing && form.roughingRasterAngleDeg !== '' ? form.roughingRasterAngleDeg : undefined,
    // Written as it is, mixed included. An op saved before the setting has none, which
    // reads as mixed everywhere (here and in the generator).
    finishDirection: form.finishDirection,
    roughingDirection: hasRoughing ? form.roughingDirection : undefined,
    skipFlatTolMM: form.skipFlatTolMM > 0 ? form.skipFlatTolMM : undefined,
    rampIn: form.rampIn,
    roughingRampIn: hasRoughing ? form.roughingRampIn : undefined,
  } satisfies Partial<Profile3dOperation>
}

// ─── Rotary Carve ────────────────────────────────────────────────────────────────

export interface Rotary3dSettings {
  toolId: string
  direction: 'around' | 'along'
  finishDirection: CuttingDirection
  roughingDirection: CuttingDirection
  stepoverPercent: number
  stemMM: number
  roughingToolId: string        // '' = finish only
  roughingStepoverPercent: number
  roughingStepDownMM: number
  stepDownManual: boolean       // the roughing's, its only one
  roughingStockAllowanceMM: number
}

export function rotary3dFormDefaults(finish: Tool | undefined, rough: Tool | undefined): Rotary3dSettings {
  return {
    toolId: finish?.id ?? '', direction: 'around', finishDirection: 'conventional', roughingDirection: 'conventional', stepoverPercent: finish?.type === 'taper' ? 30 : 12, stemMM: 8,
    roughingToolId: rough?.id ?? '', roughingStepoverPercent: 40, roughingStepDownMM: seedStepDownMM(rough), stepDownManual: false,
    roughingStockAllowanceMM: 0.4,
  }
}

export const rotary3dSettingsOf = (op: Rotary3dOperation): Rotary3dSettings => ({
  toolId: op.toolId, direction: op.direction, finishDirection: op.finishDirection ?? 'conventional', roughingDirection: op.roughingDirection ?? 'conventional',
  stepoverPercent: op.stepoverPercent, stemMM: op.stemMM,
  roughingToolId: op.roughingToolId ?? '', roughingStepoverPercent: op.roughingStepoverPercent ?? 40,
  roughingStepDownMM: op.roughingStepDownMM ?? 2, stepDownManual: op.stepDownManual ?? false,
  roughingStockAllowanceMM: op.roughingStockAllowanceMM ?? 0.4,
})

/** What the form writes to its operation. `models` are every piece on the bar. */
export function rotary3dOpFields(form: Rotary3dSettings, models: ImportedPath[], finish: Tool, roughing: Tool | undefined) {
  const what = models.length === 1 ? models[0].name : `${models.length} pieces`
  return {
    name: `Rotary Carve: ${what} (${roughing ? `rough: ${roughing.name} / finish: ` : ''}${finish.name})`,
    toolId: form.toolId, pathId: models[0].id, pathIds: models.length > 1 ? models.slice(1).map((m) => m.id) : undefined,
    // Conventional is left unsaid, as it is in a carve from before there was a choice.
    direction: form.direction, finishDirection: form.finishDirection === 'climb' ? 'climb' : undefined,
    roughingDirection: roughing && form.roughingDirection === 'climb' ? 'climb' : undefined,
    stepoverPercent: form.stepoverPercent, stemMM: form.stemMM,
    roughingToolId: roughing?.id,
    roughingStepoverPercent: roughing ? form.roughingStepoverPercent : undefined,
    roughingStepDownMM: roughing ? form.roughingStepDownMM : undefined,
    stepDownManual: roughing && form.stepDownManual ? true : undefined,
    roughingStockAllowanceMM: roughing ? form.roughingStockAllowanceMM : undefined,
  } satisfies Partial<Rotary3dOperation>
}

// ─── Inlay ───────────────────────────────────────────────────────────────────────

// An inlay only fits if both halves are cut with a known wall and a flat floor, so both
// lists are strict — no fallback to the whole library when one comes up empty. Roughing
// clears the socket / frees the plug: end mills only, since a ball nose leaves a
// scalloped floor for the plug to bottom on and a drill can't clear at all. The finish
// tool cuts the WALL, and there are exactly two wall shapes the fit maths knows: sloped
// (V-bit) and flat (end mill).
export function inlayTools(tools: Tool[]) {
  return {
    vbits: tools.filter((t) => isVCutter(t)),
    endmills: toolsOfType(tools, ['endmill']),
    finishers: toolsOfType(tools, ['endmill', 'vbit', 'taper']),
  }
}

export function inlayFormDefaults(defaultVbit: Tool | undefined, defaultEndmill: Tool | undefined) {
  return {
    vbitToolId: defaultVbit?.id ?? '',
    pocketToolId: defaultEndmill?.id ?? '',
    pocketDepthMM: 5,
    stepDownMM: seedStepDownMM(defaultEndmill),
    stepDownManual: false,
    stepoverPercent: 40,
    glueLineMM: 0.2,
    clearanceMM: 0.1,
    vFloorStepMM: DEFAULT_V_FLOOR_STEP_MM,
    // The female's socket floor: the quicker of raster and contour, per boundary.
    floorStrategy: 'auto' as FloorStrategy,
    role: 'female' as const,
    rampIn: true,
    mirrorX: false,
    // A grouping choice, never a stored op field — inverting just reads the same selection
    // into a different set of boundaries, so the ops that come out are ordinary ones.
    // Deliberately not restored from saved defaults: which half of a nested selection is
    // the part is a property of THAT selection, not a preference.
    invert: false,
    cutout: true,
  }
}
