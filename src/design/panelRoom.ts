// WHICH SIDE PANELS ARE UNFOLDED. On a wide window each folds on its own, and is remembered. On a
// narrow one, a tablet, both beside the canvas leave too little of it (180 px of 820), so at most
// ONE is unfolded: opening one folds the other to its strip. What is opened to work in (a form, a
// drawing tool's settings) takes that one place, and gives it back when it is done.
import { useLayoutEffect } from 'react'
import { useUIStore, type PanelSide } from '../store/uiStore'
import { useMedia } from '../util/useMedia'

/** Below Tailwind's xl, where the top bar's step names go too: every iPad but the largest, lying down. */
export const useNarrow = () => useMedia('(max-width: 1279.98px)')

/** Is this side's panel folded in the step on show, and the way to fold or unfold it. */
export function usePanelFold(side: PanelSide): { folded: boolean; narrow: boolean; setFolded: (folded: boolean) => void } {
  const narrow = useNarrow()
  const sim = useUIStore((s) => s.step === 'simulate')
  const open = useUIStore((s) => (sim ? s.narrowSimPanel : s.narrowPanel))
  const kept = useUIStore((s) => (side === 'left' ? (sim ? s.simGcodeCollapsed : s.railCollapsed) : sim ? s.simPanelCollapsed : s.projectCollapsed))
  const setFolded = (folded: boolean) => {
    const ui = useUIStore.getState()
    if (narrow) ui.setNarrowPanel(folded ? null : side)
    else if (side === 'left') (sim ? ui.setSimGcodeCollapsed : ui.setRailCollapsed)(folded)
    else (sim ? ui.setSimPanelCollapsed : ui.setProjectCollapsed)(folded)
  }
  return { folded: narrow ? open !== side : kept, narrow, setFolded }
}

/** While `busy` (something is open in this side to work in), the narrow window's one place is
 *  this side's. It goes back to what had it, unless the user has moved it meanwhile. */
export function useTakePanelRoom(side: PanelSide, busy: boolean): void {
  const step = useUIStore((s) => s.step)
  useLayoutEffect(() => {
    if (!busy) return
    const key = step === 'simulate' ? 'narrowSimPanel' as const : 'narrowPanel' as const
    const before = useUIStore.getState()[key]
    useUIStore.setState({ [key]: side })
    return () => { if (useUIStore.getState()[key] === side) useUIStore.setState({ [key]: before }) }
  }, [side, busy, step])
}
