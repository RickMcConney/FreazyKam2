/**
 * Running in the desktop app (desktop/main.js), which reaches the controller directly: it
 * supplies the relay page itself, so there is nothing to install on the controller. Its own
 * marker rather than "Electron", since another wrapper around the site may not do that.
 */
export const DIRECT_CONTROLLER = typeof navigator !== 'undefined' && /\bFreazyKamDirect\//.test(navigator.userAgent ?? '')
