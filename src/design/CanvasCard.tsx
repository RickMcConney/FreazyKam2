// THE CANVAS CARD: what you are working on with the drawing, as a card on the canvas, top
// left under the canvas bar. While a drawing tool is on, that tool's settings — the next
// shape's size, the next text, the pen's curve type; once something is selected (the shape
// just drawn, a part clicked), its Properties. One card for both, so drawing a star and then
// adjusting it happen in one place: the star just drawn is selected, and its Properties are
// the same fields as the next star's (useToolDefaultsShown).
//
// It folds to its header (remembered), its × puts the tool down or drops the selection, and
// it scrolls inside a height that leaves the bottom bars free. It stays put top left rather
// than following the selection, which would put it over what is being looked at.
//
// Not shown while a rail flyout is open (picking a shape arms its tool at once, and the card
// would show behind the picker), nor while the panel on the right holds a form, Constrain or
// the clock: that is then what is being worked on, and it has the selection's paths in hand.
import { ChevronDown, X } from 'lucide-react'
import { useUIStore } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import ShapePanel, { toolCardMeta, useToolDefaultsShown } from '../panels/draw/ShapePanel'
import PropertiesPanel from '../panels/PropertiesPanel'
import { pathVisual } from '../panels/TimelinePanel'
import { SelectionCuts } from './OpTags'
import { RULER_H, RULER_W } from '../canvas/types'
import { PATH_COLOR } from '../colors'
import { helpAttr } from '../help/helpTopics'
import { cx } from '../ui'

// The pen has no card: its curve types are rows of their own in the tool list (design/ToolRail).
const NOT_DRAWING = new Set(['select', 'pen', 'constrain', 'measure', 'stamp', 'region', 'drill'])

/** The card's width and where it sits, for what has to keep clear of it (the hint pills). */
export const CARD_W = 320
export const CARD_LEFT = RULER_W + 12

/** What the canvas card shows now: the drawing tool's settings, the selection's Properties, or nothing. */
export function useCanvasCard(): 'tool' | 'properties' | null {
  const blocked = useUIStore((s) => s.step !== 'design' || !!s.pickerPanel || s.shapesPanelOpen
    || s.machineFormActive || s.clockPanelOpen || s.activeTool === 'constrain' || !!s.focusConstraintId)
  const drawing = useUIStore((s) => !NOT_DRAWING.has(s.activeTool))
  const selected = usePathsStore((s) => s.selectedIds.length > 0)
  const defaultsShown = useToolDefaultsShown()
  if (blocked) return null
  if (drawing && defaultsShown) return 'tool'
  return selected ? 'properties' : null
}

function Header({ icon, title, sub, open, onClose, closeLabel }: {
  icon?: React.ReactNode; title: React.ReactNode; sub?: React.ReactNode; open: boolean; onClose: () => void; closeLabel: string
}) {
  const toggle = () => useUIStore.getState().setPropertiesOpen(!open)
  return (
    <div className={cx('flex items-center gap-1 pl-2 pr-1.5 h-12 flex-shrink-0', open && 'border-b border-subtle')}>
      <button type="button" onClick={toggle} aria-expanded={open} title={open ? 'Fold the card' : 'Unfold the card'}
        className="group/ch flex-1 min-w-0 h-10 flex items-center gap-2.5 pl-1 pr-1.5 rounded-lg hover:bg-hover text-left">
        {icon && <span className="w-7 h-7 rounded-md bg-hover flex items-center justify-center flex-shrink-0" style={{ color: PATH_COLOR }}>{icon}</span>}
        <span className="flex-1 min-w-0 flex flex-col">
          <span className="text-body font-semibold text-primary truncate">{title}</span>
          {sub && <span className="text-[11px] text-tertiary truncate">{sub}</span>}
        </span>
        <ChevronDown size={14} className={cx('text-icon flex-shrink-0 transition-transform group-hover/ch:text-icon-strong', !open && '-rotate-90')} />
      </button>
      <button type="button" onClick={onClose} title={closeLabel} aria-label={closeLabel}
        className="w-8 h-8 flex items-center justify-center rounded-md text-icon hover:bg-hover hover:text-icon-strong flex-shrink-0">
        <X size={16} />
      </button>
    </div>
  )
}

export default function CanvasCard() {
  const kind = useCanvasCard()
  const open = useUIStore((s) => s.propertiesOpen)
  const activeTool = useUIStore((s) => s.activeTool)
  const fromCentre = useUIStore((s) => s.shapeFromCenter)
  const selCount = usePathsStore((s) => s.selectedIds.length)
  const first = usePathsStore((s) => (s.selectedIds.length ? s.paths.find((p) => p.id === s.selectedIds[0]) : undefined))
  if (!kind) return null

  let header: React.ReactNode
  let body: React.ReactNode
  if (kind === 'tool') {
    const meta = toolCardMeta(activeTool, fromCentre)
    header = <Header icon={meta.icon} title={meta.label} sub={meta.hint} open={open}
      closeLabel="Done — back to Select (Esc)" onClose={() => useUIStore.getState().setActiveTool('select')} />
    body = <ShapePanel palette={false} card />
  } else {
    // The name once; its kind only where the name does not already say it.
    const name = selCount === 1 ? first?.name ?? '' : `${selCount} objects`
    const what = selCount === 1 && first ? pathVisual(first).label : ''
    header = <Header title={name} sub={what && what !== name ? `${what} · Properties` : 'Properties'} open={open}
      closeLabel="Deselect (Esc)" onClose={() => usePathsStore.getState().selectPath(null)} />
    body = <div className="contents" {...helpAttr('properties')}><SelectionCuts /><PropertiesPanel /></div>
  }
  return (
    <div className="absolute z-10 flex flex-col rounded-xl bg-raised border border-default shadow-[0_8px_24px_rgb(0_0_0/0.35)] overflow-hidden"
      style={{ left: CARD_LEFT, top: RULER_H + 52, width: CARD_W, maxHeight: `calc(100% - ${RULER_H + 52 + 76}px)` }}
      role="region" aria-label={kind === 'tool' ? 'Tool settings' : 'Properties'}>
      {header}
      {open && <div className="min-h-0 flex flex-col overflow-y-auto">{body}</div>}
    </div>
  )
}
