// THE INSPECTOR: the panel left of the canvas, which shows the one thing being worked on. In
// order of precedence:
//   1. an open form (an operation, a path tool or a hold-down form) — MachinePanel, kept mounted
//   2. Stock or Job, from their tiles
//   3. a picker (Add toolpath from a shortcut, the selection bar or a right click)
//   4. the shape picker or the clock designer
//   5. a drawing tool's settings (Pen, Text, a shape), with the Properties of what it drew
//   6. otherwise the TOOL PANEL (every tool as a tile), with Constrain under it while that
//      tool is on — a selection's Properties are the right-hand panel's, from Objects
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
import { cx } from '../ui'
import { PanelLeftOpen } from 'lucide-react'
import { SHAPE_META } from '../panels/draw/ShapePanel'

export default function Inspector() {
  const formActive = useUIStore((s) => s.machineFormActive)
  const shapesOpen = useUIStore((s) => s.shapesPanelOpen)
  const clockOpen = useUIStore((s) => s.clockPanelOpen)
  const activeTool = useUIStore((s) => s.activeTool)
  const focusConstraintId = useUIStore((s) => s.focusConstraintId)
  const picker = useUIStore((s) => s.pickerPanel)
  const setup = useUIStore((s) => s.setupPanel)
  const editSide = useUIStore((s) => s.editSide)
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

  const collapsed = useUIStore((s) => s.toolPanelCollapsed)
  const drawingTool = activeTool !== 'select' && activeTool !== 'constrain' && activeTool !== 'measure'
    && activeTool !== 'stamp' && activeTool !== 'region' && activeTool !== 'drill'

  // A drawing tool in use (Pen, Text, a shape) takes the panel, as a form does, and shows ONE
  // thing at a time: before anything is drawn, its settings for the next one; once it has
  // drawn something (the selection is no longer what it was when the tool was picked), that
  // thing's Properties, with the tool still on for another. Either × goes back to the tiles.
  const selKey = usePathsStore((s) => s.selectedIds.join(','))
  const pickedWith = useRef<{ tool: string; sel: string }>({ tool: activeTool, sel: selKey })
  if (pickedWith.current.tool !== activeTool) pickedWith.current = { tool: activeTool, sel: selKey }
  const drewSomething = drawingTool && hasSelection && selKey !== pickedWith.current.sel
  const backToTiles = () => { usePathsStore.getState().selectPath(null); useUIStore.getState().pickTool('select') }
  const toolTitle = activeTool === 'pen' ? 'Pen' : activeTool === 'text' ? 'Text' : SHAPE_META[activeTool]?.label ?? 'Shape'
  const toolHint = activeTool === 'pen' ? 'Click to add points, drag for curves'
    : activeTool === 'text' ? 'Click on the canvas to place it' : 'Drag on the canvas to draw it'
  const toolBody = drewSomething ? (
    <div className="flex-1 min-h-0 flex flex-col">
      <PanelHeader title={selCount === 1 ? first?.name ?? '' : `${selCount} objects`}
        subtitle={`${selCount === 1 && first ? pathVisual(first).label + ' · ' : ''}Properties · ${toolTitle} still on: draw another`}
        onClose={backToTiles} />
      <div className="flex-1 min-h-0 overflow-y-auto" {...helpAttr('properties')}><PropertiesPanel /></div>
    </div>
  ) : (
    <div className="flex-1 min-h-0 flex flex-col">
      <PanelHeader title={toolTitle} subtitle={toolHint} onClose={backToTiles} />
      <div className="flex-1 min-h-0 overflow-y-auto"><ShapePanel palette={false} /></div>
    </div>
  )

  // What goes UNDER the tool tiles: Constrain, while that tool is on. (A selection made on the
  // canvas shows nothing here: its Properties open on the right, from the Objects list.) It
  // takes the room it needs (up to 60%) and the tiles scroll above it.
  let below: React.ReactNode = null
  if (activeTool === 'constrain' || focusConstraintId) below = (
    <div className="flex flex-col">
      <PanelHeader title="Constrain" subtitle="Hold one part relative to another"
        onClose={() => { const ui = useUIStore.getState(); ui.setFocusConstraint(null); if (ui.activeTool === 'constrain') ui.setActiveTool('select') }} />
      <div className="px-4 py-3"><ConstraintsSection /></div>
    </div>
  )

  let body: React.ReactNode = null
  if (formActive && editSide === 'left') body = null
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
  else if (clockOpen) body = <ClockPanel />
  else if (shapesOpen) body = <ShapePanel fill />
  else if (drawingTool) body = toolBody
  else body = (
    <>
      {/* The tiles take what Properties leave; Properties take only the height they need,
          up to 60%, so the Draw and Path tools rows above them stay in view. */}
      <div className="flex-1 min-h-[120px] overflow-y-auto"><ToolPanel /></div>
      {below && <div className="flex-shrink-0 max-h-[60%] overflow-y-auto border-t border-default">{below}</div>}
    </>
  )

  // Folded only while it would show the tiles: anything that opens in the panel's place (a
  // form, Stock or Job, a picker, a drawing tool's settings, Constrain) opens it, and it folds
  // again when that is closed.
  const showingTiles = !(formActive && editSide === 'left') && !setup && !picker && !clockOpen && !shapesOpen
    && !drawingTool && !(activeTool === 'constrain' || focusConstraintId)
  const folded = collapsed && showingTiles
  return (
    <aside className={cx('flex-shrink-0 flex bg-panel border-r border-subtle overflow-hidden transition-[width] duration-200 ease-out',
      folded ? 'w-7' : 'w-[304px]')} aria-label="Tools and settings">
      {/* FOLDED: a thin strip that slides the panel back open. The panel's contents keep their
          width while it slides, so nothing reflows mid-way. */}
      {folded && (
        <button type="button" onClick={() => useUIStore.getState().setToolPanelCollapsed(false)}
          title="Show the tool panel" aria-label="Show the tool panel"
          className="w-7 flex-shrink-0 flex flex-col items-center pt-1 text-icon hover:text-primary hover:bg-hover">
          <span className="w-6 h-6 flex items-center justify-center"><PanelLeftOpen size={16} /></span>
        </button>
      )}
      <div className={cx('w-[304px] flex-shrink-0 flex flex-col min-h-0 overflow-hidden', folded && 'hidden')}>
      {/* Mounted on the side edits open on (uiStore editSide): it takes the requests that
          open a form, and shows the form. On the right, the project panel holds it instead. */}
      {editSide === 'left' && <div className={formActive ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'contents'}>
        <MachinePanel fill menu={false} />
      </div>}
      {body}
      </div>
    </aside>
  )
}
