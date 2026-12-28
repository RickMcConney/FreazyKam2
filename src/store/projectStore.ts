import { create } from 'zustand'

interface ProjectState {
  name: string
  // Which document is open. Bumped every time the document is swapped out from under the
  // UI (New Project, project load, autosave restore), so work that finishes LATER can tell
  // that the document it was started in is gone — a node-edit session commits from a React
  // effect that runs after a load has already installed the new paths, and would otherwise
  // write its nodes into whichever path in the new document happens to share the id.
  documentEpoch: number
  bumpDocumentEpoch: () => void
  setName: (name: string) => void
  /** The machine this project is for (machineLibraryStore), or null: whichever is in use. A note,
   *  not a setting: opening a project never changes the machine, only offers to. */
  machineId: string | null
  setMachineId: (id: string | null) => void
}

export const useProjectStore = create<ProjectState>()((set) => ({
  name: 'Untitled Project',
  documentEpoch: 0,
  bumpDocumentEpoch: () => set((s) => ({ documentEpoch: s.documentEpoch + 1 })),
  setName: (name) => set({ name }),
  machineId: null,
  setMachineId: (machineId) => set({ machineId }),
}))
