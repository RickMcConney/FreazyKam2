import { useCallback, useEffect, useRef } from 'react'
import { useCanvasStore } from '../store/canvasStore'

/**
 * A canvas layer's way to set the canvas cursor while the pointer is over something of
 * its own. A node that goes away under the pointer (its layer unmounted, or stopped
 * listening when `active` went false) sends no pointerleave, so the cursor it set is
 * let go of here instead: only if this layer was the one that set it.
 */
export function useHoverCursor(active = true): (c: string | null) => void {
  const owns = useRef(false)
  const set = useCallback((c: string | null) => {
    owns.current = c !== null
    useCanvasStore.getState().setHoverCursor(c)
  }, [])
  useEffect(() => { if (!active && owns.current) set(null) }, [active, set])
  useEffect(() => () => { if (owns.current) useCanvasStore.getState().setHoverCursor(null) }, [])
  return set
}
