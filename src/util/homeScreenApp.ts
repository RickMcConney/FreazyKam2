type Device = { standalone?: boolean; maxTouchPoints: number }

/**
 * FreazyKam started from its icon on an iPad's or iPhone's home screen. `standalone` is Apple's own;
 * the touch check keeps out a Mac, where the installed app can open the relay window beside itself.
 */
export const isIOSHomeScreenApp = (nav: Device | undefined = globalThis.navigator): boolean => nav?.standalone === true && nav.maxTouchPoints > 1
