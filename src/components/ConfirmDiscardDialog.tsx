import { useUIStore } from '../store/uiStore'
import { useProjectStore } from '../store/projectStore'
import { saveProjectToDisk, triggerProjectSave } from '../io/fileSystem'
import { Modal } from '../ui'

// Discard confirmation for New Project and, in the desktop app, for opening another project.
// Driven by uiStore.confirmDiscard, so every entry point raises the same dialog; what decides
// it is worth showing at all is requestNewProject (io/projectLoad.ts) and io/openFile.ts.
// Renders nothing when nothing is waiting.
export default function ConfirmDiscardDialog() {
  const request = useUIStore((s) => s.confirmDiscard)
  const close = () => useUIStore.getState().setConfirmDiscard(null)
  const projectName = useProjectStore((s) => s.name)

  if (!request) return null
  const opening = request.kind === 'open'

  return (
    <Modal label={opening ? 'Open another project?' : 'Start a new project?'} onClose={close} className="w-[420px] flex flex-col">
        {/* Header */}
        <div className="px-5 py-3 border-b border-subtle">
          <h2 className="text-base font-semibold text-primary">{opening ? `Open ${request.name}?` : 'Start a New Project?'}</h2>
        </div>

        {/* Body */}
        <div className="px-5 py-4">
          <p className="text-body text-secondary">
            <span className="font-medium text-primary">{projectName}</span> has
            unsaved changes. {opening ? 'Opening another project' : 'Starting a new project'} discards them, and this cannot be undone.
          </p>
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-subtle">
          <button
            onClick={close}
            autoFocus   // Enter cancels: the safe default is the one that changes nothing.
            className="px-3 py-1.5 text-body rounded text-secondary hover:bg-hover transition-colors"
          >
            Cancel
          </button>
          {opening ? (
            <button
              // Opening comes only after the save is on disk.
              onClick={() => { close(); void saveProjectToDisk().then((saved) => { if (saved) request.proceed() }) }}
              className="px-3 py-1.5 text-body rounded text-secondary hover:bg-hover transition-colors"
            >
              Save and Open
            </button>
          ) : (
            <button
              // Saves and leaves the document alone. New Project afterwards is then clean,
              // so requestNewProject lets it through without asking again.
              onClick={() => { close(); void triggerProjectSave() }}
              className="px-3 py-1.5 text-body rounded text-secondary hover:bg-hover transition-colors"
            >
              Save First…
            </button>
          )}
          <button
            onClick={() => { close(); request.proceed() }}
            className="px-3 py-1.5 text-body rounded bg-danger hover:bg-danger text-on-inverse transition-colors"
          >
            {opening ? 'Discard and Open' : 'Discard and Start New'}
          </button>
        </div>
    </Modal>
  )
}
