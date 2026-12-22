// THE START PANEL: what is being started in the tool list, in a column beside it (Design,
// left of the canvas):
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
//
// A drawing tool's settings — the next shape's size, the next text — are not a column: they
// are a section at the foot of the right panel (ToolSettings, in design/LeftPanel), where the
// Properties of the shape once placed come too. One place for a shape's numbers, before and
// after it is drawn.
import { useUIStore } from '../store/uiStore'
import ShapePanel, { toolCardMeta, useToolDefaultsShown } from '../panels/draw/ShapePanel'
import { FormSlot } from './FormHost'
import ClockPanel from '../panels/draw/ClockPanel'
import { SectionHeader } from './SectionHeader'
import { IconButton } from '../ui'
import { X } from 'lucide-react'
import { PATH_COLOR } from '../colors'

export type StartPanelKind = 'tool' | 'form' | 'clock'

// The pen has no settings of its own: its curve types are rows of the tool list (design/ToolRail).
const NOT_DRAWING = new Set(['select', 'pen', 'constrain', 'measure', 'stamp', 'region', 'drill'])

/** What is being started now: a form or the clock designer started in the tool list (the
 *  start panel), the drawing tool's settings (the right panel's ToolSettings), or nothing. */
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
  if (!kind || kind === 'tool') return null
  // 256 px: the narrowest every form, shape, part and the clock still fit without a cut-off
  // label or value (the closed tool settings go to one per row here).
  const column = 'w-[256px] flex-shrink-0 flex flex-col bg-panel border-r border-subtle min-h-0 overflow-hidden'

  if (kind === 'form') return <aside className={column} aria-label="Form"><FormSlot /></aside>
  return <aside className={column} aria-label="Clock"><ClockPanel /></aside>
}

/** The drawing tool's settings, at the foot of the right panel as the Properties are: the
 *  tool and what a click does in its head, its × puts the tool down. */
export function ToolSettings() {
  const kind = useStartPanel()
  const activeTool = useUIStore((s) => s.activeTool)
  const fromCentre = useUIStore((s) => s.shapeFromCenter)
  if (kind !== 'tool') return null
  const meta = toolCardMeta(activeTool, fromCentre)
  return (
    <div className="flex flex-col min-h-10 max-h-[55%] flex-shrink-0" aria-label="Tool settings">
      <SectionHeader label={meta.label}
        meta={<span className="inline-flex items-center gap-1.5">
          {meta.icon && <span className="flex-shrink-0 [&>svg]:w-3.5 [&>svg]:h-3.5" style={{ color: PATH_COLOR }}>{meta.icon}</span>}
          {meta.hint}</span>}
        actions={<IconButton label="Put the tool down (Esc)" size={28} onClick={() => useUIStore.getState().setActiveTool('select')}><X size={16} /></IconButton>} />
      <div className="min-h-0 overflow-y-auto flex flex-col pt-2"><ShapePanel card /></div>
    </div>
  )
}
