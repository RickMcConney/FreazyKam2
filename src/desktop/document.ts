// The open document, as the desktop app's window needs it: its title and edited mark, files
// opened from outside, and what to do with unsaved work when the window closes.
import { clearSnapshot } from '../io/autosave'
import { useCurrentFile } from '../io/currentFile'
import { saveProjectToDisk } from '../io/fileSystem'
import { openOpenedFile } from '../io/openFile'
import { hasUnsavedWork, newProject } from '../io/projectLoad'
import { usePathsStore } from '../store/pathsStore'
import { useProjectStore } from '../store/projectStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useTimelineStore } from '../timeline/timelineStore'
import { desktop } from './bridge'

/** Call once the last session has been put back, so a file opened at the start comes after it. */
export function connectDocument(): () => void {
  const files = desktop?.files
  if (!files) return () => {}

  let last = ''
  const report = () => {
    const doc = { name: useProjectStore.getState().name, unsaved: hasUnsavedWork(), file: useCurrentFile.getState().file?.id ?? null }
    const now = JSON.stringify(doc)
    if (now !== last) { last = now; files.setDocument(doc) }
  }
  const off = [useProjectStore, useTimelineStore, usePathsStore, useToolpathStore, useCurrentFile]
    .map((s) => (s.subscribe as (f: () => void) => () => void)(report))
  report()

  off.push(files.onClosing(async (answer) => {
    if (answer === 'save') return saveProjectToDisk()
    // Not saving is a decision: the autosave must not bring the work back on the next start.
    newProject()
    await clearSnapshot()
    return true
  }))
  off.push(files.onOpen(openOpenedFile))
  return () => off.forEach((f) => f())
}
