import { describe, expect, it } from 'vitest'
import { installPageZoomGuard } from './pageZoom'

// A window and a document just big enough for the guard: Node's own EventTarget stands in
// for the window, so the events go through real listeners.
function fakePage() {
  const win = new EventTarget()
  const doc = { defaultView: win, documentElement: { style: { touchAction: '' } } } as unknown as Document
  return { win, doc }
}
const wheel = (ctrlKey: boolean) => Object.assign(new Event('wheel', { cancelable: true }), { ctrlKey })

describe('the page zoom guard', () => {
  it('stops a pinch (Ctrl + wheel) that nothing else took', () => {
    const { win, doc } = fakePage()
    installPageZoomGuard(doc)
    const e = wheel(true)
    win.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
  })

  it('leaves a plain wheel alone, so panels still scroll', () => {
    const { win, doc } = fakePage()
    installPageZoomGuard(doc)
    const e = wheel(false)
    win.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(false)
  })

  it('stops Safari\'s pinch gestures', () => {
    const { win, doc } = fakePage()
    installPageZoomGuard(doc)
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) {
      const e = new Event(t, { cancelable: true })
      win.dispatchEvent(e)
      expect(e.defaultPrevented, t).toBe(true)
    }
  })

  it('stops a touch of two fingers, and leaves one finger to scroll and tap', () => {
    const { win, doc } = fakePage()
    const remove = installPageZoomGuard(doc)
    const touch = (type: string, fingers: number) => {
      const e = Object.assign(new Event(type, { cancelable: true }), { touches: { length: fingers } })
      win.dispatchEvent(e)
      return e.defaultPrevented
    }
    for (const t of ['touchstart', 'touchmove']) {
      expect(touch(t, 1), t).toBe(false)
      expect(touch(t, 2), t).toBe(true)
    }
    remove()
    expect(touch('touchmove', 2)).toBe(false)
  })

  it('lets a finger scroll the page but not pinch it, and puts everything back when removed', () => {
    const { win, doc } = fakePage()
    const remove = installPageZoomGuard(doc)
    expect(doc.documentElement.style.touchAction).toBe('pan-x pan-y')
    remove()
    expect(doc.documentElement.style.touchAction).toBe('')
    const e = wheel(true)
    win.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(false)
  })
})
