// THE TOOL RAIL (01 Design › ToolRail): a 60 px column of tools, each with its name under its
// icon, since an icon alone left testers guessing. Three kinds, in this order:
//   drawing   — Select, Pen, Text; Shapes and Parts open their picker in a flyout
//   making    — Path tools, Add toolpath and Hold-down, each a picker in a flyout, as
//               Shapes is — in job order: edit the geometry, cut it, hold it
//   canvas    — Measure, Constrain
// and Import at the foot. A button that opens a picker opens it in a flyout beside itself, over
// the canvas (RailFlyout); what is picked there is filled in in the inspector beside the rail.
import { useRef } from 'react'
import { ADD_TOOLPATHS, HOLD_DOWN_FORMS, PATH_TOOL_LIST } from './AddToolpaths'
import { useUIStore, openShapes, type PickerPanel } from '../store/uiStore'
import { RAIL_ICONS, type IconComponent } from '../icons/registry'
import { importFile } from '../io/importFile'
import { withShortcut } from '../shortcuts'
import { helpAttr, type HelpTopic } from '../help/helpTopics'
import { cx } from '../ui'
import RailFlyout, { type FlyoutKind } from './RailFlyout'

const SHAPE_TOOLS = new Set(['select', 'pen', 'text', 'constrain', 'measure', 'stamp', 'region', 'drill'])
const CAM_FORMS = new Set(ADD_TOOLPATHS.map(([t]) => t))
const PATH_FORMS = new Set(PATH_TOOL_LIST.map((e) => e.id))
const HOLD_FORMS = new Set(HOLD_DOWN_FORMS)

function RailButton({ name, title, Icon, active, onClick, help, rail }: {
  name: string; title: string; Icon: IconComponent; active?: boolean; onClick: () => void; help?: HelpTopic
  /** The flyout this button opens: it is placed beside the button with this name. */
  rail?: FlyoutKind
}) {
  return (
    <button type="button" title={title} aria-label={title} aria-pressed={active} onClick={onClick} data-rail={rail}
      {...(help ? helpAttr(help) : {})}
      className={cx('w-[52px] h-[46px] flex-shrink-0 flex flex-col items-center justify-center gap-[3px] rounded-md transition-colors',
        active ? 'bg-hover text-primary' : 'text-icon hover:text-primary hover:bg-hover')}>
      <Icon size={18} />
      <span className={cx('text-[10px] leading-[12px] truncate max-w-full px-0.5', active ? 'text-primary font-semibold' : 'text-secondary')}>{name}</span>
    </button>
  )
}

const Sep = () => <span className="w-8 h-px bg-default my-1 flex-shrink-0" />

export default function ToolRail() {
  const activeTool = useUIStore((s) => s.activeTool)
  const shapesOpen = useUIStore((s) => s.shapesPanelOpen)
  const shapesPicker = useUIStore((s) => s.shapesPicker)
  const clockOpen = useUIStore((s) => s.clockPanelOpen)
  const form = useUIStore((s) => s.openFormId)
  const picker = useUIStore((s) => s.pickerPanel)
  const nodeEdit = useUIStore((s) => s.nodeEditPathId)
  const importRef = useRef<HTMLInputElement>(null)
  const ui = () => useUIStore.getState()
  const toggle = (tool: 'pen' | 'text' | 'measure' | 'constrain') => {
    const s = ui()
    s.pickTool(s.activeTool === tool ? 'select' : tool)
  }
  const shapeTool = !SHAPE_TOOLS.has(activeTool)
  const togglePicker = (p: PickerPanel) => ui().setPickerPanel(picker === p ? null : p)

  return (
    <>
    <RailFlyout />
    <nav className="w-[60px] flex-shrink-0 flex flex-col items-center gap-0.5 py-1.5 bg-panel border-r border-subtle overflow-y-auto" aria-label="Tools">
      <RailButton name="Select" title={withShortcut('Select', 'select')} Icon={RAIL_ICONS.select}
        active={activeTool === 'select' && !nodeEdit && !form && !shapesOpen && !clockOpen && !picker}
        onClick={() => ui().pickTool('select')} />
      <RailButton name="Pen" title={withShortcut('Pen — click to add points, drag for curves', 'pen')} Icon={RAIL_ICONS.pen} active={activeTool === 'pen'} onClick={() => toggle('pen')} help="pen" />
      <RailButton name="Text" title={withShortcut('Text', 'text')} Icon={RAIL_ICONS.text} active={activeTool === 'text'} onClick={() => toggle('text')} help="text" />
      <RailButton name="Shapes" title={withShortcut('Shapes — rectangles, circles, stars…', 'shapes')} Icon={RAIL_ICONS.shapes} help="shape" rail="shapes"
        active={(shapesOpen && shapesPicker === 'shapes') || (shapeTool && !shapesOpen)} onClick={() => openShapes('shapes')} />
      <RailButton name="Parts" title="Parametric parts — gears, boxes, joints, a clock" Icon={RAIL_ICONS.parts} help="shape" rail="parts"
        active={(shapesOpen && shapesPicker === 'parts') || clockOpen} onClick={() => openShapes('parts')} />
      <Sep />
      {/* Each lit while its picker is open or one of its forms is. */}
      <RailButton name="Paths" title={withShortcut('Path tools — boolean, offset, corners…', 'path-tools')} Icon={RAIL_ICONS.pathtools} rail="pathtools"
        active={picker === 'pathtools' || PATH_FORMS.has(form ?? '')} onClick={() => togglePicker('pathtools')} />
      <RailButton name="Toolpath" title={withShortcut('Add toolpath — profile, pocket, drill, V-carve…', 'add-toolpath')} Icon={RAIL_ICONS.toolpath} help="toolpaths-list" rail="toolpaths"
        active={picker === 'toolpaths' || CAM_FORMS.has(form ?? '')} onClick={() => togglePicker('toolpaths')} />
      <RailButton name="Hold" title="Hold-down — tabs, holding strips, double-sided, tiling" Icon={RAIL_ICONS.holddown} help="holddown" rail="holddown"
        active={picker === 'holddown' || HOLD_FORMS.has(form ?? '')} onClick={() => togglePicker('holddown')} />
      <Sep />
      <RailButton name="Measure" title={withShortcut('Measure — click two points', 'measure')} Icon={RAIL_ICONS.measure} active={activeTool === 'measure'} onClick={() => toggle('measure')} help="measure" />
      <RailButton name="Constrain" title={withShortcut('Constrain — hold one part relative to another', 'constrain')} Icon={RAIL_ICONS.constrain} active={activeTool === 'constrain'} onClick={() => toggle('constrain')} />
      <div className="flex-1" />
      <input ref={importRef} type="file" aria-hidden="true" tabIndex={-1} className="hidden"
        accept=".svg,.dxf,.stl,.png,.jpg,.jpeg,.webp,.gcode,.nc,.ngc,.tap"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f) }} />
      <RailButton name="Import" title="Import — SVG, DXF, STL, image or G-code" Icon={RAIL_ICONS.import} onClick={() => importRef.current?.click()} help="import" />
    </nav>
    </>
  )
}
