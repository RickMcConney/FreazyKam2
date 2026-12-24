// LONG WORK IN SHORT TURNS. Writing or carving a big program is a second or more, and in one go
// it holds the page: nothing scrolls, and a drag stands still. Written as a generator that
// pauses often, the same code runs straight through (`runToEnd`) or a slice at a time.

/** How long one slice may hold the main thread. */
const SLICE_MS = 8

export function runToEnd<T>(work: Generator<void, T>): T {
  for (;;) { const r = work.next(); if (r.done) return r.value }
}

/** The answer, or null once `stale` says nobody wants it any more. */
export async function runInSlices<T>(work: Generator<void, T>, stale: () => boolean): Promise<T | null> {
  for (;;) {
    const until = performance.now() + SLICE_MS
    do {
      const r = work.next()
      if (r.done) return r.value
    } while (performance.now() < until)
    await new Promise((go) => setTimeout(go, 0))
    if (stale()) return null
  }
}
