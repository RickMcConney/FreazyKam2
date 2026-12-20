// THE PROJECT PANEL of the Design step, right of the canvas (01 Design › LeftPanel, moved): the stock, the objects on it,
// a compact view of the program those objects make, and whether it would pass preflight.
// Everything here is a way IN to something that is edited elsewhere: the stock and job cards
// open their panels, an object selects it, a program row opens its operation in the inspector.
import { useMemo, type ReactNode } from 'react'
import { Plus, SlidersHorizontal, Timer, Wrench, Type, PenTool, Shapes, Settings2, Upload, ClipboardList } from 'lucide-react'
import { useWorkpieceStore, lenValue, type Material, type OriginPosition } from '../store/workpieceStore'
import { usePathsStore } from '../store/pathsStore'
import { useToolpathStore, pathIdsOf, type AnyOperation } from '../store/toolpathStore'
import { useToolStore } from '../store/toolStore'
import { useTabStore } from '../store/tabStore'
import { useConstraintsStore } from '../store/constraintsStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useUIStore, openShapes } from '../store/uiStore'
import { toolRuns } from '../panels/operationsOrder'
import PathsPanel from '../panels/PathsPanel'
import { buildChips, activateChip, chipDeleter, type ObjectChip } from '../panels/TimelinePanel'
import { opColor } from '../colors'
import { openOperation } from './OpTags'
import { useOpRunTimes } from './useOpRunTimes'
import { usePreflight } from './usePreflight'
import { fmtMinSec, compactOpName } from './format'
import { toolHues } from './toolHue'
import { Menu, cx } from '../ui'
import { helpAttr } from '../help/helpTopics'
import { StockSettings, JobSettings } from '../panels/WorkpiecePanel'
import { openJob } from './openJob'
import { PanelHeader } from './PanelHeader'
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

function Objects() {
  const count = usePathsStore((s) => s.paths.length)
  const extras = useExtraChips()
  return (
    <>
      <div className="h-8 flex items-center gap-1.5 pl-4 pr-2 flex-shrink-0">
        <span className="text-section uppercase text-tertiary">Objects</span>
        <span className="font-mono text-[11px] text-tertiary">{count}</span>
        <span className="flex-1" />
        <AddMenu />
      </div>
      <div className="flex-initial min-h-[64px] max-h-[40%] overflow-y-auto px-1.5 pb-2">
        {extras.map((c) => <ExtraRow key={c.key} chip={c} />)}
        <PathsPanel embedded />
      </div>
    </>
  )
}

function ProgramRow({ op, time, selected, stage }: { op: AnyOperation; time?: number; selected: boolean; stage?: 'rough' | 'finish' }) {
  const tool = useToolStore((s) => s.tools.find((t) => t.id === op.toolId))
  return (
    <button type="button" onClick={() => openOperation(op)}
      className={cx('w-full h-[26px] flex items-center gap-2 px-1.5 rounded-[5px] text-left',
        selected ? 'bg-hover' : 'hover:bg-hover')}>
      <span className="w-2 h-2 rounded-full flex-shrink-0 mx-1.5" style={{ background: opColor(op) }} />
      <span className={cx('flex-1 truncate text-label', selected ? 'text-primary' : 'text-secondary', !op.visible && 'opacity-60')}>
        {compactOpName(op, tool)}{stage === 'rough' ? ' (rough)' : ''}
      </span>
      {op.status === 'error'
        ? <span className="text-[11px] text-danger">error</span>
        : <span className={cx('font-mono text-[11px] tabular', selected ? 'text-secondary' : 'text-tertiary')}>{time !== undefined ? fmtMinSec(time) : '—'}</span>}
    </button>
  )
}

function ToolChange() {
  return (
    <div className="h-5 flex items-center gap-1.5 px-1 flex-shrink-0">
      <Wrench size={16} className="text-icon" />
      <span className="text-[11px] text-tertiary">Tool change</span>
      <span className="flex-1 h-px bg-default" />
    </div>
  )
}

function Program() {
  const operations = useToolpathStore((s) => s.operations)
  const tools = useToolStore((s) => s.tools)
  const selectedIds = usePathsStore((s) => s.selectedIds)
  const times = useOpRunTimes(operations, tools)
  const runs = useMemo(() => toolRuns(operations), [operations])
  const toolsById = useMemo(() => new Map(tools.map((t) => [t.id, t])), [tools])
  const hueOf = useMemo(() => toolHues(operations), [operations])
  const units = useWorkpieceStore((s) => s.units)
  const selected = new Set(selectedIds)
  const toolCount = new Set(runs.map((r) => r.toolId)).size
  const timeOf = (op: AnyOperation, stage?: 'rough' | 'finish') => {
    const total = times.total.get(op.id)
    if (total === undefined) return undefined
    const rough = times.rough.get(op.id) ?? 0
    return stage === 'rough' ? rough : stage === 'finish' ? total - rough : total
  }
  let total = 0
  for (const op of operations) total += (times.total.get(op.id) ?? 0)

  const bands: ReactNode[] = []
  runs.forEach((run, i) => {
    const tool = toolsById.get(run.toolId)
    let bandTime = 0
    for (const r of run.rows) bandTime += (timeOf(r.op, r.stage) ?? 0)
    if (i > 0) bands.push(<ToolChange key={`tc${i}`} />)
    bands.push(
      <div key={`b${i}`} className="flex rounded-lg bg-raised border border-subtle overflow-hidden flex-shrink-0">
        <span className="w-[3px] my-px ml-px rounded-sm flex-shrink-0" style={{ background: hueOf(run.toolId) }} />
        <div className="flex-1 min-w-0 flex flex-col gap-0.5 pt-2 pb-1.5 px-2.5">
          <div className="h-[22px] flex items-center gap-1.5">
            <span className="text-label font-semibold text-primary truncate">{tool?.name ?? 'Missing tool'}</span>
            {tool && <span className="text-[11px] text-tertiary flex-shrink-0">Ø{num(tool.diameterMM, units)}</span>}
            <span className="flex-1" />
            <span className="font-mono text-[11px] text-tertiary tabular">{fmtMinSec(bandTime)}</span>
          </div>
          {run.rows.map((r) => (
            <ProgramRow key={`${r.op.id}${r.stage ?? ''}`} op={r.op} stage={r.stage} time={timeOf(r.op, r.stage)}
              selected={pathIdsOf(r.op).some((id) => selected.has(id))} />
          ))}
        </div>
      </div>,
    )
  })

  return (
    <>
      <div className="h-9 flex items-center gap-1.5 pl-4 pr-3 pt-1 flex-shrink-0 border-t border-subtle" {...helpAttr('toolpaths-list')}>
        <span className="text-section uppercase text-tertiary">Program</span>
        <span className="text-[11px] text-tertiary">
          {operations.length} op{operations.length === 1 ? '' : 's'} · {toolCount} tool{toolCount === 1 ? '' : 's'}
        </span>
        <span className="flex-1" />
        {operations.length > 0 && <>
          <Timer size={16} className="text-icon" />
          <span className="font-mono text-[11px] text-secondary tabular">{fmtMinSec(total)}</span>
        </>}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-1.5 px-3 pt-1 pb-3">
        {operations.length === 0
          ? <p className="text-label text-tertiary px-1 pt-1">No toolpaths yet. Select an object and choose Add toolpath, in the tool rail or the bar under it.</p>
          : bands}
      </div>
    </>
  )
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
  const setup = useUIStore((s) => s.setupPanel)
  // Stock and Job open here, in place of the panel, from their cards at its top: where they
  // were clicked, with the way back in their header. The machine profile is a sheet.
  if (setup) return (
    <aside className="w-[304px] flex-shrink-0 flex flex-col bg-panel border-l border-subtle min-h-0"
      aria-label={setup === 'stock' ? 'Stock' : 'Job'} {...helpAttr(setup === 'stock' ? 'setup' : 'job')}>
      <PanelHeader title={setup === 'stock' ? 'Stock' : 'Job'}
        subtitle={setup === 'stock' ? 'Size, origin and material' : 'How this project is cut'}
        onClose={() => useUIStore.getState().setSetupPanel(null)} />
      <div className="flex-1 overflow-y-auto">{setup === 'stock' ? <StockSettings /> : <JobSettings />}</div>
    </aside>
  )
  return (
    <aside className="w-[304px] flex-shrink-0 flex flex-col bg-panel border-l border-subtle min-h-0" aria-label="Stock, objects and program">
      <StockCard />
      <JobCard />
      <Objects />
      <Program />
      <PreflightLine />
    </aside>
  )
}
