// THE INSPECTOR (01 Design › Inspector): the panel left of the canvas, beside the tool rail, which shows the one
// thing being worked on, and is not there at all when there is nothing — the canvas then
// runs up to the rail. In order of precedence:
//   1. an open form (an operation or a path tool) — MachinePanel, kept mounted
//   2. the clock designer
//   3. Constrain, while that tool is on or a constraint is in focus
//   4. Properties of the selection
//   5. the options of the drawing tool in use (pen curve, next shape, next text)
// The pickers (Shapes, Parts, Path tools, Add toolpath, Hold-down) are not here: they open
// in a flyout beside their rail button (design/RailFlyout), over the canvas.
// (Stock and Job open in the project panel on the other side, where their cards are.)
import { useUIStore } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import MachinePanel from '../panels/MachinePanel'
import PropertiesPanel from '../panels/PropertiesPanel'
import ConstraintsSection from '../panels/ConstraintsSection'
import ShapePanel from '../panels/draw/ShapePanel'
import ClockPanel from '../panels/draw/ClockPanel'
import { helpAttr } from '../help/helpTopics'
import { PanelHeader } from './PanelHeader'
import { pathVisual } from '../panels/TimelinePanel'
import { cx } from '../ui'

export default function Inspector() {
  const formActive = useUIStore((s) => s.machineFormActive)
  const clockOpen = useUIStore((s) => s.clockPanelOpen)
  const activeTool = useUIStore((s) => s.activeTool)
  const focusConstraintId = useUIStore((s) => s.focusConstraintId)
  const step = useUIStore((s) => s.step)
  const selCount = usePathsStore((s) => s.selectedIds.length)
  const first = usePathsStore((s) => (s.selectedIds.length ? s.paths.find((p) => p.id === s.selectedIds[0]) : undefined))
  const hasSelection = selCount > 0

  const drawingTool = activeTool !== 'select' && activeTool !== 'constrain' && activeTool !== 'measure'
    && activeTool !== 'stamp' && activeTool !== 'region' && activeTool !== 'drill'

  let body: React.ReactNode = null
  if (formActive) body = null
  else if (clockOpen) body = <ClockPanel />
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

  // Nothing to edit: no panel at all, and the canvas runs up to the rail. Hidden rather than
  // unmounted, as the form host inside takes the requests that open a form.
  const empty = !formActive && body === null
  return (
    <aside className={cx('w-[304px] flex-shrink-0 flex-col bg-panel border-r border-subtle overflow-hidden', empty ? 'hidden' : 'flex')}
      aria-label="Inspector" aria-hidden={empty || undefined}>
      {/* Always mounted: it takes the requests that open a form, and shows the form. */}
      <div className={formActive ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'contents'}>
        <MachinePanel fill menu={false} />
      </div>
      {body}
    </aside>
  )
}
