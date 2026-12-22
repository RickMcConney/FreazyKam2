// THE PROJECT PANEL of the Design step, right of the canvas: the objects on the stock, the
// program those objects make, and whether it would pass preflight. A click on an object or a
// program row opens its Properties or its operation's form HERE, in place of the lists. The program is the whole of
// it (panels/ToolpathsPanel): drag to reorder, hide, delete, group by tool, the order checks
// and the times; there is no separate Toolpaths step any more. Objects and Program each fold
// by their header. (Stock and Job are tiles in the tool panel.)
import { useEffect, useMemo, useRef } from 'react'
import { Plus, ChevronDown, ChevronRight, Type, PenTool, Shapes, Settings2, Upload, PanelRightClose, PanelRightOpen } from 'lucide-react'
import { useWorkpieceStore } from '../store/workpieceStore'
import { usePathsStore } from '../store/pathsStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useTabStore } from '../store/tabStore'
import { useConstraintsStore } from '../store/constraintsStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useUIStore, openShapes } from '../store/uiStore'
import PathsPanel from '../panels/PathsPanel'
import ToolpathsPanel from '../panels/ToolpathsPanel'
import { buildChips, activateChip, chipDeleter, type ObjectChip } from '../panels/TimelinePanel'
import { usePreflight } from './usePreflight'
import { importFile } from '../io/importFile'
import { Menu, cx } from '../ui'
import MachinePanel from '../panels/MachinePanel'
import PropertiesPanel from '../panels/PropertiesPanel'
import { PanelHeader } from './PanelHeader'
import { pathVisual } from '../panels/TimelinePanel'
import { helpAttr } from '../help/helpTopics'

// Objects that are not one path of their own — a job, a nest, a clock, a chain of
// constraints — keep a row: their chip's click and × as on the strip they replace.
// (A clock's parts are one folder in the list itself, with the designer behind its pencil.)
const EXTRA = /^(job:|nest:|chain:)/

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
  const importRef = useRef<HTMLInputElement>(null)
  return (
    <>
    <input ref={importRef} type="file" aria-hidden="true" tabIndex={-1} className="hidden"
      accept=".svg,.dxf,.stl,.png,.jpg,.jpeg,.webp,.gcode,.nc,.ngc,.tap"
      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f) }} />
    <Menu title="Add an object" align="right"
      buttonClassName="w-6 h-6 flex items-center justify-center rounded-[5px] text-icon hover:bg-hover hover:text-icon-strong"
      trigger={<Plus size={16} />}
      items={[
        { kind: 'item', label: 'Shape', icon: <Shapes size={16} />, onSelect: () => openShapes('shapes') },
        { kind: 'item', label: 'Parametric part', icon: <Settings2 size={16} />, onSelect: () => openShapes('parts') },
        { kind: 'item', label: 'Text', icon: <Type size={16} />, onSelect: () => ui().pickTool('text') },
        { kind: 'item', label: 'Draw with the pen', icon: <PenTool size={16} />, onSelect: () => ui().pickTool('pen') },
        { kind: 'separator' },
        { kind: 'item', label: 'Import…', icon: <Upload size={16} />, onSelect: () => importRef.current?.click() },
      ]} />
    </>
  )
}

function Objects({ programOpen }: { programOpen: boolean }) {
  const count = usePathsStore((s) => s.paths.length)
  const extras = useExtraChips()
  const open = useUIStore((s) => s.objectsOpen)
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <>
      <div className="h-8 flex items-center gap-1.5 pl-2 pr-2 flex-shrink-0">
        <button type="button" onClick={() => useUIStore.getState().setObjectsOpen(!open)} aria-expanded={open}
          title={open ? 'Fold the objects' : 'Unfold the objects'}
          className="flex items-center gap-1 h-6 pl-1 pr-1.5 rounded-[5px] hover:bg-hover">
          <Chevron size={14} className="text-icon flex-shrink-0" />
          <span className="text-section uppercase text-tertiary">Objects</span>
        </button>
        <span className="font-mono text-[11px] text-tertiary">{count}</span>
        <span className="flex-1" />
        <AddMenu />
        {/* Where the folded strip's open button sits (top right), so folding and unfolding is
            the same click without moving the mouse. */}
        <button type="button" onClick={() => useUIStore.getState().setProjectPanelCollapsed(true)}
          title="Hide this panel, for more canvas" aria-label="Hide the objects and program panel"
          className="w-6 h-6 -mr-1.5 flex-shrink-0 flex items-center justify-center rounded-[5px] text-icon hover:bg-hover hover:text-icon-strong">
          <PanelRightClose size={16} />
        </button>
      </div>
      {/* With the program open below, the objects take up to 40% and scroll; alone, all of it. */}
      {open && <div className={cx('overflow-y-auto px-1.5 pb-2', programOpen ? 'flex-initial min-h-[64px] max-h-[40%]' : 'flex-1 min-h-0')}
        onClickCapture={(e) => {
          // Not while a form is open on the left: a click here then adds a path to that form.
          const ui = useUIStore.getState()
          if (!(e.target as HTMLElement).closest('button, input') && !(ui.machineFormActive && ui.editSide === 'left')) ui.setEditSide('right')
        }}>
        {extras.map((c) => <ExtraRow key={c.key} chip={c} />)}
        <PathsPanel embedded />
      </div>}
    </>
  )
}

function Program() {
  const open = useUIStore((s) => s.programOpen)
  // A click on an operation's row opens its form on this side (ToolpathsPanel sets editSide).
  return <ToolpathsPanel open={open} onToggle={() => useUIStore.getState().setProgramOpen(!open)} />
}

function PreflightLine() {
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
  return (
    <div className="h-10 flex items-center gap-2 px-4 border-t border-subtle flex-shrink-0">
      <button type="button" disabled={pre.state === 'empty'} onClick={() => useUIStore.getState().setExportOpen(true)}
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

export default function LeftPanel() {
  const programOpen = useUIStore((s) => s.programOpen)
  const objectsOpen = useUIStore((s) => s.objectsOpen)
  const editSide = useUIStore((s) => s.editSide)
  const formActive = useUIStore((s) => s.machineFormActive)
  const selecting = useUIStore((s) => s.activeTool === 'select' || s.activeTool === 'region')
  const selCount = usePathsStore((s) => s.selectedIds.length)
  const first = usePathsStore((s) => (s.selectedIds.length ? s.paths.find((p) => p.id === s.selectedIds[0]) : undefined))
  const right = editSide === 'right'
  // Nothing left to edit here — the selection was CLEARED (on the canvas), no form open: the
  // next selection made on the canvas opens on the left again. Only on the change from some
  // to none: a row's click switches sides a moment before it selects.
  // An operation's form opened from the Program selected the paths it cuts, to show them;
  // closing it goes back to the lists in one step, not to those paths' Properties.
  const hadForm = useRef(formActive)
  useEffect(() => {
    const had = hadForm.current
    hadForm.current = formActive
    if (right && had && !formActive) { usePathsStore.getState().selectPath(null); useUIStore.getState().setEditSide('left') }
  }, [right, formActive])
  const hadSelection = useRef(selCount > 0)
  useEffect(() => {
    const had = hadSelection.current
    hadSelection.current = selCount > 0
    if (right && !formActive && had && selCount === 0) useUIStore.getState().setEditSide('left')
  }, [right, formActive, selCount])
  // EDITING FROM THE LISTS: a click on an object or an operation here opens its Properties or
  // its form in this panel, in place of the lists, with the way back in the header. The form
  // host (MachinePanel) lives on whichever side edits open on (see the inspector), and keeps
  // ONE place in this tree, as moving it would remount it and close the form it just opened.
  const props = right && !formActive && selCount > 0 && selecting
  // Folded only while it shows the lists: an edit opened here opens it, and it folds again after.
  const collapsed = useUIStore((s) => s.projectPanelCollapsed)
  const folded = collapsed && !(right && formActive) && !props
  return (
    <aside className={cx('flex-shrink-0 flex bg-panel border-l border-subtle min-h-0 overflow-hidden transition-[width] duration-200 ease-out',
      folded ? 'w-7' : 'w-[384px]')} aria-label={right && formActive ? 'Operation' : props ? 'Properties' : 'Objects and program'}>
      {folded && (
        <button type="button" onClick={() => useUIStore.getState().setProjectPanelCollapsed(false)}
          title="Show the objects and program" aria-label="Show the objects and program panel"
          className="w-7 flex-shrink-0 flex flex-col items-center pt-1 text-icon hover:text-primary hover:bg-hover">
          <span className="w-6 h-6 flex items-center justify-center"><PanelRightOpen size={16} /></span>
        </button>
      )}
      <div className={cx('w-[384px] flex-shrink-0 flex flex-col min-h-0', folded && 'hidden')}>
      {right && <div className={formActive ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'contents'}>
        <MachinePanel fill menu={false} />
      </div>}
      {props && <div className="flex-1 min-h-0 flex flex-col overflow-y-auto">
        <PanelHeader title={selCount === 1 ? first?.name ?? '' : `${selCount} objects`}
          subtitle={selCount === 1 && first ? `${pathVisual(first).label} · Properties` : 'Properties'}
          onClose={() => { usePathsStore.getState().selectPath(null); useUIStore.getState().setEditSide('left') }} />
        <div className="contents" {...helpAttr('properties')}><PropertiesPanel /></div>
      </div>}
      {!(right && formActive) && !props && <>
        <Objects programOpen={programOpen} />
        <Program />
        {/* Both folded: the headers stay together at the top and the preflight at the foot. */}
        {!programOpen && !objectsOpen && <span className="flex-1" />}
        <PreflightLine />
      </>}
      </div>
    </aside>
  )
}
