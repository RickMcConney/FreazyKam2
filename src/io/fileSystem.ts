import { buildProjectData } from './projectSave'
import { useTimelineStore } from '../timeline/timelineStore'
import { sanitizeFileName } from './filename'
import { desktop } from '../desktop/bridge'
import { isMobileSystem } from './pickFile'
import { fileToSaveTo, setCurrentFile, stripExt, useCurrentFile } from './currentFile'
import { useUIStore } from '../store/uiStore'
import { useProjectStore } from '../store/projectStore'
import { useSaveDialogStore } from '../store/saveDialogStore'
import { generateGcode, generateGcodePerTool, downloadGcode } from '../cam/gcode'
import { buildGcodeInputs, prepareProgram, programCount, programFileName, programForSheet } from './gcodeExport'
import { reachesProgram } from '../cam/programOps'

// ─── File System Access API (Chromium only) — minimal local typing ──────────
// We type just what we use so this compiles regardless of the TS DOM lib version.
interface FsWritable { write(data: string): Promise<void>; close(): Promise<void> }
interface FsFileHandle { readonly name: string; createWritable(): Promise<FsWritable> }
interface FsDirHandle { getFileHandle(name: string, opts?: { create?: boolean }): Promise<FsFileHandle> }
interface SaveFilePickerOptions {
  suggestedName?: string
  types?: { description?: string; accept: Record<string, string[]> }[]
}
type ShowSaveFilePicker = (opts?: SaveFilePickerOptions) => Promise<FsFileHandle>
type ShowDirectoryPicker = () => Promise<FsDirHandle>

// Android has these pickers too, but names the file after its TYPE (.fkam.json). There the save is a
// download, which keeps the name it is given (download.ts).
function getPicker(): ShowSaveFilePicker | null {
  if (isMobileSystem()) return null
  const p = (window as unknown as { showSaveFilePicker?: ShowSaveFilePicker }).showSaveFilePicker
  return typeof p === 'function' ? p : null
}

function getDirPicker(): ShowDirectoryPicker | null {
  if (isMobileSystem()) return null
  const p = (window as unknown as { showDirectoryPicker?: ShowDirectoryPicker }).showDirectoryPicker
  return typeof p === 'function' ? p : null
}

function supportsFsAccess(): boolean {
  return getPicker() !== null
}

// No file handle is remembered between exports — for G-code or for the project. Every
// save opens the OS picker, which is the one place that already names the file, chooses
// the folder and confirms an overwrite. Caching the handle bought a silent re-export but
// pinned the name to whatever the first export chose, so a second set of toolpaths could
// not be sent to a second file from inside the app.

async function writeFile(handle: FsFileHandle, content: string) {
  const w = await handle.createWritable()
  await w.write(content)
  await w.close()
}

// True if the user cancelled the native picker — treat as "handled, do nothing".
const isAbort = (e: unknown): boolean => (e as DOMException)?.name === 'AbortError'

// Returns true when the save was handled natively; false means the caller should
// fall back to the in-app filename modal.
// Every project save opens the picker, pre-filled with the current name: reusing a remembered
// handle meant the name was fixed at the first save with no way to change it from inside the
// app. The OS dialog is also where "overwrite?" belongs, so plain re-saves still take two
// keystrokes (Ctrl+S, Enter).
async function saveProjectNative(): Promise<boolean> {
  const picker = getPicker()
  if (!picker) return false
  try {
    const suggested = sanitizeFileName(useProjectStore.getState().name || 'project')
    const projectHandle = await picker({
      suggestedName: `${suggested}.fkam`,
      types: [{ description: 'FreazyKam project', accept: { 'application/json': ['.fkam'] } }],
    })
    // Name the project from the chosen file so the toolbar header matches.
    useProjectStore.getState().setName(stripExt(projectHandle.name))
    const json = JSON.stringify(buildProjectData(), null, 2)
    await writeFile(projectHandle, json)
    useTimelineStore.getState().markSaved()
    return true
  } catch (e) {
    if (isAbort(e)) return true
    console.error('Native project save failed:', e)
    return false
  }
}

/**
 * Save in the desktop app: to the project's own file, or `asNew` (or without one, or renamed) to
 * one the user picks. True when it is on disk; false when the user cancelled or it failed, which
 * is said on the status bar.
 */
export async function saveProjectToDisk(asNew = false): Promise<boolean> {
  const files = desktop!.files!
  const project = useProjectStore.getState()
  const file = (!asNew && fileToSaveTo(useCurrentFile.getState().file, project.name))
    || await files.chooseSave(`${sanitizeFileName(project.name || 'project')}.fkam`)
  if (!file || useProjectStore.getState().documentEpoch !== project.documentEpoch) return false
  // Before the write, so the name is in it; put back if there is no such file after all.
  if (!fileToSaveTo(file, project.name)) project.setName(stripExt(file.name))
  // What is saved is the document as it is NOW: an edit made during the write is not.
  const { cursor } = useTimelineStore.getState()
  const error = await files.write(file.id, JSON.stringify(buildProjectData(), null, 2))
  if (error) {
    if (useProjectStore.getState().documentEpoch === project.documentEpoch) project.setName(project.name)
    useUIStore.getState().showStatus(`Could not save ${file.name} — ${error}.`, 'error')
    return false
  }
  if (useProjectStore.getState().documentEpoch === project.documentEpoch) {
    setCurrentFile(file)
    useTimelineStore.setState({ savedSeq: cursor })
    useUIStore.getState().showStatus(`Saved ${file.name}`)
  }
  return true
}

async function exportGcodeNative(): Promise<boolean> {
  const picker = getPicker()
  if (!picker) return false
  try {
    // Open the picker FIRST, while the click's user-activation is still live —
    // before the async toolpath optimization, which would otherwise expire the
    // gesture and make showSaveFilePicker throw.
    const suggested = sanitizeFileName(useProjectStore.getState().name || 'gcode')
    const handle = await picker({
      suggestedName: `${suggested}.gcode`,
      types: [{ description: 'G-code', accept: { 'text/plain': ['.gcode', '.nc', '.ngc', '.tap'] } }],
    })
    const { operations, toolsById, profile } = await buildGcodeInputs()
    // Name the program from the file the user actually chose, so the header comment the
    // operator reads on the machine matches the filename.
    const gcode = generateGcode(operations, toolsById, stripExt(handle.name), profile, { forFile: true })
    await writeFile(handle, gcode)
    return true
  } catch (e) {
    if (isAbort(e)) return true
    console.error('Native G-code export failed:', e)
    return false
  }
}

// ─── Public entry points ────────────────────────────────────────────────────
// Use the native OS save dialog where available (Chromium), otherwise fall back
// to the in-app filename modal (Firefox/Safari). Both a project save and a G-code export
// always prompt for the filename, so either can be written somewhere new at any time.

export async function triggerProjectSave(): Promise<void> {
  if (desktop?.files) { await saveProjectToDisk(); return }
  if (supportsFsAccess() && await saveProjectNative()) return
  useSaveDialogStore.getState().openSaveDialog('project')
}

/** Save under another name. In a browser every save asks for one. */
export async function triggerProjectSaveAs(): Promise<void> {
  if (desktop?.files) await saveProjectToDisk(true)
  else await triggerProjectSave()
}

export async function triggerGcodeExport(): Promise<void> {
  if (supportsFsAccess() && await exportGcodeNative()) return
  useSaveDialogStore.getState().openSaveDialog('gcode')
}

// Export a SET of G-code files: one per sheet of stock when a nest spread the parts over
// several (cam/sheets — each moved so its corner is the machine origin), and within each
// sheet one per tool/spindle speed when `byTool` — or one per tile of a tiled job. On
// Chromium the user picks a folder (one prompt) and all files are written into it;
// elsewhere, or when the folder prompt is cancelled or refused, each file is downloaded
// in turn.
// The directory picker is opened first so the click's user-activation is still live
// before the async toolpath optimization.
export async function triggerGcodeExportSplit(prefix?: string, byTool = true): Promise<void> {
  const baseName = sanitizeFileName(prefix?.trim() || useProjectStore.getState().name || 'gcode')
  const dirPicker = getDirPicker()
  let dir: FsDirHandle | null = null
  if (dirPicker) {
    try {
      dir = await dirPicker()
    } catch {
      // Cancelled, or refused: Chrome will not hand a page a top-level folder like
      // Downloads or Desktop ("contains system files"), and its own message leaves the user
      // a cancel. Either way the files still go out — as ordinary downloads, one after
      // another, which is where the user was trying to put them.
      dir = null
    }
  }

  const files: { filename: string; gcode: string }[] = []
  // Optimized ONCE, so every sheet's file is built from the same state of the program.
  const prepared = await prepareProgram()
  // Sheets, or the tiles of a tiled job (programForSheet).
  const count = programCount(prepared)
  for (let k = 0; k < count; k++) {
    const prog = programForSheet(prepared, k)
    const { operations, toolsById, profile } = prog
    // A sheet with nothing to cut (parts with no toolpath yet) gets no file.
    if (!operations.some(reachesProgram)) continue
    const name = programFileName(baseName, prog)
    if (byTool) files.push(...generateGcodePerTool(operations, toolsById, name, profile, { forFile: true }))
    else files.push({ filename: name, gcode: generateGcode(operations, toolsById, name, profile, { forFile: true }) })
  }
  if (files.length === 0) return

  if (dir) {
    for (const file of files) {
      const handle = await dir.getFileHandle(`${file.filename}.gcode`, { create: true })
      await writeFile(handle, file.gcode)
    }
  } else {
    // Sequential downloads — a short gap so browsers don't coalesce/block them.
    for (let i = 0; i < files.length; i++) {
      downloadGcode(files[i].gcode, files[i].filename)
      if (i < files.length - 1) await new Promise((r) => setTimeout(r, 350))
    }
  }
}
