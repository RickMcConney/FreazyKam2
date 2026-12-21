// THE START PANEL: what was just started in the tool list, in a column beside it (Design,
// left of the canvas). Where something new is begun is where its settings are:
//   - a drawing tool's settings while it is on — the next shape's size, the next text;
//   - the Properties of the shape just drawn with it, while that is still the selection (the
//     same fields as the next shape's, useToolDefaultsShown). Any other selection, or the
//     same shape picked again later, has its Properties in the right panel (design/LeftPanel);
//   - the form of a toolpath, a Modify tool, Hold-down or Job chosen in the tool list or in
//     its menu by the part (design/FormHost, design/toolMenus). The same form opened on an
//     existing operation shows right;
//   - the clock designer, for a new clock (Parts › Clock); it stays here as that clock's
//     editor once placed. An existing clock reopened from its chip shows right.
//
// A column rather than a card over the canvas, so nothing of the drawing is covered; the
// canvas narrows while it shows, and the drawing stays where it is on screen (the view pans
// back by as much, canvas/useCanvasView). Its × puts the tool down, drops the selection or
// closes the form.
//
// Not shown while the panel on the right holds a form or the clock, or Constrain is on: that
// is then what is being worked on.
import { useEffect } from 'react'
import { useUIStore } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import PropertiesPanel from '../panels/PropertiesPanel'
import { pathVisual } from '../panels/TimelinePanel'
import ShapePanel, { toolCardMeta, useToolDefaultsShown } from '../panels/draw/ShapePanel'
import { SelectionCuts } from './OpTags'
import { FormSlot } from './FormHost'
import ClockPanel from '../panels/draw/ClockPanel'
import { PanelHeader } from './PanelHeader'
import { helpAttr } from '../help/helpTopics'
import { PATH_COLOR } from '../colors'

export type StartPanelKind = 'tool' | 'properties' | 'form' | 'clock'

// The pen has no settings of its own: its curve types are rows of the tool list (design/ToolRail).
const NOT_DRAWING = new Set(['select', 'pen', 'constrain', 'measure', 'stamp', 'region', 'drill'])

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id))

/** What the start panel shows now: a form started in the tool list, the drawing tool's
 *  settings, the Properties of the shape just drawn, or nothing (and then it is not there). */
export function useStartPanel(): StartPanelKind | null {
  const design = useUIStore((s) => s.step === 'design')
  const form = useUIStore((s) => (s.machineFormActive || s.clockPanelOpen ? s.formSide : null))
  const clock = useUIStore((s) => s.clockPanelOpen)
  const blocked = useUIStore((s) => s.activeTool === 'constrain' || !!s.focusConstraintId)
  const drawing = useUIStore((s) => !NOT_DRAWING.has(s.activeTool))
  const fresh = useUIStore((s) => s.freshIds)
  const selected = usePathsStore((s) => s.selectedIds)
  const defaultsShown = useToolDefaultsShown()
  if (!design) return null
  if (form === 'left') return clock ? 'clock' : 'form'
  if (form || blocked) return null
  if (drawing && defaultsShown) return 'tool'
  return fresh && selected.length > 0 && sameSet(fresh, selected) ? 'properties' : null
}

export default function StartPanel() {
  const kind = useStartPanel()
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
  const column = 'w-[320px] flex-shrink-0 flex flex-col bg-panel border-r border-subtle min-h-0 overflow-hidden'

  if (kind === 'form') return <aside className={column} aria-label="Form"><FormSlot /></aside>
  if (kind === 'clock') return <aside className={column} aria-label="Clock"><ClockPanel /></aside>

  let header: React.ReactNode
  let body: React.ReactNode
  if (kind === 'tool') {
    const meta = toolCardMeta(activeTool, fromCentre)
    header = <PanelHeader title={meta.label} subtitle={meta.hint}
      lead={meta.icon && <span className="w-8 h-8 rounded-[7px] flex items-center justify-center flex-shrink-0 bg-raised" style={{ color: PATH_COLOR }}>{meta.icon}</span>}
      onClose={() => useUIStore.getState().setActiveTool('select')} />
    body = <ShapePanel card />
  } else {
    // The name once; its kind only where the name does not already say it.
    const name = selCount === 1 ? first?.name ?? '' : `${selCount} objects`
    const what = selCount === 1 && first ? pathVisual(first).label : ''
    header = <PanelHeader title={name} subtitle={what && what !== name ? `${what} · Properties` : 'Properties'}
      onClose={() => usePathsStore.getState().selectPath(null)} />
    body = <div className="contents" {...helpAttr('properties')}><SelectionCuts /><PropertiesPanel /></div>
  }
  return (
    <aside className={column} aria-label={kind === 'tool' ? 'Tool settings' : 'Properties'}>
      {header}
      <div className="flex-1 min-h-0 flex flex-col overflow-y-auto">{body}</div>
    </aside>
  )
}
