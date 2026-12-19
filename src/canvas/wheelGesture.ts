// WHAT A WHEEL EVENT MEANS ON THE CANVAS.
//
// One DOM event, three gestures:
//   • a trackpad PINCH — browsers send it as a wheel event with ctrlKey set and a small
//     deltaY per frame (Safari sends GestureEvents instead; useCanvasView handles those);
//   • a two-finger trackpad SCROLL — a stream of small pixel deltas, often with an X part;
//   • a mouse WHEEL notch — one big step.
// A pinch zooms by how far the fingers moved, the scroll pans the drawing, and the mouse
// wheel keeps zooming a step at a time, as it always did.
//
// Telling the scroll from the wheel is a heuristic, because the event does not say:
//   • any sideways movement is a trackpad;
//   • a mouse wheel notch is a multiple of 120 in the legacy `wheelDeltaY`, on macOS and
//     Windows alike, in Chrome, Edge and Safari;
//   • a Mac trackpad's `wheelDeltaY` is exactly −3 × deltaY (Chrome, Safari), even when
//     that comes out at 120; a Windows precision touchpad's is small and seldom 120;
//   • Firefox has no wheelDelta: a mouse scrolls in lines (deltaMode 1) or in whole steps
//     of 50 px and more, a touchpad in small or fractional pixels.
// A gesture keeps the kind it started as — momentum after lifting the fingers must not
// turn into zoom halfway through — until the events pause. Ctrl + wheel always zooms, so
// a mouse whose free-spinning wheel reads as a touchpad still has a way to zoom.

export type WheelKind = 'pinch' | 'pan' | 'zoom'

export interface WheelLike {
  deltaX: number
  deltaY: number
  deltaMode: number
  ctrlKey: boolean
  metaKey?: boolean
  /** Chrome/Safari's legacy field; absent in Firefox. */
  wheelDeltaY?: number
  timeStamp: number
}

/** Events closer together than this belong to the same gesture. */
export const GESTURE_GAP_MS = 180

/** Whether a single wheel event looks like a trackpad, rather than a mouse wheel. */
export function looksLikeTrackpad(e: WheelLike): boolean {
  if (e.deltaMode !== 0) return false
  if (e.deltaX !== 0) return true
  const w = e.wheelDeltaY
  if (typeof w === 'number' && w !== 0) {
    if (Math.abs(w + 3 * e.deltaY) < 1) return true
    return w % 120 !== 0
  }
  return !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 50
}

/** A classifier that remembers the gesture in progress. */
export function wheelClassifier() {
  let last = -Infinity
  let kind: WheelKind = 'zoom'
  return (e: WheelLike): WheelKind => {
    const fresh = e.timeStamp - last > GESTURE_GAP_MS
    last = e.timeStamp
    // A pinch is always a pinch: the browser marks every one of its events.
    if (e.ctrlKey) { kind = 'pinch'; return kind }
    if (fresh || kind === 'pinch') kind = looksLikeTrackpad(e) ? 'pan' : 'zoom'
    return kind
  }
}

/** How much a pinch event zooms: smooth, and the same in both directions. */
export function pinchFactor(e: Pick<WheelLike, 'deltaY' | 'deltaMode'>): number {
  // Ctrl + a mouse wheel notch (lines in Firefox, 100 px and up in Chrome and Edge on
  // Windows) is one ordinary zoom step; a pinch's deltas are a few pixels a frame and
  // zoom by exactly that much.
  if (e.deltaMode !== 0 || Math.abs(e.deltaY) >= 50) return e.deltaY < 0 ? 1.12 : 1 / 1.12
  return Math.exp(-e.deltaY * 0.01)
}

/** A pan in screen pixels, for a scroll in lines or pages as well as pixels. */
export function panDelta(e: Pick<WheelLike, 'deltaX' | 'deltaY' | 'deltaMode'>, pageH: number): { dx: number; dy: number } {
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? pageH : 1
  return { dx: e.deltaX * k, dy: e.deltaY * k }
}
