// THE BACK BUTTON ASKS IN OUR OWN WORDS. Leaving a page normally brings up the browser's "Leave site?",
// which a page can ask for but not word, and Back (or a swipe on a trackpad) is the way out most easily
// taken by accident. Back alone can be caught first: with work to lose, a second entry for this same page
// is put on the tab's history, so the first Back lands on the page still, and asks (ConfirmDiscardDialog).
//
// Every other way out keeps the browser's dialog (useLeaveGuard, App.tsx), as does a second Back while ours
// is up. A reload is not caught: whoever pressed it meant it.
//
// The entry is added on a press or a key and not when the work appears: Chrome's Back passes over entries
// a page adds by itself.
import { reloadWouldLoseWork } from './projectLoad'
import { useUIStore } from '../store/uiStore'

const MARK = 'fkamBack'
/** How long a Leave that goes nowhere (nothing behind this page) holds the browser's own question off. */
const LEAVE_MS = 1500

let leaving = false
/** The user has said Leave in our dialog: the browser's need not ask again. */
export const leavingByChoice = (): boolean => leaving

export function installBackGuard(win: Window = window): () => void {
  const armed = () => !!(win.history.state as Record<string, unknown> | null)?.[MARK]
  const asking = () => useUIStore.getState().confirmDiscard?.kind === 'leave'

  const arm = () => {
    // With nothing behind this page Back is greyed out, and must stay so.
    if (armed() || leaving || asking() || win.history.length < 2 || !reloadWouldLoseWork()) return
    win.history.pushState({ ...(win.history.state as object | null), [MARK]: true }, '')
  }
  const leave = () => {
    leaving = true
    win.setTimeout(() => { leaving = false }, LEAVE_MS)
    win.history.back()
  }
  const onPop = () => {
    // Forward again, onto the added entry: they are staying.
    if (armed()) { if (asking()) useUIStore.getState().setConfirmDiscard(null); return }
    if (leaving) return
    if (reloadWouldLoseWork()) useUIStore.getState().setConfirmDiscard({ kind: 'leave', proceed: leave })
    else leave()
  }
  // After the press has done what it does: the first shape is work only once it is drawn.
  const onInput = () => { win.setTimeout(arm, 0) }
  const offUi = useUIStore.subscribe((s, was) => { if (was.confirmDiscard?.kind === 'leave' && !s.confirmDiscard) onInput() })
  win.addEventListener('popstate', onPop)
  win.addEventListener('pointerup', onInput, true)
  win.addEventListener('keyup', onInput, true)
  return () => {
    offUi()
    win.removeEventListener('popstate', onPop)
    win.removeEventListener('pointerup', onInput, true)
    win.removeEventListener('keyup', onInput, true)
  }
}
