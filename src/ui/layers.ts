// WHAT IS OPEN OVER THE APP, innermost last: sheets, dialogs, menus and popovers. Two questions
// are answered from this one list, and nowhere else:
//
//   whose Esc is it?      — the top layer's, and only its: one press closes one thing.
//   whose keyboard is it? — not the canvas's or the machine's while something covers them.
//
// The key handlers used to search the page for role="dialog", which most dialogs did not carry:
// an arrow key pressed to scroll the export review jogged the machine behind it.
import { useEffect, useRef } from 'react'

/** sheet: a workspace of its own (Tool library, project settings) — the file shortcuts and undo
 *  still work in it. dialog: a question, which takes every key until it is answered.
 *  popover: a menu or an info bubble, closed by Esc before anything under it. */
export type LayerKind = 'sheet' | 'dialog' | 'popover'

interface Layer { kind: LayerKind; close: () => void }
const layers: Layer[] = []

/** Anything at all is open over the app. */
export const layerOpen = (): boolean => layers.length > 0
/** A sheet or a dialog covers the workspace. */
export const modalOpen = (): boolean => layers.some((l) => l.kind !== 'popover')
/** A dialog is waiting for its answer. */
export const dialogOpen = (): boolean => layers.some((l) => l.kind === 'dialog')

function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  e.preventDefault()
  // Immediate: the canvas's and the app's own Esc handlers are on the window too.
  e.stopImmediatePropagation()
  layers[layers.length - 1]?.close()
}

/** Open a layer; the returned function takes it off again. */
export function pushLayer(kind: LayerKind, close: () => void): () => void {
  const layer: Layer = { kind, close }
  // Listened for only while something is open, so it is always registered AFTER the machine's
  // keys and the help mode's, whose Esc (stop the machine) comes first.
  if (layers.length === 0) window.addEventListener('keydown', onKey, true)
  layers.push(layer)
  return () => {
    const i = layers.indexOf(layer)
    if (i < 0) return
    layers.splice(i, 1)
    if (layers.length === 0) window.removeEventListener('keydown', onKey, true)
  }
}

/** A component's layer, for as long as `open`. */
export function useLayer(open: boolean, kind: LayerKind, onClose: () => void) {
  // Through a ref: a caller's inline onClose is new every render, and re-opening the layer for
  // it would lift a sheet over the dialog standing on it.
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => (open ? pushLayer(kind, () => close.current()) : undefined), [open, kind])
}
