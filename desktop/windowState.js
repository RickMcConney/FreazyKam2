// Where the window was, and which theme it had, so the next start looks like the last one
// before the page has said anything.

const fs = require('fs')

const TITLE_BAR = 48

const DEFAULTS = { width: 1440, height: 900 }
const HEX = /^#[0-9a-f]{6}$/i

/** A theme as the page reports it, or null when it is not one. */
function validTheme(t) {
  return t && typeof t.dark === 'boolean' && HEX.test(t.background) && HEX.test(t.symbols)
    ? { dark: t.dark, background: t.background, symbols: t.symbols } : null
}

/**
 * The saved bounds, if enough of the title bar is on a screen that is still there to take
 * hold of. Otherwise the default size, placed by the system: a window left on a monitor that
 * has since been unplugged would open where nobody can reach it.
 */
function usableBounds(saved, workAreas) {
  if (!saved || !['x', 'y', 'width', 'height'].every((k) => Number.isFinite(saved[k]))) return DEFAULTS
  const { x, y, width, height } = saved
  const reachable = workAreas.some((a) =>
    Math.min(x + width, a.x + a.width) - Math.max(x, a.x) >= 200 &&
    y >= a.y - 1 && y + TITLE_BAR <= a.y + a.height)
  return reachable ? { x, y, width, height } : DEFAULTS
}

function read(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'))
    return { bounds: s.bounds, maximized: s.maximized === true, fullScreen: s.fullScreen === true, theme: validTheme(s.theme) }
  } catch { return { maximized: false, fullScreen: false, theme: null } }
}

function write(file, state) {
  try { fs.writeFileSync(file, JSON.stringify(state)) } catch { /* it opens at the default size next time */ }
}

module.exports = { TITLE_BAR, usableBounds, validTheme, read, write }
