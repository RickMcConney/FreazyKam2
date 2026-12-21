// THE START PANEL: what is being started in the tool list, in a column beside it (Design,
// left of the canvas). Where something new is begun is where its settings are:
//   - a drawing tool's settings while it is on — the next shape's size, the next text. Once
//     placed (or a pen path closed) the thing exists, and its Properties are in the right
//     panel with every other existing thing's (design/LeftPanel);
//   - the form of a toolpath, a Modify tool, Hold-down or Job chosen in the tool list or in
//     its menu by the part (design/FormHost, design/toolMenus). The same form opened on an
//     existing operation shows right;
//   - the clock designer, for a new clock (Parts › Clock); it stays here as that clock's
//     editor once placed. An existing clock reopened from its chip shows right.
//
// A column rather than a card over the canvas, so nothing of the drawing is covered; the
// canvas narrows while it shows, and the drawing stays where it is on screen (the view pans
// back by as much, canvas/useCanvasView). Its × puts the tool down or closes the form.
//
// Not shown while the panel on the right holds a form or the clock, or Constrain is on: that
// is then what is being worked on.
import { useUIStore } from '../store/uiStore'
import ShapePanel, { toolCardMeta, useToolDefaultsShown } from '../panels/draw/ShapePanel'
import { FormSlot } from './FormHost'
import ClockPanel from '../panels/draw/ClockPanel'
import { PanelHeader } from './PanelHeader'
import { PATH_COLOR } from '../colors'

export type StartPanelKind = 'tool' | 'form' | 'clock'

// The pen has no settings of its own: its curve types are rows of the tool list (design/ToolRail).
const NOT_DRAWING = new Set(['select', 'pen', 'constrain', 'measure', 'stamp', 'region', 'drill'])

/** What the start panel shows now: a form or the clock designer started in the tool list, the
 *  drawing tool's settings, or nothing (and then it is not there). */
export function useStartPanel(): StartPanelKind | null {
  const design = useUIStore((s) => s.step === 'design')
  const form = useUIStore((s) => (s.machineFormActive || s.clockPanelOpen ? s.formSide : null))
  const clock = useUIStore((s) => s.clockPanelOpen)
  const blocked = useUIStore((s) => s.activeTool === 'constrain' || !!s.focusConstraintId)
  const drawing = useUIStore((s) => !NOT_DRAWING.has(s.activeTool))
  const defaultsShown = useToolDefaultsShown()
  if (!design) return null
  if (form === 'left') return clock ? 'clock' : 'form'
  if (form || blocked) return null
  return drawing && defaultsShown ? 'tool' : null
}

export default function StartPanel() {
  const kind = useStartPanel()
  const activeTool = useUIStore((s) => s.activeTool)
  const fromCentre = useUIStore((s) => s.shapeFromCenter)

  if (!kind) return null
  // 256 px: the narrowest every form, shape, part and the clock still fit without a cut-off
  // label or value (the closed tool settings go to one per row here).
  const column = 'w-[256px] flex-shrink-0 flex flex-col bg-panel border-r border-subtle min-h-0 overflow-hidden'

  if (kind === 'form') return <aside className={column} aria-label="Form"><FormSlot /></aside>
  if (kind === 'clock') return <aside className={column} aria-label="Clock"><ClockPanel /></aside>

  const meta = toolCardMeta(activeTool, fromCentre)
  return (
    <aside className={column} aria-label="Tool settings">
      <PanelHeader title={meta.label} subtitle={meta.hint}
        lead={meta.icon && <span className="w-8 h-8 rounded-[7px] flex items-center justify-center flex-shrink-0 bg-raised" style={{ color: PATH_COLOR }}>{meta.icon}</span>}
        onClose={() => useUIStore.getState().setActiveTool('select')} />
      <div className="flex-1 min-h-0 flex flex-col overflow-y-auto"><ShapePanel card /></div>
    </aside>
  )
}
