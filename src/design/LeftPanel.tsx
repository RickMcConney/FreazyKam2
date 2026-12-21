// THE PROJECT PANEL of the Design step, right of the canvas (01 Design › LeftPanel, moved): the stock, the job,
// the objects on it, the program those objects make, and whether it would pass preflight.
// The stock and job cards open their panels, an object selects it, a program row opens its
// operation in the inspector. The program is the whole of it (panels/ToolpathsPanel): drag to
// reorder, hide, delete, group by tool, the order checks and the times; there is no separate
// Toolpaths step any more. Objects and Program each fold by their header.
import { useMemo } from 'react'
import { Plus, SlidersHorizontal, ChevronDown, ChevronRight, Type, PenTool, Shapes, Settings2, Upload, ClipboardList } from 'lucide-react'
import { useWorkpieceStore, lenValue, type Material, type OriginPosition } from '../store/workpieceStore'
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
import { helpAttr } from '../help/helpTopics'
import { StockSettings, JobSettings } from '../panels/WorkpiecePanel'
import { openJob } from './openJob'
import { PanelHeader } from './PanelHeader'
import MachinePanel from '../panels/MachinePanel'
import PropertiesPanel from '../panels/PropertiesPanel'
import ConstraintsSection from '../panels/ConstraintsSection'
import ClockPanel from '../panels/draw/ClockPanel'
import GcodeViewer from '../panels/GcodeViewer'
import { pathVisual } from '../panels/TimelinePanel'
import { useSimStore } from '../store/simStore'
import { materialInfo, materialColors, useMaterialLibrary } from '../store/materialStore'

const ORIGIN_LABEL: Record<OriginPosition, string> = {
  'top-left': 'top left', 'top-center': 'top centre', 'top-right': 'top right',
  'mid-left': 'left middle', center: 'centre', 'mid-right': 'right middle',
  'bottom-left': 'bottom left', 'bottom-center': 'bottom centre', 'bottom-right': 'bottom right',
}

// The material swatch: the colour the stock has elsewhere in the app (materialColors), as a
// two-stop gradient — a light face over a darker edge.
const swatchOf = (m: Material) => {
  const c = materialColors(m).light
  return `linear-gradient(${c}, color-mix(in srgb, ${c} 78%, black))`
}

/** A length without its unit and without trailing zeros: 100, 3.5, 0.25. */
const num = (mm: number, u: 'mm' | 'in') => String(Number(lenValue(mm, u, 2)))

function StockCard() {
  const wp = useWorkpieceStore()
  useMaterialLibrary()
  const u = wp.units
  const size = `${num(wp.widthMM, u)} × ${num(wp.heightMM, u)} × ${num(wp.thicknessMM, u)} ${u === 'in' ? 'in' : 'mm'}`
  return (
    <div className="px-3 pt-3 pb-2" {...helpAttr('setup')}>
      <button type="button" onClick={() => useUIStore.getState().setSetupPanel('stock')}
        title="The stock: size, origin and material"
        className="w-full flex items-center gap-2.5 p-2.5 rounded-lg bg-raised border border-subtle hover:border-default text-left">
        <span className="w-7 h-7 rounded-[5px] flex-shrink-0" style={{ background: swatchOf(wp.material) }} />
        <span className="flex-1 min-w-0 flex flex-col gap-0.5">
          <span className="text-body font-semibold text-primary truncate">{materialInfo(wp.material).label} · {size}</span>
          <span className="text-section font-normal tracking-normal text-tertiary truncate">
            Origin {ORIGIN_LABEL[wp.origin]} · Z0 {wp.zOrigin === 'top' ? 'top' : 'bottom'}
          </span>
        </span>
        <SlidersHorizontal size={16} className="text-icon flex-shrink-0" />
      </button>
    </div>
  )
}

// THE JOB under the stock: how this project is cut (issue #7) — safe height, Auto Feeds and
// how the parts are held. One line, as the stock card above it is the bigger thing.
function JobCard() {
  const wp = useWorkpieceStore()
  const tabbed = useTabStore((s) => s.tabs.length > 0)
  const held = [tabbed && 'tabs', wp.bridges && 'strips', wp.doubleSided && 'two-sided', wp.tiling && 'tiled'].filter(Boolean).join(', ')
  return (
    <div className="px-3 pb-2" {...helpAttr('job')}>
      <button type="button" onClick={openJob} title="The job: safe height, Auto Feeds and hold-down"
        className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg bg-raised border border-subtle hover:border-default text-left">
        <ClipboardList size={16} className="text-icon flex-shrink-0" />
        <span className="flex-1 min-w-0 text-label text-secondary truncate">
          <span className="text-primary font-semibold">Job</span>
          {' · '}Safe Z {num(wp.safeHeightMM, wp.units)} {wp.units === 'in' ? 'in' : 'mm'}
          {' · '}Auto Feeds {wp.autoFeedEnabled ? 'on' : 'off'}
          {held && <>{' · '}{held}</>}
        </span>
        <SlidersHorizontal size={14} className="text-icon flex-shrink-0" />
      </button>
    </div>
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

// THE SELECTION, at the top of the project, over the objects and the program it belongs to:
// its Properties, with a × that drops it. A section rather than a page, as a selection is
// the commonest thing there is — another object stays one click away in the list below.
function Selection() {
  const selCount = usePathsStore((s) => s.selectedIds.length)
  const first = usePathsStore((s) => (s.selectedIds.length ? s.paths.find((p) => p.id === s.selectedIds[0]) : undefined))
  if (selCount === 0) return null
  return (
    <div className="flex-initial min-h-[120px] max-h-[55%] flex flex-col border-b border-subtle" aria-label="Properties">
      <PanelHeader title={selCount === 1 ? first?.name ?? '' : `${selCount} objects`}
        subtitle={selCount === 1 && first ? `${pathVisual(first).label} · Properties` : 'Properties'}
        onClose={() => usePathsStore.getState().selectPath(null)} />
      <div className="min-h-0 overflow-y-auto" {...helpAttr('properties')}><PropertiesPanel /></div>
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
 * The form host (MachinePanel) is always mounted, hidden when no form is open: it takes the
 * requests that open a form, from the rail's flyouts, the program rows and the shortcuts.
 */
export default function LeftPanel() {
  const setup = useUIStore((s) => s.setupPanel)
  const formActive = useUIStore((s) => s.machineFormActive)
  const clockOpen = useUIStore((s) => s.clockPanelOpen)
  const constrain = useUIStore((s) => s.activeTool === 'constrain' || !!s.focusConstraintId)
  const gcodeOpen = useSimStore((s) => s.gcodeViewerOpen && !!s.gcode)
  const programOpen = useUIStore((s) => s.programOpen)
  const objectsOpen = useUIStore((s) => s.objectsOpen)

  let body: React.ReactNode = null
  let label = 'Stock, objects and program'
  if (formActive) label = 'Form'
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
      <StockCard />
      <JobCard />
      <Selection />
      <Objects programOpen={programOpen} />
      <Program />
      {/* Both folded: the headers stay together at the top and the preflight at the foot. */}
      {!programOpen && !objectsOpen && <span className="flex-1" />}
      <PreflightLine />
    </>
  )

  return (
    <aside className="w-[384px] flex-shrink-0 flex flex-col bg-panel border-l border-subtle min-h-0 overflow-hidden" aria-label={label}>
      <div className={formActive ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'contents'}>
        <MachinePanel fill menu={false} />
      </div>
      {body}
    </aside>
  )
}
