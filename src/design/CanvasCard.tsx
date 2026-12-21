// THE CANVAS CARD: what was just started in the tool list, beside it, top left on the canvas
// under the canvas bar. Where something new is begun is where its settings are:
//   - a drawing tool's settings while it is on — the next shape's size, the next text;
//   - the Properties of the shape just drawn with it, while that is still the selection (the
//     same fields as the next shape's, useToolDefaultsShown). Any other selection, or the
//     same shape picked again later, has its Properties in the right panel (design/LeftPanel);
//   - the form of a toolpath, a Modify tool, Hold-down or Job chosen in the tool list or its
//     flyout (design/FormHost). The same form opened on an existing operation shows right.
//
// Tool and Properties fold to their header (remembered); the × puts the tool down or drops
// the selection; a form has its own header. It scrolls inside a height that leaves the
// bottom bars free.
//
// Not shown while a rail flyout is open (picking a shape arms its tool at once, and the card
// would show behind the picker), nor while the panel on the right holds a form, Constrain or
// the clock: that is then what is being worked on.
import { ChevronDown, X } from 'lucide-react'
import { useEffect } from 'react'
import { useUIStore } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import PropertiesPanel from '../panels/PropertiesPanel'
import { pathVisual } from '../panels/TimelinePanel'
import { SelectionCuts } from './OpTags'
import { FormSlot } from './FormHost'
import { helpAttr } from '../help/helpTopics'
import ShapePanel, { toolCardMeta, useToolDefaultsShown } from '../panels/draw/ShapePanel'
import { RULER_H, RULER_W } from '../canvas/types'
import { PATH_COLOR } from '../colors'
import { cx } from '../ui'

// The pen has no card: its curve types are rows of their own in the tool list (design/ToolRail).
const NOT_DRAWING = new Set(['select', 'pen', 'constrain', 'measure', 'stamp', 'region', 'drill'])

export type CanvasCardKind = 'tool' | 'properties' | 'form'

/** The card's width and where it sits, for what has to keep clear of it (the hint pills). */
export const CARD_W = 320
export const CARD_LEFT = RULER_W + 12

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id))

/** What the canvas card shows now: a form started in the tool list, the drawing tool's
 *  settings, the Properties of the shape just drawn, or nothing. */
export function useCanvasCard(): CanvasCardKind | null {
  const design = useUIStore((s) => s.step === 'design')
  const form = useUIStore((s) => (s.machineFormActive ? s.formSide : null))
  const blocked = useUIStore((s) => !!s.pickerPanel || s.shapesPanelOpen
    || s.clockPanelOpen || s.activeTool === 'constrain' || !!s.focusConstraintId)
  const drawing = useUIStore((s) => !NOT_DRAWING.has(s.activeTool))
  const fresh = useUIStore((s) => s.freshIds)
  const selected = usePathsStore((s) => s.selectedIds)
  const defaultsShown = useToolDefaultsShown()
  if (!design) return null
  if (form === 'left') return 'form'
  if (form || blocked) return null
  if (drawing && defaultsShown) return 'tool'
  return fresh && selected.length > 0 && sameSet(fresh, selected) ? 'properties' : null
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

  // The shape just drawn stays "just drawn" only until the selection changes: anything else
  // selected, or the same shape picked again later, is an existing one, shown on the right.
  useEffect(() => usePathsStore.subscribe((st, prev) => {
    if (st.selectedIds === prev.selectedIds) return
    const fresh = useUIStore.getState().freshIds
    if (fresh && !sameSet(fresh, st.selectedIds)) useUIStore.getState().setFreshIds(null)
  }), [])

  if (!kind) return null
  const top = RULER_H + 52
  const frame = 'absolute z-10 flex flex-col rounded-xl bg-raised border border-default shadow-[0_8px_24px_rgb(0_0_0/0.35)] overflow-hidden'

  if (kind === 'form') return (
    <div className={frame} role="region" aria-label="Form"
      style={{ left: CARD_LEFT, top, width: CARD_W, maxHeight: `calc(100% - ${top + 76}px)` }}>
      {/* As tall as the form, up to the room there is; it scrolls inside beyond that. */}
      <FormSlot className="min-h-0 flex flex-col overflow-hidden" />
    </div>
  )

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
    <div className={frame} style={{ left: CARD_LEFT, top, width: CARD_W, maxHeight: `calc(100% - ${top + 76}px)` }}
      role="region" aria-label={kind === 'tool' ? 'Tool settings' : 'Properties'}>
      {header}
      {open && <div className="min-h-0 flex flex-col overflow-y-auto">{body}</div>}
    </div>
  )
}
