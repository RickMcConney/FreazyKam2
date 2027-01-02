// THE TOOLPATH REGISTRY: one entry per toolpath type, saying everything a caller outside
// the form needs to make one — its settings (with what each must be and what it means),
// which tools it may use, and how a set of paths becomes its operations. The MCP bridge
// builds its toolpath tools FROM this (src/mcp/tools.ts, src/mcp/commands.ts), so a type
// added here reaches Claude with no change there, and a setting added to an entry is
// validated, documented and accepted everywhere at once.
//
// What an entry plans is what its form's Generate would make: the form's own new-op
// defaults with the user's saved form settings over them (opDefaults.ts, shared with the
// forms), the same path filtering, the same batch items. The forms still own their EDIT
// flow — selection revision, the session that remembers what a Generate made — which is
// about a person clicking, not about what an operation is.

import type { ReliefSetting } from '../cam/cornerRelief'
import type { Tool, CuttingDirection, OpenDirection, PassDirection } from '../store/toolStore'
import type { CutSide, AddPayload, AnyOperation } from '../store/toolpathStore'
import type { ImportedPath } from '../importers/svgImporter'
import type { PocketStrategy } from '../cam/pocket'
import { currentPocketStrategy } from '../cam/pocket/strategyIds'
import { listFlatFloorOps, type StartFrom } from '../cam/startHeight'
import { seedStepDownMM, type FeedOverride } from '../cam/feeds'
import { depthFromPercent } from '../cam/stockDepth'
import { mergeWithDefaults } from '../store/formDefaultsStore'
import { includedAngleDeg } from '../cam/geom'
import { extractCircles } from '../canvas/selectionUtils'
import { runBatchGenerate, type BatchItem } from './batchGenerate'
import { clearingFirst } from './operationsOrder'
import type { PathGroup } from './reviseBatch'
import {
  pocketFormOf, pocketItems, pocketOpFields, vcarveFormOf, vcarveItems, vcarveOpFields, NO_SECOND_TOOL, SAME_TOOL,
  type PocketFormState, type VCarveFormState,
} from './twoToolOps'
import { groupPathsByContainment, isOpenPath, skipOpenPaths } from './containment'
import { outermostPaths } from './selectionKinds'
import {
  toolsOfType, pickToolId, profileFormDefaults, pocketFormDefaults, vcarveFormDefaults, drillFormDefaults, drillPathItem,
  trochoidalFormDefaults, trochoidalToolSeeds, surfaceFormDefaults, surfaceBoundaryFields, flutingFormDefaults, flutingProfileOf, FLUTING_TOOL_TYPES,
  photoVcarveFormDefaults, norm180, profile3dFormDefaults, profile3dOpFields, profile3dSettingsOf, inlayTools, inlayFormDefaults,
  PROFILE_TOOL_TYPES, POCKET_TOOL_TYPES, VCARVE_TOOL_TYPES, HELICAL_TOOL_TYPES, TROCHOIDAL_TOOL_TYPES, SURFACE_TOOL_TYPES,
  PHOTO_VCARVE_TOOL_TYPES, PROFILE3D_FINISH_TOOL_TYPES, PROFILE3D_ROUGH_TOOL_TYPES, type Profile3dSettings,
  PROFILE_KEY, savedProfileFor, newOpForm, FLOOR_STRATEGIES,
} from './opDefaults'
import {
  useToolpathStore, batchOf, clearsWithVbit, formOpOf, isSecondHalf, pocketPartner, vcarvePartner, INLAY_NO_FINISH,
  type InlayOperation, type PocketOperation, type Profile3dOperation, type SurfaceOperation, type VCarveOperation,
} from '../store/toolpathStore'
import { usePathsStore } from '../store/pathsStore'
import { useToolStore } from '../store/toolStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { runInlayGenerate, inlayEditGroup, type InlaySettings } from '../tools/inlayRun'

export interface SettingSpec {
  type: 'number' | 'boolean' | 'string'
  enum?: readonly string[]
  description: string
  /** The value must be greater than this. */
  exclusiveMinimum?: number
  minimum?: number
  maximum?: number
  /** The value must be a whole multiple of this. */
  multipleOf?: number
  /** Set only when the toolpath is made; the reason is what an update is told. */
  createOnly?: string
  /** Means something only with this — "a roughing tool", "a depth-map picture". Documented,
   *  and accepted (ignored) without it, as the form keeps a hidden field's value. */
  onlyWith?: string
  /** A tool id other than the main `toolId`: the tools it may name, given the settings so far. */
  toolsFor?: (tools: Tool[], s: Record<string, unknown>) => Tool[]
}

/** What one Generate will make. */
export interface ToolpathPlan {
  /** Written to every operation of the batch. */
  settings: Record<string, unknown>
  /** The same as the caller names them, where the operations hold them differently (a second tool's, one
   *  level down). Left out: `settings` is already that. */
  shown?: Record<string, unknown>
  /** One per operation, in cut order. */
  items: BatchItem[]
  tool: Tool
  /** What the form's rules left out, and why — said back so the caller is not surprised. */
  skipped: string[]
}

/** Where a plan reads the user's library, stock and saved form settings from. */
export interface PlanContext {
  tools: Tool[]
  thicknessMM: number
  /** The form's saved defaults (`formDefaultsStore.load`). */
  saved: (formKey: string) => Record<string, unknown> | null
  /** Every path in the document — for settings that name one (a 3D Profile's boundary). */
  allPaths?: ImportedPath[]
}

/** What a type with its own Generate made. */
export interface CreateResult {
  created: string[]
  failed: { toolpath: string; error: string }[]
  skipped: string[]
}

export interface ToolpathKind {
  type: AddPayload['type']
  /** One line: what this toolpath does. */
  summary: string
  /** What `pathIds` means for this type. */
  paths: string
  settings: Record<string, SettingSpec>
  /** Takes bare `points` (mm) as well as paths. */
  points?: string
  /** Takes no paths at all — it works on the whole stock. */
  noPaths?: boolean
  /** The tools this type may cut with, given the settings so far. */
  allowedTools: (tools: Tool[], s: Record<string, unknown>) => Tool[]
  plan: (paths: ImportedPath[], s: Record<string, unknown>, ctx: PlanContext, points: { x: number; y: number }[]) => ToolpathPlan
  /** Fields an existing operation re-seeds from a new tool (beyond the step-down every type
   *  reseeds) — unless the same call sets them. */
  followTool?: (tool: Tool) => Record<string, unknown>
  /** What THIS operation of the batch takes from `patch`, for a type whose operations are not all alike:
   *  a two-tool cut's halves. Left out: every one takes it as it is. */
  patchFor?: (op: AnyOperation, patch: Record<string, unknown>, tools: Tool[]) => Record<string, unknown>
  /** A type whose operations are not one batch item per path (an inlay's linked pairs and
   *  cut-outs) makes them itself, the way its form does. Plain types leave this out and are
   *  made by runBatchGenerate from `plan`. */
  create?: (paths: ImportedPath[], s: Record<string, unknown>, ctx: PlanContext) => Promise<CreateResult>
  /** Likewise for changing an existing operation's settings; resolves once regenerated. False: these
   *  settings are an ordinary write after all. */
  update?: (op: AnyOperation, s: Record<string, unknown>, ctx: PlanContext) => Promise<void | false>
}

// ─── Shared setting specs ──────────────────────────────────────────────────────

const TOOL_ID: SettingSpec = { type: 'string', description: 'Tool library id (see list_tools / toolpath_defaults)' }
const DEPTH: SettingSpec = { type: 'number', exclusiveMinimum: 0, description: 'Total depth of cut, mm below where the cut starts' }
const DEPTH_PERCENT: SettingSpec = { type: 'number', exclusiveMinimum: 0, maximum: 200, description: 'The depth as a percentage of the stock left under where the cut starts (the whole thickness, unless it starts on an earlier pocket\'s floor), instead of in mm: it follows when the thickness is changed. 100 = just through' }
const STEP_DOWN: SettingSpec = { type: 'number', exclusiveMinimum: 0, description: 'Depth per pass, mm. Left out: seeded from the tool, as the form does' }
const DIRECTION: SettingSpec = { type: 'string', enum: ['climb', 'conventional'], description: 'Cutting direction' }
const RAMP_IN: SettingSpec = { type: 'boolean', description: 'Ramp into each pass instead of plunging' }
const ALLOWANCE: SettingSpec = { type: 'number', description: 'Stock left on the wall, mm; negative cuts past the line' }

/** The tool asked for, or the form's default, among those this type allows. */
export function chooseTool(kind: ToolpathKind, tools: Tool[], s: Record<string, unknown>, fallbackId: string): Tool {
  const allowed = kind.allowedTools(tools, s)
  const what = kind.type === 'drill' && s.drillMode === 'helical' ? 'helical drill' : kind.type
  if (allowed.length === 0) throw new Error(`The tool library has no tool a ${what} can cut with.`)
  const id = typeof s.toolId === 'string' ? s.toolId : pickToolId(fallbackId, allowed)
  const tool = allowed.find((t) => t.id === id)
  if (!tool) throw new Error(`A ${what} cannot use tool "${id}". It can use: ${allowed.map((t) => `${t.id} (${t.name})`).join(', ')}.`)
  return tool
}

/** A changed tool reseeds the step-down unless one was given — as the form's tool picker does. */
const stepDownFor = (s: Record<string, unknown>, tool: Tool, baseToolId: string, base: number) =>
  (s.stepDownMM as number | undefined) ?? (s.toolId !== undefined || tool.id !== baseToolId ? seedStepDownMM(tool) : base)

/** The depth asked for — in mm, or as a percentage of the stock — or the form's saved one, a
 *  percentage worked out on THIS stock. */
function depthOf(key: 'depthMM' | 'maxDepthMM', s: Record<string, unknown>, base: Record<string, unknown>, thicknessMM: number) {
  const percent = (s.depthPercent ?? (s[key] === undefined ? base.depthPercent : undefined)) as number | undefined
  const mm = percent !== undefined && thicknessMM > 0 ? depthFromPercent(percent, thicknessMM) : (s[key] ?? base[key]) as number
  return { [key]: mm, depthPercent: percent }
}

const START: Record<string, SettingSpec> = {
  startFrom: { type: 'string', description: 'Where the cut starts: "auto" (the floor earlier toolpaths left under all of it, else the stock top; the default), "stock" (the stock top), or the id of an earlier toolpath, to start on its floor' },
  startDepthMM: { type: 'number', minimum: 0, description: 'Start this far below the stock top instead, mm. Nothing checks it: over uncut stock the first pass cuts full depth' },
}

/** The start asked for, if any. `beforeId`: the first operation it is for, which can only stand on the
 *  floor of one cut before it. Refused by name otherwise: generation would quietly use the stock top. */
export function startAsked(s: Record<string, unknown>, beforeId?: string): StartFrom | undefined {
  if (s.startDepthMM !== undefined) return { mode: 'manual', zMM: 0 - (s.startDepthMM as number) }
  const from = s.startFrom
  if (from === undefined) return undefined
  if (from === 'auto' || from === 'stock') return { mode: from }
  const { widthMM, heightMM } = useWorkpieceStore.getState()
  const floors = listFlatFloorOps(useToolpathStore.getState().operations, usePathsStore.getState().paths, { widthMM, heightMM }, useToolStore.getState().tools, beforeId)
  if (!floors.some((f) => f.opId === from)) {
    throw new Error(`"startFrom" must be "auto", "stock" or an earlier toolpath that leaves a flat floor (got "${from}"). There ${floors.length ? `are: ${floors.map((f) => `${f.opId} (${f.name})`).join(', ')}` : 'is none'}.`)
  }
  return { mode: 'op', opId: from as string }
}
const startOf = (s: Record<string, unknown>): StartFrom => startAsked(s) ?? { mode: 'auto' }

/** The second tool asked for, or the form's: an id among `allowed`, "none", or "self", the main one again. */
function secondToolId(key: string, s: Record<string, unknown>, base: string, main: Tool, allowed: Tool[]): string {
  const asked = s[key]
  if (asked === undefined) return base === SAME_TOOL || allowed.some((t) => t.id === base) ? base : NO_SECOND_TOOL
  if (asked === 'none') return NO_SECOND_TOOL
  if (asked === SAME_TOOL || asked === main.id) return SAME_TOOL
  if (!allowed.some((t) => t.id === asked)) throw new Error(`"${key}" cannot be "${asked}". It can be "none", "self", or: ${allowed.map((t) => `${t.id} (${t.name})`).join(', ')}.`)
  return asked as string
}

/** `patch` split into the settings among `keys` and the rest. */
function splitKeys(patch: Record<string, unknown>, keys: readonly string[]) {
  const mine: Record<string, unknown> = {}, rest: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(patch)) (keys.includes(k) ? mine : rest)[k] = v
  return { mine, rest }
}

/** A generation that failed, said on its operation, as a form's own banner does: only one marked so is
 *  taken away again (discardFailedOps). */
export const markFailed = (opId: string, err: unknown) => useToolpathStore.getState().setError(opId, err instanceof Error ? err.message : String(err))

/**
 * A two-tool operation whose second tool is put in, taken out or changed: its halves come or go, which is
 * the form's own Regenerate over the batch, with every clearing half put ahead of the finishing ones after.
 */
async function restage<O extends PocketOperation | VCarveOperation>(
  main: O, ctx: PlanContext, partnerOf: (op: O, ops: AnyOperation[]) => O | undefined,
  make: (groups: (PathGroup & { op: O })[], partner: (op: O | undefined) => O | undefined) => { settings: Record<string, unknown>; items: BatchItem[]; two: boolean },
) {
  const store = useToolpathStore.getState
  const paths = ctx.allPaths ?? []
  const groups = (batchOf(main, store().operations) as O[]).filter((o) => !isSecondHalf(o)).flatMap((op) => {
    const boundary = paths.find((p) => p.id === op.pathId)
    return boundary ? [{ op, boundary, islands: paths.filter((p) => op.islandIds.includes(p.id)) }] : []
  })
  if (groups.length === 0) throw new Error('The paths this toolpath cuts no longer exist.')
  const partner = (op: O | undefined) => op && partnerOf(op, store().operations)
  const { settings, items, two } = make(groups, partner)
  await runBatchGenerate({
    type: main.type, settings, items, editOp: main,
    session: { liveOpId: () => undefined, remember: () => {}, forget: () => {} },
    dropIds: two ? [] : groups.flatMap((g) => partner(g.op)?.id ?? []),
    onError: markFailed,
  })
  if (!two) return
  const ordered = clearingFirst(store().operations)
  if (ordered !== store().operations) store().reorderOperations(ordered)
}

// ─── The kinds ───────────────────────────────────────────────────────────────────

/** An operation's corner relief fields. */
const reliefSettings = (choice: ReliefSetting, shortPct: number) => ({ cornerRelief: choice, reliefShortPct: shortPct })

const profile: ToolpathKind = {
  type: 'profile',
  summary: 'Cut along each path: inside it, outside it, or on the line.',
  paths: 'One toolpath per path. An outside profile skips paths lying inside other selected paths (their holes).',
  settings: {
    toolId: TOOL_ID,
    side: { type: 'string', enum: ['inside', 'outside', 'centerline'], description: 'Which side of the line the tool runs on' },
    depthMM: DEPTH,
    depthPercent: DEPTH_PERCENT,
    stepDownMM: STEP_DOWN,
    direction: { ...DIRECTION, description: 'Cutting direction round closed shapes. Open lines have their own: openDirection' },
    openDirection: { type: 'string', enum: ['mixed', 'oneWay'], description: 'Centerline cuts of open lines: mixed = there and back, no lift between depth passes (the default); oneWay = every pass from the start of the line, with a lift and a rapid back' },
    rampIn: RAMP_IN,
    allowanceMM: ALLOWANCE,
    cornerToleranceMM: { type: 'number', minimum: 0, description: 'Round sharp corners of the tool path by at most this, mm; 0 = sharp' },
    finishPassMM: { type: 'number', minimum: 0, description: 'Stock the depth passes leave for one full-depth finishing pass, mm; 0 = no finishing pass' },
    springPass: { type: 'boolean', description: 'With a finishing pass: cut it twice' },
    cornerRelief: { type: 'string', enum: ['none', 'dogbone', 'minimal', 'tbone'], description: 'Inside and outside cuts: a notch at every corner the tool cannot reach, so a square-cornered part fits: dogbone (equal bite into both walls), minimal (stops reliefShortPct short of the corner), tbone (along the longer wall); sized for the tool. Default none' },
    reliefShortPct: { type: 'number', minimum: 1, maximum: 25, description: 'Minimal dogbone: how far short of the corner it stops, % of the tool diameter' },
    ...START,
  },
  allowedTools: (tools) => toolsOfType(tools, PROFILE_TOOL_TYPES),
  plan(paths, s, ctx) {
    // The named side's own saved settings, as the form takes them (opDefaults
    // `savedProfileFor`); a side never generated falls back on the last profile's.
    const saved = savedProfileFor(ctx.saved, s.side as CutSide | undefined) ?? ctx.saved(PROFILE_KEY)
    const base = mergeWithDefaults(saved, profileFormDefaults(this.allowedTools(ctx.tools, s)[0], ctx.thicknessMM), ctx.tools)
    const tool = chooseTool(this, ctx.tools, s, base.toolId)
    const side = (s.side ?? base.side) as CutSide
    const centerline = side === 'centerline'
    const finishPassMM = centerline ? 0 : (s.finishPassMM as number | undefined) ?? (base.finishPass ? base.finishPassMM : 0)
    const skipped: string[] = []
    // The same two filters the form applies — see ProfileForm.
    let use = paths
    if (!centerline) {
      const r = skipOpenPaths(use)
      if (r.skipped) skipped.push(`${r.skipped} open path(s) — an ${side} cut needs a closed shape; use side "centerline" to follow a stroke`)
      use = r.closed
    }
    if (side === 'outside') {
      const r = outermostPaths(use)
      if (r.skipped) skipped.push(`${r.skipped} path(s) inside another selected path — an outside cut goes round the part, not its holes; profile those separately with side "inside"`)
      use = r.outer
    }
    return {
      tool, skipped,
      settings: {
        toolId: tool.id, side, ...depthOf('depthMM', s, base, ctx.thicknessMM),
        stepDownMM: stepDownFor(s, tool, base.toolId, base.stepDownMM), stepDownManual: s.stepDownMM !== undefined,
        direction: (s.direction ?? base.direction) as CuttingDirection, rampIn: s.rampIn ?? base.rampIn,
        openDirection: centerline ? (s.openDirection as OpenDirection | undefined) ?? base.openDirection : undefined,
        allowanceMM: s.allowanceMM ?? base.allowanceMM,
        cornerToleranceMM: centerline ? 0 : (s.cornerToleranceMM as number | undefined) ?? (base.roundCorners ? base.cornerToleranceMM : 0),
        finishPassMM, springPass: finishPassMM > 0 && ((s.springPass ?? base.springPass) as boolean),
        sharedLines: false, bridgeMaxMM: 0, startFrom: startOf(s),
        ...reliefSettings(centerline ? 'none' : (s.cornerRelief as ReliefSetting | undefined) ?? base.cornerRelief, (s.reliefShortPct as number | undefined) ?? base.reliefShortPct),
      },
      items: use.map((p) => ({ key: p.id, name: `Profile: ${p.name} (${tool.name})`, fields: { pathId: p.id } })),
    }
  },
}

const FINISHING = 'finishToolId'
const FINISH_KEYS = ['finishStepDownMM', 'finishStepoverPercent', 'finishFloor', 'finishWalls', 'finishStrategy', 'finishFillDirection', 'wallStockMM', 'floorStockMM', 'springPass'] as const

/** A pocket's fields: what was asked for over `base`, a new form's or an existing pocket's. */
function pocketForm(base: PocketFormState, s: Record<string, unknown>, tool: Tool, ctx: PlanContext, beforeId?: string): { form: PocketFormState; finisher: Tool | undefined } {
  const cutters = toolsOfType(ctx.tools, POCKET_TOOL_TYPES)
  const sameTool = s.toolId === undefined && tool.id === base.toolId
  const finishToolId = secondToolId('finishToolId', s, base.finishToolId, tool, cutters)
  const finisher = finishToolId === SAME_TOOL ? tool : cutters.find((t) => t.id === finishToolId)
  const sameFinisher = finishToolId === base.finishToolId && (sameTool || finishToolId !== SAME_TOOL)
  return {
    finisher,
    form: {
      ...base, ...(s as Partial<PocketFormState>), ...depthOf('depthMM', s, base as unknown as Record<string, unknown>, ctx.thicknessMM) as { depthMM: number; depthPercent?: number },
      toolId: tool.id, strategy: currentPocketStrategy((s.strategy as string | undefined) ?? base.strategy) as PocketStrategy,
      stepDownMM: stepDownFor(s, tool, base.toolId, base.stepDownMM), stepDownManual: s.stepDownMM !== undefined || (sameTool && base.stepDownManual),
      startFrom: startAsked(s, beforeId) ?? base.startFrom,
      finishToolId,
      finishStepDownMM: (s.finishStepDownMM as number | undefined) ?? (sameFinisher ? base.finishStepDownMM : seedStepDownMM(finisher)),
      finishStepDownManual: s.finishStepDownMM !== undefined || (sameFinisher && base.finishStepDownManual),
    },
  }
}

const pocket: ToolpathKind = {
  type: 'pocket',
  summary: 'Clear the area inside each closed path to a depth.',
  paths: 'One toolpath per boundary; selected paths inside a boundary become its islands (left standing).',
  settings: {
    toolId: TOOL_ID,
    strategy: { type: 'string', enum: ['hybrid', 'raster', 'contour', 'morph', 'adaptive'], description: 'Clearing pattern; hybrid is "auto" in the app' },
    depthMM: DEPTH,
    depthPercent: DEPTH_PERCENT,
    stepDownMM: STEP_DOWN,
    stepoverPercent: { type: 'number', exclusiveMinimum: 0, maximum: 100, description: 'Distance between passes, % of the tool diameter' },
    passAngleDeg: { type: 'number', description: 'Raster angle, degrees' },
    autoAngle: { type: 'boolean', description: 'Let hybrid choose the raster angle (overrides passAngleDeg)' },
    direction: { ...DIRECTION, description: 'Cutting direction of the walls and of every ring. The rows of a raster fill have their own: fillDirection' },
    fillDirection: { type: 'string', enum: ['mixed', 'climb', 'conventional'], description: 'Hand of the straight rows of raster, and of hybrid where it rasters. mixed = zigzag, both ways (the default). climb / conventional = every row the same hand, going back over the row just cut to start the next, so a longer run' },
    rampIn: RAMP_IN,
    allowanceMM: ALLOWANCE,
    cornerRelief: { type: 'string', enum: ['none', 'dogbone', 'minimal', 'tbone'], description: 'A notch at every corner the tool cannot reach, so a square-cornered part fits: dogbone (equal bite into both walls), minimal (stops reliefShortPct short of the corner), tbone (along the longer wall); sized for the tool. Default none' },
    reliefShortPct: { type: 'number', minimum: 1, maximum: 25, description: 'Minimal dogbone: how far short of the corner it stops, % of the tool diameter' },
    invert: { type: 'boolean', description: 'Read nested outlines the other way round: boundaries become islands', createOnly: 'it changes which paths are boundaries and which are islands; delete this pocket and create it again instead' },
    ...START,
    finishToolId: { type: 'string', description: 'A second tool that finishes what this one leaves: the corners it cannot reach and one lap of the walls, and the floor with finishFloor. "none", a tool id, or "self" for the same tool again. Each pocket is then two toolpaths, clearing and finishing', toolsFor: (tools) => toolsOfType(tools, POCKET_TOOL_TYPES) },
    finishStepDownMM: { type: 'number', exclusiveMinimum: 0, description: 'Finishing: depth per pass, mm. Left out: seeded from its tool', onlyWith: FINISHING },
    finishStepoverPercent: { type: 'number', exclusiveMinimum: 0, maximum: 100, description: 'Finishing: distance between passes, % of its diameter', onlyWith: FINISHING },
    finishFloor: { type: 'boolean', description: 'Finishing: go over the whole floor too', onlyWith: FINISHING },
    finishWalls: { type: 'boolean', description: 'Finishing: do the walls and corners; false = the floor only', onlyWith: FINISHING },
    finishStrategy: { type: 'string', enum: ['hybrid', 'raster', 'contour', 'morph'], description: 'Finishing: the pattern on the floor', onlyWith: FINISHING },
    finishFillDirection: { type: 'string', enum: ['mixed', 'climb', 'conventional'], description: 'Finishing: hand of the floor\'s straight rows, as fillDirection', onlyWith: FINISHING },
    wallStockMM: { type: 'number', minimum: 0, description: 'What clearing leaves on the walls for the finishing tool, mm', onlyWith: FINISHING },
    floorStockMM: { type: 'number', minimum: 0, description: 'What clearing leaves on the floor for it, mm (with finishFloor)', onlyWith: FINISHING },
    springPass: { type: 'boolean', description: 'Finishing: go round the walls twice', onlyWith: FINISHING },
  },
  allowedTools: (tools) => toolsOfType(tools, POCKET_TOOL_TYPES),
  patchFor(op, patch, tools) {
    if (op.type !== 'pocket') return patch
    const { mine, rest } = splitKeys(patch, FINISH_KEYS)
    const asked = Object.keys(mine)
    if (!op.finishing) {
      if (asked.length) throw new Error(`"${asked[0]}" needs a finishing tool, and this pocket has none: give "finishToolId" too.`)
      return patch
    }
    let finishing = op.finishing
    if (asked.length) {
      const form = { ...pocketFormOf({ ...op, toolId: op.finishing.clearToolId }, tools), ...mine }
      if (mine.finishStepDownMM !== undefined) form.finishStepDownManual = true
      finishing = pocketOpFields(form, { id: op.finishing.toolId }).finishing!
    }
    // The tool is the clearing half's: the finishing half has to know it, not take it.
    const { toolId, ...others } = rest
    if (toolId !== undefined) finishing = { ...finishing, clearToolId: toolId as string }
    return { ...others, ...(toolId !== undefined && !op.finishHalf ? { toolId } : {}), ...(finishing !== op.finishing ? { finishing } : {}) }
  },
  plan(paths, s, ctx) {
    const base = newOpForm(ctx.saved('pocket'), pocketFormDefaults(this.allowedTools(ctx.tools, s)[0], ctx.thicknessMM), ctx.tools)
    const tool = chooseTool(this, ctx.tools, s, base.toolId)
    const { form, finisher } = pocketForm({ ...base, invert: false }, s, tool, ctx)
    const r = skipOpenPaths(paths)
    return {
      tool,
      skipped: r.skipped ? [`${r.skipped} open path(s) — a pocket needs closed shapes`] : [],
      settings: pocketOpFields(form, finisher),
      shown: { ...form, finishToolId: form.finishToolId || 'none' },
      items: pocketItems(groupPathsByContainment(r.closed, { invert: form.invert }), tool, finisher, () => undefined),
    }
  },
  async update(op, s, ctx) {
    if (s.finishToolId === undefined) return false
    const main = formOpOf(op, useToolpathStore.getState().operations) as PocketOperation
    const base = pocketFormOf(main, ctx.tools)
    const tool = chooseTool(this, ctx.tools, s, base.toolId)
    await restage(main, ctx, pocketPartner, (groups, partner) => {
      const { form, finisher } = pocketForm(base, s, tool, ctx, groups[0].op.id)
      return { settings: pocketOpFields(form, finisher), items: pocketItems(groups, tool, finisher, partner), two: !!finisher }
    })
  },
}

const CLEARING = 'clearToolId'
/** The clearing settings, by the form's field each one is. */
const CLEAR_FIELDS = {
  clearStepDownMM: 'stepDownMM', clearStepoverPercent: 'stepoverPercent', clearStrategy: 'floorStrategy', clearRampIn: 'rampIn',
  vFloorClear: 'vFloorClear', vFloorStepMM: 'vFloorStepMM',
} as const
const clearFields = (s: Record<string, unknown>) => Object.fromEntries(
  Object.entries(CLEAR_FIELDS).flatMap(([k, field]) => (s[k] === undefined ? [] : [[field, s[k]]]))) as Partial<VCarveFormState>

/** A V-carve's fields: what was asked for over `base`, a new form's or an existing carve's. */
function vcarveForm(base: VCarveFormState, s: Record<string, unknown>, tool: Tool, ctx: PlanContext, beforeId?: string): { form: VCarveFormState; clearing: Tool | undefined } {
  const endmills = toolsOfType(ctx.tools, ['endmill'])
  const clearToolId = secondToolId('clearToolId', s, base.clearToolId, tool, endmills)
  const clearing = endmills.find((t) => t.id === clearToolId)
  const sameClearing = clearToolId === base.clearToolId
  const sameTool = tool.id === base.toolId
  const step = s.carveStepMM as number | undefined, finish = s.carveFinishMM as number | undefined
  return {
    clearing,
    form: {
      ...base, ...depthOf('maxDepthMM', s, base as unknown as Record<string, unknown>, ctx.thicknessMM) as { maxDepthMM: number; depthPercent?: number },
      toolId: tool.id, clearToolId, startFrom: startAsked(s, beforeId) ?? base.startFrom,
      ...(sameClearing || !clearing ? {} : { stepDownMM: seedStepDownMM(clearing), stepDownManual: false }),
      ...clearFields(s), ...(s.clearStepDownMM === undefined ? {} : { stepDownManual: true }),
      carveSteps: step === undefined ? base.carveSteps : step > 0,
      carveStepMM: step ?? (sameTool ? base.carveStepMM : seedStepDownMM(tool)),
      carveStepManual: step === undefined ? sameTool && base.carveStepManual : step > 0,
      carveFinish: finish === undefined ? base.carveFinish : finish > 0,
      carveFinishMM: finish ?? base.carveFinishMM,
    },
  }
}

const vcarve: ToolpathKind = {
  type: 'vcarve',
  summary: 'Carve inside each closed path with a V-bit or taper, deeper where the shape is wider.',
  paths: 'One toolpath per boundary; selected paths inside a boundary become its islands.',
  settings: {
    toolId: { ...TOOL_ID, description: 'A V-bit or taper; the carve angle is the bit\'s' },
    maxDepthMM: { type: 'number', exclusiveMinimum: 0, description: 'Deepest the carve may go, mm' },
    depthPercent: DEPTH_PERCENT,
    carveStepMM: { type: 'number', minimum: 0, description: 'Depth per pass of the V-bit, mm; 0 = the whole depth in one pass' },
    carveFinishMM: { type: 'number', minimum: 0, description: 'Depth the passes leave for one last full-size pass, mm; 0 = no finishing pass' },
    ...START,
    clearToolId: { type: 'string', description: 'Makes a FLAT bottom at maxDepthMM where the shape is wider than the V-bit reaches: an end mill that clears that floor first (each carve is then two toolpaths, clearing and V-bit), "self" for the V-bit clearing it, or "none"', toolsFor: (tools) => toolsOfType(tools, ['endmill']) },
    clearStepDownMM: { type: 'number', exclusiveMinimum: 0, description: 'Clearing: depth per pass of the end mill, mm. Left out: seeded from it', onlyWith: CLEARING },
    clearStepoverPercent: { type: 'number', exclusiveMinimum: 0, maximum: 100, description: 'Clearing: the end mill\'s stepover, % of its diameter', onlyWith: CLEARING },
    clearStrategy: { type: 'string', enum: FLOOR_STRATEGIES, description: 'Clearing: the end mill\'s pattern; auto = the quicker', onlyWith: CLEARING },
    clearRampIn: { type: 'boolean', description: 'Clearing: the end mill ramps into each pass instead of plunging', onlyWith: CLEARING },
    vFloorClear: { type: 'boolean', description: 'The V-bit clears the floor the end mill cannot reach', onlyWith: CLEARING },
    vFloorStepMM: { type: 'number', exclusiveMinimum: 0, description: 'Spacing of the V-bit\'s passes on the floor, mm', onlyWith: CLEARING },
  },
  allowedTools: (tools) => toolsOfType(tools, VCARVE_TOOL_TYPES),
  // The angle is the bit's, never the op's — see VCarveForm.
  followTool: (tool) => ({ angleDeg: includedAngleDeg(tool) }),
  patchFor(op, patch, tools) {
    if (op.type !== 'vcarve') return patch
    const { mine, rest } = splitKeys(patch, Object.keys(CLEAR_FIELDS))
    const asked = Object.keys(mine)
    if (!op.clearing) {
      if (asked.length) throw new Error(`"${asked[0]}" needs a clearing tool, and this carve has none: give "clearToolId" too.`)
      return patch
    }
    let clearing = op.clearing
    if (asked.length) {
      const main = op.clearPass ? { ...op, clearPass: undefined, toolId: op.clearing.vbitToolId } : op
      const form = { ...vcarveFormOf(main, tools), ...clearFields(mine) }
      clearing = vcarveOpFields(form, undefined, clearsWithVbit(main) ? undefined : { id: op.clearing.toolId }).clearing!
      if (mine.clearStepDownMM !== undefined) rest.stepDownManual = true
    }
    // The tool is the V-BIT. The end mill's half keeps the end mill, both halves name the new bit, and a
    // bit that clears for itself is named as both.
    const { toolId, ...others } = rest
    if (toolId !== undefined) clearing = { ...clearing, vbitToolId: toolId as string, ...(clearsWithVbit(op) ? { toolId: toolId as string } : {}) }
    return { ...others, ...(toolId !== undefined && !op.clearPass ? { toolId } : {}), ...(clearing !== op.clearing ? { clearing } : {}) }
  },
  plan(paths, s, ctx) {
    const base = newOpForm(ctx.saved('vcarve'), vcarveFormDefaults(this.allowedTools(ctx.tools, s)[0], ctx.thicknessMM, toolsOfType(ctx.tools, ['endmill'])[0]), ctx.tools)
    const tool = chooseTool(this, ctx.tools, s, base.toolId)
    const { form, clearing } = vcarveForm(base, s, tool, ctx)
    const r = skipOpenPaths(paths)
    const settings = vcarveOpFields(form, tool, clearing)
    return {
      tool,
      skipped: r.skipped ? [`${r.skipped} open path(s) — a vcarve needs closed shapes`] : [],
      settings,
      shown: {
        ...settings, clearToolId: form.clearToolId || 'none', vFloorClear: form.vFloorClear, vFloorStepMM: form.vFloorStepMM,
        clearStepDownMM: form.stepDownMM, clearStepoverPercent: form.stepoverPercent, clearStrategy: form.floorStrategy, clearRampIn: form.rampIn,
      },
      items: vcarveItems(groupPathsByContainment(r.closed), tool, clearing, () => undefined),
    }
  },
  async update(op, s, ctx) {
    if (s.clearToolId === undefined) return false
    const main = formOpOf(op, useToolpathStore.getState().operations) as VCarveOperation
    const base = vcarveFormOf(main, ctx.tools)
    const tool = chooseTool(this, ctx.tools, s, base.toolId)
    await restage(main, ctx, vcarvePartner, (groups, partner) => {
      // The end mill's half is cut first, where there is one.
      const { form, clearing } = vcarveForm(base, s, tool, ctx, partner(groups[0].op)?.id ?? groups[0].op.id)
      return { settings: vcarveOpFields(form, tool, clearing), items: vcarveItems(groups, tool, clearing, partner), two: !!clearing }
    })
  },
}

const drill: ToolpathKind = {
  type: 'drill',
  summary: 'Drill holes: peck at each circle\'s centre, or bore each circle to size (helical).',
  paths: 'Paths whose circles are the holes — every circle in a path is one hole, one toolpath per path.',
  points: 'Peck only: hole centres in mm, as {x, y}',
  settings: {
    toolId: { ...TOOL_ID, description: 'Peck: any tool that plunges (a drill bit is best). Helical: an end mill' },
    drillMode: { type: 'string', enum: ['peck', 'helical'], description: 'peck = plunge at each centre; helical = spiral down to bore the circle to size', createOnly: 'it changes how every hole is cut; delete this drill toolpath and create it again instead' },
    depthMM: DEPTH,
    depthPercent: DEPTH_PERCENT,
    stepDownMM: STEP_DOWN,
    ...START,
  },
  // A peck drill plunges, so anything goes; a helical bore cuts with the side.
  allowedTools: (tools, s) => s.drillMode === 'helical' ? toolsOfType(tools, HELICAL_TOOL_TYPES) : tools,
  plan(paths, s, ctx, points) {
    const base = mergeWithDefaults(ctx.saved('drill'), drillFormDefaults(ctx.tools[0], ctx.thicknessMM), ctx.tools)
    const drillMode = (s.drillMode ?? base.drillMode) as 'peck' | 'helical'
    const tool = chooseTool(this, ctx.tools, { ...s, drillMode }, base.toolId)
    const skipped: string[] = []
    const items: BatchItem[] = []
    for (const path of paths) {
      // A path is not one hole: one circle per SUBPATH (extractCircles), one op per path.
      const holes = extractCircles(path)
      if (holes.length === 0) { skipped.push(`"${path.name}" has no circles to drill`); continue }
      items.push(drillPathItem(path, holes, tool, drillMode))
    }
    if (points.length > 0) {
      if (drillMode !== 'peck') throw new Error('Points can only be peck drilled; a helical bore needs a circle to know its size.')
      items.push({ key: 'peck', name: `Peck Drill (${tool.name}) ×${points.length}`, fields: { drillMode: 'peck', points } })
    }
    return {
      tool, skipped, items,
      settings: {
        toolId: tool.id, ...depthOf('depthMM', s, base, ctx.thicknessMM), drillMode,
        stepDownMM: stepDownFor(s, tool, base.toolId, base.stepDownMM), stepDownManual: s.stepDownMM !== undefined, startFrom: startOf(s),
      },
    }
  },
}

const trochoidal: ToolpathKind = {
  type: 'trochoidal',
  summary: 'Cut along each path in small overlapping loops, so the tool is never buried in a full-width slot — for slots and hard material.',
  paths: 'One toolpath per path; a centerline cut can follow an open stroke.',
  settings: {
    toolId: TOOL_ID,
    side: { type: 'string', enum: ['inside', 'outside', 'centerline'], description: 'Which side of the line the loops run on; centerline cuts a slot centred on the line' },
    depthMM: DEPTH,
    depthPercent: DEPTH_PERCENT,
    stepDownMM: STEP_DOWN,
    direction: DIRECTION,
    trochStepMM: { type: 'number', exclusiveMinimum: 0, description: 'Advance per loop, mm. Left out: 15% of the tool diameter' },
    trochRadiusMM: { type: 'number', exclusiveMinimum: 0, description: 'Loop amplitude, mm. Left out: half the tool diameter' },
    finishingPass: { type: 'boolean', description: 'Finish the wall with one clean pass after the loops' },
    rampIn: RAMP_IN,
  },
  allowedTools: (tools) => toolsOfType(tools, TROCHOIDAL_TOOL_TYPES),
  // The loops scale with the cutter, so a new tool reseeds them — as the form's tool picker does.
  followTool: (tool) => trochoidalToolSeeds(tool),
  plan(paths, s, ctx) {
    const base = mergeWithDefaults(ctx.saved('trochoidal'), trochoidalFormDefaults(this.allowedTools(ctx.tools, s)[0], ctx.thicknessMM), ctx.tools)
    const tool = chooseTool(this, ctx.tools, s, base.toolId)
    const seeds = s.toolId !== undefined || tool.id !== base.toolId ? trochoidalToolSeeds(tool) : base
    const side = (s.side ?? base.side) as CutSide
    // A sided cut needs a closed shape; a centerline one follows a stroke — see TrochoidalForm.
    const r = side === 'centerline' ? { closed: paths, skipped: 0 } : skipOpenPaths(paths)
    return {
      tool,
      skipped: r.skipped ? [`${r.skipped} open path(s) — an ${side} cut needs a closed shape; use side "centerline" to follow a stroke`] : [],
      settings: {
        toolId: tool.id, side, ...depthOf('depthMM', s, base, ctx.thicknessMM),
        stepDownMM: stepDownFor(s, tool, base.toolId, base.stepDownMM), stepDownManual: s.stepDownMM !== undefined,
        direction: (s.direction ?? base.direction) as CuttingDirection,
        trochStepMM: s.trochStepMM ?? seeds.trochStepMM, trochRadiusMM: s.trochRadiusMM ?? seeds.trochRadiusMM,
        finishingPass: s.finishingPass ?? base.finishingPass, rampIn: s.rampIn ?? base.rampIn,
      },
      items: r.closed.map((p) => ({ key: p.id, name: `Trochoidal: ${p.name} (${tool.name})`, fields: { pathId: p.id } })),
    }
  },
}

const fluting: ToolpathKind = {
  type: 'fluting',
  summary: 'Carve along each path on its centreline with a V-bit or ball nose, the depth following a height profile along the path — a flute that swells from nothing at its ends to full depth.',
  paths: 'One toolpath per path; open strokes are the usual case. The profile runs from each path\'s start to its end.',
  settings: {
    toolId: TOOL_ID,
    depthMM: { ...DEPTH, description: 'The deepest the flute goes, mm below the surface; the profile is fractions of this' },
    depthPercent: DEPTH_PERCENT,
    stepDownMM: STEP_DOWN,
    smooth: { type: 'boolean', description: 'Smooth curve between the profile\'s breakpoints rather than straight lines' },
    reverse: { type: 'boolean', description: 'Run the profile from each path\'s end instead of its start' },
    ...START,
  },
  allowedTools: (tools) => toolsOfType(tools, FLUTING_TOOL_TYPES),
  plan(paths, s, ctx) {
    const base = mergeWithDefaults(ctx.saved('fluting'), flutingFormDefaults(this.allowedTools(ctx.tools, s)[0]), ctx.tools)
    const tool = chooseTool(this, ctx.tools, s, base.toolId)
    return {
      tool, skipped: [],
      settings: {
        toolId: tool.id, ...depthOf('depthMM', s, base, ctx.thicknessMM),
        stepDownMM: stepDownFor(s, tool, base.toolId, base.stepDownMM), stepDownManual: s.stepDownMM !== undefined,
        // The profile is drawn in the form; Claude gets the one the user last drew.
        profile: flutingProfileOf(base.profile), smooth: s.smooth ?? base.smooth, reverse: s.reverse ?? base.reverse, startFrom: startOf(s),
      },
      items: paths.map((p) => ({ key: p.id, name: `Fluting: ${p.name} (${tool.name})`, fields: { pathId: p.id } })),
    }
  },
}

/** The closed path a Surface is asked to stay inside. */
function surfaceShape(id: unknown, paths: ImportedPath[]): ImportedPath {
  const path = paths.find((p) => p.id === id)
  if (!path || path.stlSrc || path.imageSrc || isOpenPath(path)) {
    throw new Error('boundary "path" needs "boundaryPathId": a closed path to surface inside.')
  }
  return path
}

const surface: ToolpathKind = {
  type: 'surface',
  summary: 'Face the top of the stock flat, in parallel passes: all of it, or only inside a closed shape.',
  paths: 'Takes no paths — it covers the whole stock, or the shape named by the boundaryPathId setting.',
  noPaths: true,
  settings: {
    toolId: { ...TOOL_ID, description: 'An end mill (a flat bottom); a surfacing bit is ideal' },
    depthMM: { ...DEPTH, description: 'How much to take off the top, mm' },
    depthPercent: DEPTH_PERCENT,
    stepDownMM: STEP_DOWN,
    stepoverPercent: { type: 'number', exclusiveMinimum: 0, maximum: 100, description: 'Distance between passes, % of the tool diameter' },
    passAngleDeg: { type: 'number', description: 'Direction of the passes, degrees' },
    direction: { type: 'string', enum: ['mixed', 'climb', 'conventional'], description: 'Hand of the passes. mixed = zigzag, both ways, no lift between passes (the default). climb / conventional = every pass the same hand, with a lift and a rapid back to the start of the next pass' },
    boundary: { type: 'string', enum: ['stock', 'path'], description: 'stock = the whole stock (the default); path = only inside boundaryPathId, the cutter staying inside the line, so an inside corner keeps the bit\'s radius' },
    boundaryPathId: { type: 'string', description: 'The closed path to surface inside', onlyWith: 'boundary "path"' },
  },
  allowedTools: (tools) => toolsOfType(tools, SURFACE_TOOL_TYPES),
  plan(_paths, s, ctx) {
    const base = mergeWithDefaults(ctx.saved('surface'), surfaceFormDefaults(this.allowedTools(ctx.tools, s)[0]), ctx.tools)
    const tool = chooseTool(this, ctx.tools, s, base.toolId)
    // Never from the saved settings: a shape is asked for each time, as in the form.
    const shape = s.boundary === 'path' && ctx.allPaths ? surfaceShape(s.boundaryPathId, ctx.allPaths) : undefined
    const held = surfaceBoundaryFields(shape, tool)
    const settings = {
      toolId: tool.id, ...depthOf('depthMM', s, base, ctx.thicknessMM),
      stepDownMM: stepDownFor(s, tool, base.toolId, base.stepDownMM), stepDownManual: s.stepDownMM !== undefined,
      stepoverPercent: s.stepoverPercent ?? base.stepoverPercent, passAngleDeg: s.passAngleDeg ?? base.passAngleDeg,
      direction: (s.direction ?? base.direction) as PassDirection,
      ...held.settings,
    }
    return {
      tool, skipped: [], settings,
      // The operation holds nothing for the whole stock; the caller is told it by name.
      shown: { ...settings, boundary: s.boundary ?? 'stock', boundaryPathId: s.boundaryPathId },
      items: [{ key: 'surface', name: held.name, fields: {} }],
    }
  },
  // Another shape, or back to the whole stock: checked, and named, as a new one is.
  patchFor(op, patch, tools) {
    if (!('boundary' in patch) && !('boundaryPathId' in patch)) return patch
    const now = { ...(op as SurfaceOperation), ...patch } as SurfaceOperation
    const shape = now.boundary === 'path' ? surfaceShape(now.boundaryPathId, usePathsStore.getState().paths) : undefined
    const held = surfaceBoundaryFields(shape, tools.find((t) => t.id === now.toolId)!)
    return { ...patch, ...held.settings, ...(op.nameIsCustom ? {} : { name: held.name }) }
  },
}

const photovcarve: ToolpathKind = {
  type: 'photovcarve',
  summary: 'Carve an imported photo as V-grooves whose depth follows its brightness (dark = deep).',
  paths: 'Imported pictures — one toolpath each.',
  settings: {
    toolId: { ...TOOL_ID, description: 'A V-bit; its angle sets the groove width' },
    passAngleDeg: { type: 'number', minimum: 0, maximum: 175, multipleOf: 5, description: 'Direction of the groove lines, degrees' },
    minDepthMM: { type: 'number', minimum: 0, description: 'Depth for white, mm' },
    maxDepthMM: { type: 'number', exclusiveMinimum: 0, description: 'Depth for black, mm — also sets the line spacing (the deepest groove\'s width), so it is the resolution' },
    ...START,
  },
  allowedTools: (tools) => toolsOfType(tools, PHOTO_VCARVE_TOOL_TYPES),
  // The angle is a property of the grind, not of the operation — same as V-Carve.
  followTool: (tool) => ({ angleDeg: tool.vbitAngleDeg ?? 60 }),
  plan(paths, s, ctx) {
    const base = mergeWithDefaults(ctx.saved('photovcarve'), photoVcarveFormDefaults(this.allowedTools(ctx.tools, s)[0], ''), ctx.tools)
    const tool = chooseTool(this, ctx.tools, s, base.toolId)
    const minDepthMM = (s.minDepthMM as number | undefined) ?? base.minDepthMM
    const maxDepthMM = (s.maxDepthMM as number | undefined) ?? base.maxDepthMM
    if (!(maxDepthMM > minDepthMM)) throw new Error(`"maxDepthMM" (${maxDepthMM}) must be deeper than "minDepthMM" (${minDepthMM}).`)
    const images = paths.filter((p) => !!p.imageSrc)
    return {
      tool,
      skipped: paths.filter((p) => !p.imageSrc).map((p) => `"${p.name}" is not an imported picture`),
      settings: {
        toolId: tool.id, angleDeg: tool.vbitAngleDeg ?? 60, passAngleDeg: norm180((s.passAngleDeg as number | undefined) ?? base.passAngleDeg),
        minDepthMM, maxDepthMM, startFrom: startOf(s),
      },
      items: images.map((p) => ({ key: p.id, name: `Photo V-Carve: ${p.name} (${tool.name})`, fields: { pathId: p.id } })),
    }
  },
}

const ROUGHING = 'a roughing tool (roughingToolId)'
const DEPTH_MAP = 'a depth-map picture'
const profile3dRough = (tools: Tool[]) => toolsOfType(tools, PROFILE3D_ROUGH_TOOL_TYPES)

const profile3d: ToolpathKind = {
  type: 'profile3d',
  summary: 'Carve a 3D model — an imported STL, or a picture read as a depth map (light = high) — with a finishing pass and an optional roughing pass.',
  paths: 'Imported STL models or pictures — one toolpath each.',
  settings: {
    toolId: { ...TOOL_ID, description: 'Finishing tool: a ball nose, bull nose, taper or end mill (an end mill finishes flats and terraces; a curved surface comes out stepped)' },
    stepoverPercent: { type: 'number', exclusiveMinimum: 0, maximum: 100, description: 'Finishing stepover, % of the tool diameter' },
    finishStrategy: { type: 'string', enum: ['raster', 'waterline'], description: 'raster = parallel passes; waterline = contours at each height (STL only — a depth map is always rastered)' },
    boundary: { type: 'string', enum: ['model', 'outline', 'outlineInside', 'stock', 'path'], description: 'What the carve is confined to. model = the model\'s box, each tool running its radius past it so the stock beside the model is cut down to its base and its sides come out clean; outline = the same round the STL\'s own outline seen from above (a round model is cut round, not square; STL only); outlineInside = the same outline but the tool\'s EDGE stays inside it, so the steep side round the model is left for a 2D profile to cut; stock = the same past the stock\'s edge; path = inside boundaryPathId' },
    boundaryPathId: { type: 'string', description: 'A closed path around the model to confine the carve to', onlyWith: 'boundary "path"' },
    modelTopMM: { type: 'number', minimum: 0, description: 'Sink the model\'s top this far below the stock top, mm; 0 = flush' },
    rasterAngleDeg: { type: 'number', description: 'Direction of the finishing passes, degrees' },
    maxDepthMM: { type: 'number', exclusiveMinimum: 0, description: 'Deepest the carve may go, mm' },
    depthPercent: DEPTH_PERCENT,
    reliefDepthMM: { type: 'number', exclusiveMinimum: 0, description: 'Height of the relief from black to white, mm', onlyWith: DEPTH_MAP },
    invertDepth: { type: 'boolean', description: 'Dark is high instead of low', onlyWith: DEPTH_MAP },
    roughingToolId: { type: 'string', description: 'Roughing tool (a ball nose, bull nose or end mill) to clear most of the stock first; "" for none', toolsFor: profile3dRough },
    roughingStepoverPercent: { type: 'number', exclusiveMinimum: 0, maximum: 100, description: 'Roughing stepover, %', onlyWith: ROUGHING },
    roughingStepDownMM: { type: 'number', exclusiveMinimum: 0, description: 'Roughing depth per pass, mm', onlyWith: ROUGHING },
    roughingStockAllowanceMM: { type: 'number', minimum: 0, description: 'Stock the roughing pass leaves for the finish, mm', onlyWith: ROUGHING },
    roughingRasterAngleDeg: { type: 'number', description: 'Roughing pass direction, degrees; left out = finishing angle + 90', onlyWith: ROUGHING },
    finishDirection: { type: 'string', enum: ['mixed', 'climb', 'conventional'], description: 'Hand of the finish. mixed = zigzag, both ways, no lift between passes (the default). climb / conventional = every pass the same hand, with a lift and a rapid back to the start of the next pass; a waterline turns its rings to match' },
    roughingDirection: { type: 'string', enum: ['mixed', 'climb', 'conventional'], description: 'Hand of the roughing, as finishDirection', onlyWith: ROUGHING },
    skipFlatTolMM: { type: 'number', minimum: 0, description: 'Skip already-finished area: ground within this of the stock top is treated as done and not cut, by the roughing or the finish (0.05 suits a mesh whose flat top is a few hundredths off true). 0 = off — ground at the stock top itself is always skipped, mm' },
    rampIn: RAMP_IN,
  },
  allowedTools: (tools) => toolsOfType(tools, PROFILE3D_FINISH_TOOL_TYPES),
  plan(paths, s, ctx) {
    const base = mergeWithDefaults(ctx.saved('profile3d'), profile3dFormDefaults(this.allowedTools(ctx.tools, s)[0], ctx.thicknessMM, ''), ctx.tools)
    const tool = chooseTool(this, ctx.tools, s, base.toolId)
    const roughs = profile3dRough(ctx.tools)
    // A saved roughing tool that has gone falls back as the form does; one ASKED for must exist.
    const asked = s.roughingToolId as string | undefined
    const roughingToolId = asked !== undefined ? asked : (base.roughingToolId === '' ? '' : pickToolId(base.roughingToolId, roughs))
    const roughing = roughingToolId ? roughs.find((t) => t.id === roughingToolId) : undefined
    if (roughingToolId && !roughing) {
      throw new Error(`A 3D Profile cannot rough with tool "${roughingToolId}". It can use: ${roughs.map((t) => `${t.id} (${t.name})`).join(', ') || 'no tool in the library'}.`)
    }
    const form = {
      ...base, ...s, ...depthOf('maxDepthMM', s, base, ctx.thicknessMM), toolId: tool.id, roughingToolId,
      // A saved boundary path is an id from the session it was saved in — see Profile3dForm.
      ...(s.boundary === undefined && base.boundary === 'path' ? { boundary: 'model' as const, boundaryPathId: '' } : {}),
      stepDownManual: s.roughingStepDownMM !== undefined,
    } as Profile3dSettings
    if (form.boundary === 'path' && !ctx.allPaths?.some((p) => p.id === form.boundaryPathId)) {
      if (ctx.allPaths) throw new Error('boundary "path" needs "boundaryPathId": a closed path around the model.')
    }
    const skipped: string[] = []
    const items: BatchItem[] = []
    for (const p of paths) {
      const isModel = !!p.imageSrc || (!!p.stlSrc && !!p.stlModelBounds)
      if (!isModel) { skipped.push(`"${p.name}" is not an imported STL model or picture`); continue }
      const fields = profile3dOpFields(form, p, tool, roughing)
      items.push({ key: p.id, name: fields.name, fields })
    }
    // What an STL model would get — the operation's settings as the caller sees them.
    const { name: _n, pathId: _p, ...settings } = profile3dOpFields(form, { id: '', name: '', d: '', visible: true, color: '' }, tool, roughing)
    return { tool, skipped, items, settings: { ...settings, roughingToolId: roughing ? roughingToolId : '' } }
  },
  // The name carries both tools, so a change of either renames it; the rest is the same
  // mapping a new one gets — what the form's Regenerate writes.
  async update(op, s, ctx) {
    const path = ctx.allPaths?.find((p) => p.id === (op as Profile3dOperation).pathId)
    if (!path) throw new Error('The model this 3D Profile carves no longer exists.')
    // Read back exactly as the form's edit mode reads it — see profile3dSettingsOf.
    const current = profile3dSettingsOf(op as Profile3dOperation)
    if (s.maxDepthMM !== undefined) current.depthPercent = undefined
    const plan = this.plan([path], { ...current, ...s }, ctx, [])
    const fields = plan.items[0]?.fields
    if (!fields) throw new Error(plan.skipped.join('; '))
    const store = useToolpathStore.getState()
    store.updateOperation(op.id, { ...fields, name: plan.items[0].name, status: 'generating' } as Partial<AnyOperation>)
    const { regenerateOperation } = await import('../cam/regenerate')
    await regenerateOperation(op.id)
  },
}

const inlay: ToolpathKind = {
  type: 'inlay',
  summary: 'Cut one half of an inlay: the female socket, or the male plug that fills it, with V-bit walls that close up as the plug is pressed in. Make both halves (two calls, role female then male) from the same design.',
  paths: 'The design — one inlay per boundary; selected paths inside a boundary are its islands (left standing in the socket, holes in the plug). Open paths are skipped.',
  settings: {
    vbitToolId: { type: 'string', description: 'Wall tool: a V-bit or taper (sloped walls that close up), an end mill (flat walls), or "none" to rough only', toolsFor: (tools) => inlayTools(tools).finishers },
    pocketToolId: { type: 'string', description: 'Roughing end mill that clears the floor', toolsFor: (tools) => inlayTools(tools).endmills },
    pocketDepthMM: { type: 'number', exclusiveMinimum: 0, description: 'Socket depth, mm' },
    stepDownMM: STEP_DOWN,
    stepoverPercent: { type: 'number', exclusiveMinimum: 0, maximum: 100, description: 'Roughing stepover, %' },
    glueLineMM: { type: 'number', minimum: 0, description: 'Gap left under the plug for glue, mm' },
    clearanceMM: { type: 'number', minimum: 0, description: 'Side clearance between plug and socket, mm' },
    vFloorStepMM: { type: 'number', exclusiveMinimum: 0, description: 'Female: spacing of the V-bit\'s floor-finishing loops, mm' },
    role: { type: 'string', enum: ['female', 'male'], description: 'female = the socket, male = the plug', createOnly: 'a socket and a plug are different cuts; delete this inlay and create the other half' },
    rampIn: RAMP_IN,
    mirrorX: { type: 'boolean', description: 'Male: mirror the plug, for a board that is turned over to glue in' },
    invert: { type: 'boolean', description: 'Read nested outlines the other way round', createOnly: 'it changes which paths are the part; delete this inlay and create it again instead' },
    cutout: { type: 'boolean', description: 'Male: draw a cut-out outline round the plug and add a through profile that frees it' },
  },
  allowedTools: (tools) => inlayTools(tools).endmills,
  plan(paths, s, ctx) {
    const { vbits, endmills, finishers } = inlayTools(ctx.tools)
    const base = mergeWithDefaults(ctx.saved('inlay'), inlayFormDefaults(vbits[0] ?? finishers[0], endmills[0]), ctx.tools)
    const pocketToolId = (s.pocketToolId as string | undefined) ?? pickToolId(base.pocketToolId, endmills)
    const pocket = endmills.find((t) => t.id === pocketToolId)
    if (!pocket) throw new Error(`An inlay's roughing tool must be an end mill. It can use: ${endmills.map((t) => `${t.id} (${t.name})`).join(', ') || 'no end mill in the library'}.`)
    // "None" is an explicit choice, not a stale id — never coerce it to a real tool.
    const vbitToolId = (s.vbitToolId as string | undefined)
      ?? (base.vbitToolId === INLAY_NO_FINISH ? INLAY_NO_FINISH : (pickToolId(base.vbitToolId, finishers) || INLAY_NO_FINISH))
    if (vbitToolId !== INLAY_NO_FINISH && !finishers.some((t) => t.id === vbitToolId)) {
      throw new Error(`An inlay's wall tool must be a V-bit, taper or end mill, or "none". It can use: ${finishers.map((t) => `${t.id} (${t.name})`).join(', ')}.`)
    }
    const settings: InlaySettings = {
      ...(base as InlaySettings), ...(s as Partial<InlaySettings>), pocketToolId, vbitToolId,
      stepDownMM: (s.stepDownMM as number | undefined) ?? (pocketToolId !== base.pocketToolId ? seedStepDownMM(pocket) : base.stepDownMM),
      stepDownManual: s.stepDownMM !== undefined,
      invert: (s.invert as boolean | undefined) ?? false,
    }
    const r = skipOpenPaths(paths)
    return { tool: pocket, skipped: r.skipped ? [`${r.skipped} open path(s) — an inlay needs closed shapes`] : [], items: [], settings: settings as unknown as Record<string, unknown> }
  },
  async create(paths, s, ctx) {
    const plan = this.plan(paths, s, ctx, [])
    const form = plan.settings as unknown as InlaySettings
    const closed = skipOpenPaths(paths).closed
    const groups = groupPathsByContainment(closed, { invert: form.invert })
    if (groups.length === 0) return { created: [], failed: [], skipped: plan.skipped }
    const finishIsNone = form.vbitToolId === INLAY_NO_FINISH
    const before = new Set(useToolpathStore.getState().operations.map((o) => o.id))
    const failed: CreateResult['failed'] = []
    await runInlayGenerate({
      form, groups, selPaths: closed, vbitTool: finishIsNone ? null : ctx.tools.find((t) => t.id === form.vbitToolId),
      pocketTool: plan.tool, finishIsNone,
      // No memory of an earlier Generate: always fresh operations.
      session: { liveOpId: () => undefined, remember: () => {}, forget: () => {} },
      groupKey: (id) => id, staleOps: [], staleDeleteIds: [],
      reportError: (opId, err) => {
        markFailed(opId, err)
        const name = useToolpathStore.getState().operations.find((o) => o.id === opId)?.name ?? opId
        failed.push({ toolpath: name, error: err instanceof Error ? err.message : String(err) })
      },
      onDone: () => {},
    })
    return { created: useToolpathStore.getState().operations.filter((o) => !before.has(o.id)).map((o) => o.id), failed, skipped: plan.skipped }
  },
  // An edit regenerates the pair (and the male's cut-out) the way the form's edit does.
  async update(op, s, ctx) {
    const editOp = op as InlayOperation
    const group = inlayEditGroup(editOp, ctx.allPaths ?? [])
    if (!group) throw new Error('The design this inlay was cut from no longer exists.')
    const current: Partial<InlaySettings> = {
      vbitToolId: editOp.vbitToolId, pocketToolId: editOp.pocketToolId, pocketDepthMM: editOp.pocketDepthMM,
      stepDownMM: editOp.stepDownMM, stepoverPercent: editOp.stepoverPercent, glueLineMM: editOp.glueLineMM,
      clearanceMM: editOp.clearanceMM, vFloorStepMM: editOp.vFloorStepMM, role: editOp.role, rampIn: editOp.rampIn ?? false,
      mirrorX: editOp.mirrorX ?? false, cutout: !!editOp.bandId,
    }
    const plan = this.plan([], { ...current, ...s, stepDownMM: s.stepDownMM ?? (s.pocketToolId !== undefined ? undefined : current.stepDownMM) }, ctx, [])
    const form = { ...(plan.settings as unknown as InlaySettings), stepDownManual: s.stepDownMM !== undefined || (editOp.stepDownManual ?? false) }
    const finishIsNone = form.vbitToolId === INLAY_NO_FINISH
    await runInlayGenerate({
      form, groups: [group], selPaths: [], editOp, editBoundary: group.boundary,
      vbitTool: finishIsNone ? null : ctx.tools.find((t) => t.id === form.vbitToolId), pocketTool: plan.tool, finishIsNone,
      session: { liveOpId: () => undefined, remember: () => {}, forget: () => {} },
      groupKey: (id) => id, staleOps: [], staleDeleteIds: [], reportError: markFailed, onDone: () => {},
    })
  },
}

export const TOOLPATH_KINDS: Record<string, ToolpathKind> = { profile, pocket, vcarve, drill, trochoidal, fluting, surface, photovcarve, profile3d, inlay }

const feed = (what: string, extra = ''): SettingSpec => ({ type: 'number', minimum: 1, maximum: 1000, description: `${what}, % of what its tool would run at; 100 = no override${extra}` })
/** An existing operation's feed overrides, which every type has: set on it as its readout does, and
 *  regenerating nothing. A two-tool cut's halves each have their own. */
export const FEED_SETTINGS: Record<string, SettingSpec> = {
  feedPercent: feed('Cutting feed'),
  plungePercent: { ...feed('Plunge feed', '. Never set: it goes with the feed; 0 = back to that'), minimum: 0 },
  spindlePercent: feed('Spindle speed'),
}
const ROUGHING_FEEDS = { roughingFeedPercent: 'feedPercent', roughingPlungePercent: 'plungePercent', roughingSpindlePercent: 'spindlePercent' } as const
/** Everything update_toolpath takes for a type, besides its settings. */
export const feedSettings = (kind: ToolpathKind): Record<string, SettingSpec> => ({
  ...FEED_SETTINGS,
  ...(kind.type === 'profile3d' ? Object.fromEntries(Object.entries(ROUGHING_FEEDS).map(([k, of]) =>
    [k, { ...FEED_SETTINGS[of], description: `The roughing tool's own ${of}` }])) : {}),
})
/** `s` as the overrides in it, by tool, and the settings that are left. */
export function splitFeeds(s: Record<string, unknown>) {
  const { mine, rest } = splitKeys(s, [...Object.keys(FEED_SETTINGS), ...Object.keys(ROUGHING_FEEDS)])
  const main: FeedOverride = {}, roughing: FeedOverride = {}
  for (const [k, v] of Object.entries(mine)) {
    const own = ROUGHING_FEEDS[k as keyof typeof ROUGHING_FEEDS]
    ;(own ? roughing : main)[own ?? (k as keyof FeedOverride)] = v === 0 ? undefined : (v as number)
  }
  return { main, roughing, rest }
}

/** The entry for `type`, or an error listing the ones there are. */
export function toolpathKind(type: unknown): ToolpathKind {
  const kind = typeof type === 'string' && Object.prototype.hasOwnProperty.call(TOOLPATH_KINDS, type) ? TOOLPATH_KINDS[type] : undefined
  if (!kind) throw new Error(`"type" must be one of ${Object.keys(TOOLPATH_KINDS).join(', ')} (got ${JSON.stringify(type)}).`)
  return kind
}

/**
 * `raw` checked against the type's settings: unknown keys, wrong types, bad choices and
 * out-of-range numbers are refused BY NAME — a typo silently ignored would cut the
 * default instead. `update` also refuses the settings only a new toolpath can take.
 */
export function checkSettings(kind: ToolpathKind, raw: unknown, update = false): Record<string, unknown> {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('"settings" must be an object.')
  const feeds = feedSettings(kind)
  for (const [k, v] of Object.entries(raw)) {
    if (!update && k in feeds) throw new Error(`"${k}" is set on a toolpath that has been made: use update_toolpath.`)
    const spec = kind.settings[k] ?? feeds[k]
    if (!spec) throw new Error(`A ${kind.type} has no setting "${k}". Its settings are: ${Object.keys({ ...kind.settings, ...(update ? feeds : {}) }).join(', ')}.`)
    if (update && spec.createOnly) throw new Error(`"${k}" can't be changed: ${spec.createOnly}.`)
    if (typeof v !== spec.type || (spec.type === 'number' && !Number.isFinite(v))) {
      throw new Error(`"${k}" must be a ${spec.type} (got ${JSON.stringify(v)}).`)
    }
    if (spec.enum && !spec.enum.includes(v as string)) throw new Error(`"${k}" must be one of ${spec.enum.join(', ')} (got ${JSON.stringify(v)}).`)
    if (typeof v === 'number') {
      if (spec.exclusiveMinimum !== undefined && !(v > spec.exclusiveMinimum)) throw new Error(`"${k}" must be more than ${spec.exclusiveMinimum}.`)
      if (spec.minimum !== undefined && v < spec.minimum) throw new Error(`"${k}" must be at least ${spec.minimum}.`)
      if (spec.maximum !== undefined && v > spec.maximum) throw new Error(`"${k}" must be at most ${spec.maximum}.`)
      if (spec.multipleOf !== undefined && Math.abs(v / spec.multipleOf - Math.round(v / spec.multipleOf)) > 1e-9) {
        throw new Error(`"${k}" must be a multiple of ${spec.multipleOf}.`)
      }
    }
  }
  const s = raw as Record<string, unknown>
  for (const mm of ['depthMM', 'maxDepthMM']) {
    if (s.depthPercent !== undefined && s[mm] !== undefined) throw new Error(`Give "${mm}" or "depthPercent", not both.`)
  }
  if (s.startFrom !== undefined && s.startDepthMM !== undefined) throw new Error('Give "startFrom" or "startDepthMM", not both.')
  return s
}
