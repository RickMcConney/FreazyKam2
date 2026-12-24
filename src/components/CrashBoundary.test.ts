// The crash screen (CrashBoundary). React decides what to draw after an error from
// getDerivedStateFromError alone, before componentDidCatch: if that state still draws the same
// children, an error that repeats unmounts the app and the page goes white. No DOM here, so the
// two steps are walked by hand.
import { describe, it, expect } from 'vitest'
import { CrashBoundary } from './CrashBoundary'

const APP = 'the app'
const after = (error: unknown) => {
  const b = new CrashBoundary({ children: APP })
  b.state = { ...b.state, ...CrashBoundary.getDerivedStateFromError(error) }
  return b
}

describe('CrashBoundary', () => {
  it('draws the app until something is thrown', () => {
    expect(new CrashBoundary({ children: APP }).render()).toBe(APP)
  })

  it('never draws the app again straight after an error — not even before the error is logged', () => {
    for (const thrown of [new Error('boom'), 'a string', null, undefined]) {
      const screen = after(thrown).render()
      expect(screen).not.toBe(APP)
      expect(screen).toBeTruthy()
    }
  })
})
