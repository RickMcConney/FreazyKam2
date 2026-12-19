// THE TOOL RAIL (01 Design › ToolRail): the drawing tools, the path tools and the two
// canvas tools, 32 px buttons in a 48 px column. The CAM operations are one button, Add
// toolpath, which opens their picker in the inspector as Shapes opens the shapes.
import { useRef } from 'react'
import { ADD_TOOLPATHS } from './AddToolpaths'
import { useUIStore, openShapes, openForm } from '../store/uiStore'
import { RAIL_ICONS, PATH_TOOL_ICONS, type IconComponent } from '../icons/registry'
import { importFile } from '../io/importFile'
import { withShortcut } from '../shortcuts'
import { helpAttr, type HelpTopic } from '../help/helpTopics'
import { IconButton } from '../ui'

const SHAPE_TOOLS = new Set(['select', 'pen', 'text', 'constrain', 'measure', 'stamp', 'region', 'drill'])

function RailButton({ label, Icon, active, onClick, help }: { label: string; Icon: IconComponent; active?: boolean; onClick: () => void; help?: HelpTopic }) {
  return (
    <span className="contents" {...(help ? helpAttr(help) : {})}>
      <IconButton label={label} active={active} onClick={onClick}><Icon size={16} /></IconButton>
    </span>
  )
}

const CAM_FORMS = new Set(ADD_TOOLPATHS.map(([t]) => t))

const Sep = () => <span className="w-5 h-px bg-default my-1.5" />

export default function ToolRail() {
  const activeTool = useUIStore((s) => s.activeTool)
  const shapesOpen = useUIStore((s) => s.shapesPanelOpen)
  const picker = useUIStore((s) => s.shapesPicker)
  const clockOpen = useUIStore((s) => s.clockPanelOpen)
  const form = useUIStore((s) => s.openFormId)
  const pickerOpen = useUIStore((s) => s.toolpathPickerOpen)
  const nodeEdit = useUIStore((s) => s.nodeEditPathId)
  const importRef = useRef<HTMLInputElement>(null)
  const ui = () => useUIStore.getState()
  const toggle = (tool: 'pen' | 'text' | 'measure' | 'constrain') => {
    const s = ui()
    s.setActiveTool(s.activeTool === tool ? 'select' : tool)
  }
  const shapeTool = !SHAPE_TOOLS.has(activeTool)

  const pathTools: [string, string, HelpTopic][] = [
    ['boolean', 'Boolean — union, subtract, intersect', 'boolean'],
    ['weld', 'Weld — join the ends of open paths into closed shapes', 'weld'],
    ['offset', 'Offset — inset or outset a path', 'offset'],
    ['pattern', 'Pattern — linear or circular array', 'pattern'],
    ['nest', 'Nest — arrange parts on the stock', 'nest'],
    ['trace', 'Trace image — turn a picture into outlines', 'trace'],
    ['nodeedit', 'Corners — round, chamfer, dogbone', 'nodeedit'],
  ]

  return (
    <nav className="w-12 flex-shrink-0 flex flex-col items-center gap-1 py-2 bg-panel border-r border-subtle" aria-label="Tools">
      <RailButton label={withShortcut('Select', 'select')} Icon={RAIL_ICONS.select} active={activeTool === 'select' && !nodeEdit && !form && !shapesOpen && !clockOpen}
        onClick={() => ui().setActiveTool('select')} />
      <RailButton label={withShortcut('Pen — click to add points, drag for curves', 'pen')} Icon={RAIL_ICONS.pen} active={activeTool === 'pen'} onClick={() => toggle('pen')} help="pen" />
      <RailButton label={withShortcut('Text', 'text')} Icon={RAIL_ICONS.text} active={activeTool === 'text'} onClick={() => toggle('text')} help="text" />
      <RailButton label={withShortcut('Shapes', 'shapes')} Icon={RAIL_ICONS.shapes} help="shape"
        active={(shapesOpen && picker === 'shapes') || (shapeTool && !shapesOpen)} onClick={() => openShapes('shapes')} />
      <RailButton label="Parametric parts — gears, boxes, joints, a clock" Icon={RAIL_ICONS.parts} help="shape"
        active={(shapesOpen && picker === 'parts') || clockOpen} onClick={() => openShapes('parts')} />
      <Sep />
      {/* The CAM operations, as Shapes has the shapes: a picker in the inspector. Lit while it
          is open or one of its forms is. */}
      <RailButton label="Add toolpath — profile, pocket, drill, V-carve…" Icon={RAIL_ICONS.toolpath} help="toolpaths-list"
        active={pickerOpen || CAM_FORMS.has(form ?? '')} onClick={() => ui().setToolpathPickerOpen(!pickerOpen)} />
      <Sep />
      {pathTools.map(([id, label, help]) => (
        <RailButton key={id} label={label} Icon={PATH_TOOL_ICONS[id]} active={form === id} onClick={() => openForm(id)} help={help} />
      ))}
      <Sep />
      <RailButton label={withShortcut('Measure — click two points', 'measure')} Icon={RAIL_ICONS.measure} active={activeTool === 'measure'} onClick={() => toggle('measure')} help="measure" />
      <RailButton label={withShortcut('Constrain — hold one part relative to another', 'constrain')} Icon={RAIL_ICONS.constrain} active={activeTool === 'constrain'} onClick={() => toggle('constrain')} />
      <div className="flex-1" />
      <input ref={importRef} type="file" aria-hidden="true" tabIndex={-1} className="hidden"
        accept=".svg,.dxf,.stl,.png,.jpg,.jpeg,.webp,.gcode,.nc,.ngc,.tap"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f) }} />
      <RailButton label="Import — SVG, DXF, STL, image or G-code" Icon={RAIL_ICONS.import} onClick={() => importRef.current?.click()} help="import" />
    </nav>
  )
}
