import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
const work = vi.hoisted(() => ({ there: false }))
vi.mock('./projectLoad', () => ({ reloadWouldLoseWork: () => work.there }))
import { installBackGuard, leavingByChoice } from './backGuard'
import { useUIStore } from '../store/uiStore'

/** A tab: its history (another site first, unless `alone`), and this page's events. */
function tab(alone = false) {
  const on = new Map<string, Set<() => void>>()
  const fire = (type: string) => on.get(type)?.forEach((f) => f())
  const entries: { state: unknown; ours: boolean }[] = alone ? [{ state: null, ours: true }] : [{ state: null, ours: false }, { state: null, ours: true }]
  let at = entries.length - 1
  const go = (to: number) => { if (to < 0 || to >= entries.length) return; at = to; if (entries[at].ours) fire('popstate') }
  const win = {
    history: {
      get state() { return entries[at].state }, get length() { return entries.length },
      pushState: (state: unknown) => { entries.splice(++at, Infinity, { state, ours: true }) }, back: () => go(at - 1),
    },
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    addEventListener: (t: string, f: () => void) => { on.set(t, (on.get(t) ?? new Set()).add(f)) },
    removeEventListener: (t: string, f: () => void) => { on.get(t)?.delete(f) },
  }
  return { win: win as unknown as Window, back: () => go(at - 1), forward: () => go(at + 1), here: () => entries[at].ours, count: () => entries.length,
    press: () => { fire('pointerup'); vi.advanceTimersByTime(0) } }
}
const asked = () => useUIStore.getState().confirmDiscard
let off = () => {}
const open = (alone = false) => { const t = tab(alone); off = installBackGuard(t.win); return t }

beforeEach(() => { vi.useFakeTimers(); work.there = false; useUIStore.setState({ confirmDiscard: null }) })
afterEach(() => { vi.runAllTimers(); off(); vi.useRealTimers() })

describe('the Back button', () => {
  it('leaves at one press when there is nothing to lose', () => {
    const t = open(); t.press(); t.back()
    expect([t.here(), asked()]).toEqual([false, null])
  })
  it('stays and asks when there is, and leaves on Leave without the browser asking too', () => {
    const t = open(); work.there = true; t.press(); t.back()
    expect(t.here()).toBe(true)
    expect(asked()?.kind).toBe('leave')
    expect(leavingByChoice()).toBe(false)
    asked()!.proceed()
    expect(t.here()).toBe(false)
    expect(leavingByChoice()).toBe(true)
  })
  it('asks again the next time, after Stay', () => {
    const t = open(); work.there = true; t.press()
    for (let i = 0; i < 3; i++) {
      t.back()
      expect([t.here(), asked()?.kind]).toEqual([true, 'leave'])
      useUIStore.getState().setConfirmDiscard(null); vi.advanceTimersByTime(0)
    }
    expect(t.count()).toBe(3)
  })
  it('leaves at one press once the work is gone, though it was guarded before', () => {
    const t = open(); work.there = true; t.press(); work.there = false; t.back()
    expect([t.here(), asked()]).toEqual([false, null])
  })
  it('takes the question back when they go Forward instead', () => {
    const t = open(); work.there = true; t.press(); t.back(); t.forward()
    expect([t.here(), asked()]).toEqual([true, null])
  })
  it('adds one step to the history however much is drawn, and none where there is nothing to go back to', () => {
    const t = open(); work.there = true; t.press(); t.press(); t.press()
    expect(t.count()).toBe(3)
    off(); const lone = open(true); lone.press()
    expect(lone.count()).toBe(1)
  })
})
