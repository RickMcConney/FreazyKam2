// THE START PANEL: what is being started in the tool list, in the tool list's place (Design,
// left of the canvas):
//   - the picker of every shape and part, from the arrow on the list's shape tile or S;
//   - the Constrain tool, with the constraints' numbers;
//   - a drawing tool's settings: the next shape's size, the next text, the pen's curve;
//   - the form of a toolpath, a Modify tool, Hold-down or Job chosen in the tool list or in
//     its menu by the part (design/FormHost, design/toolMenus). The same form opened on an
//     existing operation shows right;
//   - the clock designer, for a new clock (Parts › Clock); it stays here as that clock's
//     editor once placed. An existing clock reopened from its chip shows right.
//
// In the list's place, so the fields come up where the click was and the canvas keeps its
// width: the panel is as wide as the list's tiles. Its × puts the tool down or closes the
// form, and the tools are back. A drawing tool stays on, and its settings here, from one
// placement to the next.
//
// That is for what is started on the left or on the canvas. Started in the right panel (a + there,
// Constrain in Properties, a row's menu), the same panels show there (design/LeftPanel): the
// side is where it was started (uiStore formSide, toolSide), never across the screen.
import { useEffect } from 'react'
import { Clock, Link2, Shapes } from 'lucide-react'
import ConstraintsSection from '../panels/ConstraintsSection'
import { useUIStore } from '../store/uiStore'
import { armShape, showToolGroup } from './toolMenus'
import { PickerTile, cx } from '../ui'
import { usePanelFold, useTakePanelRoom } from './panelRoom'
import { helpAttr } from '../help/helpTopics'
import ShapePanel, { PART_TYPES, SHAPES, SHAPE_NAME, toolCardMeta } from '../panels/draw/ShapePanel'
import { FormSlot } from './FormHost'
import ClockPanel from '../panels/draw/ClockPanel'
import { PanelHeader, HeadTile } from './PanelHeader'
import { PATH_COLOR } from '../colors'

export type StartPanelKind = 'shapes' | 'constrain' | 'tool' | 'form' | 'clock'

const NOT_DRAWING = new Set(['select', 'constrain', 'measure', 'stamp', 'region', 'drill'])
/** Does this tool have settings of its own: a shape, a part, text, the pen? */
export const isDrawing = (tool: string) => !NOT_DRAWING.has(tool)

/** What is being started now, shown in place of the tool list: a form or the clock designer
 *  started there, the shape picker, the drawing tool's settings, or nothing (the list shows). */
export function useStartPanel(): StartPanelKind | null {
  const design = useUIStore((s) => s.step === 'design')
  const formLeft = useUIStore((s) => (s.machineFormActive || s.clockPanelOpen) && s.formSide === 'left')
  const clock = useUIStore((s) => s.clockPanelOpen)
  const drawing = useUIStore((s) => isDrawing(s.activeTool) && s.toolSide === 'left')
  const picking = useUIStore((s) => s.shapePickerOpen)
  const constraining = useUIStore((s) => s.activeTool === 'constrain' && s.toolSide === 'left')
  if (!design) return null
  if (formLeft) return clock ? 'clock' : 'form'
  if (picking) return 'shapes'
  if (constraining) return 'constrain'
  return drawing ? 'tool' : null
}

export default function StartPanel() {
  const kind = useStartPanel()
  useTakePanelRoom('left', kind !== null)
  const { folded, narrow } = usePanelFold('left')
  if (!kind) return null
  // 256 px, as the tool list's tiles: the narrowest every form, shape, part and the clock
  // still fit without a cut-off label or value (the closed tool settings go to one per row here).
  // Folded on a narrow window it is hidden, not unmounted: the form in it stays open.
  const column = cx('w-[256px] touch:w-[288px] flex-shrink-0 flex-col bg-panel border-r border-default min-h-0 overflow-hidden', narrow && folded ? 'hidden' : 'flex')

  if (kind === 'form') return <aside className={column} aria-label="Form"><FormSlot /></aside>
  if (kind === 'clock') return <aside className={column} aria-label="Clock"><ClockPanel /></aside>
  if (kind === 'shapes') return <aside className={column} aria-label="Shapes and parts"><ShapePicker /></aside>
  if (kind === 'constrain') return <aside className={column} aria-label="Constrain"><ConstrainPage /></aside>
  return <aside className={column} aria-label="Tool settings"><ToolSettings /></aside>
}

/** The Constrain tool: how the next constraint is stated, and the numbers of those there are. */
export function ConstrainPage() {
  return (
    <>
      <PanelHeader title="Constrain" subtitle="Hold one part to another"
        lead={<HeadTile color="rgb(var(--status-ok))"><Link2 /></HeadTile>}
        onClose={() => { const ui = useUIStore.getState(); ui.setFocusConstraint(null); ui.setActiveTool('select') }} />
      <div className="flex-1 min-h-0 scroll-steady pl-3 pr-0.5 pb-3"><ConstraintsSection /></div>
    </>
  )
}

/** The drawing tool's settings: the tool in its head (what a click does is said at the top of
 *  the canvas), its × puts it down. */
export function ToolSettings() {
  const activeTool = useUIStore((s) => s.activeTool)
  const meta = toolCardMeta(activeTool)
  const side = useUIStore((s) => s.toolSide)
  const isShape = SHAPES.some((s) => s.type === activeTool)
  return (
    <>
      <PanelHeader title={meta.label}
        lead={<HeadTile color={PATH_COLOR}>{meta.icon}</HeadTile>}
        onBack={isShape && side === 'left' ? () => showToolGroup(PART_TYPES.has(activeTool) ? 'parts' : 'shapes') : undefined} backLabel="Pick another shape or part"
        onClose={() => useUIStore.getState().setActiveTool('select')} />
      <div className="flex-1 min-h-0 scroll-steady flex flex-col pt-2"><ShapePanel card /></div>
    </>
  )
}

/** Every shape and part. Picking one arms it, and its settings take the picker's place. */
function ShapePicker() {
  const last = useUIStore((s) => s.lastShapeType)
  const close = () => useUIStore.getState().setShapePickerOpen(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) close()   // (anything open over it takes Esc first: ui/layers)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const tile = (s: (typeof SHAPES)[number]) => {
    const name = SHAPE_NAME[s.type] ?? s.label
    return <PickerTile key={s.type} data-row icon={s.icon} label={name} color={PATH_COLOR} active={s.type === last}
      aria-current={s.type === last || undefined} title={name} onClick={() => armShape(s.type)} />
  }
  const head = 'text-section uppercase text-secondary mb-1.5 px-1'
  return (
    <>
      <PanelHeader title="Shapes and parts" subtitle="Pick one to draw" lead={<HeadTile color={PATH_COLOR}><Shapes /></HeadTile>} onClose={close} />
      <div className="flex-1 min-h-0 overflow-y-auto px-1.5 py-3" {...helpAttr('shape')}>
        <h3 className={head}>Shapes</h3>
        <div data-group="shapes" className="grid grid-cols-3 gap-1 mb-4">{SHAPES.filter((s) => !PART_TYPES.has(s.type)).map(tile)}</div>
        <h3 className={head}>Parts</h3>
        <div data-group="parts" className="grid grid-cols-3 gap-1">
          {SHAPES.filter((s) => PART_TYPES.has(s.type)).map(tile)}
          {/* Not a shape tool: a clock is a whole going train, worked out in its own panel. */}
          <PickerTile data-row icon={<Clock />} label="Clock" color={PATH_COLOR} title="Clock — a whole going train from the beat"
            onClick={() => useUIStore.getState().setClockPanelOpen(true, 'left')} />
        </div>
      </div>
    </>
  )
}
