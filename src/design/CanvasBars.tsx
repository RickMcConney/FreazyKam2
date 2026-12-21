// THE FLOATING BARS over the Design canvas (01 Design › Viewport): the canvas controls top
// left, zoom top right, and at the bottom the selection bar.
// They float on the canvas rather than sit in a toolbar so the drawing keeps the room.
import { type ReactNode } from 'react'
import { FileStack, Magnet, LayoutGrid, Lock, LockOpen, ChevronDown, Ellipsis, Route, Spline, Ruler } from 'lucide-react'
import { useUIStore, openForm } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import { useCanvasStore } from '../store/canvasStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { majorStepMM, minorStepMM, formatRulerLabel } from '../canvas/gridUtils'
import { SheetPicker } from '../components/SheetPicker'
import { useActiveSheet } from '../canvas/useSheets'
import { pathVisual } from '../panels/TimelinePanel'
import { shortcutLabel, withShortcut } from '../shortcuts'
import { helpAttr, type HelpTopic } from '../help/helpTopics'
import { Menu, cx } from '../ui'
import { RULER_H, RULER_W } from '../canvas/types'
import { PATH_TOOL_LIST, unfitReason } from './AddToolpaths'
import { PATH_TOOL_ICONS } from '../icons/registry'
import { CutOrderBar } from './ToolpathsBars'

/** A floating bar: raised, bordered, a soft shadow so it reads above the drawing. */
export const floatCls = 'flex items-center gap-0.5 p-[3px] rounded-lg bg-raised border border-default shadow-[0_8px_24px_rgb(0_0_0/0.35)]'
const BarSep = () => <span className="w-px h-4 bg-default mx-0.5 flex-shrink-0" />

function BarButton({ children, active, onClick, title, help, className }: {
  children: ReactNode; active?: boolean; onClick?: () => void; title?: string; help?: HelpTopic; className?: string
}) {
  return (
    <button type="button" onClick={onClick} title={title} aria-pressed={active} {...(help ? helpAttr(help) : {})}
      className={cx('h-6 flex items-center gap-1.5 pl-1.5 pr-2 rounded-[5px] text-label',
        active ? 'bg-hover text-primary font-semibold' : 'text-secondary hover:bg-hover hover:text-primary', className)}>
      {children}
    </button>
  )
}

/** Sheet, snap, grid, lock dragging. Top left, clear of the rulers. */
export function CanvasControls() {
  const snap = useUIStore((s) => s.snapEnabled)
  const locked = useUIStore((s) => s.moveLocked)
  const measuring = useUIStore((s) => s.activeTool === 'measure')
  const units = useWorkpieceStore((s) => s.units)
  const scale = useCanvasStore((s) => s.zoomPct)
  const tiling = useWorkpieceStore((s) => s.tiling)
  const { cells } = useActiveSheet()
  const grid = formatRulerLabel(minorStepMM(majorStepMM(scale, units), units), units, false) + (units === 'in' ? '"' : ' mm')
  const several = tiling ? true : cells.length > 1
  const ui = () => useUIStore.getState()
  return (
    <div className={cx('absolute z-10', floatCls)} style={{ left: RULER_W + 12, top: RULER_H + 12 }}>
      {several
        ? <span className="contents" {...helpAttr('sheets')}><SheetPicker /></span>
        : <span className="h-6 flex items-center gap-1.5 pl-1.5 pr-2 text-label text-secondary" {...helpAttr('sheets')}
            title="All parts fit on one sheet of stock. A nest that needs more adds sheets.">
            <FileStack size={16} className="text-icon" />Sheet 1 of 1
          </span>}
      <BarSep />
      <BarButton active={snap} onClick={() => ui().toggleSnap()} help="snap"
        title={withShortcut(`Snap to grid — ${snap ? 'on' : 'off'}`, 'snap')}>
        <Magnet size={16} className={snap ? 'text-icon-strong' : 'text-icon'} />Snap
      </BarButton>
      <BarButton active={measuring} onClick={() => ui().pickTool(measuring ? 'select' : 'measure')} help="measure"
        title={withShortcut('Measure — click two points', 'measure')}>
        <Ruler size={16} className={measuring ? 'text-icon-strong' : 'text-icon'} />Measure
      </BarButton>
      <span className="h-6 flex items-center gap-1.5 pl-1.5 pr-2 text-icon" title="Grid square at this zoom">
        <LayoutGrid size={16} /><span className="font-mono text-[11px] text-secondary tabular">{grid}</span>
      </span>
      <BarButton active={locked} onClick={() => ui().toggleMoveLock()} help="lock-dragging" className="pr-1.5"
        title={withShortcut(locked
          ? 'Dragging locked — parts move only by Shift-drag, arrow keys or typed values'
          : 'Lock dragging — stop parts being dragged, resized or rotated by mistake', 'lock')}>
        {locked ? <Lock size={16} className="text-icon-strong" /> : <LockOpen size={16} className="text-icon" />}
      </BarButton>
    </div>
  )
}

// ─── Selection bar ───────────────────────────────────────────────────────────

/** Focus a field of the inspector's Properties (the text, the font). */
function focusInspector(field: 'text' | 'font') {
  const el = document.querySelector<HTMLElement>(`[data-inspector-field="${field}"]`)
  const target = el?.matches('input,select,button') ? el : el?.querySelector<HTMLElement>('input,select,button')
  target?.focus()
  if (target instanceof HTMLInputElement) target.select()
}

export function SelectionBar() {
  const selectedIds = usePathsStore((s) => s.selectedIds)
  const first = usePathsStore((s) => (s.selectedIds.length ? s.paths.find((p) => p.id === s.selectedIds[0]) : undefined))
  const form = useUIStore((s) => s.openFormId)
  const nodeEdit = useUIStore((s) => s.nodeEditPathId)
  if (!first || form || nodeEdit) return null
  const n = selectedIds.length
  const vis = pathVisual(first)
  const Icon = vis.Icon
  const text = n === 1 && first.shapeParams?.type === 'text' ? first.shapeParams : null
  const paths = usePathsStore.getState()
  const allPaths = paths.paths
  const selected = allPaths.filter((p) => selectedIds.includes(p.id))
  return (
    <div className={cx(floatCls, 'pointer-events-auto')} role="toolbar" aria-label="Selection">
      <span className="h-6 flex items-center gap-1.5 pl-2 pr-2.5 max-w-[180px]">
        <span className="text-icon flex"><Icon size={16} /></span>
        <span className="text-label font-semibold text-primary truncate">{n === 1 ? vis.label : `${n} objects`}</span>
      </span>
      <BarSep />
      {/* What to do with the selection: cut it, change it, copy it. The rest of the edits
          (group, delete) wait under ⋯; the path tools are the rail's Path tools, as a menu. */}
      <BarButton onClick={() => useUIStore.getState().setPickerPanel('toolpaths')} help="toolpaths-list" title="Add a toolpath that cuts the selection">
        <Route size={14} className="text-icon" />Add toolpath
      </BarButton>
      <Menu title="Path tools" align="right"
        buttonClassName="h-[26px] flex items-center gap-1 pl-1.5 pr-1 rounded-[5px] text-label text-secondary hover:bg-hover hover:text-primary"
        trigger={<><Spline size={14} className="text-icon" />Path tools<ChevronDown size={14} className="text-icon" /></>}
        items={PATH_TOOL_LIST.filter((e) => e.id !== 'duplicate').map((e) => {
          const reason = unfitReason(e.id, selected, allPaths)
          const ToolIcon = PATH_TOOL_ICONS[e.id]
          return { label: e.label, icon: <ToolIcon size={14} />, title: reason ?? e.desc, disabled: !!reason, onSelect: () => openForm(e.id, 'pathtools') }
        })} />
      {text && <>
        <BarButton onClick={() => focusInspector('text')} help="text">Edit text</BarButton>
        <BarButton onClick={() => focusInspector('font')} title="Font" className="pr-1.5">
          <span className="truncate max-w-[110px]">{text.fontFamily}</span><ChevronDown size={14} className="text-icon" />
        </BarButton>
      </>}
      <BarButton onClick={() => openForm('duplicate')} help="duplicate">Duplicate</BarButton>
      <Menu title="More" align="right"
        buttonClassName="w-7 h-[26px] flex items-center justify-center rounded-[5px] text-icon hover:bg-hover"
        trigger={<Ellipsis size={16} />}
        items={[
          { label: 'Group', shortcut: shortcutLabel('group'), onSelect: () => paths.groupSelected(), disabled: n < 2 },
          { label: 'Ungroup', shortcut: shortcutLabel('ungroup'), onSelect: () => paths.ungroupSelected() },
          { kind: 'separator' },
          { label: 'Deselect', shortcut: shortcutLabel('deselect'), onSelect: () => paths.selectPath(null) },
          { label: 'Delete', shortcut: '⌫', danger: true, onSelect: () => paths.deleteSelected() },
        ]} />
    </div>
  )
}

/** The bottom of the canvas: the selection bar, centred, and under it the cut order while
 *  the Program is open. One column, so the two never sit on top of each other. */
export function CanvasBottomBars({ cutOrder = false }: { cutOrder?: boolean }) {
  return (
    <div className="absolute inset-x-2 bottom-4 z-10 flex flex-col items-center gap-2.5 pointer-events-none">
      <SelectionBar />
      {cutOrder && <CutOrderBar />}
    </div>
  )
}
