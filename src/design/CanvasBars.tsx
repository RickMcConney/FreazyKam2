// THE FLOATING BARS over the Design canvas (01 Design › Viewport): the canvas controls top
// left (with the Program open, its View button too), zoom top right, and at the bottom the
// selection bar, with the Program's cut order under it.
// They float on the canvas rather than sit in a toolbar so the drawing keeps the room.
import { makesNew } from '../canvas/toolSelection'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { FileStack, Magnet, LayoutGrid, Lock, LockOpen, ChevronDown, Ellipsis, Route, Spline } from 'lucide-react'
import { useUIStore, openForm } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import { useCanvasStore } from '../store/canvasStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { gridSteps, formatRulerLabel } from '../canvas/gridUtils'
import { SheetPicker } from '../components/SheetPicker'
import { useActiveSheet } from '../canvas/useSheets'
import { pathVisual } from '../panels/pathVisual'
import { shortcutLabel, withShortcut } from '../shortcuts'
import { helpAttr, type HelpTopic } from '../help/helpTopics'
import { Menu, cx } from '../ui'
import { FLOAT_INSET, ZOOM_BAR_ROOM } from '../canvas/types'
import { groupMenuItems } from './toolMenus'
import { ToolpathViewButton } from './ToolpathsBars'
import { useProgramShown } from './useProgramShown'
import { fontDef, fontLabel } from '../shapes/fontLibrary'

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
/** Is the canvas this bar floats on narrower than `px`? Wide side panels
 *  or a small window leave the top bars too little room for their words. */
function useNarrowCanvas(bar: React.RefObject<HTMLElement | null>, px: number): boolean {
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const host = bar.current?.parentElement
    if (!host) return
    const ro = new ResizeObserver(() => setNarrow(host.clientWidth < px))
    ro.observe(host)
    return () => ro.disconnect()
  }, [bar, px])
  return narrow
}

export function CanvasControls() {
  const snap = useUIStore((s) => s.snapEnabled)
  const locked = useUIStore((s) => s.moveLocked)
  const units = useWorkpieceStore((s) => s.units)
  const scale = useCanvasStore((s) => s.zoomPct)
  const tiling = useWorkpieceStore((s) => s.tiling)
  const { cells } = useActiveSheet()
  const gridLock = useUIStore((s) => s.gridLock)
  const grid = formatRulerLabel(gridSteps(scale, units, gridLock).minorMM, units, false) + (units === 'in' ? '"' : ' mm')
  const several = tiling ? true : cells.length > 1
  const programShown = useProgramShown()
  const ui = () => useUIStore.getState()
  // Short of room beside the zoom controls, the words go and the icons (with their tooltips) stay.
  const bar = useRef<HTMLDivElement>(null)
  const compact = useNarrowCanvas(bar, 860)
  return (
    <div ref={bar} className={cx('absolute z-10', floatCls)} style={{ left: FLOAT_INSET, top: FLOAT_INSET }}>
      {several
        ? <span className="contents" {...helpAttr('sheets')}><SheetPicker /></span>
        : <span className="h-6 flex items-center gap-1.5 pl-1.5 pr-2 text-label text-secondary" {...helpAttr('sheets')}
            title="All parts fit on one sheet of stock. A nest that needs more adds sheets.">
            <FileStack size={16} className="text-icon" />{compact ? '1/1' : 'Sheet 1 of 1'}
          </span>}
      <BarSep />
      <BarButton active={snap} onClick={() => ui().toggleSnap()} help="snap"
        title={withShortcut(`Snap to grid — ${snap ? 'on' : 'off'}`, 'snap')}>
        <Magnet size={16} className={snap ? 'text-icon-strong' : 'text-icon'} />{!compact && 'Snap'}
      </BarButton>
      {/* Its own small lock beside the size, and the blue of a setting that is on: the lock next
          along is the dragging's. */}
      <BarButton active={!!gridLock} onClick={() => ui().toggleGridLock(scale, units)} help="grid-lock"
        title={gridLock ? `Grid locked at ${grid} — zooming does not change it. Click to unlock` : `Grid square at this zoom: ${grid}. Click to lock it at this size`}>
        <LayoutGrid size={16} className={gridLock ? 'text-tint-select-fg' : 'text-icon'} />
        <span className={cx('font-mono text-[11px] tabular', gridLock ? 'text-tint-select-fg' : 'text-secondary')}>{grid}</span>
        {gridLock && <Lock size={11} className="text-tint-select-fg" aria-label="locked" />}
      </BarButton>
      <BarButton active={locked} onClick={() => ui().toggleMoveLock()} help="lock-dragging" className="pr-1.5"
        title={withShortcut(locked
          ? 'Dragging locked — parts move only by Shift-drag, arrow keys or typed values'
          : 'Lock dragging — stop parts being dragged, resized or rotated by mistake', 'lock')}>
        {locked ? <Lock size={16} className="text-icon-strong" /> : <LockOpen size={16} className="text-icon" />}
      </BarButton>
      {programShown && <><BarSep /><ToolpathViewButton compact={compact} /></>}
    </div>
  )
}

// ─── Selection bar ───────────────────────────────────────────────────────────

/** Focus a field of the panel's Properties (the text, the font). */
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
  // Not while a tool that places things is on: the shape just placed is selected, but the next
  // click makes another, so a bar about the selection would say the wrong thing (and cover
  // canvas). It comes back with the selection when the tool is put down.
  const placing = useUIStore((s) => makesNew(s.activeTool) || s.activeTool === 'stamp')
  if (!first || form || nodeEdit || placing) return null
  const n = selectedIds.length
  const vis = pathVisual(first)
  const Icon = vis.Icon
  const text = n === 1 && first.shapeParams?.type === 'text' ? first.shapeParams : null
  const paths = usePathsStore.getState()
  return (
    <div className={cx(floatCls, 'pointer-events-auto')} role="toolbar" aria-label="Selection">
      <span className="h-6 flex items-center gap-1.5 pl-2 pr-2.5 max-w-[180px]">
        <span className="text-icon flex"><Icon size={16} /></span>
        <span className="text-label font-semibold text-primary truncate">{n === 1 ? first.name || vis.label : `${n} objects`}</span>
      </span>
      <BarSep />
      {/* What to do with the selection: cut it, change it, copy it. The rest of the edits
          (group, delete) wait under ⋯; Add toolpath and Modify are the tool list's groups, as menus (design/toolMenus). */}
      <Menu title="Add a toolpath that cuts the selection" align="right" help={helpAttr('toolpaths-list')}
        buttonClassName="h-[1.625rem] flex items-center gap-1 pl-1.5 pr-1 rounded-[5px] text-label text-secondary hover:bg-hover hover:text-primary"
        trigger={<><Route size={14} className="text-icon" />Add toolpath<ChevronDown size={14} className="text-icon" /></>}
        items={groupMenuItems('toolpaths')} />
      <Menu title="Modify" align="right"
        buttonClassName="h-[1.625rem] flex items-center gap-1 pl-1.5 pr-1 rounded-[5px] text-label text-secondary hover:bg-hover hover:text-primary"
        trigger={<><Spline size={14} className="text-icon" />Modify<ChevronDown size={14} className="text-icon" /></>}
        items={groupMenuItems('pathtools').filter((it) => it.kind !== 'item' || it.label !== 'Duplicate')} />
      {text && <>
        <BarButton onClick={() => focusInspector('text')} help="text">Edit text</BarButton>
        <BarButton onClick={() => focusInspector('font')} title="Font" className="pr-1.5">
          <span className="truncate max-w-[110px]">{fontDef(text.fontFamily)?.label ?? fontLabel(text.fontFamily)}</span><ChevronDown size={14} className="text-icon" />
        </BarButton>
      </>}
      <BarButton onClick={() => openForm('duplicate', undefined, 'left')} help="duplicate">Duplicate</BarButton>
      <Menu title="More" align="right"
        buttonClassName="w-7 h-[1.625rem] flex items-center justify-center rounded-[5px] text-icon hover:bg-hover"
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

/** The bottom of the canvas: the selection bar, centred. */
export function CanvasBottomBars() {
  return (
    <div className="absolute z-10 flex flex-col items-center gap-2 pointer-events-none" style={{ left: ZOOM_BAR_ROOM, right: ZOOM_BAR_ROOM, bottom: FLOAT_INSET }}>
      <SelectionBar />
    </div>
  )
}
