import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Wrench, Loader2, AlertCircle, Eye, EyeOff, Combine, GripVertical, Trash2, CircleSlash, Timer,
  ChevronDown, ChevronRight, Folder, FolderOpen, Pencil, Plus, RefreshCw, CircleCheck,
  SlidersHorizontal, ArrowUp, ArrowDown, Circle, CirclePlay,
} from 'lucide-react'
import { useTabStore } from '../store/tabStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { regenerateAll, regenerateOperation } from '../cam/regenerate'
import { openOperation, OP_TYPE_LABEL } from '../design/OpTags'
import { openContextMenu, RowMenuButton } from '../ui/contextMenu'
import { TOUCH_SLOP_PX } from '../canvas/useTouchInput'
import { openForm } from '../store/uiStore'
import { toolHues } from '../design/toolHue'
import { compactOpName, fmtMinSec } from '../design/format'
import { opSummary, toolChangeHow, type ProgramCtx } from '../design/programChecks'
import { OpGlyph } from '../icons/registry'
import { Button, Menu, cx, type MenuItem } from '../ui'
import { helpAttr } from '../help/helpTopics'
import { SectionHeader } from '../design/SectionHeader'
import { forStock, TOOLPATH_LIST } from '../design/AddToolpaths'
import { useToolpathStore, batchOf, pathIdsOf, nothingToCut, GCODE_IMPORT_TOOL_ID, type AnyOperation } from '../store/toolpathStore'
import { usePathsStore } from '../store/pathsStore'
import { useToolStore, type Tool } from '../store/toolStore'
import { useUIStore } from '../store/uiStore'
import { opColor } from '../colors'
import { toolRuns, startToolOf, sameOrder, reorderedFor, groupBySheet, batchGroups, type Run, type RunRow } from '../ops/operationsOrder'
import { movedIds, proposedOrder } from '../ops/safeOrder'
import { orderContextNow } from '../tools/programOrder'
import { useWorkpieceStore } from '../store/workpieceStore'
import { fmtDuration } from '../cam/opTime'
import { useOpRunTimes } from '../design/useOpRunTimes'
import { cellKey, sameCell, STOCK_CELL, type Cell, type Stock } from '../cam/sheets'
import { opSheet, sheetName, useActiveSheet } from '../canvas/useSheets'

// The PROGRAM list, the Program section of Design's project panel (design/LeftPanel), under
// the objects: one row per operation, in the order the machine will run them, each with its
// run time and its share of the job. It folds by its header; open, it also brings the
// toolpath filters and the cut order onto the canvas (useProgramShown).
// (It was a strip of chips under the canvas; on a real project with many toolpaths the
// chips shrank to icons and every time was a hover away, so it moved here, where a row
// has room to say it. The logic is the strip's — only the layout changed.)
//
// It is deliberately not the Objects list. That one is the document — chips sit where the edit
// happened, and reordering operations appends a new event rather than moving one. This
// list is the other ordering: `toolpathStore.operations`, which is what generateGcode
// walks. Dragging here reorders the program and records one `op.reorder` event; the chip
// that created the operation stays where it is in history.
//
// Tool runs are DERIVED — a run is a maximal stretch of consecutive same-tool ops, never
// a stored grouping. That matters: the ops list is flat and new operations append to the
// end, so a list can read A, B, A and cost three tool changes. A view that groups by tool
// id shows two tidy groups and hides the third change; this one draws what the machine
// actually does, which is also what "Group by tool" fixes.
//
// On a MULTI-SHEET job the list is folders, one per sheet (cam/sheets), because each sheet
// is its own file on the machine: what runs on a sheet is the SUBSEQUENCE of the program
// lying on it, so its tool runs and tool changes are counted inside its folder and never
// across a sheet boundary. A drag stays inside the folder it started in — the sheet an op
// cuts on is where it LIES, so dropping it in another folder could not move it there.
//
// Hovering a row, a run header or a folder header lights its source paths up on the
// canvas (`uiStore.hoverOpIds`, drawn by HoverHighlightLayer), so a toolpath can be found
// on a crowded drawing before it is clicked to edit.


// Same per-op icons as the operations menu and the timeline chips.

function toolLabel(toolId: string, tool: Tool | undefined): string {
  if (toolId === GCODE_IMPORT_TOOL_ID) return 'Imported G-code'
  if (!tool) return 'Unknown tool'
  return `${tool.name} Ø${tool.diameterMM}`
}

function moveOps(ids: string[], to: number): void {
  const ops = useToolpathStore.getState().operations
  const next = reorderedFor(ops, ids, to)
  if (!sameOrder(next, ops)) useToolpathStore.getState().reorderOperations(next)
}

/** An operation's right click: the row's own buttons, and what a click and a drag do. */
function opMenuItems(op: AnyOperation, tool: Tool | undefined, rename: () => void): MenuItem[] {
  const store = useToolpathStore.getState()
  const i = store.operations.findIndex((o) => o.id === op.id)
  const last = store.operations.length - 1
  return [
    { kind: 'label', label: compactOpName(op, tool) },
    { label: 'Edit…', icon: <SlidersHorizontal size={14} />, onSelect: () => openOperation(op) },
    { label: 'Rename', icon: <Pencil size={14} />, onSelect: rename },
    { label: 'Regenerate', icon: <RefreshCw size={14} />, disabled: op.status === 'generating', onSelect: () => void regenerateOperation(op.id) },
    { label: op.visible ? 'Hide' : 'Show', icon: op.visible ? <EyeOff size={14} /> : <Eye size={14} />,
      title: op.visible ? 'Exclude from exported G-code' : 'Include in exported G-code', onSelect: () => store.toggleVisibility(op.id) },
    { kind: 'separator' },
    { label: 'Cut earlier', icon: <ArrowUp size={14} />, disabled: i <= 0, onSelect: () => moveOps([op.id], i - 1) },
    { label: 'Cut later', icon: <ArrowDown size={14} />, disabled: i < 0 || i >= last, onSelect: () => moveOps([op.id], i + 2) },
    { kind: 'separator' },
    { label: 'Delete', icon: <Trash2 size={14} />, danger: true, onSelect: () => store.deleteOperation(op.id) },
  ]
}

// Imported G-code has no editable form, so its chip carries what the (now retired)
// Paths-panel info block showed: which file it came from and how much motion it holds.
function gcodeDetail(op: AnyOperation): string | null {
  if (op.type !== 'gcode') return null
  const cut = op.segments.filter((seg) => !seg.rapid).length
  const rapid = op.segments.length - cut
  return `${op.filename} — ${cut.toLocaleString()} cut, ${rapid.toLocaleString()} rapid moves (read-only)`
}

/**
 * How long each operation runs (`cam/opTime.ts`), recomputed once edits settle.
 *
 * Writing and parsing the whole program costs 5–40 ms on the largest projects measured,
 * which is nothing once but a lot to pay on every store write while a batch Generate is
 * landing one op after another — so it waits for the program to stop changing. Keyed on
 * everything the estimate reads: the ops, the tools, the post-processor, and the machine
 * settings auto-feeds computes from.
 */

// One line per fact, worst news first. A failure is the reason someone hovers a ringed
// row, so it leads and says what it costs — an errored op has no segments, and
// generateGcode only emits ops that are 'done', so it is silently absent from the
// exported program rather than cutting anything.
function opTitle(op: AnyOperation, noCut: boolean, timeS: number | undefined, share: number): string {
  return [
    op.status === 'error'
      ? `⚠ Failed to generate: ${op.errorMessage ?? 'unknown error'}\nThis operation is NOT in the exported G-code.`
      : null,
    op.status === 'needs-update' ? '⚠ Needs regenerating — excluded from the exported G-code until you do.' : null,
    !op.visible ? 'Hidden — excluded from the exported G-code.' : null,
    // Not a failure, and it must not read as one: thin shapes leave the end mill nothing
    // the V-bit has not already cut (a pocket's clearing half, nothing its finishing tool
    // does not), so the op is empty by design.
    noCut ? `Nothing to cut — the ${op.type === 'pocket' ? 'finishing tool' : 'V-bit'} clears this completely, so it is left out of the G-code and its tool is never called for.` : null,
    op.name,
    gcodeDetail(op),
    // Timed like the export dialog's total it adds up to — by the machine's planner
    // (Machine Motion settings) — with no time for tool changes.
    timeS !== undefined && timeS > 0 ? `${fmtDuration(timeS)} to run — ${Math.round(share * 100)}% of the program` : null,
    'Click to edit · Drag to reorder · Shift-click to hide · ✎ to rename',
  ].filter(Boolean).join('\n')
}

const pct = (share: number) => (share > 0 && share < 0.005 ? '<1%' : `${Math.round(share * 100)}%`)

// Row controls: in the row's own space (a list has the width a strip did not), shown on
// hover — in place of the row's time, which hides meanwhile so the buttons can be big
// enough and far enough apart to hit (still in the tooltip and the totals). Their press stops there — the row itself is a drag handle, and grabbing the
// eye must not start a reorder.
function RowButton({ title, onClick, className, children }: {
  title: string; onClick: () => void; className: string; children: React.ReactNode
}) {
  return (
    <button title={title}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => { e.stopPropagation(); e.preventDefault() }}
      onClick={(e) => { e.stopPropagation(); onClick() }}
      className={`flex items-center justify-center w-6 h-6 rounded flex-shrink-0 text-tertiary ${className}`}>
      {children}
    </button>
  )
}

// The selection as a Set, once per selectedIds array, shared by every row's selector.
const selectedSets = new WeakMap<string[], Set<string>>()
function selectedSet(ids: string[]): Set<string> {
  let set = selectedSets.get(ids)
  if (!set) { set = new Set(ids); selectedSets.set(ids, set) }
  return set
}
/** An operation counts as SELECTED when every path it cuts is — which is exactly what
 *  clicking its row does. Its buttons then stay up: a tablet has no hover to show them. */
function opSelected(op: AnyOperation, selectedIds: string[]): boolean {
  const ids = pathIdsOf(op)
  if (ids.length === 0) return false
  const sel = selectedSet(selectedIds)
  return ids.every((id) => sel.has(id))
}

/** The press handlers of what a drag moves (`beginDrag`). */
type Grab = { onPointerDown: (e: React.PointerEvent) => void; onMouseDown: (e: React.MouseEvent) => void }

/** What a finger drags by: anywhere else on the row it scrolls the list. A mouse drags by the
 *  whole row, so a header without a grip of its own shows one on a touch screen only. */
function Grip({ touchOnly = false }: { touchOnly?: boolean }) {
  return (
    <span data-grip className={cx('flex-shrink-0 self-stretch items-center justify-center touch:w-8 touch-none text-icon', touchOnly ? 'hidden touch:flex' : 'flex')}>
      <GripVertical size={14} className="opacity-40 group-hover:opacity-100 touch:opacity-100" />
    </span>
  )
}

/** A row with another place in the order being looked at. */
const MOVED = 'outline outline-1 -outline-offset-1 outline-tint-select-fg'

const changeCount = (n: number) => `${n} tool change${n === 1 ? '' : 's'}`

/** Where an operation stands in the simulation's playback. */
export type PlayState = 'done' | 'now' | 'next'

/**
 * The list in the Simulate step (design/SimulatePanel): the same program, sorted, folded,
 * hidden and deleted the same way (the simulation reloads itself, sim/simAutoReload), but
 * each row shows where the playback is, a click goes to the operation in the playback
 * rather than opening its form, and the form opens from the row's sliders button.
 */
export interface ProgramPlay {
  /** Undefined for an operation the loaded program does not run (hidden, or not generated). */
  stateOf: (opId: string) => PlayState | undefined
  seek: (opId: string) => void
}

function PlayIcon({ state, color }: { state: PlayState | undefined; color: string }) {
  const cls = 'flex-shrink-0'
  if (state === 'done') return <CircleCheck size={14} className={cx(cls, 'text-icon')} />
  if (state === 'now') return <CirclePlay size={14} className={cls} style={{ color }} />
  return <Circle size={14} className={cx(cls, 'text-tertiary')} />
}

function OpRow({ op, stage, sheet, dragging, moved, noCut, timeS, share, onGrab, onHover, summary, tool, play }: {
  /** In Simulate: where this operation stands in the playback (see ProgramPlay). */
  play?: { state: PlayState | undefined }
  op: AnyOperation
  /** The grey line under the name: how it cuts and how deep (design/programChecks). */
  summary: string
  tool: Tool | undefined
  /** Which half of a two-tool operation this row is. The buttons act on the whole operation, so the
   *  finishing row carries them; the roughing row has Delete alone. */
  stage?: 'rough' | 'finish'
  /** Its sheet's key — a drag only drops among rows of the sheet it started on. */
  sheet: string
  /** Pointer in (the op's id, to light its paths up on the canvas) or out ([]). */
  onHover: (ids: string[]) => void
  dragging: boolean
  /** It has another place in the order being looked at. */
  moved: boolean
  /** Generated to nothing because its linked half cuts it all — see `nothingToCut`. */
  noCut: boolean
  /** Estimated run time, when the op is in the program and it has been worked out. */
  timeS: number | undefined
  /** That time as a fraction of the whole program's. */
  share: number
  onGrab: Grab
}) {
  const color = opColor(op)
  // A hidden operation is not just dimmed on the canvas — generateGcode skips it, so it
  // is missing from the exported program. Faded and dashed so that reads at a glance.
  const hidden = !op.visible
  const ring = op.status === 'error' ? 'ring-1 ring-danger/70' : op.status === 'needs-update' ? 'ring-1 ring-warn/70' : ''
  const timed = timeS !== undefined && timeS > 0
  const selected = usePathsStore((s) => opSelected(op, s.selectedIds))
  // RENAMING, in place. The name is what the G-code calls this section (its `=== name ===`
  // comment, and the "Op 3 of 7: name" a controller displays while it runs), so a name the
  // operator recognises is worth having. One recorded step (updateOperation), nothing
  // regenerated; a blank or unchanged name changes nothing.
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(op.name)
  const commitName = () => {
    setRenaming(false)
    const name = draft.trim()
    if (name && name !== op.name) useToolpathStore.getState().updateOperation(op.id, { name, nameIsCustom: true })
  }
  const openMenu = (e: React.MouseEvent) =>
    openContextMenu(e, opMenuItems(op, tool, () => { setDraft(op.name); setRenaming(true) }), 'Operation')
  return (
    <div data-op-id={op.id} data-sheet={sheet} {...(renaming ? {} : onGrab)} title={renaming ? undefined : opTitle(op, noCut, timeS, share)}
      onContextMenu={renaming ? undefined : openMenu}
      onMouseEnter={() => onHover([op.id])} onMouseLeave={() => onHover([])}
      className={cx(
        'group relative flex items-center gap-1.5 pl-1 pr-2 h-[42px] touch:h-12 rounded-md border cursor-grab active:cursor-grabbing',
        selected || play?.state === 'now' ? 'bg-hover' : 'border-transparent hover:bg-hover/60',
        hidden && !selected && 'border-dashed !border-default',
        dragging && 'opacity-30', ring, moved && MOVED,
      )}
      style={selected ? { borderColor: color } : undefined}>
      <Grip />
      {stage !== 'rough' ? (
        <RowButton title={hidden ? 'Show — include in exported G-code' : 'Hide — exclude from exported G-code'}
          onClick={() => useToolpathStore.getState().toggleVisibility(op.id)} className="hover:text-primary">
          {hidden ? <EyeOff size={15} /> : <Eye size={15} />}
        </RowButton>
      ) : <span className="w-6 flex-shrink-0" />}
      {play && <PlayIcon state={play.state} color={color} />}
      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: color }} />
      <span className={cx('flex-1 min-w-0 flex flex-col ml-1', hidden ? 'opacity-50' : noCut ? 'opacity-60' : '')}>
        {renaming ? (
          // The row is a drag handle and a click opens the form: the field keeps both to itself.
          <input autoFocus value={draft} aria-label="Toolpath name"
            onChange={(e) => setDraft(e.target.value)}
            onFocus={(e) => e.target.select()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') commitName()
              else if (e.key === 'Escape') { setDraft(op.name); setRenaming(false) }
            }}
            onBlur={commitName}
            className="min-w-0 px-1 h-5 rounded border border-strong bg-app text-body text-primary focus:outline-none" />
        ) : (
          <span className={cx('truncate text-body', selected ? 'text-primary font-semibold' : 'text-primary')}>
            {stage === 'rough' ? 'Roughing · ' : stage === 'finish' ? 'Finishing · ' : ''}{compactOpName(op, tool)}
          </span>
        )}
        <span className="truncate text-[11px] text-tertiary">{summary}</span>
      </span>
      {op.status === 'generating' && <Loader2 size={12} className="animate-spin text-tertiary flex-shrink-0" />}
      {op.status === 'needs-update' && <AlertCircle size={12} className="text-warn flex-shrink-0" />}
      {op.status === 'error' && <AlertCircle size={12} className="text-danger flex-shrink-0" />}
      {noCut && <CircleSlash size={12} className="text-tertiary flex-shrink-0" />}
      {timed && (
        <span className="flex-shrink-0 font-mono text-[12px] tabular text-secondary group-hover:hidden">
          {fmtMinSec(timeS)}
        </span>
      )}
      <span className={renaming ? 'hidden' : 'hidden group-hover:flex items-center gap-1'}>
        {/* In Simulate a click goes to the operation in the playback, so the form has a button. */}
        {stage !== 'rough' && play && op.type !== 'gcode' && (
          <RowButton title={`Edit "${op.name}" — its settings open in this panel's place, the simulation stays in view`}
            onClick={() => openOperation(op)} className="hover:text-primary">
            <SlidersHorizontal size={14} />
          </RowButton>
        )}
        {stage !== 'rough' && (
          <RowButton title="Rename — the name the G-code and the machine's display show for this toolpath"
            onClick={() => { setDraft(op.name); setRenaming(true) }} className="hover:text-primary">
            <Pencil size={14} />
          </RowButton>
        )}
        <RowButton title={`Delete "${op.name}"${stage ? ' — roughing and finishing both' : ''}`} onClick={() => useToolpathStore.getState().deleteOperation(op.id)}
          className="hover:text-danger">
          <Trash2 size={14} />
        </RowButton>
      </span>
      {!renaming && <RowMenuButton onOpen={openMenu} />}
    </div>
  )
}

export default function ToolpathsPanel({ open: openProp = true, onToggle, play, headless = false }: {
  open?: boolean; onToggle?: () => void; play?: ProgramPlay
  /** Without its own header: Design's project panel shows it under its Program tab, whose
   *  tab bar names it and holds Regenerate all. Always open, filling what it is given. */
  headless?: boolean
}) {
  const open = headless || openProp
  const operations = useToolpathStore((s) => s.operations)
  const tools = useToolStore((s) => s.tools)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const units = useWorkpieceStore((s) => s.units)
  const tabs = useTabStore((s) => s.tabs)
  const toolChangeGcode = usePostProcessorStore((s) => s.profiles.find((p) => p.id === s.activeId)?.toolChangeGcode ?? '')
  const paths = usePathsStore((s) => s.paths)
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  const doubleSided = useWorkpieceStore((s) => s.doubleSided)
  const tiling = useWorkpieceStore((s) => s.tiling)
  const { cells, cell: activeCell } = useActiveSheet()

  const ctx: ProgramCtx = {
    thicknessMM, units,
    tabsOn: (id) => tabs.reduce((n, t) => n + (t.pathId === id ? 1 : 0), 0),
  }
  const hueOf = toolHues(operations)
  const listRef = useRef<HTMLDivElement>(null)
  // Gesture state in a ref (the window listeners read it mid-drag), mirrored into state
  // only for what has to re-render: the ghosted source rows and the drop indicator.
  const dragRef = useRef<{ ids: string[]; sheet: string; startY: number; moved: boolean; to: number
    /** The finger or mouse that pressed; any other is ignored. */
    pointer: number; touch: boolean
    /** A finger beside the grip: it can tap, but travel is the list scrolling. */
    tapOnly: boolean } | null>(null)
  const [draggingIds, setDraggingIds] = useState<string[]>([])
  const [dropY, setDropY] = useState<number | null>(null)
  // Two-click confirm for deleting a whole run — one row's × is cheap to undo, several
  // operations at once is worth a second of thought. Keyed by sheet and run index; cleared
  // on a timer so a stray click doesn't leave the list armed.
  const [confirmRun, setConfirmRun] = useState<string | null>(null)
  useEffect(() => {
    if (confirmRun === null) return
    const t = setTimeout(() => setConfirmRun(null), 3000)
    return () => clearTimeout(t)
  }, [confirmRun])
  // Folded sheets, by cell key. View state only — a fold changes nothing in the program.
  const [folded, setFolded] = useState<Set<string>>(() => new Set())
  const toggleFold = (key: string) => setFolded((f) => {
    const n = new Set(f)
    if (n.has(key)) n.delete(key); else n.add(key)
    return n
  })

  // The canvas highlight follows the pointer — but not through a drag, where it would
  // flicker over every row passed, and never outlives the list (a click opens a form).
  const hover = (ids: string[]) => { if (!dragRef.current?.moved) useUIStore.getState().setHoverOpIds(ids) }
  useEffect(() => () => useUIStore.getState().setHoverOpIds([]), [])

  const runTimes = useOpRunTimes(operations, tools)
  // Only for an op still in the state it was timed in: one being regenerated has no
  // honest time until the next estimate lands.
  const timeOf = (op: AnyOperation) => (op.status === 'done' && op.visible ? runTimes.total.get(op.id) : undefined)
  // A two-tool operation's time, split between its rows at the tool change.
  const rowTimeOf = ({ op, stage }: RunRow) => {
    const t = timeOf(op)
    if (t === undefined || !stage) return t
    const rough = runTimes.rough.get(op.id) ?? 0
    return stage === 'rough' ? rough : t - rough
  }
  const totalTimeS = [...runTimes.total.values()].reduce((a, b) => a + b, 0)
  const shareOf = (row: RunRow) => (totalTimeS > 0 ? (rowTimeOf(row) ?? 0) / totalTimeS : 0)

  const stock: Stock = { widthMM, heightMM }
  const pathById = new Map(paths.map((p) => [p.id, p]))
  const cellOf = (op: AnyOperation) => opSheet(op, pathById, stock)
  const doc = [operations, paths, tools, thicknessMM, widthMM, heightMM, doubleSided, tiling]
  // The order Group by tool offers (ops/safeOrder), or null: nothing to offer, so no button. Not
  // while anything generates, when it would be worked out again at every toolpath that lands.
  const busy = operations.some((o) => o.status === 'generating')
  const offer = useMemo(() => (busy ? null : proposedOrder(operations, orderContextNow())), [busy, ...doc]) // eslint-disable-line react-hooks/exhaustive-deps
  // Looked at before it is applied: the list shows the offer's own rows, the program is as it
  // was. Held by the offer it was opened on, so any change to the program closes it.
  const [lookedAt, setLookedAt] = useState<typeof offer>(null)
  const preview = offer && lookedAt === offer ? offer : null
  const moved = useMemo(() => (preview ? movedIds(operations, preview.ops) : new Set<string>()), [preview, operations])
  const shown = preview?.ops ?? operations
  const sheets = groupBySheet(shown, cellOf, cells, cellKey)
  const foldered = sheets.length > 1
  const sheetNumber = (c: Cell) => cells.findIndex((x) => sameCell(x, c))

  // Tool changes are per sheet — each sheet is its own file, so the last tool of one is
  // never "changed" into the first of the next.
  const changesIn = (ops: AnyOperation[]) => Math.max(0, toolRuns(ops).length - 1)
  const toolChanges = sheets.reduce((n, g) => n + changesIn(g.ops), 0)
  const staleCount = operations.filter((o) => o.status === 'needs-update').length
  const indexOf = (id: string) => operations.findIndex((o) => o.id === id)

  // Drop position from the pointer: among the rows of the dragged sheet only, the first
  // row whose midpoint is below the cursor — returned as an index into the WHOLE program
  // (what reorderedFor moves within), plus the y to draw the indicator at (list-relative,
  // so it follows scroll).
  //
  // The y needs a correction at run boundaries. Tool-change markers are DERIVED from the
  // resulting order, so one sitting in the gap now is not necessarily where it will be
  // after the drop: dropping an A-tool op into the A|B gap joins it to run A, and the
  // marker ends up BELOW it. Drawing the indicator at the next row's top edge — past the
  // marker — promises a landing spot on the wrong side of it. So once the index is known,
  // place the line on the side of the marker the operation will actually land.
  const dropAt = (clientY: number, sheet: string, dragged?: { startTool: string; endTool: string }): { index: number; y: number } => {
    const list = listRef.current
    if (!list) return { index: operations.length, y: 0 }
    const rows = Array.from(list.querySelectorAll<HTMLElement>(`[data-op-id][data-sheet="${sheet}"]`))
    if (rows.length === 0) return { index: -1, y: 0 }
    const box = list.getBoundingClientRect()
    const rel = (clientEdge: number) => clientEdge - box.top + list.scrollTop

    let at = rows.length
    let y = 0
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect()
      if (clientY < r.top + r.height / 2) { at = i; y = rel(r.top) - 2; break }
    }
    if (at === rows.length) y = rel(rows[rows.length - 1].getBoundingClientRect().bottom) + 2
    // Between the two rows of one operation is not a place in the program: above both is.
    if (at > 0 && at < rows.length && rows[at].dataset.opId === rows[at - 1].dataset.opId) {
      at--
      y = rel(rows[at].getBoundingClientRect().top) - 2
    }
    const below = rows[at]?.dataset.opId
    // A folded run's line stands for all its rows: what is above a drop below it is its last.
    const above = rows[at - 1] && (rows[at - 1].dataset.lastOpId ?? rows[at - 1].dataset.opId)
    const index = below ? indexOf(below) : indexOf(above!) + 1

    const aboveTool = above ? operations[indexOf(above)]?.toolId : undefined
    const belowOp = below ? operations[indexOf(below)] : undefined
    const belowTool = belowOp && startToolOf(belowOp)
    if (dragged && aboveTool && belowTool && aboveTool !== belowTool) {
      const marker = list.querySelector<HTMLElement>(`[data-boundary="${below}"]`)
      if (marker) {
        const m = marker.getBoundingClientRect()
        // Same tool as the run above → it joins that run, before the marker.
        if (dragged.startTool === aboveTool) y = rel(m.top) - 2
        // Neither side's tool → it becomes a run of its own and the one marker becomes
        // two, with the operation between them. The marker's middle is that spot.
        else if (dragged.endTool !== belowTool) y = rel(m.top + m.height / 2)
        // Same tool as the run below → after the marker, where the row edge already put it.
      }
    }
    return { index, y }
  }

  // One handler for every grab: a row drags itself, a run header its whole block.
  const beginDrag = (ids: string[], sheet: string): Grab => ({
    // The press must not take the keyboard from the drawing, nor start a text selection.
    onMouseDown: (e) => { if (e.button === 0) e.preventDefault() },
    onPointerDown: (e) => grab(ids, sheet, e),
  })
  const grab = (ids: string[], sheet: string, e: React.PointerEvent) => {
    if (e.button !== 0 || dragRef.current || preview) return
    // Shift-click (or Alt-click) is the fast path for hiding — one event for the whole
    // grabbed set, so shift-clicking a run header toggles that tool's work in a single step.
    if (e.shiftKey || e.altKey) {
      const ops = useToolpathStore.getState().operations.filter((o) => ids.includes(o.id))
      if (ops.length > 0) useToolpathStore.getState().setOperationsVisible(ids, !ops.every((o) => o.visible))
      return
    }
    const touch = e.pointerType === 'touch'
    dragRef.current = { ids, sheet, startY: e.clientY, moved: false, to: -1, pointer: e.pointerId, touch,
      tapOnly: touch && !(e.target as Element).closest('[data-grip]') }
  }

  // The window listeners are added once; what they call from this render is read through
  // a ref. With no dependency array they were removed and re-added on every render —
  // and a drag re-renders on every mousemove (setDropY).
  const liveRef = useRef({ dropAt, moveOps, play })
  liveRef.current = { dropAt, moveOps, play }
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || e.pointerId !== d.pointer) return
      // 4 px of travel separates a drag from a click, same threshold the canvas uses. A finger
      // is less steady (canvas/useTouchInput).
      if (!d.moved && Math.abs(e.clientY - d.startY) < (d.touch ? TOUCH_SLOP_PX : 4)) return
      if (d.tapOnly) { dragRef.current = null; return }
      if (!d.moved) { d.moved = true; setDraggingIds(d.ids); useUIStore.getState().setHoverOpIds([]) }
      const ops = useToolpathStore.getState().operations.filter((o) => d.ids.includes(o.id))
      const { index, y } = liveRef.current.dropAt(e.clientY, d.sheet,
        ops.length > 0 ? { startTool: startToolOf(ops[0]), endTool: ops[ops.length - 1].toolId } : undefined)
      d.to = index
      setDropY(index >= 0 ? y : null)
    }
    const drop = () => { dragRef.current = null; setDraggingIds([]); setDropY(null) }
    // The browser took the finger to scroll with, or the system did: nothing moves.
    const onCancel = (e: PointerEvent) => { if (e.pointerId === dragRef.current?.pointer) drop() }
    const onUp = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || e.pointerId !== d.pointer) return
      drop()
      if (d.moved) {
        if (d.to >= 0) liveRef.current.moveOps(d.ids, d.to)
        return
      }
      // In Simulate a click goes to the operation in the playback (a run header: its first).
      const playing = liveRef.current.play
      if (playing) { playing.seek(d.ids[0]); return }
      // No travel: a plain click. Select the paths the operation is built from — so the
      // canvas shows WHICH geometry this row cuts — and open its edit form.
      //
      // A FINGER's first tap only selects: the form replaces this list, and a finger has no
      // hover to show first which paths the row cuts. A second tap opens the form.
      //
      // The whole BATCH's paths, not this one operation's. This list is the program, so
      // it draws a row per operation, but the form the click opens edits every operation
      // the same Generate click made (`batchOf`) — and ProfileForm and DrillForm read
      // their path list back OUT of the selection, where one member's path would read as
      // "the other four were taken away".
      const ops = useToolpathStore.getState().operations
      const op = ops.find((o) => o.id === d.ids[0])
      if (!op) return
      if (d.touch && !opSelected(op, usePathsStore.getState().selectedIds)) {
        const live = new Set(usePathsStore.getState().paths.map((p) => p.id))
        const ids = [...new Set(batchOf(op, ops).flatMap(pathIdsOf))].filter((id) => live.has(id))
        if (ids.length > 0) { usePathsStore.getState().setSelectedIds(ids); return }
      }
      // The form opens in this panel's place; its × comes back to the list.
      openOperation(op)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
  }, [])

  if (operations.length === 0) {
    return (
      <div className={cx('flex flex-col min-h-0', open && 'flex-1')}>
        {!headless && <ProgramHeader ops={0} tools={0} open={open} onToggle={onToggle} />}
        {open && <div className={cx('px-3 pb-3', headless && 'pt-2 overflow-y-auto')}>
          <p className="text-label text-tertiary px-1 pb-2">
            No toolpaths yet. Select an object and pick a toolpath in the tool list{headless ? ', or + above' : ''}.
          </p>
        </div>}
      </div>
    )
  }

  // One sheet's tool runs, as bands with tool-change markers between them.
  const renderRuns = (runs: Run[], sheet: string) => runs.map((run, ri) => {
    const tool = tools.find((t) => t.id === run.toolId)
    // Hide, delete and the block drag act on whole operations, so a roughing row is left to
    // the run its operation finishes in: deleting "all on the 6 mm" must not take a 3D
    // profile's finish with it. A run of nothing but roughing can still be dragged.
    const own = run.rows.filter((r) => r.stage !== 'rough').map((r) => r.op)
    const runIds = own.map((o) => o.id)
    const rowIds = run.rows.map((r) => r.op.id)
    const grabIds = runIds.length > 0 ? runIds : rowIds
    const runVisible = own.every((o) => o.visible)
    const runTimeS = run.rows.reduce((t, r) => t + (rowTimeOf(r) ?? 0), 0)
    const n = own.length
    const confirmKey = `${sheet}:${ri}`
    // Folded runs, by sheet and tool: view state only, like a folded sheet. Keyed by the
    // tool rather than the run's place, so a fold survives a reorder; two runs of one tool
    // fold together.
    const foldKey = `run:${sheet}|${run.toolId}`
    const runOpen = !folded.has(foldKey)
    const rowCount = run.rows.length
    return (
      <div key={`${run.toolId}-${ri}`}>
        {/* Tool change between runs — at full weight because it is the expensive thing in
            the program, and the count of them is what reordering is usually trying to
            reduce. Named by the run's first op, which is how dropAt finds it. */}
        {ri > 0 && (
          <div data-boundary={run.rows[0].stage === 'finish' ? undefined : run.rows[0].op.id}
            title={`Tool change → ${toolLabel(run.toolId, tool)}\n${changeHow.manual ? 'The program stops; change the bit and carry on.' : 'The machine changes the tool itself (M6).'}`}
            className="flex items-center gap-2 h-7 my-1 px-2 text-label text-secondary">
            <Wrench size={13} className="text-icon flex-shrink-0" />
            <span className="truncate">Tool change · {changeHow.short}</span>
          </div>
        )}
        <div className="relative rounded-lg bg-raised border border-subtle pl-2 pr-1 py-1 overflow-hidden">
          <span className="absolute left-0 top-0 bottom-0 w-[3px]" style={{ background: hueOf(run.toolId) }} />
          {/* The run header drags the whole block — moving a tool's worth of work is the
              common case, and doing it row by row would pass through orders with MORE
              tool changes than either end state. */}
          <div {...beginDrag(grabIds, sheet)}
            onMouseEnter={() => hover(rowIds)} onMouseLeave={() => hover([])}
            title={`${toolLabel(run.toolId, tool)} — drag to move ${n === 0 ? 'the 3D profile it roughs for' : `all ${n} operation${n === 1 ? '' : 's'}`}`}
            className="group/run flex items-center gap-1.5 h-8 pl-0.5 pr-0.5 cursor-grab active:cursor-grabbing">
            <Grip touchOnly />
            {/* Its own button: a click on the header opens the first operation's form. */}
            <RowButton title={runOpen ? `Fold — hide the ${rowCount} row${rowCount === 1 ? '' : 's'} on this tool` : `Unfold — show the ${rowCount} row${rowCount === 1 ? '' : 's'} on this tool`}
              onClick={() => toggleFold(foldKey)} className="!w-5 hover:text-primary">
              {runOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </RowButton>
            <span className="flex-1 min-w-0 truncate text-body">
              <span className="font-semibold text-primary">{run.toolId === GCODE_IMPORT_TOOL_ID ? 'Imported G-code' : tool?.name ?? 'Unknown tool'}</span>
              {tool && <span className="ml-1.5 font-mono text-label text-tertiary">Ø{tool.diameterMM}</span>}
            </span>
            {n > 0 && <span className="hidden group-hover/run:flex touch:flex items-center gap-1.5 mr-1.5">
              {/* One event for the whole run rather than one per operation. */}
              <RowButton title={runVisible ? `Hide all ${n} — excluded from exported G-code` : `Show all ${n}`}
                onClick={() => useToolpathStore.getState().setOperationsVisible(runIds, !runVisible)}
                className="hover:text-tint-select-fg">
                {runVisible ? <Eye size={15} /> : <EyeOff size={15} />}
              </RowButton>
            </span>}
            {n > 0 && <RowButton
              title={confirmRun === confirmKey ? `Click again to delete all ${n} operation${n === 1 ? '' : 's'}` : `Delete all ${n} operation${n === 1 ? '' : 's'} on this tool`}
              onClick={() => {
                if (confirmRun !== confirmKey) { setConfirmRun(confirmKey); return }
                setConfirmRun(null)
                useToolpathStore.getState().deleteOperations(runIds)
              }}
              className={confirmRun === confirmKey ? '!flex !text-white bg-danger-fill' : 'hidden group-hover/run:flex touch:flex hover:text-danger'}>
              <Trash2 size={15} />
            </RowButton>}
            {runTimeS > 0 && (
              <span className={cx('flex-shrink-0 font-mono text-[12px] tabular text-secondary pr-1.5', n > 0 && 'group-hover/run:hidden')}
                title={`${fmtDuration(runTimeS)} on this tool — ${pct(runTimeS / totalTimeS)} of the program`}>
                {fmtMinSec(runTimeS)}
              </span>
            )}
          </div>
          {/* Folded: one line in the rows' place. It carries the run's first and last
              operation, so a drop above its middle lands before the run and one below it
              after (dropAt reads data-last-op-id), as it would with the rows showing. */}
          {!runOpen && (
            <div data-op-id={run.rows[0].op.id} data-last-op-id={run.rows[rowCount - 1].op.id} data-sheet={sheet}
              onClick={() => toggleFold(foldKey)}
              onMouseEnter={() => hover(rowIds)} onMouseLeave={() => hover([])}
              title="Click to unfold"
              className="flex items-center gap-1.5 h-7 pl-7 pr-2 rounded-md cursor-pointer text-label text-secondary hover:bg-hover/60">
              {[...new Set(run.rows.map((r) => opColor(r.op)))].map((c) => (
                <span key={c} className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: c }} />
              ))}
              <span className="truncate">{rowCount} operation{rowCount === 1 ? '' : 's'}</span>
            </div>
          )}
          {runOpen && batchGroups(run.rows).map((g) => {
            const opRow = (row: RunRow, indent = false) => (
              <div key={row.op.id} className={indent ? 'pl-4' : undefined}>
                <OpRow op={row.op} stage={row.stage} sheet={sheet}
                  dragging={draggingIds.includes(row.op.id)}
                  moved={moved.has(row.op.id)}
                  noCut={nothingToCut(row.op, operations)}
                  timeS={rowTimeOf(row)}
                  share={shareOf(row)}
                  onGrab={beginDrag([row.op.id], sheet)}
                  onHover={hover}
                  summary={opSummary(row.op, ctx)}
                  tool={tools.find((t) => t.id === row.op.toolId)}
                  play={play && { state: play.stateOf(row.op.id) }} />
              </div>
            )
            if (g.rows.length === 1) return opRow(g.rows[0])
            // A BATCH: the operations one Generate made over several objects, as one folder.
            // Its row opens the form that edits them all (a click on any member does too:
            // batchOf), drags them as one, hides and deletes them as one; unfolded, it lists
            // its members. Folded by default.
            const members = g.rows.map((r) => r.op)
            const ids = members.map((o) => o.id)
            const first = members[0], last = members[members.length - 1]
            const openKey = `batch:${sheet}|${g.key}`
            const bOpen = folded.has(openKey)
            const visible = members.every((o) => o.visible)
            const timeS = g.rows.reduce((t, r) => t + (rowTimeOf(r) ?? 0), 0)
            const n = members.length
            const confirmKey2 = `${sheet}:${g.key}`
            const label = OP_TYPE_LABEL[first.type] ?? first.type
            // A pocket with a finish pass is two operations on one object: count the objects.
            const objects = new Set(members.flatMap(pathIdsOf)).size || n
            const what = objects === n ? `${n} objects` : `${objects} objects · ${n} operations`
            return (
              <div key={`batch-${g.key}-${first.id}`}>
                <div data-op-id={bOpen ? undefined : first.id} data-last-op-id={bOpen ? undefined : last.id} data-sheet={sheet}
                  {...beginDrag(ids, sheet)}
                  onMouseEnter={() => hover(ids)} onMouseLeave={() => hover([])}
                  title={`${label} on ${what} — one Generate, edited together. Click to edit all ${n}, drag to move them`}
                  className={cx('group/batch flex items-center gap-1.5 h-[42px] touch:h-12 pl-1 pr-2 rounded-md border border-transparent cursor-grab active:cursor-grabbing hover:bg-hover/60',
                    draggingIds.includes(first.id) && 'opacity-50', !visible && 'opacity-60', members.some((o) => moved.has(o.id)) && MOVED)}>
                  <Grip touchOnly />
                  <RowButton title={bOpen ? 'Fold the batch' : `Unfold — list the ${n} operations`}
                    onClick={() => toggleFold(openKey)} className="!w-5 hover:text-primary">
                    {bOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </RowButton>
                  {bOpen ? <FolderOpen size={15} className="flex-shrink-0" style={{ color: opColor(first) }} />
                    : <Folder size={15} className="flex-shrink-0" style={{ color: opColor(first) }} />}
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className="truncate text-body text-primary">{label} · {what}</span>
                    <span className="truncate text-[11px] text-tertiary">{opSummary(first, ctx)}</span>
                  </span>
                  <span className="hidden group-hover/batch:flex touch:flex items-center gap-1">
                    <RowButton title={visible ? `Hide all ${n} — excluded from exported G-code` : `Show all ${n}`}
                      onClick={() => useToolpathStore.getState().setOperationsVisible(ids, !visible)}
                      className="hover:text-tint-select-fg">
                      {visible ? <Eye size={15} /> : <EyeOff size={15} />}
                    </RowButton>
                  </span>
                  <RowButton
                    title={confirmRun === confirmKey2 ? `Click again to delete all ${n}` : `Delete all ${n} operations in this batch`}
                    onClick={() => {
                      if (confirmRun !== confirmKey2) { setConfirmRun(confirmKey2); return }
                      setConfirmRun(null)
                      useToolpathStore.getState().deleteOperations(ids)
                    }}
                    className={confirmRun === confirmKey2 ? '!flex !text-white bg-danger-fill' : 'hidden group-hover/batch:flex touch:flex hover:text-danger'}>
                    <Trash2 size={15} />
                  </RowButton>
                  {timeS > 0 && <span className="flex-shrink-0 font-mono text-[12px] tabular text-secondary group-hover/batch:hidden">{fmtMinSec(timeS)}</span>}
                </div>
                {bOpen && g.rows.map((r) => opRow(r, true))}
              </div>
            )
          })}
        </div>
      </div>
    )
  })

  const changeHow = toolChangeHow(toolChangeGcode)
  const toolCount = new Set(operations.filter((o) => o.toolId !== GCODE_IMPORT_TOOL_ID).map((o) => o.toolId)).size
  const header = headless ? null : <ProgramHeader ops={operations.length} tools={toolCount} stale={staleCount}
    totalS={totalTimeS} open={open} onToggle={onToggle} />
  if (!open) return header

  // Open, it keeps at least its header and a few rows: what is above it gives way first.
  return (
    <div className={cx('flex-1 flex flex-col select-none', headless ? 'min-h-0 pt-2' : 'min-h-[160px]')}>
      {header}
      {/* A better order: shown in the list first, and applied from there as one op.reorder. */}
      {offer && !preview && (
        <button
          onClick={() => setLookedAt(offer)}
          title={"Shows the new order first. Each tool's operations together, the cuts that free a part last, an inner part before the one round it."}
          className="mx-3 mb-2 flex items-center gap-2 h-8 px-2.5 rounded-md border border-default bg-raised text-label text-primary hover:bg-hover flex-shrink-0">
          <Combine size={14} className="text-icon" />
          <span className="flex-1 text-left">Group by tool</span>
          <span className="font-mono text-tertiary">{offer.changesAfter < offer.changesBefore
            ? `−${changeCount(offer.changesBefore - offer.changesAfter)}` : 'safer order'}</span>
        </button>
      )}
      {preview && (
        <div className="mx-3 mb-2 p-2.5 rounded-md border border-default bg-raised flex-shrink-0 space-y-2">
          <p className="text-label text-primary">
            New order · {preview.changesBefore === preview.changesAfter ? changeCount(preview.changesAfter)
              : `${preview.changesBefore} → ${changeCount(preview.changesAfter)}`}
          </p>
          <p className="text-label text-secondary">
            {preview.safer && 'The cuts that free a part now come last. '}
            {preview.changesAfter > preview.changesBefore && `That takes ${changeCount(preview.changesAfter - preview.changesBefore)} more. `}
            The {moved.size === 1 ? 'row that moves is' : `${moved.size} rows that move are`} marked.
          </p>
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => setLookedAt(null)}>Cancel</Button>
            <Button className="flex-1" variant="primary" onClick={() => useToolpathStore.getState().reorderOperations(preview.ops)}>Apply</Button>
          </div>
        </div>
      )}

      <div ref={listRef} onMouseLeave={() => hover([])}
        className="relative flex-1 min-h-0 scroll-steady pl-3 pr-0.5 pb-3 space-y-1">
        {/* Drop indicator — absolutely positioned so inserting it never reflows the rows
            out from under the pointer mid-drag. */}
        {dropY !== null && (
          <div className="absolute left-1 right-1 h-0.5 bg-inverse rounded pointer-events-none z-10" style={{ top: dropY }} />
        )}
        {!foldered
          ? renderRuns(toolRuns(shown), sheets[0]?.key ?? cellKey(STOCK_CELL))
          : sheets.map((g) => {
            const k = sheetNumber(g.cell)
            const name = k >= 0 ? sheetName(g.cell, k, doubleSided) : 'Sheet ?'
            const open = !folded.has(g.key)
            const ids = g.ops.map((o) => o.id)
            const n = g.ops.length
            const tc = changesIn(g.ops)
            const visible = g.ops.every((o) => o.visible)
            const sheetTimeS = g.ops.reduce((t, o) => t + (timeOf(o) ?? 0), 0)
            const active = sameCell(g.cell, activeCell)
            const FolderIcon = open ? FolderOpen : Folder
            return (
              <div key={g.key} className="space-y-1">
                <div onClick={() => toggleFold(g.key)}
                  onMouseEnter={() => hover(ids)} onMouseLeave={() => hover([])}
                  title={`${name} — ${n} operation${n === 1 ? '' : 's'}, ${tc} tool change${tc === 1 ? '' : 's'}`
                    + (sheetTimeS > 0 ? `, ${fmtDuration(sheetTimeS)}` : '')
                    + `\nIts own G-code file.${active ? ' The sheet Simulate plays.' : ''}\nClick to ${open ? 'fold' : 'unfold'}`}
                  className="group/sheet flex items-center gap-1 h-7 px-1 rounded cursor-pointer bg-hover/70 hover:bg-hover text-primary">
                  {open ? <ChevronDown size={12} className="flex-shrink-0" /> : <ChevronRight size={12} className="flex-shrink-0" />}
                  <FolderIcon size={13} className="flex-shrink-0 text-tertiary" />
                  <span className={`truncate text-[12px] ${active ? 'font-bold' : 'font-semibold'}`}>{name}</span>
                  <span className="flex-1 min-w-0 truncate text-[11px] text-tertiary">
                    {n} op{n === 1 ? '' : 's'} · {tc} TC
                  </span>
                  <span className="hidden group-hover/sheet:flex touch:flex items-center gap-1.5">
                    <RowButton title={visible ? `Hide all ${n} on ${name} — excluded from exported G-code` : `Show all ${n} on ${name}`}
                      onClick={() => useToolpathStore.getState().setOperationsVisible(ids, !visible)}
                      className="hover:text-tint-select-fg">
                      {visible ? <Eye size={15} /> : <EyeOff size={15} />}
                    </RowButton>
                  </span>
                  {sheetTimeS > 0 && (
                    <span className="flex-shrink-0 text-[11px] tabular-nums text-right font-medium text-secondary group-hover/sheet:hidden">
                      {fmtMinSec(sheetTimeS)}
                    </span>
                  )}
                </div>
                {open && <div className="pl-2 space-y-1">{renderRuns(toolRuns(g.ops), g.key)}</div>}
              </div>
            )
          })}
      </div>
      <ProgramSummary cutS={runTimes.cutS} rapidS={runTimes.rapidS} totalS={totalTimeS}
        toolChanges={toolChanges} manual={changeHow.manual} />
    </div>
  )
}

function ProgramHeader({ ops, tools, stale = 0, totalS = 0, open, onToggle }: {
  ops: number; tools: number; stale?: number; totalS?: number; open: boolean; onToggle?: () => void
}) {
  return (
    <SectionHeader label="Program" open={open} onToggle={() => onToggle?.()} {...helpAttr('toolpaths-list')}
      meta={<>
        {ops} op{ops === 1 ? '' : 's'} · {tools} tool{tools === 1 ? '' : 's'}
        {stale > 0 && <span className="text-warn" title={`${stale} operation${stale === 1 ? '' : 's'} need regenerating`}> · {stale} out of date</span>}
      </>}
      trailing={totalS > 0 && (
        <span className="flex items-center gap-1.5 mr-1 text-secondary" title="Estimated total">
          <Timer size={14} className="text-icon" />
          <span className="font-mono text-[11px] tabular">{fmtMinSec(totalS)}</span>
        </span>
      )}
      actions={ops > 0 && (
        <button type="button" onClick={() => regenerateAll()} title="Regenerate every toolpath from its current settings"
          aria-label="Regenerate all"
          className="w-7 h-7 flex items-center justify-center rounded-md text-icon hover:bg-hover hover:text-icon-strong">
          <RefreshCw size={14} />
        </button>
      )} />
  )
}

/** Add an operation: a + in the Program tab's head (design/LeftPanel), as Objects has, so it
 *  never scrolls away under a long program. */
export function AddOperation() {
  const rotary = useWorkpieceStore((s) => !!s.rotary)
  return (
    <Menu title="Add an operation" align="right"
      buttonClassName="w-7 h-7 flex items-center justify-center rounded-[5px] text-icon hover:bg-hover hover:text-icon-strong"
      trigger={<Plus size={16} />}
      items={forStock(TOOLPATH_LIST, rotary).map(({ id: t, label: l }) => ({
        label: l, icon: <OpGlyph type={t} color={opColor({ type: t })} size={12} />, onSelect: () => openForm(t, undefined, 'right'),
      }))} />
  )
}

function ProgramSummary({ cutS, rapidS, totalS, toolChanges, manual }: {
  cutS: number; rapidS: number; totalS: number; toolChanges: number; manual: boolean
}) {
  return (
    <div className="flex-shrink-0 border-t border-default px-3 py-2 flex items-center gap-3 text-[11px] text-tertiary"
      title="Timed by the machine's planner (Machine Motion settings); no time for tool changes">
      <span className="flex-1 min-w-0 truncate">
        Cutting <span className="font-mono tabular text-secondary">{fmtMinSec(cutS)}</span>
        {' · '}Rapids <span className="font-mono tabular text-secondary">{fmtMinSec(rapidS)}</span>
        {' · '}{toolChanges} tool change{toolChanges === 1 ? '' : 's'}{toolChanges > 0 ? ` (${manual ? 'manual' : 'automatic'})` : ''}
      </span>
      <span className="font-mono tabular text-[12px] font-semibold text-primary" title="Estimated total">{fmtMinSec(totalS)}</span>
    </div>
  )
}
