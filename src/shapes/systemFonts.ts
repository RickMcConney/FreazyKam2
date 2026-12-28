// The fonts installed on the user's computer (Local Font Access). Chromium only, the desktop app
// included; elsewhere nothing here is offered. The browser asks for permission the first time, and
// what it hands over stays in the page. One that is picked is copied to the user's own fonts, so
// its text can still be changed once the permission or the font is gone.
import { useUIStore } from '../store/uiStore'
import { fontLabel } from './fontLibrary'
import { checkFontSize, keepFont, reportFontError } from './ownFonts'
import { parseFont } from './textGenerator'

export interface SystemFont { fullName: string; family: string; style: string; postscriptName: string; blob(): Promise<Blob> }

type Query = () => Promise<SystemFont[]>
const query = (): Query | undefined => (globalThis as { queryLocalFonts?: Query }).queryLocalFonts

export const hasSystemFonts = (): boolean => typeof query() === 'function'

/** Every installed font by name, or null, having said so, when the browser gives none. Call it from
 *  a click: the browser asks for permission only then. */
export async function listSystemFonts(): Promise<SystemFont[] | null> {
  let fonts: SystemFont[] = []
  // A refusal is an exception or an empty list, by version.
  try { fonts = await query()!.call(globalThis) } catch (err) { console.warn('Reading the installed fonts failed:', err) }
  // Without the system's private faces, which it hides from its own menus, and once each: a font
  // can be installed twice.
  fonts = [...new Map(fonts.filter((f) => !f.fullName.startsWith('.')).map((f) => [f.postscriptName, f])).values()]
  if (fonts.length === 0) {
    useUIStore.getState().showStatus('The browser gave no access to the fonts on this computer. You can allow it in its settings for this site.', 'warn')
    return null
  }
  return fonts.sort((a, b) => a.fullName.localeCompare(b.fullName))
}

async function bytesOf(font: SystemFont): Promise<ArrayBuffer> {
  const blob = await font.blob()
  checkFontSize(blob.size)
  return blob.arrayBuffer()
}

/** The font to preview, or null when the app cannot draw with it. */
export async function readSystemFont(font: SystemFont) {
  try { return parseFont(await bytesOf(font)) } catch { return null }
}

/** Copy an installed font to the user's own. Its family there, or null when it could not be. */
export async function addSystemFont(font: SystemFont): Promise<string | null> {
  try {
    const bytes = await bytesOf(font)
    const family = await keepFont(bytes, font.fullName)
    // Every style of a variable font is the one same file, which the app draws in its default style.
    const variable = parseFont(bytes).tables.fvar && fontLabel(family) !== font.fullName
    useUIStore.getState().showStatus(variable
      ? `${font.fullName} is a style of a variable font. Only its default style can be drawn, added to your fonts as ${fontLabel(family)}.`
      : `${fontLabel(family)} is added to your fonts, in this browser.`, variable ? 'warn' : 'info')
    return family
  } catch (err) {
    return reportFontError(font.fullName, err)
  }
}
