/** A touch screen whose short side is under this many px is a phone: the smallest iPad has 744. */
const PHONE_SHORT_SIDE = 600

export const isPhoneSize = (touch: boolean, width: number, height: number) => touch && Math.min(width, height) < PHONE_SHORT_SIDE

/** Judged by the screen, not the window: half an iPad's screen is still an iPad. */
export function isPhone(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return isPhoneSize(window.matchMedia('(pointer: coarse)').matches, window.screen.width, window.screen.height)
}
