// Opening one of FreazyKam's own files, however it arrives: File → Open, or in the desktop app
// a double-click or the recent list. What it IS decides what happens, not its extension:
//
//   a project (.fkam)            replaces the drawing. Nothing to choose: only the document is
//                                loaded, and tools it needs are added (projectLoad.ts).
//   settings (.fkset)            asks which parts to bring in. The drawing stays.
//   settings with only tools     asks which folder they go in, as the Tool Library's import does.
import { create } from 'zustand'
import { desktop, type OpenedFile } from '../desktop/bridge'
import { showDrawing, useUIStore } from '../store/uiStore'
import { setCurrentFile, type DiskFile } from './currentFile'
import { hasUnsavedWork, installProject, parseProject, ProjectFileError } from './projectLoad'
import { pickSettingsFile, readToolFile, type ToolFileImport } from './settingsFile'
import { isSettingsData, parseSettings, SettingsFileError, type SettingsFile } from './settingsMerge'

/** A settings file waiting for the user's choice (components/OpenedSettingsDialog.tsx). */
export const useOpenedSettings = create<{ settings: SettingsFile | null; tools: ToolFileImport | null }>(() => ({ settings: null, tools: null }))

/** Workshop › Import settings…: pick a settings file, then choose what to bring in. */
export async function importSettings(): Promise<void> {
  const settings = await pickSettingsFile()
  if (settings) useOpenedSettings.setState({ settings, tools: null })
}

function report(name: string, why: string) {
  useUIStore.getState().showStatus(`Could not open ${name} — ${why}.`, 'error')
}

/** `file`: where it is on disk, in the desktop app. */
export function openFreazyKamText(text: string, name: string, file?: DiskFile): void {
  try {
    let data: unknown
    try { data = JSON.parse(text) } catch { throw new ProjectFileError('this is not a FreazyKam file') }
    if (isSettingsData(data)) {
      const settings = parseSettings(text)
      const parts = Object.keys(settings.sections)
      useOpenedSettings.setState(parts.length === 1 && parts[0] === 'tools'
        ? { tools: readToolFile(name, text), settings: null }
        : { settings, tools: null })
      return
    }
    // Read before anything is asked, so a damaged file is not worth discarding work for.
    const project = parseProject(data)
    const open = () => {
      installProject(project, name)
      showDrawing()
      if (file) { setCurrentFile(file); desktop?.files?.used(file.id) }
    }
    // In a browser, opening has never asked, and the file dialog was the user's own doing. A
    // double-click in a folder is not a decision about the drawing that is open.
    if (file && hasUnsavedWork()) useUIStore.getState().setConfirmDiscard({ kind: 'open', name, proceed: open })
    else open()
  } catch (err) {
    console.error('Opening failed:', err)
    report(name, err instanceof ProjectFileError || err instanceof SettingsFileError ? err.message : 'it could not be read')
  }
}

export function openOpenedFile(f: OpenedFile): void {
  if ('error' in f) report(f.name, f.error)
  else openFreazyKamText(f.text, f.name, { id: f.id, name: f.name })
}

/**
 * Ask for a file and open it. Always RESOLVES — a file that cannot be opened is reported on
 * the status bar, and the open document is left exactly as it was.
 */
export async function openProjectFile(): Promise<void> {
  if (desktop?.files) {
    const f = await desktop.files.open()
    if (f) openOpenedFile(f)
    return
  }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.fkam,.fkset,.json'
    // Closing the picker without choosing fires `cancel`, not `change`.
    input.oncancel = () => resolve()
    input.onchange = async () => {
      const file = input.files?.[0]
      if (file) {
        try { openFreazyKamText(await file.text(), file.name) } catch { report(file.name, 'it could not be read') }
      }
      resolve()
    }
    input.click()
  })
}
