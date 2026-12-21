// THE PROJECT PANEL of the Design step, right of the canvas: the objects on the stock, the
// program those objects make, and whether it would pass preflight. An object selects it, a
// program row opens its operation in the tool panel on the left. The program is the whole of
// it (panels/ToolpathsPanel): drag to reorder, hide, delete, group by tool, the order checks
// and the times; there is no separate Toolpaths step any more. Objects and Program each fold
// by their header. (Stock and Job are tiles in the tool panel.)
import { useMemo } from 'react'
import { Plus, ChevronDown, ChevronRight, Type, PenTool, Shapes, Settings2, Upload } from 'lucide-react'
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
import { Menu, cx } from '../ui'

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
  return (
    <Menu title="Add an object" align="right"
      buttonClassName="w-6 h-6 flex items-center justify-center rounded-[5px] text-icon hover:bg-hover hover:text-icon-strong"
      trigger={<Plus size={16} />}
      items={[
        { kind: 'item', label: 'Shape', icon: <Shapes size={16} />, onSelect: () => openShapes('shapes') },
        { kind: 'item', label: 'Parametric part', icon: <Settings2 size={16} />, onSelect: () => openShapes('parts') },
        { kind: 'item', label: 'Text', icon: <Type size={16} />, onSelect: () => ui().pickTool('text') },
        { kind: 'item', label: 'Draw with the pen', icon: <PenTool size={16} />, onSelect: () => ui().pickTool('pen') },
        { kind: 'separator' },
        { kind: 'item', label: 'Import…', icon: <Upload size={16} />, onSelect: () => document.querySelector<HTMLInputElement>('nav[aria-label="Tools"] input[type=file]')?.click() },
      ]} />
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
      </div>
      {/* With the program open below, the objects take up to 40% and scroll; alone, all of it. */}
      {open && <div className={cx('overflow-y-auto px-1.5 pb-2', programOpen ? 'flex-initial min-h-[64px] max-h-[40%]' : 'flex-1 min-h-0')}>
        {extras.map((c) => <ExtraRow key={c.key} chip={c} />)}
        <PathsPanel embedded />
      </div>}
    </>
  )
}

function Program() {
  const open = useUIStore((s) => s.programOpen)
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
  return (
    <aside className="w-[384px] flex-shrink-0 flex flex-col bg-panel border-l border-subtle min-h-0" aria-label="Objects and program">
      <Objects programOpen={programOpen} />
      <Program />
      {/* Both folded: the headers stay together at the top and the preflight at the foot. */}
      {!programOpen && !objectsOpen && <span className="flex-1" />}
      <PreflightLine />
    </aside>
  )
}
