/**
 * What the desktop app offers this page (desktop/preload.js). It is missing in a browser, in
 * the installed PWA and in desktop versions up to 0.2.1, so everything here has to do nothing
 * without it. Not the same question as DIRECT_CONTROLLER (desktopApp.ts), which 0.2.x answers.
 */
import { token, type Theme } from '../tokens'
import type { ServerCommand } from '../mcp/setup'

/** A file read from disk. `id` stands for its path (desktop/files.js). */
export type OpenedFile = { id: string; name: string; text: string } | { name: string; error: string }

export interface DesktopFiles {
  /** The open dialog. Null when cancelled. */
  open(): Promise<OpenedFile | null>
  /** The save dialog, which also asks before an overwrite. Nothing is written yet. */
  chooseSave(suggestedName: string): Promise<{ id: string; name: string } | null>
  /** Null when written, else why not. */
  write(id: string, text: string): Promise<string | null>
  /** The project in this file is now open: it goes on top of the recent ones. */
  used(id: string): void
  recent(): Promise<{ id: string; name: string; folder: string }[]>
  openRecent(id: string): Promise<OpenedFile>
  /** For the window's title, its edited mark, and the question on closing. */
  setDocument(doc: { name: string; unsaved: boolean; file: string | null }): void
  /** Files opened from outside: a double-click, the recent menu. Those waiting come at once. */
  onOpen(open: (file: OpenedFile) => void): () => void
  /** The window is closing on unsaved work and the user said what to do. False keeps it open. */
  onClosing(act: (answer: 'save' | 'discard') => Promise<boolean>): () => void
}

export interface NewDesktopVersion { version: string; current: string }

export interface DesktopBridge {
  /** Node's name for the system: 'darwin', 'win32' or 'linux'. */
  platform: string
  /** The colours of the window behind the page and of the system's buttons over the top bar. */
  setTheme(theme: { dark: boolean; background: string; symbols: string }): void
  /** Look for a new desktop version and say what came of it. */
  checkForUpdate?(): void
  files?: DesktopFiles
  /** How an AI app starts the MCP server this app carries, or why it cannot (desktop/mcp.js). */
  mcpServer?(): Promise<ServerCommand | { problem: 'appimage' | 'move' }>
  /** A newer desktop app, for the bar under the top bar. FreazyKam itself updates with the site. */
  updates?: {
    /** Null when there is none, when the user skipped it, or without internet. */
    find(): Promise<NewDesktopVersion | null>
    /** Open the download page of the one found in the browser. */
    download(): void
    /** Do not offer the one found again. */
    skip(): void
  }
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
