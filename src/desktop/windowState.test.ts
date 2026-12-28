import { describe, expect, it } from 'vitest'
import { createRequire } from 'module'

const { usableBounds, validTheme, read } = createRequire(import.meta.url)('../../desktop/windowState.js')

const laptop = { x: 0, y: 25, width: 1512, height: 920 }
const monitor = { x: 1512, y: 0, width: 2560, height: 1400 }
const size = { width: 1440, height: 900 }

describe('the desktop window opens where it was', () => {
  it('on either screen', () => {
    const b = { x: 1700, y: 100, width: 1200, height: 800 }
    expect(usableBounds(b, [laptop, monitor])).toEqual(b)
  })
  it('but not on a screen that is gone', () => {
    expect(usableBounds({ x: 1700, y: 100, width: 1200, height: 800 }, [laptop])).toEqual(size)
  })
  it('nor with its title bar out of reach', () => {
    expect(usableBounds({ x: 0, y: -400, width: 1200, height: 800 }, [laptop])).toEqual(size)
    expect(usableBounds({ x: 1400, y: 100, width: 1200, height: 800 }, [laptop])).toEqual(size)
  })
  it('at the default size without a usable record', () => {
    expect(usableBounds(undefined, [laptop])).toEqual(size)
    expect(usableBounds({ x: 0, y: null, width: 10, height: 10 }, [laptop])).toEqual(size)
    expect(read('/nowhere/window.json')).toEqual({ maximized: false, fullScreen: false, theme: null })
  })
})

it('takes only real colours for a theme', () => {
  const t = { dark: true, background: '#0b0c0e', symbols: '#a3a9b1' }
  expect(validTheme(t)).toEqual(t)
  expect(validTheme({ ...t, background: 'red' })).toBeNull()
  expect(validTheme(undefined)).toBeNull()
})
