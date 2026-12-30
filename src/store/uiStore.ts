import { STOCK_CELL, type Cell } from '../cam/sheets'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { DEFAULT_SHAPE_CONFIG, type ShapeToolConfig, type ShapeType } from '../shapes/shapeGenerators'
import type { PenCurveType } from '../cam/penCurves'
import type { ClockSpec } from '../shapes/clockTrain'
import { pick } from '../util/pick'
import { gridSteps, type GridLock } from '../canvas/gridUtils'


type StatusKind = 'info' | 'warn' | 'error'

// Transient message shown in the StatusBar (import failures, sim warnings, …).
// `seq` bumps on every showStatus so an identical repeated message still
// restarts the auto-dismiss timer.
interface StatusMessage {
  text: string
  kind: StatusKind
  seq: number
}
// THE WORKFLOW (top bar): draw and plan the cut, check it, run it. Design holds the program
// too (the Program section of its project panel; there is no separate Toolpaths step).
// Simulate shows the 2D canvas or the 3D view (simView). The Tool library, the post-processor, the machine profile and the project settings are sheets over any step.
/** Something that would throw unsaved work away, waiting for the user's word (ConfirmDiscardDialog). */
export type DiscardRequest = { kind: 'new'; proceed: () => void } | { kind: 'open'; name: string; proceed: () => void }
  /** The Back button (io/backGuard). */
  | { kind: 'leave'; proceed: () => void }

export type Step = 'design' | 'simulate' | 'machine'
export type SimView = '2d' | '3d'
/** 'project' is the PROJECT SETTINGS (issue #7): its name, the STOCK, which is the document,
 *  and the JOB, how this project is cut. 'machine' is the router on the desk, not part of
 *  any project. */
export type SheetId = 'tools' | 'post' | 'machine' | 'project'
/** The Tool library sheet's tabs: the cutters, the spindles that turn them, what they cut. */
export type LibraryTab = 'tools' | 'spindles' | 'materials'
// 'constrain' is the Constrain tool: click a point on one part, then a point on
// another, and the constraint holding them where they stand is created — see
// canvas/layers/ConstraintPickLayer.tsx.
// 'region' is region picking, on while an area-cutting form (Pocket, V-Carve, Profile, Trochoidal, Inlay) is open (useRegionPicking sets it):
// selection works as in 'select', and a click inside an area the drawn lines enclose
// also makes a closed path of that area — see cam/regionPick.ts.
// `stamp`: Cmd+D's duplicate-at-the-cursor mode — copies of `stampIds` follow the mouse
// and every click places one (canvas/useStampTool).
/** Which form has region picking on — words the canvas hint. */
export type RegionPickOp = 'pocket' | 'vcarve' | 'profile' | 'trochoidal' | 'inlay'
/** A group of the tool list (design/ToolRail) that a form can be opened from, for its way back. */
export type PickerPanel = 'toolpaths' | 'pathtools' | 'holddown'

/** The tool list's two halves: Draw (pen, text and shapes, Modify) and CAM (the groups below). */
export type PanelSide = 'left' | 'right'
export type RailMode = 'draw' | 'cam'
export const CAM_GROUPS: ReadonlySet<string> = new Set(['toolpaths', 'holddown', 'job'])
export const railModeOf = (group: string): RailMode => CAM_GROUPS.has(group) ? 'cam' : 'draw'

/** Switching the tool list's half. CAM turns the move lock on, so setting up the cuts does
 *  not shift a part by accident; back in Draw the lock is as it was before CAM. The right
 *  panel follows to the list that half works on: the Program in CAM, the Objects in Draw.
 *  Only on a switch: within a half, its tabs stay where they were put. */
function railModeChange(s: Pick<UIState, 'railMode' | 'moveLocked' | 'moveLockedBeforeCam'>, railMode: RailMode): Partial<UIState> {
  if (railMode === s.railMode) return {}
  return railMode === 'cam'
    ? { railMode, moveLockedBeforeCam: s.moveLocked, moveLocked: true, projectTab: 'program' }
    : { railMode, moveLocked: s.moveLockedBeforeCam ?? s.moveLocked, moveLockedBeforeCam: null, projectTab: 'objects' }
}

type ActiveTool = 'select' | 'drill' | 'pen' | 'constrain' | 'region' | 'measure' | 'stamp' | ShapeType

export type PenNode = {
  x: number
  y: number
  outHandle?: { x: number; y: number }
  inHandle?: { x: number; y: number }
  corner?: boolean
}

/** The Program's canvas filters, there while Design's Program is open: which operations are
 *  drawn at full strength, and what is drawn with them. Folded, everything is drawn, with rapids. */
export interface ToolpathView {
  rapids: boolean
  /** The cut's full width, at the tool's diameter. */
  width: boolean
  /** Arrows along each cut, the way the tool travels. */
  direction: boolean
}

export interface Sim3dView {
  axes: boolean
  toolpaths: boolean
  stock: boolean
  tool: boolean
  shapes: boolean
  /** The camera follows the tool. */
  follow: boolean
  /** The cut coloured by chip load, as the 2D trail is. */
  heat: boolean
}

/** What Simulate's 2D view shows over the canvas: the toolpaths planned, the drawing, the
 *  trail coloured by chip load (else one neutral colour), and whether the view follows the
 *  tool. Apart from the 3D view's: the two are looked at for different things. */
export interface Sim2dView {
  toolpaths: boolean
  shapes: boolean
  heat: boolean
  follow: boolean
}

interface UIState {
  step: Step
  simView: SimView
  sheet: SheetId | null
  /** The sheet this one was opened from (Manage materials… in the project settings): closing
   *  this one goes back to it, rather than all the way out. One step back, not a history. */
  sheetBack: SheetId | null
  libraryTab: LibraryTab
  snapEnabled: boolean
  /** The grid held at one size, or null while it follows the zoom. Persisted. */
  gridLock: GridLock | null
  /** Hold the grid at the size it has at this zoom (px per mm), or let it go. */
  toggleGridLock: (scale: number, units: 'mm' | 'in') => void
  /** The room Fit to parts leaves round them, mm (project settings, Stock). Persisted. */
  stockMarginMM: number
  /** The same outside the models on a rotary bar, mm. Persisted. */
  barMarginMM: number
  /** Parts cannot be dragged by their outline — only by the selection handles, the arrow
   *  keys and typed values. Shift-drag overrides it. A press-and-drag on a part draws a
   *  selection box instead. Persisted: someone who turns it on wants it to stay on. */
  moveLocked: boolean
  /** Width and height keep their ratio: a typed W sets H to match, and a handle drag scales
   *  both, as Shift on a corner does. Persisted, like the move lock. */
  aspectLocked: boolean
  /** The Properties panel's Align: what it lines up against — the selection's box, or the
   *  sheet each object is on. One object always goes against its sheet. Persisted. */
  alignTo: 'selection' | 'sheet'
  /** Align to the sheet moves the selection as one block, keeping its layout. Persisted. */
  alignAsBlock: boolean
  /** Distribute's gap between objects, mm; null spreads them evenly over the room there is;
   *  'toolpaths' is the gap their own cuts need (tools/cutGap). Persisted. */
  distributeGapMM: number | 'toolpaths' | null
  /** How far in from the sheet's edge Align and Distribute against the sheet put things, mm. Persisted. */
  sheetMarginMM: number
  setAlignOptions: (o: Partial<Pick<UIState, 'alignTo' | 'alignAsBlock' | 'distributeGapMM' | 'sheetMarginMM'>>) => void
  /** The constraints in the way of the Align or Distribute button under the pointer, which
   *  the canvas draws while it is there. Session only. */
  alignBlockerIds: string[]
  setAlignBlockers: (ids: string[]) => void
  activeTool: ActiveTool
  /** What the stamp tool copies: the selection when Cmd+D turned it on. Session only. */
  stampIds: string[]
  /** Cmd+D: start stamping copies of `ids`, or stop if already stamping. */
  toggleStamp: (ids: string[]) => void
  /** How the Constrain tool states a new constraint. Remembered across uses,
   *  like `shapeToolConfig` — the mode is a working preference, not a per-
   *  constraint decision, and an individual one can still be switched later. */
  constrainMode: 'polar' | 'xy'
  /** The constraint just created, so its first field takes the keyboard — the
   *  whole point of the tool is that a number can be typed without reaching for
   *  the sidebar. Cleared once that field has claimed focus. */
  focusConstraintId: string | null
  /** Which panel the tool's settings show in: the one it was started from, so nothing sends
   *  the user across the screen. Left unless said otherwise (setActiveTool, pickTool). */
  toolSide: 'left' | 'right'
  /**
   * WHAT WAS SELECTED WHEN THE CONSTRAIN TOOL WAS ENTERED.
   *
   * Entering the tool clears the selection — a selected part carries resize
   * handles that swallow the very clicks the tool needs — and that took the
   * panel's rows with it: pick the part whose constraints you are about to edit,
   * press the button, and the list you were looking at empties. The subject
   * outlives the selection so the section goes on answering the same question.
   * Emptied when the tool is left.
   */
  constrainSubjectIds: string[]
  /** The constraint row under the pointer (or holding the keyboard), drawn
   *  highlighted on the canvas — with a whole chain listed, the rows carry no
   *  names and this is how one is told from its neighbours. */
  hoverConstraintId: string | null
  shapeToolConfig: ShapeToolConfig
  /** The shape or part picked last: what the tool list's one shape tile draws. Remembered. */
  lastShapeType: ShapeType
  /** The picker of shapes and parts, in the tool list's place (design/StartPanel). Picking
   *  any tool or opening a form puts it away. */
  shapePickerOpen: boolean
  setShapePickerOpen: (open: boolean) => void
  /** The tool list on the left (design/ToolRail) folded to its icons. Remembered. */
  railCollapsed: boolean
  /** Which half of the tool list shows: the drawing tools, or the cutting ones (CAM_GROUPS). Remembered. */
  railMode: RailMode
  /** The move lock before CAM turned it on, to put back in Draw; null outside CAM. Remembered. */
  moveLockedBeforeCam: boolean | null
  /** The tool list's rows as a list (icon and name on a line) or as tiles (icon over name, three across). Remembered. */
  railView: 'list' | 'tiles'
  /** The same on a narrow window (design/panelRoom), a tablet: a choice of its own, a list to start
   *  with, as it leaves the drawing 72 px more. Remembered. */
  narrowRailView: 'list' | 'tiles'
  pendingDrillPoints: { x: number; y: number }[]
  penNodes: PenNode[]
  penCurveType: PenCurveType
  nodeEditPathId: string | null
  // While non-null, the shape whose path this is runs IN MESH in the canvas: its
  // mate is moved onto the true centre distance and the pair animated, so the
  // question a drawing cannot answer — do they actually run together — can be
  // watched. An escapement runs against its anchor and a gear against its mate
  // (a second gear, or the lantern a cycloidal wheel was cut for); one field
  // rather than one per shape, because only one can run at a time and the
  // canvas has to hide exactly one group. Each layer takes the ones it knows and
  // ignores the rest. The group's own paths are hidden meanwhile, or a static
  // copy would sit under the turning one. Nothing is written to the document.
  meshAnimPathId: string | null
  // The whole-clock preview (canvas/layers/ClockAnimLayer). Its own field rather
  // than another meshAnimPathId user: that one names ONE group to stand aside,
  // and a clock is five. Only one animation runs at a time, so the two setters
  // clear each other.
  clockAnimPathId: string | null
  // While non-null, the clock this path belongs to is being ARRANGED: the going
  // train is drawn as a 4-bar chain rooted at the escapement, and dragging a
  // joint sets that link's angle. The link LENGTHS are the centre distances and
  // are not negotiable, so the angles are the whole of what a user may change.
  clockLinkPathId: string | null
  // Corner-pick mode for the Corner Treatment form: while non-null, treatable
  // corners render as clickable markers; selectedCorners holds the node indices
  // the treatment applies to (empty = all corners). Markers come from
  // cornerPickBaseD — a snapshot of the path taken when the session started —
  // so corners stay pickable after a treatment replaces their geometry;
  // treatedCorners marks which of them currently carry a treatment.
  cornerPickPathId: string | null
  cornerPickBaseD: string | null
  selectedCorners: number[]
  treatedCorners: number[]
  darkMode: boolean
  machineFormActive: boolean
  regionPickOp: RegionPickOp | null
  tabsFormActive: boolean
  // CLICK TO PLACE in the Tabs form: each click places the kind the form's Hold With toggle
  // says — a strip ('bridges') or a tab — at the click. The form publishes the kind and the
  // sizes; null = off. Ends with the form (setTabsFormActive(false)).
  tabPlace: { kind: 'tabs' | 'bridges'; lengthMM: number; heightMM: number; widthMM: number; rampDeg?: number } | null
  // What a click would place right now, drawn as a ghost under the pointer (HoldPreviewLayer).
  holdPreview: { kind: 'strip'; x1: number; y1: number; x2: number; y2: number; widthMM: number }
    | { kind: 'tab'; x: number; y: number; tx: number; ty: number; lengthMM: number; heightMM: number; outSide: 1 | -1 }
    | null
  /** The tool list's group the open form was chosen from, for its header's way back. */
  formOrigin: PickerPanel | null
  /** Which side the open form (or the clock designer) shows on: where it was started.
   *  Something new chosen in the tool list opens on the left, in the list's place;
   *  an existing operation, path or clock opened for editing, and anything else, on the right.
   *  A new clock stays on the left once placed, as its editor. */
  formSide: 'left' | 'right'
  /** The open form has been typed in or toggled since it opened or last applied: putting it
   *  away for something else asks first (formMayClose). */
  formDirty: boolean
  setFormDirty: (dirty: boolean) => void
  /** The form open in the inspector (MachinePanel's form type), for the rail and the dock to light up. */
  openFormId: string | null
  /** The operation the open form edits (MachinePanel publishes it), for the inspector's read-outs. */
  editOpId: string | null
  /** How the open Program draws the toolpaths (its canvas filter bar). View state only. */
  tpView: ToolpathView
  setTpView: (patch: Partial<ToolpathView>) => void
  /** What the Simulate step's 3D view shows (its top bar and More menu). View state only. */
  /** Simulate's player, readouts and view bar on the picture. Off for a clean screenshot; never
   *  remembered, and back on whenever Simulate is left, so nobody finds the player gone. */
  simControls: boolean
  setSimControls: (on: boolean) => void
  sim3d: Sim3dView
  setSim3d: (patch: Partial<Sim3dView>) => void
  sim2d: Sim2dView
  setSim2d: (patch: Partial<Sim2dView>) => void
  /** The export review (preflight) dialog: the top bar's Export and the preflight line open it. */
  exportOpen: boolean
  setExportOpen: (open: boolean) => void
  // The clock designer (panels/draw/ClockPanel). Its own flag rather than an
  // activeTool, because a clock is not one shape placed by a click — it works
  // out a whole train and emits five independent shapes, one chip each.
  clockPanelOpen: boolean
  // Which clock the designer is EDITING, or null for a fresh one. Set by a
  // clock chip click; the panel then rewrites that clock's parts in place
  // rather than emitting a second clock.
  clockEditId: string | null
  helpOpen: boolean
  /** "What's this?" help mode (help/HelpMode.tsx): the next click on a control opens its help page instead of acting. */
  helpMode: boolean
  setHelpMode: (on: boolean) => void
  // The escapement's readout, in a window big enough to read it. Non-modal and
  // live: it follows whichever escapement the panels are editing and stays up
  // until it is closed, which is the point — the numbers are what a parameter is
  // being stepped against, so they have to be legible WHILE it is stepped.
  escapementInfoOpen: boolean
  // The clock readout window, and the spec it reads. Unlike the escapement's —
  // which finds its subject in the selection or the shape-tool config, both of
  // them store state — a clock being designed lives in ClockPanel's own form
  // state, so the panel publishes it here for the window to follow live.
  clockInfoOpen: boolean
  clockDraft: ClockSpec | null
  /** The tool box (ToolSection's id) whose feeds and speeds are unfolded, one at a time; null: none.
   *  It outlives the form, so the next toolpath of the kind opens on them too, until folded away. */
  feedsOpen: string | null
  // What the open Trace form's current settings would make, on the stock, for the canvas
  // to draw as the paths they will become (TracePreviewLayer). Published by TraceForm
  // while its settings differ from what was last traced; withdrawn on Trace / Update and
  // when it closes. `groupId` is the trace being re-done, hidden on the canvas meanwhile.
  tracePreview: { ds: string[]; colors: string[]; groupId?: string } | null
  // The two lists of Design's project panel, each on its tab. The Program tab, open, also
  // brings its canvas bars (the toolpath filters and the cut order: design/useProgramShown).
  /** Which list the right panel shows under Stock and Job, each on its own tab. Remembered. */
  projectTab: 'objects' | 'program'
  /** Simulate's Program section open (design/SimulatePanel). */
  programOpen: boolean
  /** Show a tab of the right panel. */
  setProjectTab: (tab: 'objects' | 'program') => void
  setProgramOpen: (open: boolean) => void
  /** The whole right panel folded to a strip at the window's edge. Remembered. */
  projectCollapsed: boolean
  setProjectCollapsed: (collapsed: boolean) => void
  /** Simulate's two sides folded to strips: the G-code on the left, the run on the right. Remembered. */
  /** The one side panel unfolded on a narrow window (design/panelRoom), in Design and in Simulate.
   *  Not remembered: it follows the window, not the user's taste. */
  narrowPanel: PanelSide | null
  narrowSimPanel: PanelSide | null
  /** Sets it for the step on show. */
  setNarrowPanel: (side: PanelSide | null) => void
  simGcodeCollapsed: boolean
  simPanelCollapsed: boolean
  setSimGcodeCollapsed: (collapsed: boolean) => void
  setSimPanelCollapsed: (collapsed: boolean) => void
  // Ask MachinePanel to open an operation's edit form (set by objectChips
  // when an op chip is clicked, consumed + cleared by MachinePanel).
  requestEditOpId: string | null
  // The operations whose source paths the canvas highlights — whatever row, tool run or
  // sheet folder the pointer is over in the Toolpaths list, so a toolpath can be found on a
  // crowded drawing before it is clicked to edit. Transient: never persisted.
  hoverOpIds: string[]
  // The same for PATHS: a row or folder of the Paths list, or anything else that stands for paths.
  hoverPathIds: string[]
  // Which sheet of stock (cam/sheets) the simulator plays and the machine panel runs, when
  // the parts are spread over several. The export writes every sheet. A CELL, not an index:
  // a sheet made or emptied elsewhere renumbers the ones after it, and the view must stay
  // on the sheet it was on. Gone altogether, it falls back to the stock (`sheetIndex`).
  activeSheet: Cell
  // Which TILE of a tiled job (cam/tiling) the simulator plays and the machine panel runs —
  // the sheet picker lists tiles instead of sheets then. Clamped to the tiles there are.
  activeTile: number
  // Ask MachinePanel to open a generator form (boolean/offset/pattern) in edit
  // mode for a GENERATED PATH — the object carries the parameters (see
  // ImportedPath.definition), so the form is opened on the thing rather than on
  // the event that once made it.
  requestEditPathId: string | null
  // Ask MachinePanel to open a specific form (timeline tabs/corner chips —
  // those forms edit the current selection, which the chip click sets).
  requestMachineForm: string | null
  // Which kind of hold the Tabs form should show when a chip opens it: a strips chip asks for
  // 'bridges', a tabs chip for 'tabs'. TabsForm takes it and clears it.
  requestTabsMode: 'tabs' | 'bridges' | null
  // Bumped when a path chip is clicked so PropertiesPanel briefly highlights —
  // it's the editor for the chip's shape/text parameters.
  propertiesFlashSeq: number
  // Set by a timeline chip click for a move/scale/rotate/skew/mirror (or
  // merged 'transform') paths.edit event: PropertiesPanel shows that event's
  // recorded TransformStep values (editable) instead of the selection's
  // plain shape/position fields. PropertiesPanel itself clears this back to
  // null once the timeline cursor or selection no longer matches the event
  // (scrubbing away, selecting something else, recording a new edit).
  // Local undo/redo for point-edit sessions — registered by CanvasStage, used by Toolbar + App
  nodeEditUndo: (() => void) | null
  nodeEditRedo: (() => void) | null
  nodeEditCanUndo: boolean
  nodeEditCanRedo: boolean
  statusMessage: StatusMessage | null
  showStatus: (text: string, kind?: StatusKind) => void
  clearStatus: () => void
  // DXF file waiting on the units-prompt dialog (no $INSUNITS in the file).
  // Lives here so both import entry points (toolbar button, canvas drop) can
  // trigger the dialog; DxfUnitsDialog renders when non-null.
  pendingDxfImport: { text: string; name: string } | null
  setPendingDxfImport: (p: { text: string; name: string } | null) => void
  /** SVGs that do not say how big they are, waiting on SvgUnitsDialog; the size is the drawing's at
   *  96 units to the inch. */
  pendingSvgImports: { text: string; name: string; widthMM: number; heightMM: number }[]
  // New Project waiting on its discard confirmation. Same reason as pendingDxfImport:
  // both entry points (toolbar button, Ctrl+N) go through requestNewProject
  // (io/projectLoad.ts) and ConfirmNewProjectDialog renders when this is true.
  confirmDiscard: DiscardRequest | null
  setConfirmDiscard: (request: DiscardRequest | null) => void
  // The Calibrate screen dialog (canvas/screenScale.ts) — opened from the canvas's 1:1
  // button on an uncalibrated display and from the status bar's scale readout.
  screenCalibrationOpen: boolean
  setScreenCalibrationOpen: (open: boolean) => void
  setMachineFormActive: (active: boolean) => void
  setRegionPickOp: (op: RegionPickOp | null) => void
  setTabsFormActive: (active: boolean) => void
  setTabPlace: (v: UIState['tabPlace']) => void
  setHoldPreview: (v: UIState['holdPreview']) => void
  /** `side`: where the designer shows (formSide) — the left for a new clock from the tool list. */
  setClockPanelOpen: (open: boolean, side?: 'left' | 'right') => void
  setClockEdit: (clockId: string | null) => void
  // Close an open form and the clock designer, leaving the project panel with the selection's
  // Properties. They are really ONE mode in several fields, so a caller switching to "just show
  // me what is selected" clears them together: done by hand, clicking another object left the
  // clock designer open over it.
  closeDrawPanels: () => void
  // Everything on screen that is bound to the OPEN DOCUMENT — panels, forms and every path,
  // op or constraint id the UI is holding — closed or cleared, for a document swap. See
  // leaveDocument (io/projectLoad.ts).
  closeDocumentUi: () => void
  setHelpOpen: (open: boolean) => void
  setEscapementInfoOpen: (open: boolean) => void
  setClockInfoOpen: (open: boolean) => void
  setClockDraft: (spec: ClockSpec | null) => void
  setTracePreview: (preview: UIState['tracePreview']) => void
  setRequestEditOpId: (id: string | null) => void
  setHoverOpIds: (ids: string[]) => void
  setHoverPathIds: (ids: string[]) => void
  setActiveSheet: (c: Cell) => void
  setActiveTile: (k: number) => void
  setRequestEditPathId: (id: string | null) => void
  setRequestMachineForm: (form: string | null) => void
  setRequestTabsMode: (mode: 'tabs' | 'bridges' | null) => void
  flashProperties: () => void
  setStep: (step: Step, carryForm?: boolean) => void
  setSimView: (view: SimView) => void
  /** Opens a sheet; opened from another, closing it goes back there (closeSheet). Null puts
   *  every sheet away, as opening a form does. */
  setSheet: (sheet: SheetId | null) => void
  /** Closes the sheet on show: back to the one it was opened from, if any. */
  closeSheet: () => void
  /** The Tool library sheet, open on one of its tabs. */
  openLibrary: (tab: LibraryTab) => void
  setLibraryTab: (tab: LibraryTab) => void
  toggleSnap: () => void
  toggleMoveLock: () => void
  toggleAspectLock: () => void
  setActiveTool: (tool: ActiveTool, side?: 'left' | 'right') => void
  /** A tool picked on the rail or by its key: also puts away the shapes grid, the clock
   *  designer and the pickers, which would otherwise stay in the inspector over its options. */
  pickTool: (tool: ActiveTool, side?: 'left' | 'right') => void
  setConstrainMode: (mode: 'polar' | 'xy') => void
  setFocusConstraint: (id: string | null) => void
  setConstrainSubject: (ids: string[]) => void
  setHoverConstraint: (id: string | null) => void
  setShapeToolConfig: (config: ShapeToolConfig) => void
  // Drag out a shape from its CENTRE rather than corner-to-corner, and the
  // DEFAULT for the `fromCenter` each shape drawn from here is stamped with. A
  // tool mode rather than per-shape config: it changes what a drag MEANS, and it
  // means the same thing for every shape — so it is shown with the active shape
  // tool's own defaults, never on its own when no shape tool is in use.
  // Persisted, like the other drawing preferences — someone laying out
  // concentric work wants it to still be on tomorrow.
  shapeFromCenter: boolean
  setShapeFromCenter: (v: boolean) => void
  setLastShapeType: (type: ShapeType) => void
  setRailCollapsed: (collapsed: boolean) => void
  /** Switch the tool list to the half (Draw or CAM) a group is in. */
  showRailGroup: (key: string) => void
  setRailMode: (mode: RailMode) => void
  setRailView: (view: 'list' | 'tiles') => void
  setNarrowRailView: (view: 'list' | 'tiles') => void
  addDrillPoint: (pt: { x: number; y: number }) => void
  setDrillPoints: (pts: { x: number; y: number }[]) => void
  clearDrillPoints: () => void
  setPenCurveType: (type: PenCurveType) => void
  addPenNode: (node: PenNode) => void
  setPenNodes: (nodes: PenNode[]) => void
  clearPenNodes: () => void
  setNodeEditPathId: (id: string | null) => void
  setMeshAnim: (id: string | null) => void
  setClockAnim: (id: string | null) => void
  setClockLink: (id: string | null) => void
  setCornerPickSession: (id: string | null, baseD: string | null) => void
  setTreatedCorners: (idxs: number[]) => void
  toggleCorner: (idx: number) => void
  clearSelectedCorners: () => void
  toggleDarkMode: () => void
  setNodeEditUndoRedo: (undo: (() => void) | null, redo: (() => void) | null) => void
  setNodeEditHistoryFlags: (canUndo: boolean, canRedo: boolean) => void
}

/** Settings stored by an older build, read the way this one expects (see `version` below). */
export function migrateUI(persisted: unknown, version: number): UIState {
  const s = { ...(persisted as Record<string, unknown>) }
  if (version < 1) {
    s.railView = 'tiles'
    delete s.railOpen
  }
  if (version < 2) s.projectTab = 'program'
  // The tab follows the Draw / CAM switch since v3: start on the one that goes with it.
  if (version < 3) s.projectTab = s.railMode === 'cam' ? 'program' : 'objects'
  // 6: the tool list's groups no longer fold.
  if (version < 6) delete s.railOpenGroups
  return s as unknown as UIState
}

/** What is kept between visits — a deliberate whitelist: most of this store is session state, and
 *  some of it is functions (the node-edit undo/redo callbacks) that must not be serialised. A
 *  preference the user sets explicitly belongs here; darkMode was missing, so every reload
 *  snapped back to its default. The settings file is built from this list too (io/settingsFile),
 *  so a new one here travels, or is named there as one that should not. */
export const PERSISTED_UI_KEYS = [
  'penCurveType', 'lastShapeType', 'shapeFromCenter', 'darkMode',
  'railCollapsed', 'railMode', 'railView', 'narrowRailView', 'projectTab', 'programOpen', 'projectCollapsed',
  'simGcodeCollapsed', 'simPanelCollapsed',
  'moveLocked', 'moveLockedBeforeCam', 'aspectLocked',
  'gridLock', 'stockMarginMM', 'barMarginMM',
  'alignTo', 'alignAsBlock', 'distributeGapMM', 'sheetMarginMM',
] as const satisfies readonly (keyof UIState)[]

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
  step: 'design',
  simView: '3d',  // the carved stock first: what the job makes; 2D is one click away
  sheet: null,
  sheetBack: null,
  libraryTab: 'tools',
  snapEnabled: true,
  gridLock: null,
  toggleGridLock: (scale, units) => set((s) => ({ gridLock: s.gridLock ? null : gridSteps(scale, units, null) })),
  stockMarginMM: 10,
  barMarginMM: 2,
  moveLocked: false,
  aspectLocked: false,
  alignTo: 'selection',
  alignAsBlock: false,
  distributeGapMM: null,
  sheetMarginMM: 10,
  setAlignOptions: (o) => set(o),
  alignBlockerIds: [],
  setAlignBlockers: (ids) => set((s) => (ids.length === 0 && s.alignBlockerIds.length === 0 ? s : { alignBlockerIds: ids })),
  activeTool: 'select',
  stampIds: [],
  toggleStamp: (ids) => set((s) => s.activeTool === 'stamp'
    ? { activeTool: 'select', nodeEditPathId: null }
    : ids.length > 0 ? { activeTool: 'stamp', stampIds: ids, nodeEditPathId: null } : {}),
  constrainMode: 'xy',
  focusConstraintId: null,
  toolSide: 'left',
  constrainSubjectIds: [],
  hoverConstraintId: null,
  shapeToolConfig: DEFAULT_SHAPE_CONFIG,
  lastShapeType: 'rectangle',
  shapePickerOpen: false,
  setShapePickerOpen: (shapePickerOpen) => set({ shapePickerOpen }),
  railCollapsed: false,
  railMode: 'draw',
  moveLockedBeforeCam: null,
  railView: 'tiles',
  narrowRailView: 'list',
  pendingDrillPoints: [],
  penNodes: [],
  penCurveType: 'catmull-rom',
  nodeEditPathId: null,
  cornerPickPathId: null,
  cornerPickBaseD: null,
  selectedCorners: [],
  treatedCorners: [],
  darkMode: true,
  machineFormActive: false,
  regionPickOp: null,
  tabsFormActive: false,
  tabPlace: null,
  holdPreview: null,
  formOrigin: null,
  formSide: 'right',
  formDirty: false,
  openFormId: null,
  editOpId: null,
  tpView: { rapids: true, width: false, direction: false },
  setTpView: (patch) => set((st) => ({ tpView: { ...st.tpView, ...patch } })),
  simControls: true,
  setSimControls: (simControls) => set({ simControls }),
  sim3d: { axes: false, toolpaths: false, stock: true, tool: true, shapes: true, follow: false, heat: false },
  setSim3d: (patch) => set((st) => ({ sim3d: { ...st.sim3d, ...patch } })),
  sim2d: { toolpaths: true, shapes: true, heat: true, follow: false },
  setSim2d: (patch) => set((st) => ({ sim2d: { ...st.sim2d, ...patch } })),
  exportOpen: false,
  setExportOpen: (open) => set({ exportOpen: open }),
  clockPanelOpen: false,
  clockEditId: null,
  meshAnimPathId: null,
  clockAnimPathId: null,
  clockLinkPathId: null,
  helpOpen: false,
  helpMode: false,
  escapementInfoOpen: false,
  clockInfoOpen: false,
  clockDraft: null,
  feedsOpen: null,
  tracePreview: null,
  // The tab that goes with the tool list's half: Draw, the default, works on the Objects.
  projectTab: 'objects',
  programOpen: true,
  projectCollapsed: false,
  narrowPanel: 'left',
  narrowSimPanel: null,
  simGcodeCollapsed: false,
  simPanelCollapsed: false,
  requestEditOpId: null,
  hoverOpIds: [],
  hoverPathIds: [],
  activeSheet: STOCK_CELL,
  activeTile: 0,
  requestEditPathId: null,
  requestMachineForm: null,
  requestTabsMode: null,
  propertiesFlashSeq: 0,
  nodeEditUndo: null,
  nodeEditRedo: null,
  nodeEditCanUndo: false,
  nodeEditCanRedo: false,
  statusMessage: null,
  showStatus: (text, kind = 'info') =>
    set((s) => ({ statusMessage: { text, kind, seq: (s.statusMessage?.seq ?? 0) + 1 } })),
  clearStatus: () => set({ statusMessage: null }),
  pendingDxfImport: null,
  pendingSvgImports: [],
  setPendingDxfImport: (p) => set({ pendingDxfImport: p }),
  confirmDiscard: null,
  setConfirmDiscard: (request) => set({ confirmDiscard: request }),
  screenCalibrationOpen: false,
  setScreenCalibrationOpen: (open) => set({ screenCalibrationOpen: open }),
  setMachineFormActive: (active) => set(active ? { machineFormActive: true, formDirty: false } : { machineFormActive: false, formDirty: false, formOrigin: null }),
  setRegionPickOp: (op) => set({ regionPickOp: op }),
  setTabsFormActive: (active) => set(active ? { tabsFormActive: true } : { tabsFormActive: false, tabPlace: null, holdPreview: null }),
  setTabPlace: (v) => set(v ? { tabPlace: v } : { tabPlace: null, holdPreview: null }),
  setHoldPreview: (v) => set((s) => (v === null && s.holdPreview === null ? s : { holdPreview: v })),
  setFormDirty: (dirty) => set({ formDirty: dirty }),
  // Closing the designer always drops the edit target, so the next time it is
  // opened from the shapes grid it starts a NEW clock rather than silently
  // rewriting the last one.
  setClockPanelOpen: (open, side = 'right') => { if (open && !formMayClose()) return; set({ clockPanelOpen: open, ...(open ? { shapePickerOpen: false, machineFormActive: false, formDirty: false, formOrigin: null, formSide: side } : { clockEditId: null }) }) },
  setClockEdit: (clockId) => set({ clockEditId: clockId }),
  closeDrawPanels: () => set({
    machineFormActive: false, formDirty: false, formOrigin: null,
    clockPanelOpen: false, clockEditId: null,
    clockInfoOpen: false, clockDraft: null, tracePreview: null,
  }),
  closeDocumentUi: () => set({
    // Panels and forms (closeDrawPanels' set, plus the two it leaves alone).
    machineFormActive: false, formDirty: false, formOrigin: null,
    shapePickerOpen: false, clockPanelOpen: false, clockEditId: null, clockInfoOpen: false, clockDraft: null, tracePreview: null,
    tabsFormActive: false, tabPlace: null, holdPreview: null, escapementInfoOpen: false, feedsOpen: null,
    // Canvas modes working on a path of the outgoing document. Node edit is ABANDONED, not
    // committed — useNodeEditSession checks projectStore.documentEpoch before writing back.
    activeTool: 'select', nodeEditPathId: null,
    meshAnimPathId: null, clockAnimPathId: null, clockLinkPathId: null,
    cornerPickPathId: null, cornerPickBaseD: null, selectedCorners: [], treatedCorners: [],
    focusConstraintId: null, constrainSubjectIds: [], hoverConstraintId: null,
    pendingDrillPoints: [], penNodes: [],
    // Requests queued for a form to pick up — they name ops/paths of the old document.
    requestEditOpId: null, requestEditPathId: null, requestMachineForm: null,
    // The sheet on show is a cell of the OLD document's layout: kept, a project opened while
    // sheet 3 was showing opened on its own sheet 3 (or wherever that cell fell back to).
    activeSheet: STOCK_CELL,
    activeTile: 0,
  }),
  setHelpOpen: (open) => set({ helpOpen: open }),
  setHelpMode: (on) => set({ helpMode: on }),
  setEscapementInfoOpen: (open) => set({ escapementInfoOpen: open }),
  setClockInfoOpen: (open) => set({ clockInfoOpen: open }),
  setClockDraft: (spec) => set({ clockDraft: spec }),
  setTracePreview: (preview) => set({ tracePreview: preview }),
  setProjectTab: (projectTab) => set({ projectTab }),
  setProgramOpen: (open) => set({ programOpen: open }),
  setProjectCollapsed: (projectCollapsed) => set({ projectCollapsed }),
  setNarrowPanel: (side) => set((s) => (s.step === 'simulate' ? { narrowSimPanel: side } : { narrowPanel: side })),
  setSimGcodeCollapsed: (simGcodeCollapsed) => set({ simGcodeCollapsed }),
  setSimPanelCollapsed: (simPanelCollapsed) => set({ simPanelCollapsed }),
  setRequestEditOpId: (id) => set(id ? { requestEditOpId: id, formSide: 'right' } : { requestEditOpId: id }),
  setHoverOpIds: (ids) => set((s) => (ids.length === 0 && s.hoverOpIds.length === 0 ? s : { hoverOpIds: ids })),
  setHoverPathIds: (ids) => set((s) => (ids.length === 0 && s.hoverPathIds.length === 0 ? s : { hoverPathIds: ids })),
  setActiveSheet: (c) => set({ activeSheet: c }),
  setActiveTile: (k) => set({ activeTile: k }),
  setRequestEditPathId: (id) => set(id ? { requestEditPathId: id, formSide: 'right' } : { requestEditPathId: id }),
  setRequestMachineForm: (form) => set({ requestMachineForm: form }),
  setRequestTabsMode: (mode) => set({ requestTabsMode: mode }),
  flashProperties: () => set((s) => ({ propertiesFlashSeq: s.propertiesFlashSeq + 1 })),
  // Each step has its own form host, so an open form is put away on the way out (asked first
  // when changed). An OPERATION's form goes along between Design and Simulate: the next host
  // opens it again (requestEditOpId), so its settings can be tuned while the carve plays and
  // regenerating reloads the simulation (sim/simAutoReload). Simulate and Machine have no
  // drawing panels: those are put away too, so no canvas mode (tabs, region picking) stays
  // armed behind them.
  // `carryForm` false: something else is about to open there, which it would cover (goDesign).
  setStep: (step, carryForm = true) => {
    const ui = useUIStore.getState()
    if (step === ui.step || !formMayClose()) return
    const carry = carryForm && step !== 'machine' && ui.machineFormActive ? ui.editOpId : null
    set({ step, machineFormActive: false, formDirty: false, formOrigin: null, formSide: 'right', requestEditOpId: carry,
      ...(step === 'design' ? {} : { shapePickerOpen: false, clockPanelOpen: false, clockEditId: null, activeTool: 'select', nodeEditPathId: null, clockLinkPathId: null }) })
  },
  setSimView: (simView) => set({ simView }),
  setSheet: (sheet) => set((s) => ({ sheet, sheetBack: sheet && s.sheet && s.sheet !== sheet ? s.sheet : null })),
  closeSheet: () => set((s) => ({ sheet: s.sheetBack, sheetBack: null })),
  openLibrary: (tab) => set((s) => ({ sheet: 'tools', libraryTab: tab, sheetBack: s.sheet && s.sheet !== 'tools' ? s.sheet : null })),
  setLibraryTab: (tab) => set({ libraryTab: tab }),
  toggleSnap: () => set((s) => ({ snapEnabled: !s.snapEnabled })),
  toggleMoveLock: () => set((s) => ({ moveLocked: !s.moveLocked })),
  toggleAspectLock: () => set((s) => ({ aspectLocked: !s.aspectLocked })),
  setActiveTool: (tool, side = 'left') => set({ activeTool: tool, toolSide: side, nodeEditPathId: null, shapePickerOpen: false }),
  pickTool: (tool, side = 'left') => {
    // Something new to draw replaces what was being set up on the left.
    if ((tool === 'pen' || tool === 'text' || tool === 'constrain') && !closeStarted()) return
    set({ activeTool: tool, toolSide: side, nodeEditPathId: null, shapePickerOpen: false, clockPanelOpen: false, clockEditId: null })
  },
  setConstrainMode: (mode) => set({ constrainMode: mode }),
  setFocusConstraint: (id) => set({ focusConstraintId: id }),
  setConstrainSubject: (ids) => set({ constrainSubjectIds: ids }),
  setHoverConstraint: (id) => set({ hoverConstraintId: id }),
  setShapeToolConfig: (config) => set({ shapeToolConfig: config }),
  setMeshAnim: (id) => set({ meshAnimPathId: id, clockAnimPathId: null, clockLinkPathId: null }),
  setClockAnim: (id) => set({ clockAnimPathId: id, meshAnimPathId: null, clockLinkPathId: null }),
  setClockLink: (id) => set({ clockLinkPathId: id, meshAnimPathId: null, clockAnimPathId: null }),
  shapeFromCenter: false,
  setShapeFromCenter: (v) => set({ shapeFromCenter: v }),
  setLastShapeType: (type) => set({ lastShapeType: type }),
  setRailCollapsed: (railCollapsed) => set({ railCollapsed }),
  showRailGroup: (key) => set((s) => railModeChange(s, railModeOf(key))),
  setRailMode: (railMode) => set((s) => railModeChange(s, railMode)),
  setRailView: (railView) => set({ railView }),
  setNarrowRailView: (narrowRailView) => set({ narrowRailView }),
  addDrillPoint: (pt) => set((s) => ({ pendingDrillPoints: [...s.pendingDrillPoints, pt] })),
  setDrillPoints: (pts) => set({ pendingDrillPoints: pts }),
  clearDrillPoints: () => set({ pendingDrillPoints: [] }),
  setPenCurveType: (type) => set({ penCurveType: type }),
  addPenNode: (node) => set((s) => ({ penNodes: [...s.penNodes, node] })),
  setPenNodes: (nodes) => set({ penNodes: nodes }),
  clearPenNodes: () => set({ penNodes: [] }),
  setNodeEditPathId: (id) => set({ nodeEditPathId: id }),
  setCornerPickSession: (id, baseD) =>
    set({ cornerPickPathId: id, cornerPickBaseD: baseD, selectedCorners: [], treatedCorners: [] }),
  setTreatedCorners: (idxs) => set({ treatedCorners: idxs }),
  toggleCorner: (idx) =>
    set((s) => ({
      selectedCorners: s.selectedCorners.includes(idx)
        ? s.selectedCorners.filter((i) => i !== idx)
        : [...s.selectedCorners, idx],
    })),
  clearSelectedCorners: () => set({ selectedCorners: [] }),
  toggleDarkMode: () => set((s) => ({ darkMode: !s.darkMode })),
  setNodeEditUndoRedo: (undo, redo) => set({ nodeEditUndo: undo, nodeEditRedo: redo, nodeEditCanUndo: false, nodeEditCanRedo: false }),
  setNodeEditHistoryFlags: (canUndo, canRedo) => set({ nodeEditCanUndo: canUndo, nodeEditCanRedo: canRedo }),
    }),
    {
      name: 'freazykam-ui',
      // 1: the tool list opens as tiles, now its first and default view (it was the list).
      // 2: the right panel opens on its Program tab, now the default (it was Objects).
      // 6: the tool list's groups are always open; which ones were is dropped.
      version: 6,
      migrate: migrateUI,
      partialize: (s) => pick(s, PERSISTED_UI_KEYS),
    }
  )
)

/** Does the workspace show the 2D canvas right now? (Design, Simulate in 2D.) */
export function showsCanvas(s: { step: Step; simView: SimView }): boolean {
  return s.step === 'design' || (s.step === 'simulate' && s.simView === '2d')
}

/** May a part (or a tile's seam) be moved on the canvas, by mouse or keys? Only in Design: the 2D
 *  view in Simulate is for looking at the carve, and a press there selects, no more. */
export const partsMayMove = (s: { step: Step }): boolean => s.step === 'design'

/** Go to Design to open something there. False when the user kept a changed form: then nothing
 *  may open. An unchanged operation form is left behind, or it would open over the new thing;
 *  `carryForm` takes it along, for a visit that opens nothing. */
export function goDesign(carryForm = false): boolean {
  const ui = useUIStore.getState()
  if (ui.step !== 'design') ui.setStep('design', carryForm)
  return useUIStore.getState().step === 'design'
}

/** Forms whose every field applies as it is typed, or whose buttons act at once: they have nothing to lose. */
const LIVE_FORMS: ReadonlySet<string | null> = new Set(['doublesided', 'tiling', 'align'])
/** Something in the open form was changed: closing it asks first, until it is applied. */
export function markFormDirty(): void {
  const ui = useUIStore.getState()
  if (!ui.formDirty && !LIVE_FORMS.has(ui.openFormId)) ui.setFormDirty(true)
}

/** Back to a step that shows the drawing, from the Machine step — what an import or a
 *  project load does so the new paths are on screen. Design and Simulate stay. */
export function showDrawing() {
  const ui = useUIStore.getState()
  if (ui.step === 'machine') ui.setStep('design')
  if (ui.sheet) ui.setSheet(null)
}

/** Open a path tool's or an operation's form (tool list, selection bar, program): on the
 *  left when started from the tool list, else in the right panel. */
// Why a form may not open on this stock, or null. Set by workpieceStore, which this file cannot
// import (pathsStore imports this one, and the stock's store reaches pathsStore).
let formGate: (form: string) => string | null = () => null
export function setFormGate(gate: (form: string) => string | null) { formGate = gate }

export function openForm(form: string, from?: PickerPanel, side: 'left' | 'right' = 'right') {
  const shut = formGate(form)
  if (shut) { useUIStore.getState().showStatus(shut, 'warn'); return }
  if (!goDesign()) return
  const ui = useUIStore.getState()
  // The same form again is left as it is, unless it is an operation's, which a new one replaces.
  if (ui.machineFormActive && (ui.openFormId !== form || ui.editOpId) && !formMayClose()) return
  // Over a sheet (the project settings' Tabs… or Tiling…), the sheet goes: the form is under it.
  useUIStore.setState({ shapePickerOpen: false, clockPanelOpen: false, clockEditId: null, formOrigin: from ?? null, formSide: side, sheet: null, sheetBack: null })
  ui.setRequestMachineForm(form)
}

/** Put away the form or clock being started on the left, which stands in the tool list's
 *  place. False when the user keeps a changed form. What is open on the right stays. */
export function closeStarted(): boolean {
  const ui = useUIStore.getState()
  if (ui.formSide !== 'left') return true
  if (ui.machineFormActive) {
    if (!formMayClose()) return false
    ui.setMachineFormActive(false)
  }
  if (ui.clockPanelOpen) ui.setClockPanelOpen(false)
  return true
}

/**
 * May the open form be put away for something else? Yes when none is open or nothing in it
 * has been changed; when it has, the user is asked — a half-filled form used to vanish without
 * a word when Shapes or another tool was picked.
 */
export function formMayClose(): boolean {
  const ui = useUIStore.getState()
  if (!ui.machineFormActive || !ui.formDirty) return true
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true
  const ok = window.confirm('Close the open form? What you changed in it has not been applied.')
  if (ok) useUIStore.setState({ formDirty: false })
  return ok
}
