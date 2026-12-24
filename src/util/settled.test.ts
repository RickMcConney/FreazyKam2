import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const on = new Map<string, () => void>()
const fire = (type: string) => on.get(type)!()
let afterSettled: typeof import('./settled')['afterSettled']

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  vi.stubGlobal('window', { addEventListener: (type: string, fn: () => void) => on.set(type, fn) })
  ;({ afterSettled } = await import('./settled'))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('work put off until the hand is free', () => {
  it('runs after its delay when nothing is held', () => {
    const fn = vi.fn()
    afterSettled(300, fn)
    vi.advanceTimersByTime(299)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fn).toHaveBeenCalledTimes(1)
  })
  it('never runs during a drag, however long, but its delay after the release — once', () => {
    const fn = vi.fn()
    afterSettled(300, fn)
    fire('pointerdown')
    vi.advanceTimersByTime(5000)
    expect(fn).not.toHaveBeenCalled()
    fire('pointerup')
    vi.advanceTimersByTime(299)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(5000)
    expect(fn).toHaveBeenCalledTimes(1)
  })
  it('is put off again by a second drag begun in that delay', () => {
    const fn = vi.fn()
    afterSettled(300, fn)
    fire('pointerdown'); vi.advanceTimersByTime(400); fire('pointerup')
    vi.advanceTimersByTime(200); fire('pointerdown'); vi.advanceTimersByTime(1000)
    expect(fn).not.toHaveBeenCalled()
    fire('pointercancel'); vi.advanceTimersByTime(300)
    expect(fn).toHaveBeenCalledTimes(1)
  })
  it('can be called off before its time or while it waits', () => {
    const fn = vi.fn()
    afterSettled(300, fn)()
    const cancel = afterSettled(300, fn)
    fire('pointerdown'); vi.advanceTimersByTime(400)
    cancel(); fire('pointerup'); vi.advanceTimersByTime(1000)
    expect(fn).not.toHaveBeenCalled()
  })
})
