import type { ReliefSetting } from '../cam/cornerRelief'
import { atSafeHeight, safeHeightDrifted, segmentsAtSafeHeight } from '../cam/programOps'
import { create } from 'zustand'
import { opColor } from '../colors'
import { uid } from '../uid'
import { useTimelineStore } from '../timeline/timelineStore'
import { serializeOp, DERIVED_OP_KEYS, type SerializedOperation } from '../timeline/events'
import { useWorkpieceStore } from './workpieceStore'
import type { CuttingDirection, OpenDirection, PassDirection } from './toolStore'
import type { StartFrom } from '../cam/startHeight'
import { resolveStartZForOp } from '../cam/startHeight'
import { depthFieldOf, depthFromPercent, settleDepth, stockLeftMM } from '../cam/stockDepth'
import { usePathsStore } from './pathsStore'
import { useToolStore } from './toolStore'
import type { FluteBreakpoint } from '../cam/fluting'
import type { FloorStrategy } from '../cam/inlay'
export type CutSide = 'inside' | 'outside' | 'centerline'
type OperationStatus = 'pending' | 'generating' | 'done' | 'needs-update' | 'error'

export interface MotionSegment {
  x: number
  y: number
  z: number
  /** The A axis, degrees, unwrapped: a move on rotary stock (cam/rotaryCarve). Z is then from the
   *  radius the bare stock sweeps, and X/Y lie on the centreline. */
  a?: number
  rapid: boolean
  travel?: boolean      // stay-down micro-lift transition (not cutting, not full safe-height rapid)
  bridge?: boolean      // an optimized profile's cut through waste between two parts — drawn apart in the preview
  arc?: { cx: number; cy: number; cw: boolean }  // absolute arc center + direction; G2=cw, G3=ccw
  toolChange?: string  // toolId: emit tool-change gcode at this point, no movement
  feedScale?: number   // multiplier applied to computed feed rate (default 1.0)
  /** Set on a pocket's cut that takes more of the cutter's width than the stepover: the share of
   *  the feed that would keep its load the same. What it becomes depends on the material and the
   *  machine, so it is worked out when the program is written (cam/feeds `feedUnderLoad`). */
  loadScale?: number
  // Already simplified by the generator at a tolerance finer than the G-code writer's:
  // emit exactly as given, never re-fit into arcs or thinned (cam/gcode.ts reconstructArcs).
  exact?: boolean
}

/** The inputs a set of segments was generated from — see BaseOperation.generatedWith. */
export type GeneratedWith = {
  entryHint?: { x: number; y: number }; safeHeightMM: number; startZMM?: number
  /** Every AUTO step-down the generation asked for — its inputs and the answer — so a
   *  change to what auto feeds read (material, rigidity, the switch itself) can tell which
   *  toolpaths it actually changes (cam/feedDependents). */
  stepDowns?: StepDownStamp[]
  /** The shape of the cutters it was generated for (cam/toolShapes). */
  toolShapes?: string
}

/** One `effectiveStepDownMM` call a generation made. */
export interface StepDownStamp { toolId: string; userMM: number; depthMM: number; engagement?: number; mm: number }

interface DrillPoint {
  x: number
  y: number
}

interface BaseOperation {
  id: string
  name: string
  /** The user typed this name (the Toolpaths list's rename): a form's re-Generate, which
   *  otherwise writes the automatic name back, leaves it alone. */
  nameIsCustom?: boolean
  toolId: string
  status: OperationStatus
  segments: MotionSegment[]
  color: string
  visible: boolean
  errorMessage?: string
  // Operations created by ONE Generate click over several selected paths share a batchId.
  // They are one decision, so they are one timeline chip and one thing to edit: opening
  // any member in its form edits every operation in the batch. Absent = created alone.
  batchId?: string
  // Which surface the cut starts from. A REFERENCE, not a number: it re-resolves against
  // the preceding operations every time this one generates, so engraving in a pocket
  // follows that pocket when its depth changes. Absent = auto. See cam/startHeight.ts.
  startFrom?: StartFrom
  // The user typed their own step-down over the auto-calculated one: `stepDownMM` wins even
  // with Auto Feeds on. Absent/false = auto decides whenever Auto Feeds is on, as before.
  stepDownManual?: boolean
  /** THE DEPTH AS A PERCENTAGE of the stock's thickness, when it was given as one. The mm depth
   *  beside it is worked out from this and follows the thickness (cam/stockDepth). Absent = the
   *  depth is a plain one. */
  depthPercent?: number
  /** FEED OVERRIDE, % of what the tool would run at (cutting feed and plunge together), and
   *  the spindle's own. Factors, not values, so they go on following the material, the tool
   *  and the machine. Absent = 100. Only the G-code writer reads them (cam/feeds
   *  `feedsForTool`): changing one regenerates nothing. */
  feedPercent?: number
  spindlePercent?: number
  /** The plunge's own, when one was typed for it. Absent = the plunge goes with the feed. */
  plungePercent?: number
  entryHint?: { x: number; y: number }
  // The generation inputs the CURRENT segments were actually built from, stamped by
  // setSegments. It exists so a simulate or export can tell whether regenerating would
  // change anything at all, and so revalidateStartHeights can tell an op whose floor moved.
  //
  // `entryHint` alone can't answer that: generating from a form ignores the hint, so the
  // stored hint outlives the segments it produced. `safeHeightMM` is here because it is
  // the one setting outside the operation that changes what generation emits, and nothing
  // marks operations stale for it.
  generatedWith?: GeneratedWith
}

export interface ProfileOperation extends BaseOperation {
  type: 'profile'
  pathId: string
  side: CutSide
  depthMM: number
  stepDownMM: number
  direction: CuttingDirection
  /** The passes of its open lines, which `direction` says nothing about. Centerline only.
   *  Absent: 'mixed', there and back — what every profile saved before it existed reads as. */
  openDirection?: OpenDirection
  rampIn: boolean
  /** Stock left on the wall (negative cuts past the line). Ignored for centerline. */
  allowanceMM?: number
  /** Round the centre path's sharp corners, moving it at most this far (mm), always away
   *  from the part (cam/cornerRounding.ts). Absent/0 = off — which is what every profile
   *  saved before the option existed reads as, so reopening one never moves its path. */
  cornerToleranceMM?: number
  /** FINISHING PASS: the depth passes stay this much (mm) further off the wall and one
   *  full-depth pass at the end takes it off (cam/profile.ts). Absent/0 = off — what every
   *  profile saved before it existed reads as. */
  finishPassMM?: number
  /** With a finishing pass: cut it twice (a spring pass). */
  springPass?: boolean
  /** CORNER RELIEF at every corner the tool cannot reach (cam/cornerRelief), sized for the
   *  tool. Inside and outside cuts, not with `sharedLines`. Absent = none — what every
   *  profile saved before it existed reads as. */
  cornerRelief?: ReliefSetting
  /** Minimal dogbone: how far short of the corner it stops, % of the tool's diameter. */
  reliefShortPct?: number
  /** OPTIMIZE PATH (stored under its first name): an outside profile of a whole sheet —
   *  `pathId` and every path in `pathIds` — cut as one routed network, each line two parts
   *  share cut once (cam/sharedLineProfile.ts). Absent = an ordinary profile of `pathId`. */
  sharedLines?: boolean
  /** The sheet's other parts, when `sharedLines`. */
  pathIds?: string[]
  /** With `sharedLines`: the longest straight cut through waste the routing may add to join
   *  two toolpaths (cam/sharedLineProfile.ts). Absent/0 = never cut outside the lines. */
  bridgeMaxMM?: number
}

/** A POCKET FINISHED IN A SECOND STAGE (cam/pocket/finish), with a tool and stepover of its own. */
export interface PocketFinishing {
  /** The finishing tool — which may be the clearing tool again — and the clearing half's. */
  toolId: string
  clearToolId: string
  /** What the clearing half leaves on the walls — when the walls are finished (`walls`). */
  wallStockMM: number
  /** Finish the walls: the corners the clearing tool could not reach, and one lap. Off: the
   *  clearing half cuts to the walls itself and the finishing tool takes only the floor
   *  (`floor` is then always on). Unset: on — every op saved before the option. */
  walls?: boolean
  /** Go over the whole floor too, taking off `floorStockMM`. Off: corners and walls only. */
  floor: boolean
  floorStockMM: number
  /** The pattern on the floor; corners are always cut in rings. */
  strategy: 'raster' | 'contour' | 'morph' | 'adaptive' | 'hybrid'
  /** The hand of the floor's rows where it is rastered. Unset: 'mixed'. */
  fillDirection?: PassDirection
  stepDownMM: number
  stepDownManual?: boolean
  stepoverPercent: number
  springPass?: boolean
}

export interface PocketOperation extends BaseOperation {
  /** Each boundary is then TWO operations in one batch — the clearing one, cut first, and the
   *  one marked `finishHalf` (toolId = the finishing tool) — both carrying this same object.
   *  Every other field is the clearing half's, on both. Absent = an ordinary one-tool pocket. */
  finishing?: PocketFinishing
  finishHalf?: boolean
  type: 'pocket'
  pathId: string
  islandIds: string[]
  depthMM: number
  stepDownMM: number
  stepoverPercent: number
  passAngleDeg: number
  direction: CuttingDirection
  /** The hand of the clearing's raster rows (the finishing floor's: `finishing.fillDirection`);
   *  `direction` is the walls' and the rings', on both halves. Unset: 'mixed', the zigzag —
   *  every pocket saved before the option. */
  fillDirection?: PassDirection
  strategy: 'raster' | 'contour' | 'morph' | 'adaptive' | 'hybrid'
  /** Auto pass angle (hybrid only); false pins it to passAngleDeg. */
  autoAngle?: boolean
  rampIn: boolean
  allowanceMM?: number   // finish allowance: stock left on all walls (negative grows the pocket)
  /** CORNER RELIEF at every corner of the walls the tool cannot reach (cam/cornerRelief),
   *  sized for the tool that cuts the finished wall. Absent = none. */
  cornerRelief?: ReliefSetting
  /** Minimal dogbone: how far short of the corner it stops, % of the tool's diameter. */
  reliefShortPct?: number
  // Which half of a nested selection this pocket came from. It is not derivable from
  // `pathId`/`islandIds` afterwards — a boundary and its islands look the same whichever
  // parity produced them — so without it the form reopened un-inverted and the checkbox
  // said the opposite of what the operation had done. Absent on ops saved before this and
  // on every un-inverted pocket; read as false.
  invert?: boolean
}

export interface DrillOperation extends BaseOperation {
  type: 'drill'
  drillMode: 'peck' | 'helical'
  /** Peck: where to plunge. Derived from `pathId`'s circles when it has one. */
  points: DrillPoint[]
  pathId?: string
  /** Helical: every hole this op bores. One path is not one hole — a pinion's pin
   *  ring is eight — so this is a list, like `points`. Derived from `pathId` at
   *  generation. The three singular fields below are what ops saved before this
   *  carry; they are the fallback, never the source when this is set. */
  helicalHoles?: { cx: number; cy: number; radiusMM: number }[]
  helicalCenterX?: number
  helicalCenterY?: number
  helicalRadius?: number
  depthMM: number
  stepDownMM: number
}

export interface SurfaceOperation extends BaseOperation {
  type: 'surface'
  depthMM: number
  stepDownMM: number
  stepoverPercent: number
  passAngleDeg: number
  /** Which way every pass cuts (cam/surfacing). Absent or 'mixed': the zigzag, as every
   *  surface saved before this existed, so an old project regenerates exactly as it did. */
  direction?: PassDirection
  /** What it covers: the whole stock (absent, as every surface saved before this existed), or
   *  the inside of `boundaryPathId`. The names a 3D Profile's boundary has. */
  boundary?: 'stock' | 'path'
  boundaryPathId?: string
}

export interface VCarveOperation extends BaseOperation {
  type: 'vcarve'
  pathId: string
  islandIds: string[]
  /** The deepest the carve goes. With a clearing tool it is the depth of the FLAT floor. */
  maxDepthMM: number
  angleDeg: number
  /** FLAT-BOTTOMED V-CARVE (cam/inlay generateFlatVCarve): an end mill clears the floor of
   *  whatever is wider than the V-bit reaches at Max Depth. Each boundary is then TWO
   *  operations in one batch — the end mill's (`clearPass`, toolId = the end mill) cut
   *  first, then the V-bit's walls — and both carry the same `clearing`. Absent = an
   *  ordinary medial-axis V-carve, which is what every op saved before this reads as.
   *  (One object rather than five fields: the op union's spreads hit a TypeScript limit.) */
  clearing?: VCarveClearing
  /** This op is the end mill's half. Absent = the V-bit's half, or a plain V-carve. */
  clearPass?: boolean
  /** THE V-BIT'S OWN PASSES (cam/depthPasses) — `clearing.stepDownMM` is the end mill's.
   *  Its step-down; absent/0 = the whole depth in one pass, as every op saved before this. */
  carveStepMM?: number
  /** With a `carveStepMM`: auto feeds decide it while Auto Feeds is on. Absent = as typed. */
  carveStepAuto?: boolean
  /** FINISHING PASS: the passes before it stay this much (mm, in depth) above the final cut,
   *  which then takes it off in one sweep. Absent/0 = none. */
  carveFinishMM?: number
}

export interface VCarveClearing {
  /** The end mill — or the V-bit itself (the same id as `vbitToolId`), which then clears the
   *  whole floor in its own op, with no clearing half: see `clearsWithVbit`. */
  toolId: string
  /** The V-bit — on both halves, since the clearing half's own `toolId` is the end mill. */
  vbitToolId: string
  /** The end mill's step-down (manual or not: BaseOperation.stepDownManual) and stepover. */
  stepDownMM: number
  stepoverPercent: number
  /** The V-bit's loops on the floor the end mill cannot reach: their spacing (absent =
   *  DEFAULT_V_FLOOR_STEP_MM), or skipped altogether (`skipVFloor`; absent = cleared, as
   *  every op saved before the option was). Only the V-bit half reads them. */
  vFloorStepMM?: number
  skipVFloor?: boolean
  /** How the end mill clears the floor: 'auto' runs whichever of raster and contour is
   *  quicker on each boundary (cam/inlay pocketFloor). Absent = 'raster', which every op
   *  saved before the choice was cut with. */
  floorStrategy?: FloorStrategy
  /** The end mill enters each pass on a ramp/helix instead of plunging. Absent = on, which
   *  is how every op was cut before the option existed. */
  rampIn?: boolean
}

/** A flat-bottomed V-carve whose V-bit clears the floor itself: one op, no tool change. */
export function clearsWithVbit(op: VCarveOperation): boolean {
  return !!op.clearing && !op.clearPass && op.clearing.toolId === op.clearing.vbitToolId
}

/** What the clearing half of a finished pocket leaves on its walls: nothing when the walls
 *  are not finished — then the clearing tool cuts them to size. */
export function pocketWallStockMM(f: PocketFinishing): number {
  return f.walls === false ? 0 : f.wallStockMM
}

/** Whether the finishing half goes over the floor — asked, or the only thing it does. */
export function pocketFinishesFloor(f: PocketFinishing): boolean {
  return f.floor || f.walls === false
}

/** The other half of a pocket with a finishing tool: same batch, same boundary. */
export function pocketPartner(op: PocketOperation, operations: AnyOperation[]): PocketOperation | undefined {
  if (!op.finishing) return undefined
  return operations.find((o): o is PocketOperation => o.type === 'pocket' && o.id !== op.id
    && o.pathId === op.pathId && o.batchId === op.batchId && !!o.finishing && !!o.finishHalf !== !!op.finishHalf)
}

/** The half of a two-tool operation its form is NOT about: a pocket's finishing, a V-carve's
 *  clearing. It is the same cut to the user, so it is neither counted nor edited on its own. */
export const isSecondHalf = (op: AnyOperation): boolean =>
  (op.type === 'pocket' && !!op.finishHalf) || (op.type === 'vcarve' && !!op.clearPass)

/** The operation a form opens on when `op`'s row is clicked: its main half. The form goes on
 *  existing when the other one is switched off and deleted, which it could not from that one. */
export function formOpOf(op: AnyOperation, operations: AnyOperation[]): AnyOperation {
  if (!isSecondHalf(op)) return op
  return (op.type === 'pocket' ? pocketPartner(op, operations) : op.type === 'vcarve' ? vcarvePartner(op, operations) : undefined) ?? op
}

/** The other half of a flat-bottomed V-carve: same batch, same boundary, other phase. */
export function vcarvePartner(op: VCarveOperation, operations: AnyOperation[]): VCarveOperation | undefined {
  if (!op.clearing) return undefined
  return operations.find((o): o is VCarveOperation => o.type === 'vcarve' && o.id !== op.id
    && o.pathId === op.pathId && o.batchId === op.batchId && !!o.clearing
    && !!o.clearPass !== !!op.clearPass)
}

// Carves a photo as parallel V-grooves whose depth tracks image brightness. `pathId` is
// an image-backed path (ImportedPath.imageSrc) — the picture is pinned to that path's
// rectangle, so moving or resizing it moves the carve. Depths run DOWN FROM the surface
// `startFrom` resolves to (BaseOperation), not from the stock top: a photo dropped into
// the floor of a pocket carves the same greyscale band into that floor. The carve itself
// leaves a groove field, never a flat floor, so nothing can start from it.
export interface PhotoVCarveOperation extends BaseOperation {
  type: 'photovcarve'
  pathId: string
  angleDeg: number       // V-bit included angle (from the tool)
  passAngleDeg: number   // raster direction, CCW from the image's own bottom edge
  minDepthMM: number     // depth cut where the image is white
  maxDepthMM: number     // depth cut where the image is black
  // No line spacing: it is the width of the deepest groove, derived from maxDepthMM and
  // the bit angle at generation time (cam/photoVcarve.ts). Storing it would let a copy
  // drift from the depth that defines it.
}

// vbitToolId sentinel: skip the finish/wall pass entirely (female roughing-only —
// just the raster pocket, no separate wall-finish contour). Only valid for female.
export const INLAY_NO_FINISH = 'none'

export interface InlayOperation extends BaseOperation {
  type: 'inlay'
  role: 'female' | 'male'
  phase: 'vbit' | 'endmill'  // which tool phase this operation represents
  pathId: string
  islandIds: string[]
  // Male only, parallel to islandIds: the paths nested directly inside each island — the
  // next level's plugs, which the male must leave standing inside the hole it cuts.
  // Absent on projects saved before nested inlay support; treated as "no nesting".
  islandPlugIds?: string[][]
  // Male only, inverted grouping: the selected path this plug stands INSIDE. Its interior,
  // minus every plug standing in it, is background the male clears to the mating plane —
  // without it the male board rests on the female's uncut face. Set on ONE op per field
  // (the first of its plugs); `fieldPlugIds` are the others it must leave standing.
  fieldId?: string
  fieldPlugIds?: string[]
  // Male only: the CUT-OUT outline the Inlay form drew round the plug (cam/inlay
  // plugCutoutD), in the machine frame. The male clears to it; the user profiles it to free
  // the piece. Like a field it is geometry the op machines to, so editing it regenerates
  // the op — but deleting it only drops the band and the op goes back to its release ring.
  bandId?: string
  pocketToolId: string    // flat end mill ID (always the endmill, regardless of phase)
  vbitToolId: string      // vbit ID (always the vbit, regardless of phase)
  angleDeg: number
  pocketDepthMM: number
  stepDownMM: number
  stepoverPercent: number
  glueLineMM: number
  clearanceMM: number
  rampIn: boolean         // ramp/helical entry on roughing pockets instead of straight plunge
  vFloorStepMM?: number   // female only: V-bit floor loop spacing (cam/inlay vFloorFinish)
  // How the end mill clears every pocket of either half — the socket floor, the plug's
  // background and holes: 'auto' runs whichever of raster and contour is quicker per pocket
  // (cam/inlay pocketFloor), as a flat V-carve does. Absent = 'raster', which every inlay
  // saved before the choice was cut with.
  floorStrategy?: FloorStrategy
  mirrorX?: boolean       // male only: mirror shape around vertical axis before cutting
  mirrorAxisX?: number    // male only: X of that axis, shared by every op cut from one board
  linkedOpId?: string     // ID of the paired phase operation
}

export interface Profile3dOperation extends BaseOperation {
  type: 'profile3d'
  /** An STL import, or an image import read as a depth map (white high). */
  pathId: string
  /** Depth map only: how far the white of the picture stands above its black. */
  reliefDepthMM?: number
  /** Depth map only: dark is high instead of white. */
  invertDepth?: boolean
  stepoverPercent: number
  /** Unset: raster (every op saved before waterline existed). */
  finishStrategy?: 'raster' | 'waterline'
  /** Where the cut may go — the tool's edge stays inside. Unset or 'model': the model's own
   *  box, as before boundaries existed. 'outline': an STL's silhouette seen from above
   *  (cam/stlOutline), each tool running its radius past it. 'outlineInside': the same
   *  outline with each tool's EDGE kept inside it, so the steep side is left for a 2D
   *  profile to cut. 'path': the closed path
   *  `boundaryPathId`. */
  boundary?: 'model' | 'outline' | 'outlineInside' | 'stock' | 'path'
  boundaryPathId?: string
  /** How far below the stock top the model's highest point sits. Unset: at the top. */
  modelTopMM?: number
  rasterAngleDeg: number
  maxDepthMM: number
  roughingToolId?: string
  roughingStepoverPercent?: number
  roughingStepDownMM?: number
  roughingStockAllowanceMM?: number
  roughingRasterAngleDeg?: number
  /** The hand of the finish and of the roughing (cam/profile3d `passHand`). Unset: 'mixed',
   *  the zigzag every 3D Profile was cut with before this existed — so an old project
   *  regenerates exactly as it did. */
  finishDirection?: PassDirection
  roughingDirection?: PassDirection
  /** Ground within this of the stock top is already finished and is not cut, by either pass
   *  (cam/profile3d `skipFlatTolMM`). Unset: only ground AT the top is skipped. */
  skipFlatTolMM?: number
  /** The finish ramps into stock along the cut instead of plunging (cam/profile3d). Unset:
   *  plunge, as every op saved before the option did. */
  rampIn?: boolean
  /** The roughing does. Unset: as `rampIn`, which set both passes before this existed. */
  roughingRampIn?: boolean
  /** The roughing bit's own feed override; `feedPercent` and its fellows are the finishing bit's
   *  (cam/programOps `overrideFor`). Unset: none. */
  roughingFeeds?: { feedPercent?: number; spindlePercent?: number; plungePercent?: number }
}

/** Models carved all round on a bar the A axis turns (cam/rotaryCarve): ONE operation for every piece
 *  on the bar, so all of them are roughed before the tool is changed once. */
export interface Rotary3dOperation extends BaseOperation {
  type: 'rotary3d'
  /** The STL models, in the order along the bar they were picked in; never empty. */
  pathId: string
  pathIds?: string[]
  direction: 'around' | 'along'
  /** Which hand the passes round the bar cut on; unset, conventional. Passes along it go both ways. */
  finishDirection?: CuttingDirection
  roughingDirection?: CuttingDirection
  stepoverPercent: number
  /** The stem that holds each piece at both ends: its diameter. */
  stemMM: number
  /** Unset: the finish only. */
  roughingToolId?: string
  roughingStepoverPercent?: number
  roughingStepDownMM?: number
  roughingStockAllowanceMM?: number
  /** The roughing bit's own feed override, as a 3D Profile's. */
  roughingFeeds?: Profile3dOperation['roughingFeeds']
}

export interface TrochoidalOperation extends BaseOperation {
  type: 'trochoidal'
  pathId: string
  side: CutSide
  depthMM: number
  stepDownMM: number
  direction: CuttingDirection
  trochStepMM: number
  trochRadiusMM: number
  finishingPass: boolean
  rampIn: boolean
}

export interface FlutingOperation extends BaseOperation {
  type: 'fluting'
  pathId: string
  /** The deepest the profile goes (mm below where the cut starts); breakpoints are fractions of it. */
  depthMM: number
  stepDownMM: number
  /** The height profile along the path — see cam/fluting.ts. */
  profile: FluteBreakpoint[]
  /** Monotone cubic between breakpoints rather than straight lines. */
  smooth: boolean
  /** The profile runs from the path's end. */
  reverse?: boolean
}

export interface GcodeOperation extends BaseOperation {
  type: 'gcode'
  filename: string
  // The imported program itself, so Simulate can reload it after the player is closed —
  // generateGcode skips these ops, and `segments` alone can't be played. Session-only:
  // projectSave strips it, so an op from a loaded project has none.
  gcode?: string
}

export const GCODE_IMPORT_TOOL_ID = '__gcode_import__'

export type AnyOperation = ProfileOperation | PocketOperation | DrillOperation | SurfaceOperation | VCarveOperation | PhotoVCarveOperation | InlayOperation | Profile3dOperation | Rotary3dOperation | TrochoidalOperation | FlutingOperation | GcodeOperation

export type AddPayload =
  | Omit<ProfileOperation, 'id' | 'status' | 'segments' | 'color' | 'visible'>
  | Omit<PocketOperation, 'id' | 'status' | 'segments' | 'color' | 'visible'>
  | Omit<DrillOperation, 'id' | 'status' | 'segments' | 'color' | 'visible'>
  | Omit<SurfaceOperation, 'id' | 'status' | 'segments' | 'color' | 'visible'>
  | Omit<VCarveOperation, 'id' | 'status' | 'segments' | 'color' | 'visible'>
  | Omit<PhotoVCarveOperation, 'id' | 'status' | 'segments' | 'color' | 'visible'>
  | Omit<InlayOperation, 'id' | 'status' | 'segments' | 'color' | 'visible'>
  | Omit<Profile3dOperation, 'id' | 'status' | 'segments' | 'color' | 'visible'>
  | Omit<Rotary3dOperation, 'id' | 'status' | 'segments' | 'color' | 'visible'>
  | Omit<TrochoidalOperation, 'id' | 'status' | 'segments' | 'color' | 'visible'>
  | Omit<FlutingOperation, 'id' | 'status' | 'segments' | 'color' | 'visible'>
  | Omit<GcodeOperation, 'id' | 'status' | 'segments' | 'color' | 'visible'>

interface ToolpathState {
  operations: AnyOperation[]
  // opts.record=false skips timeline recording — for derived/system writes
  // (regenerate's helical-center write-back, G-code import which records its
  // own event after segments are attached).
  addOperation: (op: AddPayload, opts?: { record?: boolean }) => string
  // Several ops from ONE user action (inlay's roughing + finishing phases): added
  // together and recorded as a SINGLE timeline chip. Returns the new ids in the
  // order given; ops[0] is the one a chip click opens for editing.
  addOperations: (ops: AddPayload[], opts?: { record?: boolean }) => string[]
  updateOperation: (id: string, updates: Partial<AnyOperation>, opts?: { record?: boolean }) => void
  // Several ops at once, in ONE store write — recorded exactly as that many updateOperation
  // calls would be. A batch Generate writes its settings this way (see derived batches).
  updateOperations: (entries: { id: string; updates: Partial<AnyOperation> }[], opts?: { record?: boolean }) => void
  deleteOperation: (id: string) => void
  // Recorded variants of replaceOperations for user-facing reorder /
  // group-delete (PathsPanel). replaceOperations itself stays raw — it's for
  // load/undo/import machinery and view-state rewrites.
  reorderOperations: (operations: AnyOperation[]) => void
  deleteOperations: (ids: string[]) => void
  // Swap one generated set of operations for another in a single timeline entry. A form
  // re-Generating with a different grouping (PocketForm's Invert Pocket) is revising the
  // call it already made, not deleting one thing and creating another — so it amends the
  // op.add chip that defined `anchorId` when that is the latest chip, and otherwise
  // records ONE chip (see recordOpReplacement). Either way it is one undo step.
  replaceGeneratedOperations: (args: { anchorId: string; deleteIds: string[]; add: AddPayload[] }) => string[]
  // Add paths to / remove paths from the set one Generate click covers. The unit that
  // HAS a path list is the BATCH, not the operation: a profile and a drill each hold a
  // single `pathId`, so a path added to the set is a new OPERATION and a path taken out
  // of it is a deleted one. Members that stay keep their ids, because other things point
  // at them — a `startFrom: { mode: 'op' }` reference, and the operation's place in the
  // program — and the new members land BESIDE their siblings rather than at the end of
  // the list, so adding a hole that was missed does not move that drilling to the end of
  // the job. Amends the op.add that defined the batch, for the same reason a depth edit
  // does: it is an argument to the call already made, not a second call.
  // `memberIds`: operations made by SEPARATE Generates that this one covers together; their
  // batches become one with the anchor's.
  reviseBatchPaths: (args: { anchorId: string; deleteIds: string[]; add: AddPayload[]; memberIds?: string[] }) => string[]
  setSegments: (id: string, segments: MotionSegment[], builtWith?: GeneratedWith) => void
  setError: (id: string, error: string) => void
  // Settles operations whose generation was abandoned (see workers/abortGeneration).
  // 'needs-update' rather than 'error': the user stopped it, nothing went wrong, and the
  // op does need regenerating. Not recorded — status is derived state.
  cancelGenerating: () => void
  // Recorded: an invisible op is skipped by generateGcode, so hiding one edits the
  // exported program. It undoes, and replay restores it.
  toggleVisibility: (id: string) => void
  // Same, for a whole tool run in one event.
  setOperationsVisible: (ids: string[], visible: boolean) => void
  replaceOperations: (operations: AnyOperation[]) => void
  // Flags operations whose start height no longer matches what their segments were cut
  // from — a reorder, a deleted op or an edited depth all move the floor another op
  // sits on, and nothing about THAT op changed. Not recorded: it's derived state.
  revalidateStartHeights: () => void
  // Puts every finished toolpath at the job's safe height, by moving its travel moves
  // (cam/programOps). Returns the few it cannot, for the caller to regenerate. Not recorded.
  restateSafeHeight: () => AnyOperation[]
  // The stock's thickness changed: put every depth given as a percentage of it right. Returns
  // the operations it moved, for the caller to regenerate. Not recorded: it is part of the
  // stock change, which undo takes back with the operations as they were.
  followStockThickness: () => string[]
}

/**
 * An inlay half that generated to an EMPTY toolpath because its partner cuts it all.
 *
 * Thin shapes (text, fine linework) leave the end mill nothing to clear: the V-bit's
 * walls meet in the middle and remove the whole socket on their own. That is a correct
 * result, not a failure — but an op with no segments looks exactly like one that never
 * generated, so the export check warned that it was missing from the file and the project
 * audit called it an error. Everything that reports on empty ops asks this first.
 *
 * Only an inlay half, only once generated, and only while its linked half HAS motion —
 * a pair that is empty on both sides has cut nothing and is still worth a warning.
 */
export function nothingToCut(op: AnyOperation, operations: AnyOperation[]): boolean {
  // A pocket its clearing tool does not fit in: the finishing tool cuts all of it.
  if (op.type === 'pocket') {
    if (!op.finishing || op.finishHalf || op.status !== 'done' || op.segments.length > 0) return false
    const partner = pocketPartner(op, operations)
    return !!partner && partner.status === 'done' && partner.segments.length > 0
  }
  // A flat-bottomed V-carve of a shape too narrow for any floor: the V-bit cuts all of it.
  if (op.type === 'vcarve') {
    if (!op.clearPass || op.status !== 'done' || op.segments.length > 0) return false
    const partner = vcarvePartner(op, operations)
    return !!partner && partner.status === 'done' && partner.segments.length > 0
  }
  if (op.type !== 'inlay' || op.status !== 'done' || op.segments.length > 0 || !op.linkedOpId) return false
  const partner = operations.find((o) => o.id === op.linkedOpId)
  return !!partner && partner.type === 'inlay' && partner.status === 'done' && partner.segments.length > 0
}

export function refsPathId(op: AnyOperation, pathId: string): boolean {
  return refsAnyPath(op, (id) => id === pathId)
}

/** Does `op` reference any path id `has` accepts? refsPathId over a whole set at once —
 *  deleting thousands of paths asks this once per op instead of once per op per id. */
export function refsAnyPath(op: AnyOperation, has: (id: string) => boolean): boolean {
  return referencedPathIds(op).some(has)
}

/** An inlay that named the split path as anything but its own outline or field (below). */
function splitInInlay(op: InlayOperation, oldId: string, newIds: string[]): InlayOperation {
  const named = [...op.islandIds, ...(op.islandPlugIds ?? []).flat(), ...(op.fieldPlugIds ?? []), op.bandId].includes(oldId)
  if (!named) return op
  const split = (ids: string[]) => ids.flatMap((id) => (id === oldId ? newIds : [id]))
  return {
    ...op,
    islandIds: split(op.islandIds),
    // Read beside `islandIds`, entry by entry: each piece of a split island keeps its plugs, or
    // the next island gets them and the male cuts away one it should leave standing.
    ...(op.islandPlugIds ? { islandPlugIds: op.islandIds.flatMap((id, i) => (id === oldId ? newIds : [id]).map(() => split(op.islandPlugIds![i] ?? []))) } : {}),
    ...(op.fieldPlugIds ? { fieldPlugIds: split(op.fieldPlugIds) } : {}),
    // A cut-out that is no longer one outline goes, as when it is deleted: the plug is cut free
    // round itself again.
    ...(op.bandId === oldId ? { bandId: undefined, status: op.status === 'done' ? 'needs-update' : op.status } : {}),
  }
}

/**
 * Rewrite the operation list when `oldId` is split into `newIds`.
 *
 * An ISLAND reference swaps the one id for all the sub-path ids: the combined
 * island geometry is unchanged, so the toolpath is identical and the segments
 * stay valid.
 *
 * Everything that used the path as its SOURCE is dropped, exactly as a delete
 * would. That looks like lost work — profile a gear, split it to give the bore
 * and spokes their own operations, and the outline's profile goes with it — and
 * cloning the op onto each sub-path is the obvious repair. IT IS WRONG. A
 * profile of a compound path treats it as one region: `side: 'outside'` cuts
 * round the outer boundary only. Clone that onto seven sub-paths and the bore
 * and every spoke get cut on their OUTSIDE too, so the tool takes the spokes
 * off. Silently machining something else is worse than losing an operation the
 * user can see is gone, and one undo of the paths.split event restores it.
 *
 * The fix for the lost work is upstream — emit the gear as separate paths so
 * there is nothing to split — not here.
 */
export function remapOpsForSplit(
  ops: AnyOperation[], oldId: string, newIds: string[],
): { ops: AnyOperation[]; changed: boolean } {
  let changed = false
  const out = ops.flatMap((op): AnyOperation[] => {
    if (op.type === 'inlay' && op.pathId !== oldId && op.fieldId !== oldId) {
      const next = splitInInlay(op, oldId, newIds)
      if (next !== op) changed = true
      return [next]
    }
    if (!refsPathId(op, oldId)) return [op]
    changed = true
    if ((op.type === 'pocket' || op.type === 'vcarve') && op.pathId !== oldId) {
      return [{ ...op, islandIds: op.islandIds.flatMap((iid) => (iid === oldId ? newIds : [iid])) }]
    }
    return []
  })
  return { ops: out, changed }
}

// Every operation created by the same Generate click as `op` — itself included, in
// program order. Unbatched ops (created alone) are just themselves. The type check keeps
// a batch to one operation kind, so a form only ever edits ops it knows how to edit.
export function batchOf(op: AnyOperation, ops: AnyOperation[]): AnyOperation[] {
  if (!op.batchId) return ops.filter((o) => o.id === op.id)
  return ops.filter((o) => o.batchId === op.batchId && o.type === op.type)
}

// Every path an operation is built from — its boundary plus any islands. Accepts both
// live ops and the serialized ones in timeline events; op types with no source paths,
// like surfacing the whole stock, return nothing.
export function pathIdsOf(op: AnyOperation | SerializedOperation): string[] {
  const ids: string[] = []
  if ('pathId' in op && op.pathId) ids.push(op.pathId)
  if ('islandIds' in op && op.islandIds) ids.push(...op.islandIds)
  // A shared-line profile: the sheet's other parts.
  if ('pathIds' in op && op.pathIds) ids.push(...op.pathIds)
  // Inlay male: the background outline it clears, and the sibling plugs standing in it.
  if ('fieldId' in op && op.fieldId) ids.push(op.fieldId)
  if ('fieldPlugIds' in op && op.fieldPlugIds) ids.push(...op.fieldPlugIds)
  // The shape a Surface clears, as a pocket's outline is.
  if (op.type === 'surface' && op.boundary === 'path' && op.boundaryPathId) ids.push(op.boundaryPathId)
  return ids
}

/** Every path an operation DEPENDS on: what it cuts (`pathIdsOf`), and what only limits it — a 3D
 *  Profile's drawn boundary, an inlay's cut-out. Edit one and the op is stale; an op is about one
 *  part only when all of these are that part's. */
export function referencedPathIds(op: AnyOperation | SerializedOperation): string[] {
  const ids = pathIdsOf(op)
  if (op.type === 'profile3d' && op.boundary === 'path' && op.boundaryPathId) ids.push(op.boundaryPathId)
  if (op.type === 'inlay' && op.bandId) ids.push(op.bandId)
  return ids
}

// Resolved start Z for an op against a given ops list, using the live paths/tools/stock.
// Returns 0 for op types with no start-height support, so their stamp never drifts.
function startZOf(op: AnyOperation, ops: AnyOperation[]): number {
  const { widthMM, heightMM } = useWorkpieceStore.getState()
  return resolveStartZForOp(
    op, ops, usePathsStore.getState().paths, { widthMM, heightMM },
    useToolStore.getState().tools,
  ).zMM
}

/** The stock under where `op` starts: what a depth in percent is a share of (cam/stockDepth). */
const stockLeftUnder = (op: AnyOperation, ops: AnyOperation[]): number => {
  const { thicknessMM } = useWorkpieceStore.getState()
  return thicknessMM > 0 ? stockLeftMM(thicknessMM, startZOf(op, ops)) : 0
}

// Record a Generate that REPLACED some of an op set: join the step that defined the set
// when it is the tip one (see joinsTip in timelineStore), else record ONE step. One gesture
// is one undo step — this used to record an op.delete and then an op.add, and since both
// snapshots are taken after the whole change, the first undo landed on a state identical to
// the live one and did nothing. The chip is named for what the gesture produced; with
// nothing produced it is the delete.
/**
 * The operations a Generate creates, built the ONE way.
 *
 * Every door into the store — `addOperations`, `replaceGeneratedOperations`,
 * `reviseBatchPaths` — made these by hand, each with a comment saying it matched
 * the others. An op has to be the same whichever door it came through: a missing
 * `status` leaves it out of the generate queue, a missing `color` makes it
 * invisible on the canvas, and a missing `batchId` puts it beyond the later edit
 * that should reach the whole batch.
 *
 * `batchId` stays the CALLER'S to decide, because the three disagree on purpose:
 * a fresh call batches when it makes more than one, while a revision inherits the
 * batch it is revising and may have to mint one for an op that was created alone.
 */
function buildOps(add: AddPayload[], batchId: string | undefined): AnyOperation[] {
  // (Its start as the program stands; generating settles it again, once its place in it is known.)
  const ops = useToolpathStore.getState().operations
  return add.map((op) => ({
    ...settleDepth({ type: op.type }, op, () => stockLeftUnder({ ...op, id: '' } as AnyOperation, ops)), id: uid('op'), status: 'pending', segments: [],
    color: opColor(op), visible: true,
    ...(batchId ? { batchId } : {}),
  } as AnyOperation))
}

/** An op that joins (or replaces) a batch runs at the batch's feed override: that was set
 *  for the whole Generate, and the readout shows one figure for it. Per half — a pocket's
 *  finishing half has its own. */
function inheritFeeds(add: AddPayload[], from: AnyOperation[]): AddPayload[] {
  return add.map((p) => {
    const half = from.filter((o) => o.type === p.type && isSecondHalf(o) === isSecondHalf(p as AnyOperation))
    // The same tool's first. Failing that, any of that half: a tool changed in this same
    // Regenerate — except an inlay's, whose two phases are told apart by their tool alone.
    const like = half.find((o) => o.toolId === p.toolId) ?? (p.type === 'inlay' ? undefined : half[0])
    if (!like || (like.feedPercent === undefined && like.spindlePercent === undefined && like.plungePercent === undefined)) return p
    return { feedPercent: like.feedPercent, spindlePercent: like.spindlePercent, plungePercent: like.plungePercent, ...p } as AddPayload
  })
}

/** Record a creation as ONE step: the first op carries the rest as `linked`. */
function recordOpAdd(created: AnyOperation[]): void {
  const [first, ...rest] = created
  useTimelineStore.getState().record({
    kind: 'op.add',
    op: serializeOp(first),
    ...(rest.length > 0 ? { linked: rest.map(serializeOp) } : {}),
  })
}

function recordOpReplacement(anchorId: string, deleteIds: string[], created: AnyOperation[]): void {
  const tl = useTimelineStore.getState()
  if (tl.joinsTip([{ op: anchorId }])) return
  if (created.length > 0) {
    recordOpAdd(created)
  } else if (deleteIds.length > 0) {
    tl.record({ kind: 'op.delete', opIds: deleteIds })
  }
}

// ─── Derived batches ──────────────────────────────────────────────────────────
//
// A Generate over a big selection writes each operation's toolpath as it lands, and every
// one of those writes re-renders everything that draws the program: the canvas toolpath
// layer repaints EVERY finished toolpath, the Program list and the Objects list rebuild
// a row per op. Over 577 single-stroke labels that was ~1150 repaints, each bigger than the
// last — quadratic in the batch, while the CAM work for the lot took 99 ms.
//
// So while a batch runs, the DERIVED writes (segments, status, entry hint — never a
// setting) go to a buffer that is written in one store update every FLUSH_MS, and once
// more when the batch ends. The canvas still fills in as it goes, a few times a second.
// Anything that reads an operation's derived state DURING the batch must read it through
// `withPending` — `entryHintAt` chains each op to where the one before it finished, and
// `generateOperation` reads the entry hint it was just given.
//
// abortGeneration FLUSHES rather than discards: an undo first refreshes the cursor's
// snapshot from the live stores, so results flushed just before it are filed with the
// state they were generated from, and a load or New Project replaces them anyway.
const FLUSH_MS = 200
let pending: Map<string, Partial<AnyOperation>> | null = null
let batchDepth = 0
let flushTimer: ReturnType<typeof setTimeout> | null = null

/** Start buffering derived writes. Nests; pair every call with `endDerivedBatch`. */
export function beginDerivedBatch(): void {
  batchDepth++
  if (!pending) pending = new Map()
}

/** Write everything buffered, and stop buffering once the outermost batch ends. */
export function endDerivedBatch(): void {
  batchDepth = Math.max(0, batchDepth - 1)
  flushDerived()
  if (batchDepth === 0) pending = null
}

/** Write everything buffered now, in one store update. */
export function flushDerived(): void {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
  if (!pending || pending.size === 0) return
  const patches = pending
  pending = new Map()
  useToolpathStore.setState((s) => ({
    operations: s.operations.map((o) => {
      const p = patches.get(o.id)
      return p ? { ...o, ...p } as AnyOperation : o
    }),
  }))
}

/**
 * Buffer a derived write to `id` if a batch is running. False when none is, and the caller
 * writes it itself. Only DERIVED_OP_KEYS belong here — a setting must be recorded.
 */
export function bufferDerived(id: string, patch: Partial<AnyOperation>): boolean {
  if (!pending) return false
  pending.set(id, { ...pending.get(id), ...patch } as Partial<AnyOperation>)
  if (!flushTimer) flushTimer = setTimeout(flushDerived, FLUSH_MS)
  return true
}

// What a generation PRODUCES — the part of a buffered patch that a newer status write
// supersedes. The entry hint is not in it: that is an input the batch buffered before the
// op ran, and generation still reads it through `withPending`.
const RESULT_KEYS = ['segments', 'status', 'errorMessage', 'generatedWith'] as const

/**
 * A status written straight to the store is newer than any RESULT still buffered for that
 * op, so the result must not land on top of it. Without this a toolpath finished in a batch
 * and flushed up to 200 ms later overwrote the `generating` of a regenerate the user's edit
 * had started meanwhile — and if that regenerate was then stopped, `cancelGenerating` (which
 * only settles `generating` ops) passed the op by, leaving it `done` with the toolpath of its
 * OLD settings, which is what would export.
 */
function supersedeBufferedResult(id: string): void {
  const p = pending?.get(id)
  if (!p) return
  const rest = { ...p } as Record<string, unknown>
  for (const k of RESULT_KEYS) delete rest[k]
  if (Object.keys(rest).length > 0) pending!.set(id, rest as Partial<AnyOperation>)
  else pending!.delete(id)
}

/** `op` as it will be once the buffer is written. */
export function withPending<T extends AnyOperation>(op: T): T {
  const p = pending?.get(op.id)
  return p ? { ...op, ...p } as T : op
}

export const useToolpathStore = create<ToolpathState>()((set, get) => ({
  operations: [],

  addOperation: (op, opts) => get().addOperations([op], opts)[0],

  addOperations: (ops, opts) => {
    if (ops.length === 0) return []
    // One call = one user action, so anything created together is a batch. Single-op
    // calls stay unbatched — a lone operation has nothing to be edited alongside.
    const batchId = ops.length > 1 ? uid('batch') : undefined
    const created = buildOps(ops, batchId)
    set((s) => ({ operations: [...s.operations, ...created] }))
    if (opts?.record !== false) recordOpAdd(created)
    return created.map((o) => o.id)
  },

  updateOperation: (id, updates, opts) => get().updateOperations([{ id, updates }], opts),

  updateOperations: (entries, opts) => {
    if (entries.length === 0) return
    // An op's name carries its tool — "Profile: Rectangle (1/8" End Mill)" — and becomes the
    // section header in the exported G-code. A new tool renames it, or the operator reads the
    // old bit's name over the new one's cut. Every way of changing a tool comes through here
    // (a form's Regenerate rewrites settings but never the name of an op it is editing), so
    // the rule lives here once. An update that sets the name itself is left alone.
    const tools = useToolStore.getState().tools
    entries = entries.map((e) => {
      const toolId = (e.updates as { toolId?: string }).toolId
      if (toolId === undefined || 'name' in e.updates) return e
      const op = get().operations.find((o) => o.id === e.id)
      const was = op && tools.find((t) => t.id === op.toolId)
      const now = tools.find((t) => t.id === toolId)
      if (!op || !was || !now || was.id === now.id || !op.name.includes(`(${was.name})`)) return e
      return { ...e, updates: { ...e.updates, name: op.name.replace(`(${was.name})`, `(${now.name})`) } }
    })
    entries = entries.map((e) => {
      const op = get().operations.find((o) => o.id === e.id)
      return op ? { ...e, updates: settleDepth(op, e.updates, () => stockLeftUnder({ ...op, ...e.updates } as AnyOperation, get().operations)) } : e
    })
    const byId = new Map(entries.map((e) => [e.id, e.updates]))
    for (const { id, updates } of entries) if ('status' in updates) supersedeBufferedResult(id)
    const typeOf = new Map(get().operations.filter((o) => byId.has(o.id)).map((o) => [o.id, o.type]))
    set((s) => ({ operations: s.operations.map((o) => {
      const u = byId.get(o.id)
      return u ? { ...o, ...u } as AnyOperation : o
    }) }))
    if (opts?.record === false) return
    let edited = false
    // A settings edit joins the op's defining step (usually its op.add) while that is the
    // latest step — changing a just-made pocket's depth is an argument edit to that call.
    // The ops defined further back get ONE op.update between them, so the write is one
    // undo step however many ops it covers (see `linked` in timeline/events).
    const tl = useTimelineStore.getState()
    const own: { id: string; recordable: Record<string, unknown> }[] = []
    for (const { id, updates } of entries) {
      const recordable = { ...updates } as Record<string, unknown>
      for (const k of DERIVED_OP_KEYS) delete recordable[k]
      if (Object.keys(recordable).length === 0) continue
      edited = true
      if (!tl.joinsTip([{ op: id }])) own.push({ id, recordable })
    }
    if (own.length > 0) {
      tl.record({
        kind: 'op.update', opId: own[0].id, opType: typeOf.get(own[0].id),
        updates: own[0].recordable as Partial<SerializedOperation>,
        ...(own.length > 1 ? { linked: own.slice(1).map((o) => o.id) } : {}),
      })
    }
    // A settings edit here can move this op's floor (depth, boundary, islands, its own
    // start reference), which is a change to everything sitting ON that floor. Derived
    // writes are skipped above, so this only runs for real edits — once for the lot.
    if (edited) get().revalidateStartHeights()
  },

  followStockThickness: () => {
    const { thicknessMM } = useWorkpieceStore.getState()
    const moved = get().operations.flatMap((op) => {
      const key = depthFieldOf(op.type)
      if (!key || op.depthPercent === undefined || !(thicknessMM > 0)) return []
      const now = (op as unknown as Record<string, number>)[key]
      const left = stockLeftUnder(op, get().operations)
      return !(left > 0) || Math.abs(now - depthFromPercent(op.depthPercent, left)) < 1e-6 ? []
        : [{ id: op.id, updates: { depthPercent: op.depthPercent } as Partial<AnyOperation> }]
    })
    if (moved.length === 0) return []
    get().updateOperations(moved, { record: false })
    // What sits on the floor of a pocket that just got deeper.
    get().revalidateStartHeights()
    return moved.map((m) => m.id)
  },

  deleteOperation: (id) => {
    const opType = get().operations.find((o) => o.id === id)?.type
    set((s) => ({ operations: s.operations.filter((o) => o.id !== id) }))
    useTimelineStore.getState().record({ kind: 'op.delete', opIds: [id], opType })
    get().revalidateStartHeights()
  },

  reorderOperations: (operations) => {
    set({ operations })
    useTimelineStore.getState().record({ kind: 'op.reorder', order: operations.map((o) => o.id) })
    get().revalidateStartHeights()
  },

  deleteOperations: (ids) => {
    if (ids.length === 0) return
    const gone = new Set(ids)
    set((s) => ({ operations: s.operations.filter((o) => !gone.has(o.id)) }))
    useTimelineStore.getState().record({ kind: 'op.delete', opIds: ids })
    get().revalidateStartHeights()
  },

  replaceGeneratedOperations: ({ anchorId, deleteIds, add }) => {
    const batchId = add.length > 1 ? uid('batch') : undefined
    const remove = new Set(deleteIds)
    const created = buildOps(inheritFeeds(add, get().operations.filter((o) => remove.has(o.id))), batchId)
    set((s) => ({
      operations: [...s.operations.filter((o) => !remove.has(o.id)), ...created],
    }))
    recordOpReplacement(anchorId, deleteIds, created)
    get().revalidateStartHeights()
    return created.map((o) => o.id)
  },

  reviseBatchPaths: ({ anchorId, deleteIds, add, memberIds = [] }) => {
    const all = get().operations
    const anchor = all.find((o) => o.id === anchorId)
    if (!anchor) return []
    const remove = new Set(deleteIds)
    const members = [anchor, ...all.filter((o) => memberIds.includes(o.id))].flatMap((o) => batchOf(o, all))
    const kept = [...new Set(members)].filter((o) => !remove.has(o.id))
    const keptIds = new Set(kept.map((o) => o.id))
    // A batchId only exists once there is something to be batched WITH: an operation
    // created alone has none, and a second path joining it is the moment one is needed.
    const batchId = anchor.batchId ?? (kept.length + add.length > 1 ? uid('batch') : undefined)
    const created = buildOps(inheritFeeds(add, batchOf(anchor, get().operations)), batchId)
    set((s) => {
      const src = s.operations
      // Where the new members go: after the LAST surviving member of the batch, or, when
      // the revision replaced every one of them, where the batch itself stood.
      let at = src.findIndex((o) => o.id === anchorId)
      for (let i = 0; i < src.length; i++) if (keptIds.has(src[i].id)) at = i
      const out: AnyOperation[] = []
      for (let i = 0; i < src.length; i++) {
        const o = src[i]
        // Stamping the survivors is what makes a batch out of an operation that was
        // created alone; every other case already agrees with `batchId`.
        if (!remove.has(o.id)) {
          out.push(batchId && keptIds.has(o.id) && o.batchId !== batchId
            ? { ...o, batchId } as AnyOperation : o)
        }
        if (i === at) out.push(...created)
      }
      return { operations: out }
    })
    recordOpReplacement(anchorId, deleteIds, created)
    get().revalidateStartHeights()
    return created.map((o) => o.id)
  },

  // Stamps `generatedWith` with the inputs these segments were built from. Getting this
  // stamp right is what lets a simulate or export skip work — without it a freshly
  // generated operation looks "unknown" and is regenerated once for nothing — and what lets
  // revalidateStartHeights see that an op's floor has moved.
  //
  // A generator passes `builtWith`: the inputs it READ, before it awaited the worker. The
  // stamp used to be taken here, at write time, and a generation takes seconds. If an
  // earlier op's depth, the order or a path changed meanwhile, revalidateStartHeights
  // skipped this op (it was still `generating`) and then this stamped the NEW start height
  // onto segments cut from the OLD one — marked done, agreeing with every later check,
  // including the export backstop, so the stale toolpath was exported. With the true stamp,
  // an op whose floor moved while it ran is flagged here, exactly as revalidateStartHeights
  // would have flagged it had it been idle. Pinned by `npx vite-node scripts/startz-race.mts`.
  //
  // Without `builtWith` (an imported program, which has no inputs to drift from) the stamp
  // is the current state, as before. A caller that generates without applying op.entryHint
  // must clear it first.
  setSegments: (id, segments, builtWith) => {
    const found = get().operations.find((o) => o.id === id)
    const cur = found && withPending(found)
    // The surface these segments are cut from NOW. Recorded because it is derived from the
    // OTHER operations: reorder them, or change the depth of one, and this op's start
    // height silently becomes something else. Comparing the two is the only way to know.
    const startZNow = cur ? startZOf(cur, get().operations) : 0
    const stamp: GeneratedWith = builtWith ?? {
      entryHint: cur?.entryHint,
      safeHeightMM: useWorkpieceStore.getState().safeHeightMM,
      startZMM: startZNow,
    }
    // The safe height moved while this was generating: restated on the way in, or the change
    // would never reach it (restateSafeHeight touches finished toolpaths only).
    const { safeHeightMM } = useWorkpieceStore.getState()
    const restated = Math.abs(stamp.safeHeightMM - safeHeightMM) > 1e-9 ? segmentsAtSafeHeight(segments, stamp.safeHeightMM, safeHeightMM) : null
    if (restated) segments = restated
    const generatedWith = restated ? { ...stamp, safeHeightMM } : stamp
    // Neither is right for the job as it is now: generated again.
    const drifted = Math.abs(generatedWith.safeHeightMM - safeHeightMM) > 1e-9
      || (generatedWith.startZMM !== undefined && Math.abs(generatedWith.startZMM - startZNow) >= 1e-9)
    if (bufferDerived(id, { segments, status: drifted ? 'needs-update' : 'done', errorMessage: undefined, generatedWith } as Partial<AnyOperation>)) return
    set((s) => ({
      operations: s.operations.map((o) =>
        o.id === id
          ? { ...o, segments, status: drifted ? 'needs-update' : 'done', errorMessage: undefined, generatedWith } as AnyOperation
          : o
      ),
    }))
  },

  // Marks the operation failed and clears its segments. It does NOT report anywhere —
  // WHERE a failure is shown depends on who asked for it, and showing it twice is worse
  // than showing it once. A Generate the user just clicked says so in that form's own
  // banner (`useGenerateError` in panels/machine/shared), right under the button; an
  // automatic regeneration has no form open and goes to the status bar instead (see
  // regenerate.ts). `errorMessage` is kept either way — the operations strip shows it on
  // the row, which is where a failure is fixed or thrown away.
  setError: (id, error) => {
    // Nothing buffered for this op may land on top of its failure.
    pending?.delete(id)
    set((s) => ({
      operations: s.operations.map((o) =>
        o.id === id ? { ...o, status: 'error', errorMessage: error, segments: [] } as AnyOperation : o
      ),
    }))
  },

  cancelGenerating: () =>
    set((s) => ({
      operations: s.operations.map((o) =>
        o.status === 'generating'
          ? { ...o, status: 'needs-update', errorMessage: undefined } as AnyOperation
          : o
      ),
    })),

  toggleVisibility: (id) => {
    const op = get().operations.find((o) => o.id === id)
    if (!op) return
    get().setOperationsVisible([id], !op.visible)
  },

  setOperationsVisible: (ids, visible) => {
    if (ids.length === 0) return
    const idSet = new Set(ids)
    const opType = get().operations.find((o) => idSet.has(o.id))?.type
    set((s) => ({
      operations: s.operations.map((o) => idSet.has(o.id) ? { ...o, visible } as AnyOperation : o),
    }))
    useTimelineStore.getState().record({ kind: 'op.setVisible', opIds: ids, visible, opType })
  },

  replaceOperations: (operations) => set({ operations }),

  restateSafeHeight: () => {
    const { safeHeightMM } = useWorkpieceStore.getState()
    const drifted = get().operations.filter((o) => safeHeightDrifted(o, safeHeightMM))
    const moved = new Map(drifted.map((o) => [o.id, atSafeHeight(o, safeHeightMM)]))
    if (drifted.length > 0) set((s) => ({ operations: s.operations.map((o) => moved.get(o.id) ?? o) }))
    return drifted.filter((o) => !moved.get(o.id))
  },

  revalidateStartHeights: () => {
    const ops = get().operations
    // No per-pass cache: the floor table behind resolveStartZForOp is memoised at module
    // scope for this exact ops/paths/stock state, so the whole sweep shares one build.
    let changed = false
    const next = ops.map((o) => {
      // Only ops that finished generating can go stale, and only if we know what they
      // used. An un-stamped op (older session, mid-generation) is left alone rather than
      // flagged on a guess.
      if (o.status !== 'done' || o.generatedWith?.startZMM === undefined) return o
      if (Math.abs(startZOf(o, ops) - o.generatedWith.startZMM) < 1e-9) return o
      changed = true
      return { ...o, status: 'needs-update' } as AnyOperation
    })
    if (changed) set({ operations: next })
  },
}))

// Re-export OriginPosition so callers can get it from one place
