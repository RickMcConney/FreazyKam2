// NO PINCH-ZOOM OF THE PAGE. FreazyKam is an app, not a web page: a pinch on a panel that
// blew the whole interface up, with the canvas half off screen, was never what anyone meant
// (issue #42). The canvas and the 3D view keep their pinch: each one catches it on its own
// element and zooms the drawing or the camera instead (canvas/useCanvasView, three/
// trackpadGestures), and calls preventDefault, so the page never sees it. What reaches this
// is a pinch everywhere else, and it is stopped here.
//
// Ctrl/⌘ + and − are NOT touched: they make everything bigger together, which is the way to a
// larger interface, and the browser remembers it per site. A font-size setting was turned
// down — most of the layout is sized in pixels, so bigger text alone would be cut off.
//
// Three roads to a page zoom, each guarded:
//  - a trackpad pinch in Chrome, Edge and Firefox is a wheel event with ctrlKey set. So is
//    Ctrl + mouse wheel, which cannot be told apart and goes the same way; the keys remain.
//  - Safari on a Mac sends its own gesture events for a pinch;
//  - on a touch screen, `touch-action: pan-x pan-y` on the page lets a finger scroll a
//    panel but not pinch or double-tap it bigger. The canvas and the 3D view set `none` on
//    their own elements and handle every touch themselves, which they still do. An iPad on
//    iPadOS 15 zoomed all the same, so a touch of two fingers or more is cancelled as well. The
//    canvas and the 3D view work on pointer events, which that does not stop.

/** Whether the event is one a canvas or the 3D view has already taken. */
const taken = (e: Event) => e.defaultPrevented

export function installPageZoomGuard(doc: Document = document): () => void {
  const onWheel = (e: WheelEvent) => { if (e.ctrlKey && !taken(e)) e.preventDefault() }
  const onGesture = (e: Event) => { if (!taken(e)) e.preventDefault() }
  // cancelable: not once the browser is already scrolling with the touch.
  const onTouch = (e: TouchEvent) => { if (e.touches.length > 1 && e.cancelable) e.preventDefault() }
  const win = doc.defaultView ?? window
  // On the window, in the bubbling phase, so the canvas and the 3D view see the event first.
  win.addEventListener('wheel', onWheel, { passive: false })
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) win.addEventListener(t, onGesture, { passive: false })
  // As they come in, so nothing below can keep one from here.
  for (const t of ['touchstart', 'touchmove'] as const) win.addEventListener(t, onTouch, { passive: false, capture: true })
  const before = doc.documentElement.style.touchAction
  doc.documentElement.style.touchAction = 'pan-x pan-y'
  return () => {
    win.removeEventListener('wheel', onWheel)
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) win.removeEventListener(t, onGesture)
    for (const t of ['touchstart', 'touchmove'] as const) win.removeEventListener(t, onTouch, { capture: true })
    doc.documentElement.style.touchAction = before
  }
}
