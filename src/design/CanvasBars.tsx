// THE FLOATING BARS over the Design canvas (01 Design › Viewport): the canvas controls top
// left, zoom top right, and at the bottom the selection bar over the Add toolpath dock.
// They float on the canvas rather than sit in a toolbar so the drawing keeps the room.
import { type ReactNode } from 'react'
import { FileStack, Magnet, LayoutGrid, Lock, LockOpen, Route, ChevronDown, Ellipsis } from 'lucide-react'
import { useUIStore, openForm } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import { useCanvasStore } from '../store/canvasStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { majorStepMM, minorStepMM, formatRulerLabel } from '../canvas/gridUtils'
import { SheetPicker } from '../components/SheetPicker'
import { useActiveSheet } from '../canvas/useSheets'
import { pathVisual } from '../panels/TimelinePanel'
import { opColor } from '../colors'
import { OpGlyph } from '../icons/registry'
import { shortcutLabel, withShortcut } from '../shortcuts'
import { helpAttr, type HelpTopic } from '../help/helpTopics'
import { Menu, cx } from '../ui'
import { RULER_H, RULER_W } from '../canvas/types'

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
  return (
    <div className={cx(floatCls, 'pointer-events-auto')} role="toolbar" aria-label="Selection">
      <span className="h-6 flex items-center gap-1.5 pl-2 pr-2.5 max-w-[180px]">
        <span className="text-icon flex"><Icon size={16} /></span>
        <span className="text-label font-semibold text-primary truncate">{n === 1 ? vis.label : `${n} objects`}</span>
      </span>
      <BarSep />
      {text && <>
        <BarButton onClick={() => focusInspector('text')} help="text">Edit text</BarButton>
        <BarButton onClick={() => focusInspector('font')} title="Font" className="pr-1.5">
          <span className="truncate max-w-[110px]">{text.fontFamily}</span><ChevronDown size={14} className="text-icon" />
        </BarButton>
        <BarButton onClick={() => openForm('along')} help="along">Along path</BarButton>
      </>}
      <BarButton onClick={() => openForm('duplicate')} help="duplicate">Duplicate</BarButton>
      <Menu title="More" align="right"
        buttonClassName="w-7 h-[26px] flex items-center justify-center rounded-[5px] text-icon hover:bg-hover"
        trigger={<Ellipsis size={16} />}
        items={[
          { label: 'Tabs', onSelect: () => openForm('tabs') },
          { label: 'Corners', onSelect: () => openForm('nodeedit') },
          { label: 'Offset', onSelect: () => openForm('offset') },
          { label: 'Pattern', onSelect: () => openForm('pattern') },
          { label: 'Boolean', onSelect: () => openForm('boolean'), disabled: n < 2 },
          { label: 'Weld', onSelect: () => openForm('weld') },
          { label: 'Nest', onSelect: () => openForm('nest') },
          { kind: 'separator' },
          { label: 'Group', shortcut: shortcutLabel('group'), onSelect: () => paths.groupSelected(), disabled: n < 2 },
          { label: 'Ungroup', shortcut: shortcutLabel('ungroup'), onSelect: () => paths.ungroupSelected() },
          { kind: 'separator' },
          { label: 'Delete', shortcut: '⌫', danger: true, onSelect: () => paths.deleteSelected() },
        ]} />
    </div>
  )
}

// ─── Add toolpath dock ───────────────────────────────────────────────────────

const DOCK: [string, string, HelpTopic][] = [
  ['profile', 'Profile', 'profile'], ['pocket', 'Pocket', 'pocket'], ['drill', 'Drill', 'drill'],
  ['vcarve', 'V-Carve', 'vcarve'], ['surface', 'Surface', 'surface'], ['inlay', 'Inlay', 'inlay'],
]
const MORE: [string, string][] = [
  ['trochoidal', 'Trochoidal'], ['photovcarve', 'Photo V-Carve'], ['profile3d', '3D Profile'],
  ['fluting', 'Fluting'], ['doublesided', 'Double-Sided'], ['tiling', 'Tiling'],
]

/** Every toolpath the app can add, dock order then More: also the Program panel's Add operation. */
export const ADD_TOOLPATHS: [string, string][] = [...DOCK.map(([t, l]) => [t, l] as [string, string]), ...MORE]

function DockItem({ type, label, help }: { type: string; label: string; help: HelpTopic }) {
  const active = useUIStore((s) => s.openFormId === type)
  const color = opColor({ type })
  return (
    <button type="button" onClick={() => openForm(type)} {...helpAttr(help)} aria-pressed={active} title={label} aria-label={label}
      className={cx('h-[27px] flex items-center gap-1.5 pl-2 pr-2 xl:pr-2.5 rounded-[7px] text-label whitespace-nowrap',
        active ? 'font-semibold' : 'text-secondary hover:bg-hover hover:text-primary')}
      style={active ? (type === 'vcarve'
        ? { background: 'rgb(var(--tint-vcarve-bg))', color: 'rgb(var(--tint-vcarve-fg))' }
        : { background: `color-mix(in srgb, ${color} 16%, transparent)`, color: `color-mix(in srgb, ${color} 60%, rgb(var(--text-primary)))` }) : undefined}>
      <OpGlyph type={type} color={color} size={12} /><span className="hidden xl:inline">{label}</span>
    </button>
  )
}

export function ToolpathDock() {
  const form = useUIStore((s) => s.openFormId)
  const moreActive = MORE.some(([t]) => t === form)
  return (
    <div className={cx('flex items-center gap-0.5 p-1 rounded-[10px] bg-raised border border-default shadow-[0_8px_24px_rgb(0_0_0/0.5)] pointer-events-auto')}
      role="toolbar" aria-label="Add toolpath" {...helpAttr('toolpaths-list')}>
      {/* On a narrow canvas the dock keeps its glyphs and drops the words (each keeps its
          name as a tooltip), so it never runs under the side panels. */}
      <span className="flex items-center gap-1.5 pl-2 pr-2.5 text-label font-semibold text-primary whitespace-nowrap">
        <Route size={16} className="text-icon-strong" /><span className="hidden xl:inline">Add toolpath</span>
      </span>
      <span className="w-px h-5 bg-default mx-0.5" />
      {DOCK.map(([t, l, h]) => <DockItem key={t} type={t} label={l} help={h} />)}
      <Menu title="More toolpaths" align="right"
        buttonClassName={cx('h-7 flex items-center gap-1 pl-2.5 pr-2 rounded-[7px] text-label',
          moreActive ? 'bg-hover text-primary font-semibold' : 'text-secondary hover:bg-hover hover:text-primary')}
        trigger={<>More<ChevronDown size={14} className="text-icon" /></>}
        items={MORE.map(([t, l]) => ({
          label: l, icon: <OpGlyph type={t} color={opColor({ type: t })} size={12} />,
          onSelect: () => openForm(t),
        }))} />
    </div>
  )
}

/** The bottom of the canvas: the selection bar above the dock, both centred. */
export function CanvasBottomBars() {
  return (
    <div className="absolute inset-x-0 bottom-4 z-10 flex flex-col items-center gap-2.5 pointer-events-none">
      <SelectionBar />
      <ToolpathDock />
    </div>
  )
}
