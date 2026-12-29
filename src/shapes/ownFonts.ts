// Adding and deleting the user's own fonts (ownFontStore.ts keeps them).
import { useUIStore } from '../store/uiStore'
import { fontLabel, ownFontFamily } from './fontLibrary'
import { removeOwnFont, storeOwnFont } from './ownFontStore'
import { forgetFont, parseFont } from './textGenerator'

const MAX_BYTES = 10 * 1024 * 1024

/** Why a file cannot be used, fit for the status bar. */
export class FontFileError extends Error {}

/** Asked of the size before the bytes are read, so a wrong pick of gigabytes never is. */
export function checkFontSize(bytes: number): void {
  if (bytes > MAX_BYTES) throw new FontFileError('it is larger than 10 MB')
}

/** The font's full name, once it is known to be one the app can draw with. */
export function checkFontFile(bytes: ArrayBuffer, fileName: string): string {
  checkFontSize(bytes.byteLength)
  const tag = String.fromCharCode(...new Uint8Array(bytes.slice(0, 4)))
  if (tag === 'wOF2') throw new FontFileError('WOFF2 cannot be read. Use the TTF, OTF or WOFF file of the font')
  if (tag === 'ttcf') throw new FontFileError('it holds several fonts (TTC). Use a file with one font')
  let font
  try {
    font = parseFont(bytes)
  } catch {
    throw new FontFileError('the app cannot read this font. Most TTF, OTF and WOFF fonts work')
  }
  let draws = false
  try { draws = font.getPath('Aa1', 0, 0, 100).commands.length > 0 } catch { /* it does not */ }
  if (!draws) throw new FontFileError('it has no letters the app can draw')
  return (font.getEnglishName('fullName') || fileName.replace(/\.[^.]+$/, '')).trim()
}

function pickFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    // .woff2 is let through to be told why not, rather than greyed out.
    input.accept = '.ttf,.otf,.woff,.woff2,.ttc'
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}

/** Add a font to the user's own. `asked` names it when the font does not. Returns its family. */
export async function keepFont(bytes: ArrayBuffer, asked: string): Promise<string> {
  const name = checkFontFile(bytes, asked)
  try { await storeOwnFont(name, bytes) } catch { throw new FontFileError('this browser did not let the app store it') }
  forgetFont(ownFontFamily(name))
  return ownFontFamily(name)
}

/** Say why a font was not added. Null, for the caller to return as "nothing was". */
export function reportFontError(name: string, err: unknown): null {
  if (!(err instanceof FontFileError)) console.error('Adding a font failed:', err)
  useUIStore.getState().showStatus(`Could not add ${name}: ${err instanceof FontFileError ? err.message : 'it could not be read'}.`, 'error')
  return null
}

/** Ask for a font file and add it. Its family, or null when nothing was added. */
export async function addOwnFont(): Promise<string | null> {
  const file = await pickFile()
  if (!file) return null
  try {
    checkFontSize(file.size)
    const family = await keepFont(await file.arrayBuffer(), file.name)
    useUIStore.getState().showStatus(`${fontLabel(family)} is added to your fonts, in this browser.`, 'info')
    return family
  } catch (err) {
    return reportFontError(file.name, err)
  }
}

export async function deleteOwnFont(family: string): Promise<void> {
  try {
    await removeOwnFont(family)
    forgetFont(family)
  } catch {
    useUIStore.getState().showStatus('The font could not be deleted.', 'error')
  }
}
