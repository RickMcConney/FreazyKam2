// THE PROJECT PANEL of the Design step, right of the canvas (01 Design › LeftPanel, moved):
// the objects, the program those objects make, and whether it would pass preflight. An object
// selects it, a program row opens its operation in the inspector. The program is the whole of
// it (panels/ToolpathsPanel): drag to reorder, hide, delete, group by tool, the times; there
// is no separate Toolpaths step any more. Objects and Program are two tabs, one list at a
// time. The stock and the job are the project's settings, a sheet opened from the project's
// name in the top bar (components/ProjectSettings).
import { usePanelFold, useTakePanelRoom } from './panelRoom'
import { useMemo, useRef, useState } from 'react'
import { Plus, X, Type, PenTool, Shapes, Settings2, Import, ListOrdered, RefreshCw, PanelRightClose, PanelRightOpen, Layers } from 'lucide-react'
import { useWorkpieceStore } from '../store/workpieceStore'
import { usePathsStore } from '../store/pathsStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useConstraintsStore } from '../store/constraintsStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useUIStore } from '../store/uiStore'
import { openGroupMenu } from './toolMenus'
import PathsPanel from '../panels/PathsPanel'
import ToolpathsPanel, { AddOperation } from '../panels/ToolpathsPanel'
import { compactOpName } from './format'
import { pickImportFile } from '../io/importFile'
import { buildChips, activateChip, chipDeleter, type ObjectChip } from '../panels/objectChips'
import { pathVisual } from '../panels/pathVisual'
import { usePreflight } from './usePreflight'
import { IconButton, Menu, cx } from '../ui'
import { SectionHeader } from './SectionHeader'
import { helpAttr } from '../help/helpTopics'
import { FormHost, FormSlot } from './FormHost'
import { ConstrainPage, ToolSettings, isDrawing } from './StartPanel'
import PropertiesPanel from '../panels/PropertiesPanel'
import { SelectionCuts, openOperation } from './OpTags'
import { regenerateAll } from '../cam/regenerate'
import { useToolStore } from '../store/toolStore'
import { useOpRunTimes } from './useOpRunTimes'
import { toolRuns } from '../ops/operationsOrder'
import { fmtDuration } from '../cam/opTime'
import { OP_ICONS, OpGlyph } from '../icons/registry'
import { opColor } from '../colors'
import ClockPanel from '../panels/draw/ClockPanel'
import GcodeViewer from '../panels/GcodeViewer'
import { useSimStore } from '../store/simStore'

// THE PANEL FOLDED to a strip at the window's edge: its way back in the corner, then the
// program when there is one, an icon per operation in the order they run, a hairline
// between tools, and the preflight's dot at the foot. Hovering one shows what its row would
// say, in a card beside the strip; clicking it opens it, which opens the panel (the
// preflight's with its checks shown).
//
// `beside`: the same strip beside a form open in the panel, so the program stays in view
// while one operation is edited and the next is one click away (the form takes the lists'
// place). Only the operations and the preflight then; the one being edited is marked.
type StripTip = { title: string; lines: React.ReactNode[]; top: number }
function FoldedStrip({ beside = false }: { beside?: boolean }) {
  const { setFolded } = usePanelFold('right')
  const operations = useToolpathStore((s) => s.operations)
  const editOpId = useUIStore((s) => s.editOpId)
  const editBatch = useToolpathStore((s) => {
    const op = editOpId ? s.operations.find((o) => o.id === editOpId) : undefined
    return op?.batchId ?? editOpId
  })
  const objectCount = usePathsStore((s) => s.paths.length)
  const tools = useToolStore((s) => s.tools)
  const runTimes = useOpRunTimes(operations, tools)
  const pre = usePreflightLine()
  const [tip, setTip] = useState<StripTip | null>(null)
  const show = (title: string, lines: React.ReactNode[]) => (e: React.MouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    setTip({ title, lines, top: r.top + r.height / 2 })
  }
  const hide = () => setTip(null)
  const ui = () => useUIStore.getState()
  const btn = 'w-9 h-9 flex items-center justify-center rounded-md hover:bg-hover flex-shrink-0'
  const runs = toolRuns(operations)
  const totalS = [...runTimes.total.values()].reduce((a, b) => a + b, 0)
  const toolText = (id: string) => { const t = tools.find((x) => x.id === id); return t ? `${t.name} Ø${t.diameterMM}` : 'Unknown tool' }
  if (beside && operations.length === 0) return null
  return (
    <aside className="w-12 flex-shrink-0 flex flex-col items-center pt-1.5 pb-0.5 gap-0.5 bg-panel border-l border-default min-h-0"
      aria-label={beside ? 'Program, beside the form' : 'Project (folded)'}>
      {!beside && (
        <>
          <IconButton label="Show the panel" size={28} onClick={() => { hide(); setFolded(false) }}>
            <PanelRightOpen size={16} />
          </IconButton>
          <span className="w-6 h-px bg-default my-1" />
          {/* Straight to either tab, in the tabs' order: Objects, then Program. */}
          <button type="button" aria-label="Objects" className={btn + ' text-icon'}
            onClick={() => { hide(); ui().setProjectTab('objects'); setFolded(false) }}
            onMouseEnter={show('Objects', [`${objectCount} object${objectCount === 1 ? '' : 's'} on the stock`])} onMouseLeave={hide}>
            <Layers size={18} />
          </button>
        </>
      )}
      {operations.length > 0 && (
        <>
          {!beside && <button type="button" aria-label="Program" className={btn + ' text-icon'}
            onClick={() => { hide(); ui().setProjectTab('program'); setFolded(false) }}
            onMouseEnter={show('Program', [
              `${operations.length} operation${operations.length === 1 ? '' : 's'} · ${runs.length} tool${runs.length === 1 ? '' : 's'}`,
              totalS > 0 ? `${fmtDuration(totalS)} to run` : null,
            ].filter(Boolean))} onMouseLeave={hide}>
            <ListOrdered size={18} />
          </button>}
          {/* The operations, the one part that scrolls when there are many. */}
          <div className="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden flex flex-col items-center gap-0.5 pb-1" onScroll={hide}>
            {runs.map((run, i) => (
              <div key={`${run.toolId}-${i}`} className={cx('flex flex-col items-center gap-0.5', i > 0 && 'pt-1 mt-0.5 border-t border-subtle w-6')}>
                {run.rows.map(({ op, stage }) => {
                  const t = op.status === 'done' && op.visible ? runTimes.total.get(op.id) : undefined
                  // The operation's icon from the tool list, in its colour; the mark for a type without one.
                  const Icon = OP_ICONS[op.type]
                  // The one open in the form beside, with the rest of its batch: the form edits them all.
                  const open = !!editBatch && (op.batchId ?? op.id) === editBatch
                  return (
                    <button key={op.id + (stage ?? '')} type="button" aria-label={op.name} aria-current={open || undefined}
                      className={cx(btn, 'w-8 h-8', !op.visible && 'opacity-40', open && 'bg-hover ring-1 ring-tint-select-fg')}
                      onClick={() => { hide(); openOperation(op) }}
                      // Named as the Program list names it: its kind, then its own name.
                      onMouseEnter={show(compactOpName(op, tools.find((x) => x.id === run.toolId)), [
                        toolText(run.toolId) + (stage ? ` · ${stage === 'rough' ? 'roughing' : 'finishing'}` : ''),
                        t ? `${fmtDuration(t)} to run` : null,
                        op.status === 'error' ? `Failed to generate: ${op.errorMessage ?? 'unknown error'}` : null,
                        op.status === 'needs-update' ? 'Needs regenerating' : null,
                        !op.visible ? 'Hidden: not in the G-code' : null,
                      ].filter(Boolean))} onMouseLeave={hide}>
                      {Icon ? <Icon size={16} style={{ color: opColor(op) }} /> : <OpGlyph type={op.type} color={opColor(op)} size={12} />}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
        </>
      )}
      {/* The preflight at the foot, where the panel has it: its dot, the rest on hover. */}
      {operations.length === 0 && <span className="flex-1" />}
      <span className="w-6 h-px bg-default my-1 flex-shrink-0" />
      {/* A click opens the export check: the checks the dot sums up, and the job in full. */}
      <button type="button" aria-label={`Export check: ${pre.text}`} disabled={pre.empty} className={btn + ' disabled:cursor-default'}
        onClick={() => { hide(); useUIStore.getState().setExportOpen(true) }}
        onMouseEnter={show(pre.text, [`${pre.post} · ${pre.units}`, pre.empty ? null : 'Click to open the export check'].filter(Boolean))} onMouseLeave={hide}>
        <span className={cx('w-2.5 h-2.5 rounded-full', pre.dot)} />
      </button>
      {tip && (
        <div role="tooltip" className="fixed z-50 -translate-y-1/2 right-[56px] min-w-[160px] max-w-[260px] px-3 py-2 rounded-lg bg-raised border border-default shadow-md pointer-events-none"
          style={{ top: tip.top }}>
          <div className="text-body font-semibold text-primary mb-0.5">{tip.title}</div>
          {tip.lines.map((l, k) => <div key={k} className={cx('text-label', k === 0 ? 'text-secondary' : 'text-tertiary')}>{l}</div>)}
        </div>
      )}
    </aside>
  )
}

// Objects that are not one path of their own — a job, a nest, a clock, a chain of
// constraints — keep a row: their chip's click and × as on the strip they replace.
const EXTRA = /^(job:|nest:|chain:)/   // a clock is a folder in Objects now (operationFolders)

function ExtraRow({ chip }: { chip: ObjectChip }) {
  const del = chipDeleter(chip)
  const Icon = chip.Icon
  return (
    <div className="group h-8 flex items-center gap-2 pl-2.5 pr-2 rounded-md hover:bg-hover cursor-pointer"
      title={chip.title ?? chip.label} onMouseDown={(e) => { if (e.button === 0) activateChip(chip) }}>
      <span className="text-icon flex-shrink-0 flex"><Icon size={16} style={chip.color ? { color: chip.color } : undefined} /></span>
      <span className="flex-1 truncate text-body text-secondary">{chip.label}</span>
      {del && (
        <button type="button" aria-label={`Remove ${chip.label}`}
          className="opacity-0 group-hover:opacity-100 touch:opacity-100 text-tertiary hover:text-danger px-1"
          onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); del() }}>×</button>
      )}
    </div>
  )
}

function useExtraChips(): ObjectChip[] {
  const paths = usePathsStore((s) => s.paths)
  const constraints = useConstraintsStore((s) => s.constraints)
  const units = useWorkpieceStore((s) => s.units)
  const doubleSided = useWorkpieceStore((s) => s.doubleSided)
  const tiling = useWorkpieceStore((s) => s.tiling)
  const bridges = useWorkpieceStore((s) => s.bridges)
  return useMemo(
    () => buildChips(paths, constraints, units, { doubleSided, tiling, bridges }).filter((c) => EXTRA.test(c.key)),
    [paths, constraints, units, doubleSided, tiling, bridges])
}

function AddMenu() {
  const ui = () => useUIStore.getState()
  // Shape and Parametric part open their list as a second menu at the +, not in the tool list.
  const at = useRef<HTMLSpanElement>(null)
  const group = (g: 'shapes' | 'parts') => () => {
    const r = at.current?.getBoundingClientRect()
    if (r) openGroupMenu(g, r.left, r.bottom + 4)
  }
  return (
    <span ref={at} className="flex"><Menu title="Add an object" align="right"
      buttonClassName="w-7 h-7 flex items-center justify-center rounded-[5px] text-icon hover:bg-hover hover:text-icon-strong"
      trigger={<Plus size={16} />}
      items={[
        { kind: 'item', label: 'Shape', icon: <Shapes size={16} />, onSelect: group('shapes') },
        { kind: 'item', label: 'Parametric part', icon: <Settings2 size={16} />, onSelect: group('parts') },
        { kind: 'item', label: 'Text', icon: <Type size={16} />, onSelect: () => ui().pickTool('text', 'right') },
        { kind: 'item', label: 'Draw with the pen', icon: <PenTool size={16} />, onSelect: () => ui().pickTool('pen', 'right') },
        { kind: 'separator' },
        { kind: 'item', label: 'Import…', icon: <Import size={16} />, onSelect: pickImportFile },
      ]} /></span>
  )
}

// THE OBJECTS AND THE PROGRAM, each on a tab under the Stock and Job cards: one list at a
// time, with all the height there is, rather than two lists sharing it with the Properties
// under them. The tab bar holds the open tab's actions (a + on each, Regenerate all). The
// list does not fold: it is what the panel is for. The Program tab brings its canvas bars
// (useProgramShown).
function ProjectLists() {
  const { setFolded } = usePanelFold('right')
  const tab = useUIStore((s) => s.projectTab)
  const objectCount = usePathsStore((s) => s.paths.length)
  const opCount = useToolpathStore((s) => s.operations.length)
  const stale = useToolpathStore((s) => s.operations.filter((o) => o.status === 'needs-update').length)
  const extras = useExtraChips()
  const ui = () => useUIStore.getState()
  // Tabs as tabs: the open one in the selection colour with a bar under it, both the same
  // width across the bar, each with its count in a badge. Objects then Program, in the order
  // of the tool list's Draw / CAM switch that picks between them (uiStore railModeChange).
  const tabBtn = (key: 'objects' | 'program', label: string, count: number, warn: boolean, title: string) => {
    const on = tab === key
    return (
      <button type="button" role="tab" aria-selected={on} title={title} {...helpAttr(key === 'objects' ? 'paths-list' : 'toolpaths-list')}
        onClick={() => ui().setProjectTab(key)}
        className={cx('flex-1 h-10 -mb-px flex items-center justify-center gap-1.5 border-b-2 text-label font-semibold transition-colors',
          on ? 'border-tint-select-fg text-primary' : 'border-transparent text-tertiary hover:text-secondary')}>
        {label}
        <span className={cx('min-w-[20px] h-[18px] px-1.5 rounded-full text-[11px] leading-[18px] font-mono tabular-nums',
          warn ? 'bg-tint-warn-bg text-tint-warn-fg' : on ? 'bg-tint-select-bg text-tint-select-fg' : 'bg-hover text-tertiary')}>{count}</span>
      </button>
    )
  }
  return (
    <>
      {/* The panel's head: the tabs, the open tab's action and the fold of the panel itself, in
          the top right corner where the folded strip keeps its way back, so folding and
          unfolding is one click with the pointer left where it is. No title: the tabs say it. */}
      <div className="flex items-center gap-1 pr-2 flex-shrink-0 bg-raised border-b border-default" {...helpAttr('toolpaths-list')}>
        <div role="tablist" aria-label="Objects and program" className="flex-1 flex">
          {tabBtn('objects', 'Objects', objectCount, false, 'The objects on the stock')}
          {tabBtn('program', 'Program', opCount, stale > 0,
            stale > 0 ? `The operations, in the order they run. ${stale} need regenerating` : 'The operations, in the order they run')}
        </div>
        {/* Two 28 px places for the tab's own actions, filled or not, so switching tabs moves
            nothing: the + last in both, Regenerate all before it on the Program. */}
        <span className="w-14 h-7 flex justify-end flex-shrink-0">
          {tab === 'program' && opCount > 0 && (
            <IconButton label="Regenerate every toolpath from its current settings" size={28} onClick={() => regenerateAll()}>
              <RefreshCw size={14} />
            </IconButton>
          )}
          {tab === 'objects' ? <AddMenu /> : <AddOperation />}
        </span>
        <IconButton label="Fold the panel" size={28} onClick={() => setFolded(true)}>
          <PanelRightClose size={16} />
        </IconButton>
      </div>
      {tab === 'objects'
        ? <div role="tabpanel" className="flex-1 min-h-[7.5rem] scroll-steady pl-3 pr-0.5 pt-2 pb-3" {...helpAttr('paths-list')}>
            {extras.map((c) => <ExtraRow key={c.key} chip={c} />)}
            <PathsPanel />
          </div>
        : <div role="tabpanel" className="flex-1 min-h-[7.5rem] flex flex-col"><ToolpathsPanel headless /></div>}
    </>
  )
}

// What the preflight line says, in the panel and at the foot of the folded strip alike.
export function usePreflightLine() {
  const pre = usePreflight()
  // The controller, not the profile's full name: "FluidNC (mm)" reads as "FluidNC · mm".
  // The units are the post's own (`unitMode`, the one thing that decides G20/G21), not the
  // display units: an inch drawing posted by a mm profile is mm G-code. The same profile
  // the G-code is written with (`getActiveProfile`, which falls back to the first).
  const profile = usePostProcessorStore((s) => s.getActiveProfile())
  const post = (profile?.name ?? 'Post').replace(/\s*\(.*\)\s*$/, '')
  const units = profile?.unitMode ?? 'mm'
  const [dot, text] =
    pre.state === 'empty' ? ['bg-subtle', 'No toolpaths yet']
      : pre.state === 'checking' ? ['bg-tertiary animate-pulse', 'Checking…']
        : pre.warnings === 0 ? ['bg-ok', 'Preflight passed']
          : ['bg-warn', `${pre.warnings} warning${pre.warnings === 1 ? '' : 's'}`]
  return { empty: pre.state === 'empty', dot, text, post, units }
}

// The foot of the panel: the preflight's verdict on one line. A click opens the export
// check, the same overlay Export G-code opens: every check (the list Simulate shows too,
// design/PreflightList), with the machine, the job, the tools and the time beside them.
function PreflightLine() {
  const { empty, dot, text, post, units } = usePreflightLine()
  return (
    <div className="h-10 flex items-center gap-2 px-3 bg-raised border-t border-default flex-shrink-0">
      <button type="button" disabled={empty} onClick={() => useUIStore.getState().setExportOpen(true)}
        title="Open the export check" className="flex items-center gap-2 min-w-0 disabled:cursor-default">
        <span className={cx('w-2 h-2 rounded-full flex-shrink-0', dot)} />
        <span className="text-label text-secondary whitespace-nowrap hover:text-primary">{text}</span>
      </button>
      <span className="flex-1" />
      <button type="button" onClick={() => useUIStore.getState().setSheet('post')} title="Post-processor"
        className="font-mono text-[11px] text-tertiary hover:text-primary truncate max-w-[120px]">
        {post} · {units}
      </button>
    </div>
  )
}

// THE SELECTION, fixed at the foot of the project, under the objects and the program it
// belongs to: its Properties and the toolpaths that cut it, with a × that drops it. A section
// rather than a page, as a selection is the commonest thing there is — another object stays
// one click away in the list above. At the foot, so picking one does not push the objects
// down under the pointer: the list keeps its place, the program above gives up the room, and
// the Properties grow up from the bottom. Beside the program rather than on the canvas, so what a
// part is and what cuts it are read in one place, and the canvas stays clear.
function Selection() {
  const selCount = usePathsStore((s) => s.selectedIds.length)
  const first = usePathsStore((s) => (s.selectedIds.length ? s.paths.find((p) => p.id === s.selectedIds[0]) : undefined))
  // Not while a form or the clock designer is open: it has the selection in hand.
  const formOpen = useUIStore((s) => s.machineFormActive || s.clockPanelOpen)
  if (selCount === 0 || formOpen) return null
  // The name once, after the label; its kind only where the name does not already say it.
  const name = selCount === 1 ? first?.name ?? '' : `${selCount} objects`
  const kind = selCount === 1 && first ? pathVisual(first).label : ''
  return (
    // As tall as the Properties are, taking the room the list above does not need: the list
    // gives way first, down to about three rows (its tab panel's min-height), and only then
    // do these scroll inside, so the preflight under them always stays in view. A cap of 55%
    // made them scroll beside a list of three objects and half a panel of empty space.
    <div className="flex flex-col min-h-10" aria-label="Properties">
      <SectionHeader label="Properties"
        meta={<><span className="text-primary">{name}</span>{kind && !name.startsWith(kind) && <span> · {kind}</span>}</>}
        actions={<IconButton label="Deselect (Esc)" size={28} onClick={() => usePathsStore.getState().selectPath(null)}><X size={16} /></IconButton>} />
      <div className="min-h-0 overflow-y-auto flex flex-col" {...helpAttr('properties')}><SelectionCuts /><PropertiesPanel /></div>
    </div>
  )
}

/**
 * The one panel of the Design step, right of the canvas. The project — stock, job, the
 * selection's Properties, objects, program, preflight — and, in its place while one is open,
 * what is being worked on: an operation's or a path tool's form, the clock designer,
 * or an opened G-code file's listing. Each has its
 * way back in its header. The canvas beside it keeps one width throughout.
 *
 * The form host (design/FormHost) is mounted here for the whole step: it takes the requests
 * that open a form, and shows the form here or, for one started in the tool list, on the left.
 */
export default function LeftPanel() {
  // A form started in the tool list shows in the start panel on the left; the project stays here.
  const formHere = useUIStore((s) => s.machineFormActive && s.formSide === 'right')
  const clockOpen = useUIStore((s) => s.clockPanelOpen && s.formSide === 'right')
  // Started here (Constrain in Properties, a constraint's row, the Objects' +), so shown here.
  const constrain = useUIStore((s) => s.activeTool === 'constrain' && s.toolSide === 'right')
  const drawing = useUIStore((s) => isDrawing(s.activeTool) && s.toolSide === 'right')
  const gcodeOpen = useSimStore((s) => s.gcodeViewerOpen && !!s.gcode)

  let body: React.ReactNode = null
  let label = 'Objects and program'
  if (formHere) label = 'Form'
  else if (clockOpen) { body = <ClockPanel />; label = 'Clock' }
  else if (constrain) { body = <ConstrainPage />; label = 'Constrain' }
  else if (gcodeOpen) { body = <GcodeViewer />; label = 'G-code' }
  else body = (
    <>
      <ProjectLists />
      {/* A drawing tool's settings stand where the Properties do, so the objects stay in view. */}
      {drawing ? <div className="flex flex-col min-h-10 max-h-[55%] border-t border-default" aria-label="Tool settings"><ToolSettings /></div> : <Selection />}
      <PreflightLine />
    </>
  )

  // Folded to a strip at the window's edge, with its way back in the corner where the fold
  // was. It opens by itself while something is open in it (a form, the clock,
  // G-code), as that was asked for and has nowhere else to show.
  const busy = formHere || clockOpen || constrain || drawing || gcodeOpen
  // On a narrow window it takes the one unfolded place, and can still be folded: it is then
  // hidden, not unmounted, so the form in it stays open.
  useTakePanelRoom('right', busy)
  const { folded, narrow } = usePanelFold('right')
  const collapsed = folded && (narrow || !busy)
  // The form host stays in one place whichever way the panel shows: unmounting it closes
  // the form, so one mounted in the strip would close the very form whose opening unfolds it.
  return (
    <>
      <FormHost />
      {collapsed && <FoldedStrip />}
      {(!collapsed || busy) && (
        <aside data-project-panel className={cx('w-[384px] flex-shrink-0 flex-col bg-panel border-l border-default min-h-0 overflow-hidden', collapsed ? 'hidden' : 'flex')} aria-label={label}>
          {formHere ? <FormSlot /> : body}
        </aside>
      )}
      {formHere && !narrow && <FoldedStrip beside />}
    </>
  )
}
