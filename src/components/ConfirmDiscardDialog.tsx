import { useUIStore } from '../store/uiStore'
import { useProjectStore } from '../store/projectStore'
import { hasUnsavedWork } from '../io/projectLoad'
import { saveProjectToDisk, triggerProjectSave } from '../io/fileSystem'
import { Button, Modal } from '../ui'
import Logo from './Logo'

// Discard confirmation for New Project, for the Back button (io/backGuard) and, in the desktop app, for opening another project.
// Driven by uiStore.confirmDiscard, so every entry point raises the same dialog; what decides
// it is worth showing at all is requestNewProject (io/projectLoad.ts) and io/openFile.ts.
// Renders nothing when nothing is waiting.
export default function ConfirmDiscardDialog() {
  const request = useUIStore((s) => s.confirmDiscard)
  const close = () => useUIStore.getState().setConfirmDiscard(null)
  const projectName = useProjectStore((s) => s.name)

  if (!request) return null
  const opening = request.kind === 'open', leaving = request.kind === 'leave'
  // Leaving is asked about for the undo history alone as well.
  const unsaved = !leaving || hasUnsavedWork()

  const title = leaving ? 'Leave FreazyKam?' : opening ? `Open ${request.name}?` : 'Start a New Project?'

  // Laid out as a Mac's own alerts and About panel are, and so as the desktop app's: the icon, the
  // question, and the answers under each other.
  return (
    <Modal label={title} onClose={close} className="w-[300px] !rounded-2xl px-5 pt-6 pb-5 flex flex-col items-center text-center">
      <span className="w-16 h-16 rounded-[15px] bg-app border border-default shadow-lg flex items-center justify-center text-primary">
        <Logo size={42} />
      </span>
      <h2 className="mt-4 max-w-full text-base font-bold text-primary break-words">{title}</h2>
      <p className="mt-1.5 max-w-full text-label text-secondary break-words">
        {unsaved && <><span className="font-medium text-primary">{projectName}</span> has unsaved changes. </>}
        {leaving ? (unsaved ? 'Save it first to be sure of keeping them. Your undo history is lost when you leave.' : 'Your project is saved, but your undo history is lost when you leave.')
          : `${opening ? 'Opening another project' : 'Starting a new project'} discards them, and this cannot be undone.`}
      </p>
      <div className="mt-5 w-full flex flex-col gap-2">
        {unsaved && (
          // Opening comes only after the save is on disk. Otherwise it saves and leaves the document
          // alone: New Project afterwards is then clean, so requestNewProject lets it through.
          <Button variant="primary" onClick={() => {
            close()
            if (opening) void saveProjectToDisk().then((saved) => { if (saved) request.proceed() })
            else void triggerProjectSave()
          }}>{opening ? 'Save and Open' : 'Save First…'}</Button>
        )}
        <Button variant="danger" onClick={() => { close(); request.proceed() }}>
          {leaving ? 'Leave' : opening ? 'Discard and Open' : 'Discard and Start New'}
        </Button>
        {/* Enter cancels: the safe default is the one that changes nothing. */}
        <Button autoFocus onClick={close}>{leaving ? 'Stay' : 'Cancel'}</Button>
      </div>
    </Modal>
  )
}
