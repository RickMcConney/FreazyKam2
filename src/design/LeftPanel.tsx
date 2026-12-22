// THE PROJECT PANEL of the Design step, right of the canvas (01 Design › LeftPanel, moved):
// the objects, the program those objects make, and whether it would pass preflight. An object
// selects it, a program row opens its operation in the inspector. The program is the whole of
// it (panels/ToolpathsPanel): drag to reorder, hide, delete, group by tool, the times; there
// is no separate Toolpaths step any more. Objects and Program are two tabs, one list at a
// time. The stock and the job are the project's settings, in the top bar's project menu
// (components/ProjectMenu); their panels still open here, in the panel's place.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, X, Type, PenTool, Shapes, Settings2, Upload, ListOrdered, RefreshCw, PanelRightClose, PanelRightOpen } from 'lucide-react'
import { useWorkpieceStore } from '../store/workpieceStore'
import { usePathsStore } from '../store/pathsStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useTabStore } from '../store/tabStore'
import { useConstraintsStore } from '../store/constraintsStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useUIStore } from '../store/uiStore'
import { openGroupMenu } from './toolMenus'
import PathsPanel from '../panels/PathsPanel'
import ToolpathsPanel from '../panels/ToolpathsPanel'
import { buildChips, activateChip, chipDeleter, pathVisual, type ObjectChip } from '../panels/TimelinePanel'
import { usePreflight } from './usePreflight'
import { PreflightList } from './PreflightList'
import { IconButton, Menu, cx } from '../ui'
import { SectionHeader } from './SectionHeader'
import { helpAttr } from '../help/helpTopics'
import { StockSettings, JobSettings } from '../panels/WorkpiecePanel'
import { PanelHeader } from './PanelHeader'
import { FormHost, FormSlot } from './FormHost'
import PropertiesPanel from '../panels/PropertiesPanel'
import { SelectionCuts, openOperation } from './OpTags'
import { regenerateAll } from '../cam/regenerate'
import { useToolStore } from '../store/toolStore'
import { useOpRunTimes } from './useOpRunTimes'
import { toolRuns } from '../panels/operationsOrder'
import { fmtDuration } from '../cam/opTime'
import { OP_ICONS, OpGlyph } from '../icons/registry'
import { opColor } from '../colors'
import ConstraintsSection from '../panels/ConstraintsSection'
import ClockPanel from '../panels/draw/ClockPanel'
import GcodeViewer from '../panels/GcodeViewer'
import { useSimStore } from '../store/simStore'

// THE PANEL FOLDED to a strip at the window's edge: its way back in the corner, then the
// program when there is one, an icon per operation in the order they run, a hairline
// between tools, and the preflight's dot at the foot. Hovering one shows what its row would
// say, in a card beside the strip; clicking it opens it, which opens the panel (the
// preflight's with its checks shown).
type StripTip = { title: string; lines: React.ReactNode[]; top: number }
function FoldedStrip() {
  const operations = useToolpathStore((s) => s.operations)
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
  return (
    <aside className="w-[48px] flex-shrink-0 flex flex-col items-center py-0.5 gap-0.5 bg-panel border-l border-default min-h-0" aria-label="Project (folded)">
      <IconButton label="Show the panel" size={28} onClick={() => { hide(); ui().setProjectCollapsed(false) }}>
        <PanelRightOpen size={16} />
      </IconButton>
      {operations.length > 0 && (
        <>
          <span className="w-6 h-px bg-default my-1" />
          <button type="button" aria-label="Program" className={btn + ' text-icon'}
            onClick={() => { hide(); ui().setProjectTab('program'); ui().setProjectCollapsed(false) }}
            onMouseEnter={show('Program', [
              `${operations.length} operation${operations.length === 1 ? '' : 's'} · ${runs.length} tool${runs.length === 1 ? '' : 's'}`,
              totalS > 0 ? `${fmtDuration(totalS)} to run` : null,
            ].filter(Boolean))} onMouseLeave={hide}>
            <ListOrdered size={18} />
          </button>
          {/* The operations, the one part that scrolls when there are many. */}
          <div className="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden flex flex-col items-center gap-0.5 pb-1" onScroll={hide}>
            {runs.map((run, i) => (
              <div key={`${run.toolId}-${i}`} className={cx('flex flex-col items-center gap-0.5', i > 0 && 'pt-1 mt-0.5 border-t border-subtle w-6')}>
                {run.rows.map(({ op, stage }) => {
                  const t = op.status === 'done' && op.visible ? runTimes.total.get(op.id) : undefined
                  // The operation's icon from the tool list, in its colour; the mark for a type without one.
                  const Icon = OP_ICONS[op.type]
                  return (
                    <button key={op.id + (stage ?? '')} type="button" aria-label={op.name}
                      className={cx(btn, 'w-8 h-8', !op.visible && 'opacity-40')}
                      onClick={() => { hide(); openOperation(op) }}
                      onMouseEnter={show(op.name, [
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
      {/* A click unfolds the panel with its checks open: the list the dot sums up. */}
      <button type="button" aria-label={`Checks: ${pre.text}`} disabled={pre.empty} className={btn + ' disabled:cursor-default'}
        onClick={() => { hide(); const ui = useUIStore.getState(); ui.setChecksOpen(true); ui.setProjectCollapsed(false) }}
        onMouseEnter={show(pre.text, [`${pre.post} · ${pre.units}`, pre.empty ? null : 'Click to show the checks'].filter(Boolean))} onMouseLeave={hide}>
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
const EXTRA = /^(job:|nest:|clock:|chain:)/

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
          className="opacity-0 group-hover:opacity-100 text-tertiary hover:text-danger px-1"
          onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); del() }}>×</button>
      )}
    </div>
  )
}

function useExtraChips(): ObjectChip[] {
  const paths = usePathsStore((s) => s.paths)
  const operations = useToolpathStore((s) => s.operations)
  const tabs = useTabStore((s) => s.tabs)
  const constraints = useConstraintsStore((s) => s.constraints)
  const units = useWorkpieceStore((s) => s.units)
  const doubleSided = useWorkpieceStore((s) => s.doubleSided)
  const tiling = useWorkpieceStore((s) => s.tiling)
  const bridges = useWorkpieceStore((s) => s.bridges)
  return useMemo(
    () => buildChips(paths, operations, tabs, constraints, units, { doubleSided, tiling, bridges }).filter((c) => EXTRA.test(c.key)),
    [paths, operations, tabs, constraints, units, doubleSided, tiling, bridges])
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
        { kind: 'item', label: 'Text', icon: <Type size={16} />, onSelect: () => ui().pickTool('text') },
        { kind: 'item', label: 'Draw with the pen', icon: <PenTool size={16} />, onSelect: () => ui().pickTool('pen') },
        { kind: 'separator' },
        { kind: 'item', label: 'Import…', icon: <Upload size={16} />, onSelect: () => document.querySelector<HTMLInputElement>('nav[aria-label="Tools"] input[type=file]')?.click() },
      ]} /></span>
  )
}

// THE OBJECTS AND THE PROGRAM, each on a tab under the Stock and Job cards: one list at a
// time, with all the height there is, rather than two lists sharing it with the Properties
// under them. The tab bar holds the open tab's actions (an object's +, Regenerate all). The
// list does not fold: it is what the panel is for. The Program tab brings its canvas bars
// (useProgramShown).
function ProjectLists() {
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
      <button type="button" role="tab" aria-selected={on} title={title}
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
      <div className="flex items-center gap-1 pr-2 flex-shrink-0 bg-raised border-t border-b border-default" {...helpAttr('toolpaths-list')}>
        <div role="tablist" aria-label="Objects and program" className="flex-1 flex">
          {tabBtn('objects', 'Objects', objectCount, false, 'The objects on the stock')}
          {tabBtn('program', 'Program', opCount, stale > 0,
            stale > 0 ? `The operations, in the order they run. ${stale} need regenerating` : 'The operations, in the order they run')}
        </div>
        {/* One 28 px place for the tab's own action, filled or not, so switching tabs moves nothing. */}
        <span className="w-7 h-7 flex flex-shrink-0">
          {tab === 'objects' ? <AddMenu /> : opCount > 0 && (
            <IconButton label="Regenerate every toolpath from its current settings" size={28} onClick={() => regenerateAll()}>
              <RefreshCw size={14} />
            </IconButton>
          )}
        </span>
      </div>
      {tab === 'objects'
        ? <div role="tabpanel" className="flex-1 min-h-0 overflow-y-auto px-3 pt-2 pb-3">
            {extras.map((c) => <ExtraRow key={c.key} chip={c} />)}
            <PathsPanel embedded />
          </div>
        : <div role="tabpanel" className="flex-1 min-h-0 flex flex-col"><ToolpathsPanel headless /></div>}
    </>
  )
}

// What the preflight line says, in the panel and at the foot of the folded strip alike.
function usePreflightLine() {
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
  return { pre, empty: pre.state === 'empty', dot, text, post, units }
}

// The foot of the panel: the preflight's verdict on one line. A click shows the checks
// themselves (design/PreflightList — the list Simulate and the export check show too) in a
// card above the line, so they take no room until asked for; a click anywhere else or Esc
// puts it away.
function PreflightLine() {
  const { pre, dot, text, post, units } = usePreflightLine()
  const open = useUIStore((s) => s.checksOpen)
  const setOpen = (o: boolean) => useUIStore.getState().setChecksOpen(o)
  useEffect(() => {
    if (!open) return
    // Caught first and kept there, as ContextMenu does: Esc puts the card away, and only that
    // (the canvas would drop the selection on it too).
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [open])
  return (
    <div className="relative flex-shrink-0">
      {open && <>
        <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
        <div role="dialog" aria-label="Checks"
          className="absolute z-50 bottom-full left-2 right-2 mb-1.5 max-h-[60vh] overflow-y-auto rounded-lg bg-raised border border-default shadow-xl px-3 py-2.5">
          <div className="text-section uppercase text-tertiary mb-2">Checks</div>
          <PreflightList pre={pre} />
        </div>
      </>}
      <div className="h-10 flex items-center gap-2 px-3 bg-raised border-t border-default">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
          title={open ? 'Hide the checks' : 'Show the checks'} className="flex items-center gap-2 min-w-0">
          <span className={cx('w-2 h-2 rounded-full flex-shrink-0', dot)} />
          <span className="text-label text-secondary whitespace-nowrap hover:text-primary">{text}</span>
        </button>
        <span className="flex-1" />
        <button type="button" onClick={() => useUIStore.getState().setSheet('post')} title="Post-processor"
          className="font-mono text-[11px] text-tertiary hover:text-primary truncate max-w-[120px]">
          {post} · {units}
        </button>
      </div>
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
    // At most 55% of the panel, and less on a low screen: the list above gives way first,
    // then these (they scroll inside), so the preflight under them always stays in view.
    <div className="flex flex-col min-h-10 max-h-[55%]" aria-label="Properties">
      <SectionHeader label="Properties"
        meta={<><span className="text-primary">{name}</span>{kind && kind !== name && <span> · {kind}</span>}</>}
        actions={<IconButton label="Deselect (Esc)" size={28} onClick={() => usePathsStore.getState().selectPath(null)}><X size={16} /></IconButton>} />
      <div className="min-h-0 overflow-y-auto flex flex-col" {...helpAttr('properties')}><SelectionCuts /><PropertiesPanel /></div>
    </div>
  )
}

// THE PANEL'S HEAD: its name, and folding the panel itself. The fold sits in the top right
// corner, where the folded strip keeps its way back, so folding and unfolding is one click
// with the pointer left where it is. Its sections do not fold.
function ProjectHead() {
  const ui = () => useUIStore.getState()
  return (
    <div className="h-8 flex items-center gap-1 pl-3 pr-2 flex-shrink-0">
      <span className="flex-1 min-w-0 truncate text-section uppercase text-tertiary">Project</span>
      <IconButton label="Fold the panel" size={28} onClick={() => ui().setProjectCollapsed(true)}>
        <PanelRightClose size={16} />
      </IconButton>
    </div>
  )
}

function ConstrainPage() {
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <PanelHeader title="Constrain" subtitle="Hold one part relative to another"
        onClose={() => { const ui = useUIStore.getState(); ui.setFocusConstraint(null); if (ui.activeTool === 'constrain') ui.setActiveTool('select') }} />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3"><ConstraintsSection /></div>
    </div>
  )
}

/**
 * The one panel of the Design step, right of the canvas. The project — stock, job, the
 * selection's Properties, objects, program, preflight — and, in its place while one is open,
 * what is being worked on: an operation's or a path tool's form, the clock designer,
 * Constrain, the Stock or Job settings, or an opened G-code file's listing. Each has its
 * way back in its header. The canvas beside it keeps one width throughout.
 *
 * The form host (design/FormHost) is mounted here for the whole step: it takes the requests
 * that open a form, and shows the form here or, for one started in the tool list, on the left.
 */
export default function LeftPanel() {
  const setup = useUIStore((s) => s.setupPanel)
  // A form started in the tool list shows in the start panel on the left; the project stays here.
  const formHere = useUIStore((s) => s.machineFormActive && s.formSide === 'right')
  const clockOpen = useUIStore((s) => s.clockPanelOpen && s.formSide === 'right')
  const constrain = useUIStore((s) => s.activeTool === 'constrain' || !!s.focusConstraintId)
  const gcodeOpen = useSimStore((s) => s.gcodeViewerOpen && !!s.gcode)

  let body: React.ReactNode = null
  let label = 'Stock, objects and program'
  if (formHere) label = 'Form'
  else if (clockOpen) { body = <ClockPanel />; label = 'Clock' }
  else if (constrain) { body = <ConstrainPage />; label = 'Constrain' }
  // Stock and Job open here from their cards at the top: where they were clicked. The
  // machine profile is a sheet.
  else if (setup) {
    label = setup === 'stock' ? 'Stock' : 'Job'
    body = (
      <div className="flex-1 min-h-0 flex flex-col" {...helpAttr(setup === 'stock' ? 'setup' : 'job')}>
        <PanelHeader title={setup === 'stock' ? 'Stock' : 'Job'}
          subtitle={setup === 'stock' ? 'Size, origin and material' : 'How this project is cut'}
          onClose={() => useUIStore.getState().setSetupPanel(null)} />
        <div className="flex-1 overflow-y-auto">{setup === 'stock' ? <StockSettings /> : <JobSettings />}</div>
      </div>
    )
  }
  else if (gcodeOpen) { body = <GcodeViewer fill />; label = 'G-code' }
  else body = (
    <>
      <ProjectHead />
      <ProjectLists />
      <Selection />
      <PreflightLine />
    </>
  )

  // Folded to a strip at the window's edge, with its way back in the corner where the fold
  // was. It opens by itself while something is open in it (a form, Stock or Job, the clock,
  // Constrain, G-code), as that was asked for and has nowhere else to show.
  const busy = formHere || clockOpen || constrain || !!setup || gcodeOpen
  const collapsed = useUIStore((s) => s.projectCollapsed) && !busy
  // The form host stays in one place whichever way the panel shows: unmounting it closes
  // the form, so one mounted in the strip would close the very form whose opening unfolds it.
  return (
    <>
      <FormHost />
      {collapsed ? <FoldedStrip /> : (
        <aside className="w-[384px] flex-shrink-0 flex flex-col bg-panel border-l border-default min-h-0 overflow-hidden" aria-label={label}>
          {formHere ? <FormSlot /> : body}
        </aside>
      )}
    </>
  )
}
