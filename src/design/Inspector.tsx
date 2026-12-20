// THE INSPECTOR (01 Design › Inspector): the panel left of the canvas, beside the tool rail, which always shows the one
// thing being worked on. In order of precedence:
//   1. an open form (an operation or a path tool) — MachinePanel, kept mounted
//   2. a picker: Add toolpath or Path tools (their rail buttons, the selection bar);
//      in Toolpaths with no form open, Add toolpath stands here
//   3. the shape picker or the clock designer
//   4. Constrain, while that tool is on or a constraint is in focus
//   5. Properties of the selection
//   6. the options of the drawing tool in use (pen curve, next shape, next text)
//   7. an empty state that says what to do
// (Stock and Job open in the project panel on the other side, where their cards are.)
import { MousePointer2 } from 'lucide-react'
import { useUIStore } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import MachinePanel from '../panels/MachinePanel'
import PropertiesPanel from '../panels/PropertiesPanel'
import ConstraintsSection from '../panels/ConstraintsSection'
import ShapePanel from '../panels/draw/ShapePanel'
import ClockPanel from '../panels/draw/ClockPanel'
import { helpAttr } from '../help/helpTopics'
import { Picker } from './AddToolpaths'
import { PanelHeader } from './PanelHeader'
import { pathVisual } from '../panels/TimelinePanel'

function EmptyState() {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-3 px-8 text-center">
      <span className="w-10 h-10 rounded-lg bg-raised border border-subtle flex items-center justify-center text-icon">
        <MousePointer2 size={16} />
      </span>
      <p className="text-body text-secondary">Nothing selected</p>
      <p className="text-label text-tertiary">
        Click a part on the canvas or in Objects to see its size and position.
        To cut it, choose Add toolpath in the tool rail or in the bar under the selection.
      </p>
    </div>
  )
}

export default function Inspector() {
  const formActive = useUIStore((s) => s.machineFormActive)
  const shapesOpen = useUIStore((s) => s.shapesPanelOpen)
  const clockOpen = useUIStore((s) => s.clockPanelOpen)
  const activeTool = useUIStore((s) => s.activeTool)
  const focusConstraintId = useUIStore((s) => s.focusConstraintId)
  const step = useUIStore((s) => s.step)
  const picker = useUIStore((s) => s.pickerPanel)
  const selCount = usePathsStore((s) => s.selectedIds.length)
  const first = usePathsStore((s) => (s.selectedIds.length ? s.paths.find((p) => p.id === s.selectedIds[0]) : undefined))
  const hasSelection = selCount > 0

  const drawingTool = activeTool !== 'select' && activeTool !== 'constrain' && activeTool !== 'measure'
    && activeTool !== 'stamp' && activeTool !== 'region' && activeTool !== 'drill'

  let body: React.ReactNode = null
  if (formActive) body = null
  else if (picker) body = <Picker kind={picker} />
  // Toolpaths: the inspector is the operation editor, and with none open it is where one is added.
  else if (step === 'toolpaths') body = <Picker kind="toolpaths" embedded />
  else if (clockOpen) body = <ClockPanel />
  else if (shapesOpen) body = <ShapePanel fill />
  else if (activeTool === 'constrain' || focusConstraintId) body = (
    <div className="flex-1 min-h-0 flex flex-col">
      <PanelHeader title="Constrain" subtitle="Hold one part relative to another"
        onClose={() => { const ui = useUIStore.getState(); ui.setFocusConstraint(null); if (ui.activeTool === 'constrain') ui.setActiveTool('select') }} />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3"><ConstraintsSection /></div>
    </div>
  )
  else if (hasSelection) body = (
    <div className="flex-1 min-h-0 flex flex-col overflow-y-auto">
      <PanelHeader title={selCount === 1 ? first?.name ?? '' : `${selCount} objects`}
        subtitle={selCount === 1 && first ? `${pathVisual(first).label} · Properties` : 'Properties'}
        onClose={() => usePathsStore.getState().selectPath(null)} />
      {drawingTool && step === 'design' && <ShapePanel palette={false} />}
      <div className="contents" {...helpAttr('properties')}><PropertiesPanel /></div>
    </div>
  )
  else if (drawingTool && step === 'design') body = <div className="flex-1 min-h-0 overflow-y-auto"><ShapePanel palette={false} /></div>
  else body = <EmptyState />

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
