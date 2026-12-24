// WORK THAT CAN WAIT FOR THE HAND. The run times and the export check write and parse the whole
// program, which on a big job holds the page for a moment. Begun a set time after a change, that
// moment fell on whatever came next: letting go of the feed slider and taking hold of the spindle's,
// the spindle would not follow the mouse.
let pressed = false
const waiting = new Set<() => void>()

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const up = () => { pressed = false; for (const go of [...waiting]) go() }
  // Capture: a handler that stops the event must not leave this thinking the button is down.
  window.addEventListener('pointerdown', () => { pressed = true }, true)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', up, true)
  // A release outside the window may never be heard.
  window.addEventListener('blur', up)
}

/** Runs `fn` once `ms` have passed with nothing held down: a press when the time is up puts it off
 *  until `ms` after the release. Returns the way to call it off. */
export function afterSettled(ms: number, fn: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const start = () => {
    waiting.delete(start)
    timer = setTimeout(() => { if (pressed) waiting.add(start); else fn() }, ms)
  }
  start()
  return () => { clearTimeout(timer); waiting.delete(start) }
}
