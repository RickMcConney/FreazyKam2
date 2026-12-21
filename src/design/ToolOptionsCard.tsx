// THE TOOL CARD: the settings of the drawing tool in use — the next shape's size, the next
// text, the pen's curve type — as a small card on the canvas, top left under the canvas bar,
// headed by the tool and a × that puts it down (as Esc does). It was the top of the
// inspector, a few fields over a column of nothing; here the inspector stays for what is
// being edited, and the card is only as big as its fields.
//
// Not while a rail flyout is open: picking a shape arms its tool at once, and the card
// would show behind the picker before anything was picked.
import { useUIStore } from '../store/uiStore'
import ShapePanel from '../panels/draw/ShapePanel'
import { RULER_H, RULER_W } from '../canvas/types'

const NOT_DRAWING = new Set(['select', 'constrain', 'measure', 'stamp', 'region', 'drill'])

export default function ToolOptionsCard() {
  const drawing = useUIStore((s) => s.step === 'design' && !NOT_DRAWING.has(s.activeTool))
  const flyout = useUIStore((s) => !!s.pickerPanel || s.shapesPanelOpen)
  if (!drawing || flyout) return null
  return (
    <div className="absolute z-10 w-[288px] flex flex-col rounded-xl bg-raised border border-default shadow-[0_8px_24px_rgb(0_0_0/0.35)] overflow-hidden"
      style={{ left: RULER_W + 12, top: RULER_H + 52, maxHeight: `calc(100% - ${RULER_H + 52 + 72}px)` }}
      role="region" aria-label="Tool settings">
      <div className="min-h-0 overflow-y-auto"><ShapePanel palette={false} card /></div>
    </div>
  )
}
