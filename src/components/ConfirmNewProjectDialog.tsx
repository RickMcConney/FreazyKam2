import { useUIStore } from '../store/uiStore'
import { useProjectStore } from '../store/projectStore'
import { newProject } from '../io/projectLoad'
import { triggerProjectSave } from '../io/fileSystem'
import { Modal } from '../ui'

// Discard confirmation for New Project. Driven by uiStore.confirmNewProject so both
// entry points (toolbar button, Ctrl+N) raise the same dialog — see requestNewProject
// (io/projectLoad.ts), which is also what decides the dialog is worth showing at all.
// Renders nothing when nothing is waiting.
export default function ConfirmNewProjectDialog() {
  const open = useUIStore((s) => s.confirmNewProject)
  const setOpen = useUIStore((s) => s.setConfirmNewProject)
  const projectName = useProjectStore((s) => s.name)

  if (!open) return null

  return (
    <Modal label="Start a new project?" onClose={() => setOpen(false)} className="w-[420px] flex flex-col">
        {/* Header */}
        <div className="px-5 py-3 border-b border-subtle">
          <h2 className="text-base font-semibold text-primary">Start a New Project?</h2>
        </div>

        {/* Body */}
        <div className="px-5 py-4">
          <p className="text-body text-secondary">
            <span className="font-medium text-primary">{projectName}</span> has
            unsaved changes. Starting a new project discards them, and this cannot be undone.
          </p>
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-subtle">
          <button
            onClick={() => setOpen(false)}
            autoFocus   // Enter cancels: the safe default is the one that changes nothing.
            className="px-3 py-1.5 text-body rounded text-secondary hover:bg-hover transition-colors"
          >
            Cancel
          </button>
          <button
            // Saves and leaves the document alone. New Project afterwards is then clean,
            // so requestNewProject lets it through without asking again.
            onClick={() => { setOpen(false); void triggerProjectSave() }}
            className="px-3 py-1.5 text-body rounded text-secondary hover:bg-hover transition-colors"
          >
            Save First…
          </button>
          <button
            onClick={() => newProject()}
            className="px-3 py-1.5 text-body rounded bg-danger hover:bg-danger text-on-inverse transition-colors"
          >
            Discard and Start New
          </button>
        </div>
    </Modal>
  )
}
