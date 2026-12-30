import { describe, expect, it } from 'vitest'
import { isPhoneSize } from './phone'

describe('isPhoneSize', () => {
  it('is a phone whichever way it is held', () => {
    expect(isPhoneSize(true, 393, 852)).toBe(true)
    expect(isPhoneSize(true, 932, 430)).toBe(true)
  })
  it('is not a tablet, nor a small screen with a mouse', () => {
    expect(isPhoneSize(true, 744, 1133)).toBe(false)
    expect(isPhoneSize(false, 1024, 560)).toBe(false)
  })
})
