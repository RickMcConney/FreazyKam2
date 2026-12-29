// The file on disk the open project belongs to, which Save writes to. Only the desktop app has
// one: a browser asks where on every save (fileSystem.ts). Letting go of a document lets go of
// its file (projectLoad's leaveDocument), so one project can never be saved over another's.
import { create } from 'zustand'
import { sanitizeFileName } from './filename'

/** `id` stands for the path, which only the desktop app knows (desktop/files.js). */
export interface DiskFile { id: string; name: string }

export const useCurrentFile = create<{ file: DiskFile | null }>(() => ({ file: null }))
export const setCurrentFile = (file: DiskFile | null) => useCurrentFile.setState({ file })

export const stripExt = (name: string): string => name.replace(/(\.(fkam|fkset))?\.[^.]+$/i, '')

/**
 * The file Save may write to without asking, or null to ask. A project RENAMED in the app asks:
 * its name comes from its file on opening, so writing to the old one would lose the new name.
 */
export function fileToSaveTo(file: DiskFile | null, projectName: string): DiskFile | null {
  if (!file) return null
  const stem = stripExt(file.name).trim()
  return projectName === stem || sanitizeFileName(projectName) === stem ? file : null
}
