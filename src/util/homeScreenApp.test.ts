import { describe, expect, it } from 'vitest'
import { isIOSHomeScreenApp } from './homeScreenApp'

describe('isIOSHomeScreenApp', () => {
  it('is true for the app on an iPad home screen', () => {
    expect(isIOSHomeScreenApp({ standalone: true, maxTouchPoints: 5 })).toBe(true)
  })
  it('is false in Safari on an iPad', () => {
    expect(isIOSHomeScreenApp({ standalone: false, maxTouchPoints: 5 })).toBe(false)
  })
  it('is false for the installed app on a Mac, a PC and Android', () => {
    expect(isIOSHomeScreenApp({ standalone: true, maxTouchPoints: 0 })).toBe(false)
    expect(isIOSHomeScreenApp({ maxTouchPoints: 0 })).toBe(false)
    expect(isIOSHomeScreenApp({ maxTouchPoints: 10 })).toBe(false)
  })
})
