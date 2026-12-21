// THE INSPECTOR: the panel left of the canvas, which shows the one thing being worked on. In
// order of precedence:
//   1. an open form (an operation, a path tool or a hold-down form) — MachinePanel, kept mounted
//   2. Stock or Job, from their tiles
//   3. a picker (Add toolpath from a shortcut, the selection bar or a right click); in
//      Toolpaths with no form open, Add toolpath stands here
//   4. the shape picker or the clock designer
//   5. otherwise the TOOL PANEL (every tool as a tile), with under it Constrain, the
//      selection's Properties, or the options of the drawing tool in use
import { useEffect, useRef } from 'react'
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
import { StockSettings, JobSettings } from '../panels/WorkpiecePanel'
import ToolPanel from './ToolPanel'

export default function Inspector() {
  const formActive = useUIStore((s) => s.machineFormActive)
  const shapesOpen = useUIStore((s) => s.shapesPanelOpen)
  const clockOpen = useUIStore((s) => s.clockPanelOpen)
  const activeTool = useUIStore((s) => s.activeTool)
  const focusConstraintId = useUIStore((s) => s.focusConstraintId)
  const step = useUIStore((s) => s.step)
  const picker = useUIStore((s) => s.pickerPanel)
  const setup = useUIStore((s) => s.setupPanel)
  const selCount = usePathsStore((s) => s.selectedIds.length)
  const first = usePathsStore((s) => (s.selectedIds.length ? s.paths.find((p) => p.id === s.selectedIds[0]) : undefined))
  const hasSelection = selCount > 0

  // The shape picker is a way to a shape tool: once that tool is put down (Esc, or Select),
  // the picker goes too and the tool panel comes back — with the new shape's Properties.
  const prevTool = useRef(activeTool)
  useEffect(() => {
    const was = prevTool.current
    prevTool.current = activeTool
    if (shapesOpen && activeTool === 'select' && was !== 'select') useUIStore.getState().setShapesPanelOpen(false)
  }, [activeTool, shapesOpen])

  const drawingTool = activeTool !== 'select' && activeTool !== 'constrain' && activeTool !== 'measure'
    && activeTool !== 'stamp' && activeTool !== 'region' && activeTool !== 'drill'

  // What goes UNDER the tool tiles: the selection's Properties, Constrain, or the drawing
  // tool's options. It takes the room it needs (up to 60%) and the tiles scroll above it.
  let below: React.ReactNode = null
  if (activeTool === 'constrain' || focusConstraintId) below = (
    <div className="flex flex-col">
      <PanelHeader title="Constrain" subtitle="Hold one part relative to another"
        onClose={() => { const ui = useUIStore.getState(); ui.setFocusConstraint(null); if (ui.activeTool === 'constrain') ui.setActiveTool('select') }} />
      <div className="px-4 py-3"><ConstraintsSection /></div>
    </div>
  )
  else if (hasSelection) below = (
    <div className="flex flex-col">
      <PanelHeader title={selCount === 1 ? first?.name ?? '' : `${selCount} objects`}
        subtitle={selCount === 1 && first ? `${pathVisual(first).label} · Properties` : 'Properties'}
        onClose={() => usePathsStore.getState().selectPath(null)} />
      {drawingTool && <ShapePanel palette={false} />}
      <div className="contents" {...helpAttr('properties')}><PropertiesPanel /></div>
    </div>
  )
  else if (drawingTool) below = <ShapePanel palette={false} />

  let body: React.ReactNode = null
  if (formActive) body = null
  // Stock and Job open here, in the tool panel's place, from their tiles; the way back is in
  // their header. The machine profile is a sheet over the step.
  else if (setup) body = (
    <div className="flex-1 min-h-0 flex flex-col" aria-label={setup === 'stock' ? 'Stock' : 'Job'} {...helpAttr(setup === 'stock' ? 'setup' : 'job')}>
      <PanelHeader title={setup === 'stock' ? 'Stock' : 'Job'}
        subtitle={setup === 'stock' ? 'Size, origin and material' : 'How this project is cut'}
        onClose={() => useUIStore.getState().setSetupPanel(null)} />
      <div className="flex-1 overflow-y-auto">{setup === 'stock' ? <StockSettings /> : <JobSettings />}</div>
    </div>
  )
  else if (picker) body = <Picker kind={picker} />
  // Toolpaths: the inspector is the operation editor, and with none open it is where one is added.
  else if (step === 'toolpaths') body = <Picker kind="toolpaths" embedded />
  else if (clockOpen) body = <ClockPanel />
  else if (shapesOpen) body = <ShapePanel fill />
  else body = (
    <>
      {/* The tiles take what Properties leave; Properties take only the height they need,
          up to 60%, so the Draw and Path tools rows above them stay in view. */}
      <div className="flex-1 min-h-[120px] overflow-y-auto"><ToolPanel /></div>
      {below && <div className="flex-shrink-0 max-h-[60%] overflow-y-auto border-t border-default">{below}</div>}
    </>
  )

  return (
    <aside className="w-[304px] flex-shrink-0 flex flex-col bg-panel border-r border-subtle overflow-hidden" aria-label="Tools and settings">
      {/* Always mounted: it takes the requests that open a form, and shows the form. */}
      <div className={formActive ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'contents'}>
        <MachinePanel fill menu={false} />
      </div>
      {body}
    </aside>
  )
}
