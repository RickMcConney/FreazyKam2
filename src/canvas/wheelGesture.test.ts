import { describe, expect, it } from 'vitest'
import { looksLikeTrackpad, panDelta, pinchFactor, wheelClassifier, type WheelLike } from './wheelGesture'

const ev = (o: Partial<WheelLike>): WheelLike => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, timeStamp: 0, ...o })

describe('wheel gestures', () => {
  it('tells a trackpad scroll from a mouse wheel', () => {
    expect(looksLikeTrackpad(ev({ deltaY: 7, wheelDeltaY: -21 }))).toBe(true)       // Chrome/Safari trackpad
    expect(looksLikeTrackpad(ev({ deltaY: 4.000244140625, wheelDeltaY: -120 }))).toBe(false) // Chrome mouse on a Mac
    expect(looksLikeTrackpad(ev({ deltaY: 100, wheelDeltaY: -120 }))).toBe(false)  // Chrome mouse elsewhere
    expect(looksLikeTrackpad(ev({ deltaX: 3, deltaY: 1 }))).toBe(true)             // anything sideways
    expect(looksLikeTrackpad(ev({ deltaY: 3, deltaMode: 1 }))).toBe(false)         // Firefox mouse, in lines
    expect(looksLikeTrackpad(ev({ deltaY: 2.5 }))).toBe(true)                      // Firefox trackpad
    expect(looksLikeTrackpad(ev({ deltaY: 40, wheelDeltaY: -120 }))).toBe(true)    // Mac trackpad at exactly 120
    expect(looksLikeTrackpad(ev({ deltaY: 125, wheelDeltaY: -120 }))).toBe(false)  // Windows mouse at 125% scaling
    expect(looksLikeTrackpad(ev({ deltaY: 200, wheelDeltaY: -240 }))).toBe(false)  // Windows mouse, two notches
    expect(looksLikeTrackpad(ev({ deltaY: 8.33, wheelDeltaY: -10 }))).toBe(true)   // Windows precision touchpad
    expect(looksLikeTrackpad(ev({ deltaY: 102 }))).toBe(false)                     // Firefox mouse in pixels
  })

  it('keeps a gesture what it began as, momentum and all, and starts afresh after a pause', () => {
    const c = wheelClassifier()
    expect(c(ev({ deltaY: 6, wheelDeltaY: -18, timeStamp: 0 }))).toBe('pan')
    // A momentum tail can look like a whole-number mouse step; it is still the same scroll.
    expect(c(ev({ deltaY: 120, wheelDeltaY: -120, timeStamp: 50 }))).toBe('pan')
    expect(c(ev({ deltaY: 120, wheelDeltaY: -120, timeStamp: 1000 }))).toBe('zoom')
    expect(c(ev({ deltaY: -2, ctrlKey: true, timeStamp: 1050 }))).toBe('pinch')
  })

  it('zooms a pinch smoothly and symmetrically, a bounded step per event', () => {
    expect(pinchFactor({ deltaY: -10, deltaMode: 0 })).toBeGreaterThan(1)
    expect(pinchFactor({ deltaY: 10, deltaMode: 0 }) * pinchFactor({ deltaY: -10, deltaMode: 0 })).toBeCloseTo(1)
    // Ctrl + a mouse wheel notch (Windows) is one ordinary step, not a leap.
    expect(pinchFactor({ deltaY: -100, deltaMode: 0 })).toBeCloseTo(1.12)
    expect(pinchFactor({ deltaY: 3, deltaMode: 1 })).toBeCloseTo(1 / 1.12)
  })

  it('pans in pixels whatever unit the scroll came in', () => {
    expect(panDelta({ deltaX: 2, deltaY: 3, deltaMode: 1 }, 800)).toEqual({ dx: 32, dy: 48 })
    expect(panDelta({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 800)).toEqual({ dx: 0, dy: 800 })
  })
})
