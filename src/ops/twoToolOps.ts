// The two operations that may be cut with TWO tools: a pocket (a clearing tool, then a finishing one) and a
// V-carve (an end mill for the flat floor, then the V-bit). Each boundary is then two operations, its
// HALVES. What the form's fields are, how an operation reads back into them, and what they write: one
// copy, asked by the forms and by the toolpath registry (toolpathKinds.ts), so a two-tool cut Claude
// makes or edits is the one the form would.
import { DEFAULT_RELIEF_SHORT_PCT, type ReliefSetting } from '../cam/cornerRelief'
import type { StartFrom } from '../cam/startHeight'
import type { PocketStrategy } from '../cam/pocket'
import { currentPocketStrategy } from '../cam/pocket/strategyIds'
import { DEFAULT_V_FLOOR_STEP_MM, type FloorStrategy } from '../cam/inlay'
import { seedStepDownMM } from '../cam/feeds'
import { includedAngleDeg } from '../cam/geom'
import type { CuttingDirection, PassDirection, Tool } from '../store/toolStore'
import { clearsWithVbit, type PocketOperation, type VCarveOperation } from '../store/toolpathStore'
import type { BatchItem } from './batchGenerate'
import { halfKeyOf, type PathGroup } from './reviseBatch'
import { DEFAULT_CARVE_FINISH_MM, DEFAULT_FINISH_PASS_MM, DEFAULT_FLOOR_STOCK_MM, DEFAULT_POCKET_FINISH_STEPOVER } from './opDefaults'

/** The second tool's value for "none", and for "the operation's own tool again" (which
 *  mergeWithDefaults keeps: it is not a stale id). */
export const NO_SECOND_TOOL = ''
export const SAME_TOOL = 'self'

/** A boundary with its islands, and the main half already cutting it. */
type Group<O> = PathGroup & { op?: O }
type PartnerOf<O> = (op: O | undefined) => O | undefined

const pathFields = ({ boundary, islands }: PathGroup) => ({ pathId: boundary.id, islandIds: islands.map((p) => p.id) })

// ─── Pocket ──────────────────────────────────────────────────────────────────────

export interface PocketFormState {
  toolId: string
  strategy: PocketStrategy
  depthMM: number
  /** The depth as a % of the stock (BaseOperation.depthPercent); `depthMM` follows it. */
  depthPercent?: number
  stepDownMM: number
  /** The step-down was typed over the auto one (see BaseOperation.stepDownManual). */
  stepDownManual: boolean
  stepoverPercent: number
  passAngleDeg: number
  autoAngle: boolean
  direction: CuttingDirection
  /** The hand of a raster's rows; `direction` is the walls' and the rings'. */
  fillDirection: PassDirection
  rampIn: boolean
  allowanceMM: number
  /** CORNER RELIEF — stored on the op as `cornerRelief` (absent = none) and `reliefShortPct`. */
  cornerRelief: ReliefSetting
  reliefShortPct: number
  /** FINISHING, stored on the op as `finishing`. The tool: '' = none, 'self' = the clearing one. */
  finishToolId: string
  finishStepDownMM: number
  finishStepDownManual: boolean
  finishStepoverPercent: number
  /** The pattern on the floor, when it is finished too; corners are always cut in rings. */
  finishStrategy: PocketStrategy
  /** The hand of that pattern's straight rows. */
  finishFillDirection: PassDirection
  finishFloor: boolean
  /** Off: the floor only — the clearing tool cuts the walls to size. */
  finishWalls: boolean
  /** What the clearing tool leaves for it. */
  wallStockMM: number
  floorStockMM: number
  springPass: boolean
  startFrom: StartFrom
  // Which half of a nested selection to clear. Grouping only — it decides how many
  // operations Generate creates, and is not carried on the operations themselves.
  // Unchecked (the default) clears from the outermost outline inward; checked starts one
  // level in and clears what the other reading calls holes.
  invert: boolean
}

/** A pocket (its clearing half) as its form's fields. */
export function pocketFormOf(editOp: PocketOperation, tools: Tool[]): PocketFormState {
  return {
    toolId: editOp.toolId, strategy: (currentPocketStrategy(editOp.strategy ?? 'raster') as PocketStrategy),
    depthMM: editOp.depthMM, depthPercent: editOp.depthPercent, stepDownMM: editOp.stepDownMM, stepDownManual: editOp.stepDownManual ?? false,
    stepoverPercent: editOp.stepoverPercent, passAngleDeg: editOp.passAngleDeg,
    autoAngle: editOp.autoAngle ?? true,
    direction: editOp.direction, fillDirection: editOp.fillDirection ?? 'mixed', rampIn: editOp.rampIn ?? false,
    allowanceMM: editOp.allowanceMM ?? 0,
    cornerRelief: (editOp.cornerRelief ?? 'none') as ReliefSetting,
    reliefShortPct: editOp.reliefShortPct ?? DEFAULT_RELIEF_SHORT_PCT,
    finishToolId: !editOp.finishing ? NO_SECOND_TOOL : editOp.finishing.toolId === editOp.toolId ? SAME_TOOL : editOp.finishing.toolId,
    finishStepDownMM: editOp.finishing?.stepDownMM ?? seedStepDownMM(tools.find((t) => t.id === editOp.toolId)),
    finishStepDownManual: editOp.finishing?.stepDownManual ?? false,
    finishStepoverPercent: editOp.finishing?.stepoverPercent ?? DEFAULT_POCKET_FINISH_STEPOVER,
    finishStrategy: (currentPocketStrategy(editOp.finishing?.strategy ?? 'hybrid') as PocketStrategy),
    finishFillDirection: editOp.finishing?.fillDirection ?? 'mixed',
    finishFloor: (editOp.finishing?.floor || editOp.finishing?.walls === false) ?? false,
    finishWalls: editOp.finishing?.walls ?? true,
    wallStockMM: editOp.finishing?.wallStockMM ?? DEFAULT_FINISH_PASS_MM,
    floorStockMM: editOp.finishing?.floorStockMM ?? DEFAULT_FLOOR_STOCK_MM,
    springPass: editOp.finishing?.springPass ?? false,
    // Legacy ops (saved before start heights existed) stay on stock top rather than
    // silently deepening when re-generated; new ops default to auto.
    startFrom: editOp.startFrom ?? { mode: 'stock' },
    // The operation records which half of a nested selection it came from, so the
    // checkbox reopens saying what this pocket actually did. Un-inverted for anything
    // saved before the field existed, which is what those pockets were.
    invert: editOp.invert ?? false,
  }
}

/** The settings both halves carry. `finisher`: the finishing tool, none for a one-tool pocket. */
export function pocketOpFields(form: PocketFormState, finisher: Pick<Tool, 'id'> | undefined) {
  const { toolId, strategy, depthMM, depthPercent, stepDownMM, stepDownManual, stepoverPercent, passAngleDeg, autoAngle, direction, fillDirection, rampIn, allowanceMM, invert, startFrom } = form
  return {
    toolId, strategy, depthMM, depthPercent, stepDownMM, stepDownManual, stepoverPercent, passAngleDeg, autoAngle, direction, fillDirection, rampIn, allowanceMM, invert, startFrom,
    cornerRelief: form.cornerRelief, reliefShortPct: form.reliefShortPct,
    finishing: finisher ? {
      toolId: finisher.id, clearToolId: toolId, wallStockMM: form.wallStockMM,
      floor: form.finishFloor || !form.finishWalls, floorStockMM: form.floorStockMM, strategy: form.finishStrategy,
      fillDirection: form.finishFillDirection,
      ...(form.finishWalls ? {} : { walls: false }),
      stepDownMM: form.finishStepDownMM, stepDownManual: form.finishStepDownManual,
      stepoverPercent: form.finishStepoverPercent, springPass: form.springPass,
    } : undefined,
  }
}

/** Every clearing half before every finishing half: one tool change for the batch. With the same tool
 *  there is no change to save, so each pocket is finished before the next. */
export function pocketItems(groups: Group<PocketOperation>[], tool: Tool, finisher: Tool | undefined, partner: PartnerOf<PocketOperation>): BatchItem[] {
  const clearItem = (g: Group<PocketOperation>): BatchItem => ({
    key: g.boundary.id, op: g.op, name: `Pocket: ${g.boundary.name} (${tool.name})`,
    fields: { ...pathFields(g), finishHalf: undefined },
  })
  const finishItem = (g: Group<PocketOperation>, f: Tool): BatchItem => ({
    key: halfKeyOf(g.boundary.id, 'finish'), op: partner(g.op), name: `Pocket Finish: ${g.boundary.name} (${f.name})`,
    fields: { ...pathFields(g), finishHalf: true as const, toolId: f.id },
  })
  if (!finisher) return groups.map(clearItem)
  if (finisher.id === tool.id) return groups.flatMap((g) => [clearItem(g), finishItem(g, finisher)])
  return [...groups.map(clearItem), ...groups.map((g) => finishItem(g, finisher))]
}

// ─── V-Carve ─────────────────────────────────────────────────────────────────────

export interface VCarveFormState {
  toolId: string
  maxDepthMM: number
  /** The depth as a % of the stock (BaseOperation.depthPercent); `maxDepthMM` follows it. */
  depthPercent?: number
  startFrom: StartFrom
  /** The end mill that clears the flat floor; '' = none, an ordinary V-carve; 'self' = the
   *  V-bit clears it, so there is no tool change. */
  clearToolId: string
  stepDownMM: number
  stepDownManual: boolean
  stepoverPercent: number
  /** The V-bit clears the floor the end mill cannot reach (narrow parts, inside corners).
   *  Off: it laps the walls only, and that floor keeps a ridge between them. */
  vFloorClear: boolean
  /** The spacing of those V-bit loops, mm. */
  vFloorStepMM: number
  /** How the end mill clears the floor; Auto picks the quicker per boundary. */
  floorStrategy: FloorStrategy
  /** The end mill ramps into each pass instead of plunging. */
  rampIn: boolean
  /** The V-bit steps down instead of taking the whole depth at once. Stored on the op as
   *  `carveStepMM` (0 = off) and `carveStepAuto`. */
  carveSteps: boolean
  carveStepMM: number
  carveStepManual: boolean
  /** FINISHING PASS — stored on the op as `carveFinishMM` (0 = off). */
  carveFinish: boolean
  carveFinishMM: number
}

/** A V-carve (its V-bit half) as its form's fields. */
export function vcarveFormOf(editOp: VCarveOperation, tools: Tool[]): VCarveFormState {
  const endmills = tools.filter((t) => t.type === 'endmill')
  return {
    toolId: clearsWithVbit(editOp) ? editOp.toolId : editOp.clearing?.vbitToolId ?? editOp.toolId, maxDepthMM: editOp.maxDepthMM, depthPercent: editOp.depthPercent, startFrom: editOp.startFrom ?? { mode: 'stock' as const },
    clearToolId: clearsWithVbit(editOp) ? SAME_TOOL : editOp.clearing?.toolId ?? NO_SECOND_TOOL,
    stepDownMM: editOp.clearing?.stepDownMM ?? seedStepDownMM(endmills[0]), stepDownManual: editOp.stepDownManual ?? false,
    stepoverPercent: editOp.clearing?.stepoverPercent ?? 40,
    vFloorClear: !editOp.clearing?.skipVFloor,
    vFloorStepMM: editOp.clearing?.vFloorStepMM ?? DEFAULT_V_FLOOR_STEP_MM,
    // Absent on a carve an end mill already clears means raster, what it was cut with.
    // With no end mill there is no strategy to keep, and adding one starts on Auto.
    floorStrategy: editOp.clearing?.floorStrategy ?? (editOp.clearing && !clearsWithVbit(editOp) ? 'raster' : 'auto'),
    rampIn: editOp.clearing?.rampIn ?? true,
    carveSteps: (editOp.carveStepMM ?? 0) > 0,
    carveStepMM: (editOp.carveStepMM ?? 0) > 0 ? editOp.carveStepMM! : seedStepDownMM(tools.find((t) => t.id === editOp.toolId)),
    carveStepManual: (editOp.carveStepMM ?? 0) > 0 && !editOp.carveStepAuto,
    carveFinish: (editOp.carveFinishMM ?? 0) > 0,
    carveFinishMM: (editOp.carveFinishMM ?? 0) > 0 ? editOp.carveFinishMM! : DEFAULT_CARVE_FINISH_MM,
  }
}

/** The settings both halves carry. `tool`: the V-bit; `clearing`: the END MILL, and so the second half,
 *  none when nothing is cleared or the V-bit clears for itself. */
export function vcarveOpFields(form: VCarveFormState, tool: Tool | undefined, clearing: Pick<Tool, 'id'> | undefined) {
  return {
    // Angle always comes from the selected bit — it's a property of the grind, not the op.
    toolId: form.toolId, angleDeg: tool ? includedAngleDeg(tool) : 60, maxDepthMM: form.maxDepthMM, depthPercent: form.depthPercent, startFrom: form.startFrom,
    clearing: clearing ? {
      toolId: clearing.id, vbitToolId: form.toolId, stepDownMM: form.stepDownMM, stepoverPercent: form.stepoverPercent,
      vFloorStepMM: form.vFloorStepMM, ...(form.vFloorClear ? {} : { skipVFloor: true }),
      floorStrategy: form.floorStrategy, rampIn: form.rampIn,
    } : form.clearToolId === SAME_TOOL ? {
      toolId: form.toolId, vbitToolId: form.toolId, stepDownMM: form.stepDownMM, stepoverPercent: form.stepoverPercent,
      vFloorStepMM: form.vFloorStepMM,
    } : undefined,
    stepDownManual: form.stepDownManual,
    carveStepMM: form.carveSteps ? form.carveStepMM : 0, carveStepAuto: form.carveSteps && !form.carveStepManual,
    carveFinishMM: form.carveFinish ? form.carveFinishMM : 0,
  }
}

/** The clearing halves come FIRST: the V-bit finishes the floor's corners with its tip on the floor,
 *  which assumes the end mill has already taken the floor down. */
export function vcarveItems(groups: Group<VCarveOperation>[], tool: Tool, clearing: Tool | undefined, partner: PartnerOf<VCarveOperation>): BatchItem[] {
  return [
    ...(clearing ? groups.map((g): BatchItem => ({
      key: halfKeyOf(g.boundary.id, 'clear'), op: partner(g.op), name: `V-Carve Clear: ${g.boundary.name} (${clearing.name})`,
      fields: { ...pathFields(g), clearPass: true, toolId: clearing.id },
    })) : []),
    ...groups.map((g): BatchItem => ({
      key: g.boundary.id, op: g.op, name: `V-Carve: ${g.boundary.name} (${tool.name})`,
      fields: { ...pathFields(g), clearPass: undefined },
    })),
  ]
}
