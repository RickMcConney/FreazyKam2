// THE RAIL FLYOUT: what a tool rail button picks from — Shapes, Parts, Path tools, Add toolpath
// and Hold-down — opens in a window beside that button, over the canvas, rather than in the
// inspector. The inspector is then only there for what is being edited (a form, Properties,
// a tool's options), and the canvas keeps the room the rest of the time.
//
// It is the same state as before (uiStore `pickerPanel`, `shapesPanelOpen`), so everything
// that opened a picker — the rail, the selection bar's Add toolpath, the shortcuts, a form's
// way back — opens it here, beside the button of its kind. Picking a tile opens the form in
// the inspector (or arms the shape tool) and the flyout goes. A press anywhere but the
// flyout or the rail puts it away; a shape picker leaves its shape tool armed, so the press
// that closed it on the canvas starts drawing. Escape puts it away too.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useUIStore } from '../store/uiStore'
import ShapePanel from '../panels/draw/ShapePanel'
import { Picker } from './AddToolpaths'

export type FlyoutKind = 'shapes' | 'parts' | 'pathtools' | 'toolpaths' | 'holddown'

/** What the flyout shows now, if anything. */
function useFlyoutKind(): FlyoutKind | null {
  const picker = useUIStore((s) => s.pickerPanel)
  const shapesOpen = useUIStore((s) => s.shapesPanelOpen)
  const shapesPicker = useUIStore((s) => s.shapesPicker)
  return picker ?? (shapesOpen ? shapesPicker : null)
}

function close(kind: FlyoutKind) {
  const ui = useUIStore.getState()
  if (kind === 'shapes' || kind === 'parts') ui.setShapesPanelOpen(false)
  else ui.setPickerPanel(null)
}

const GAP = 8      // from the rail, and the least from the window's edges
const FOOT = 36    // the status bar under the canvas

export default function RailFlyout() {
  const kind = useFlyoutKind()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; maxH: number } | null>(null)

  // Beside the button of its kind, its top level with the button's, and moved up as far as
  // it has to so the whole of it fits above the status bar.
  useLayoutEffect(() => {
    if (!kind) { setPos(null); return }
    const place = () => {
      const btn = document.querySelector<HTMLElement>(`[data-rail="${kind}"]`)
      const rail = btn?.closest('nav')?.getBoundingClientRect()
      const b = btn?.getBoundingClientRect()
      if (!b || !rail) return
      const h = ref.current?.offsetHeight ?? 0
      const maxH = window.innerHeight - FOOT - 56
      const top = Math.max(56, Math.min(b.top - 6, window.innerHeight - FOOT - Math.min(h, maxH)))
      setPos({ left: rail.right + GAP, top, maxH })
    }
    place()
    // Once more after the content has laid out, with its real height.
    const raf = requestAnimationFrame(place)
    window.addEventListener('resize', place)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', place) }
  }, [kind])

  useEffect(() => {
    if (!kind) return
    const away = (e: PointerEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t)) return
      // The rail's own buttons toggle the flyout or open another; leave that to them.
      if ((t as Element).closest?.('nav[aria-label="Tools"]')) return
      close(kind)
    }
    // Escape as the flyout's × does: a shape picker takes its armed shape tool with it.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      close(kind)
      if (kind === 'shapes' || kind === 'parts') useUIStore.getState().setActiveTool('select')
    }
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', esc) }
  }, [kind])

  if (!kind) return null
  return (
    <div ref={ref} role="region" aria-label="Tool picker" data-rail-flyout={kind}
      className="fixed z-40 w-[320px] flex flex-col bg-panel border border-default rounded-xl shadow-[0_12px_32px_rgb(0_0_0/0.45)] overflow-hidden"
      style={pos ? { left: pos.left, top: pos.top, maxHeight: pos.maxH } : { visibility: 'hidden', left: 0, top: 0 }}>
      <div className="flex-1 min-h-0 flex flex-col overflow-y-auto">
        {kind === 'shapes' || kind === 'parts' ? <ShapePanel fill /> : <Picker kind={kind} />}
      </div>
    </div>
  )
}
