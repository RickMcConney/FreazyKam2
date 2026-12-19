// THE INSPECTOR (01 Design › Inspector): the panel left of the canvas, beside the tool rail, which always shows the one
// thing being worked on. In order of precedence:
//   1. an open form (an operation or a path tool) — MachinePanel, kept mounted
//   2. Setup (stock, origin, material)
//   3. the shape picker or the clock designer
//   4. Constrain, while that tool is on or a constraint is in focus
//   5. Properties of the selection, under Add toolpath
//   6. the options of the drawing tool in use (pen curve, next shape, next text)
//   7. Add toolpath over an empty state that says what to do
import { X, MousePointer2, Route } from 'lucide-react'
import { useUIStore } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import MachinePanel from '../panels/MachinePanel'
import PropertiesPanel from '../panels/PropertiesPanel'
import ConstraintsSection from '../panels/ConstraintsSection'
import ShapePanel from '../panels/draw/ShapePanel'
import ClockPanel from '../panels/draw/ClockPanel'
import WorkpiecePanel from '../panels/WorkpiecePanel'
import { helpAttr } from '../help/helpTopics'
import { IconButton } from '../ui'
import { AddToolpaths } from './AddToolpaths'

function PanelHeader({ title, subtitle, onClose }: { title: string; subtitle?: string; onClose: () => void }) {
  return (
    <header className="flex items-center gap-3 h-14 px-4 border-b border-subtle flex-shrink-0">
      <div className="min-w-0 flex-1">
        <h2 className="text-title text-primary truncate">{title}</h2>
        {subtitle && <p className="text-label text-tertiary truncate">{subtitle}</p>}
      </div>
      <IconButton label="Close" size={28} onClick={onClose}><X size={16} /></IconButton>
    </header>
  )
}

function EmptyState() {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-3 px-8 text-center">
      <span className="w-10 h-10 rounded-lg bg-raised border border-subtle flex items-center justify-center text-icon">
        <MousePointer2 size={16} />
      </span>
      <p className="text-body text-secondary">Nothing selected</p>
      <p className="text-label text-tertiary">
        Click a part on the canvas or in Objects to see its size and position,
        then pick a toolpath above to cut it.
      </p>
    </div>
  )
}

// 02 Toolpaths: the inspector is the operation editor, so with no form open it says how to get one.
function NoOperation() {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-3 px-8 text-center">
      <span className="w-10 h-10 rounded-lg bg-raised border border-subtle flex items-center justify-center text-icon">
        <Route size={16} />
      </span>
      <p className="text-body text-secondary">No operation open</p>
      <p className="text-label text-tertiary">
        Click an operation in the Program, or on the Cut order bar, to edit it here.
      </p>
    </div>
  )
}

export default function Inspector() {
  const formActive = useUIStore((s) => s.machineFormActive)
  const setupOpen = useUIStore((s) => s.setupPanelOpen)
  const shapesOpen = useUIStore((s) => s.shapesPanelOpen)
  const clockOpen = useUIStore((s) => s.clockPanelOpen)
  const activeTool = useUIStore((s) => s.activeTool)
  const focusConstraintId = useUIStore((s) => s.focusConstraintId)
  const step = useUIStore((s) => s.step)
  const hasSelection = usePathsStore((s) => s.selectedIds.length > 0)

  const drawingTool = activeTool !== 'select' && activeTool !== 'constrain' && activeTool !== 'measure'
    && activeTool !== 'stamp' && activeTool !== 'region' && activeTool !== 'drill'

  let body: React.ReactNode = null
  if (formActive) body = null
  else if (setupOpen) body = (
    <div className="flex-1 flex flex-col min-h-0" {...helpAttr('setup')}>
      <PanelHeader title="Setup" subtitle="Stock, origin, material, machine limits" onClose={() => useUIStore.getState().setSetupPanelOpen(false)} />
      <div className="flex-1 overflow-y-auto"><WorkpiecePanel /></div>
    </div>
  )
  else if (step === 'toolpaths') body = <NoOperation />
  else if (clockOpen) body = <ClockPanel />
  else if (shapesOpen) body = <ShapePanel fill />
  else if (activeTool === 'constrain' || focusConstraintId) body = (
    <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3"><ConstraintsSection /></div>
  )
  else if (hasSelection) body = (
    <div className="flex-1 min-h-0 overflow-y-auto">
      {drawingTool && step === 'design' && <ShapePanel palette={false} />}
      {step === 'design' && <AddToolpaths />}
      <div className="contents" {...helpAttr('properties')}><PropertiesPanel /></div>
    </div>
  )
  else if (drawingTool && step === 'design') body = <div className="flex-1 min-h-0 overflow-y-auto"><ShapePanel palette={false} /></div>
  else body = <div className="flex-1 min-h-0 flex flex-col"><AddToolpaths /><EmptyState /></div>

  return (
    <aside className="w-[304px] flex-shrink-0 flex flex-col bg-panel border-r border-subtle overflow-hidden" aria-label="Inspector">
      {/* Always mounted: it takes the requests that open a form, and shows the form. */}
      <div className={formActive ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'contents'}>
        <MachinePanel fill menu={false} />
      </div>
      {body}
    </aside>
  )
}
