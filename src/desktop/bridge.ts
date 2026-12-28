/**
 * What the desktop app offers this page (desktop/preload.js). It is missing in a browser, in
 * the installed PWA and in desktop versions up to 0.2.1, so everything here has to do nothing
 * without it. Not the same question as DIRECT_CONTROLLER (desktopApp.ts), which 0.2.x answers.
 */
import { token, type Theme } from '../tokens'

export interface DesktopBridge {
  /** Node's name for the system: 'darwin', 'win32' or 'linux'. */
  platform: string
  /** The colours of the window behind the page and of the system's buttons over the top bar. */
  setTheme(theme: { dark: boolean; background: string; symbols: string }): void
  /** Look for a new desktop version and say what came of it. */
  checkForUpdate?(): void
  /** Called with the name of a command picked from the menu bar. Returns its undoing. */
  onCommand?(run: (id: string) => void): () => void
}

export const desktop: DesktopBridge | undefined =
  typeof window === 'undefined' ? undefined : (window as { freazykamDesktop?: DesktopBridge }).freazykamDesktop

// index.css makes the top bar the window's title bar on this.
if (desktop) document.documentElement.dataset.desktop = desktop.platform

export function reportTheme(theme: Theme): void {
  desktop?.setTheme({ dark: theme === 'dark', background: token('bg/app', theme), symbols: token('icon/default', theme) })
}
