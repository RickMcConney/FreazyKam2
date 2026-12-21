// THE TOOL PANEL: every tool as a tile, in the panel left of the canvas, as the old Draw tab
// had them — no rail, nothing behind a picker. Picking a tile that has settings opens them in
// this panel's place (an operation's form, a path tool, Stock, Job), and its header leads back
// here; the drawing tools and the canvas tools only switch the tool. Sections, in job order:
//   Setup      — the Stock, the Job and the Machine profile (a sheet over the step)
//   Draw       — Select, Pen, Text, and the last shape (its strip opens shapes and parts);
//                Import is in the File menu, Measure on the canvas bar, Constrain in Properties
//   Path tools — the edits that make or change paths: next to Draw, as they are what a
//                selected shape wants, and Properties under the tiles must not hide them
//   Toolpaths  — the ten CAM operations
//   Hold-down  — tabs, holding strips, double-sided and tiled jobs
// A tile that cannot work on the current selection is dimmed and says why, but still opens:
// the form explains the rest, as the pickers do (AddToolpaths unfitReason).
import type { ReactNode } from 'react'
import { openForm, openShapes, useUIStore } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import { opColor, PATH_COLOR } from '../colors'
import { HOLD_DOWN_ICONS, OP_ICONS, PATH_TOOL_ICONS, RAIL_ICONS, type IconComponent } from '../icons/registry'
import { ChevronDown } from 'lucide-react'
import { StockIcon, JobIcon, MachineIcon } from '../panels/pathToolIcons'
import { SHAPE_META } from '../panels/draw/ShapePanel'
import { withShortcut } from '../shortcuts'
import { helpAttr, type HelpTopic } from '../help/helpTopics'
import { cx } from '../ui'
import { HOLD_DOWN_LIST, PATH_TOOL_LIST, TOOLPATH_LIST, unfitReason, type Entry } from './AddToolpaths'
import { openJob } from './openJob'

function Tile({ label, title, Icon, color, active = false, dimmed = false, onClick, help }: {
  label: string; title: string; Icon: IconComponent; color?: string; active?: boolean; dimmed?: boolean
  onClick: () => void; help?: HelpTopic
}) {
  return (
    <button type="button" title={title} aria-label={title} aria-pressed={active} onClick={onClick}
      {...(help ? helpAttr(help) : {})}
      className={cx('min-w-0 h-[46px] flex flex-col items-center justify-center gap-1 px-0.5 rounded-md border transition-colors',
        active ? 'border-tint-select-fg bg-hover' : 'border-default bg-app hover:bg-hover hover:border-strong',
        dimmed ? 'opacity-50 hover:opacity-80' : '')}>
      <span className={cx('flex', !color && 'text-icon')} style={color ? { color } : undefined}><Icon size={18} /></span>
      <span className={cx('text-label leading-none truncate max-w-full', active ? 'text-primary font-semibold' : 'text-secondary')}>{label}</span>
    </button>
  )
}

/** Shapes and parts as ONE tile, as the old Draw tab had it: the tile draws the shape picked
 *  last (its icon and name), the strip beside it opens the picker with both halves. */
function ShapeTile({ active }: { active: boolean }) {
  const last = useUIStore((s) => s.lastShapeType)
  const meta = SHAPE_META[last] ?? SHAPE_META.rectangle
  const ui = () => useUIStore.getState()
  return (
    <div {...helpAttr('shape')} className={cx('min-w-0 h-[46px] flex rounded-md border overflow-hidden transition-colors',
      active ? 'border-tint-select-fg bg-hover' : 'border-default bg-app hover:border-strong')}>
      <button type="button" aria-pressed={active}
        title={withShortcut(`${meta.label} — draw another; the strip beside it picks a different shape or part`, 'shapes')}
        onClick={() => ui().pickTool(ui().activeTool === last ? 'select' : last)}
        className="flex-1 min-w-0 flex flex-col items-center justify-center gap-1 px-0.5 hover:bg-hover">
        <span className="flex [&_svg]:size-[18px]" style={{ color: PATH_COLOR }}>{meta.icon}</span>
        <span className={cx('text-label leading-none truncate max-w-full', active ? 'text-primary font-semibold' : 'text-secondary')}>{meta.label}</span>
      </button>
      <button type="button" title="Pick a different shape or part" aria-label="Pick a different shape or part"
        onClick={() => openShapes('all')}
        className="w-4 flex-shrink-0 flex items-center justify-center border-l border-default text-tertiary hover:text-primary hover:bg-hover">
        <ChevronDown size={12} />
      </button>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="px-3 pt-2 pb-0.5">
      <h3 className="text-section uppercase text-tertiary mb-1">{title}</h3>
      <div className="grid grid-cols-4 gap-1">{children}</div>
    </section>
  )
}

/** Open a hold-down form with this panel as its way back (openHoldDown would go to the picker). */
function openHold(id: string) {
  const ui = useUIStore.getState()
  if (id === 'tabs' || id === 'bridges') ui.setRequestTabsMode(id)
  openForm(id === 'bridges' ? 'tabs' : id)
}

export default function ToolPanel() {
  const activeTool = useUIStore((s) => s.activeTool)
  const nodeEdit = useUIStore((s) => s.nodeEditPathId)
  const paths = usePathsStore((s) => s.paths)
  const selectedIds = usePathsStore((s) => s.selectedIds)
  const sel = paths.filter((p) => selectedIds.includes(p.id))
  const ui = () => useUIStore.getState()
  const toggle = (tool: 'pen' | 'text') => ui().pickTool(ui().activeTool === tool ? 'select' : tool)
  const DRAWING = new Set(['select', 'pen', 'text', 'constrain', 'measure', 'stamp', 'region', 'drill'])
  const shapeTool = !DRAWING.has(activeTool)
  const entryTile = (e: Entry, Icon: IconComponent, color: string | undefined, open: (id: string) => void) => {
    const reason = unfitReason(e.id, sel, paths)
    return <Tile key={e.id} label={e.id === 'doublesided' ? '2-Sided' : e.tile ?? e.label} Icon={Icon} color={color} dimmed={!!reason}
      title={reason ? `${e.label}: ${reason}` : `${e.label}: ${e.desc}`} help={e.help} onClick={() => open(e.id)} />
  }

  return (
    <div aria-label="Tools">
      <Section title="Setup">
        <Tile label="Stock" title="Stock: size, origin and material" Icon={StockIcon} help="setup"
          onClick={() => ui().setSetupPanel('stock')} />
        <Tile label="Job" title="Job: safe height, Auto Feeds and hold-down" Icon={JobIcon} help="job" onClick={openJob} />
        <Tile label="Machine" title="Machine profile: your router's limits, spindle and motion" Icon={MachineIcon} help="machine-profile"
          onClick={() => ui().setSheet('machine')} />
      </Section>
      <Section title="Draw">
        <Tile label="Select" title={withShortcut('Select', 'select')} Icon={RAIL_ICONS.select}
          active={activeTool === 'select' && !nodeEdit} onClick={() => ui().pickTool('select')} />
        <Tile label="Pen" title={withShortcut('Pen — click to add points, drag for curves', 'pen')} Icon={RAIL_ICONS.pen} color={PATH_COLOR}
          active={activeTool === 'pen'} onClick={() => toggle('pen')} help="pen" />
        <Tile label="Text" title={withShortcut('Text', 'text')} Icon={RAIL_ICONS.text} color={PATH_COLOR}
          active={activeTool === 'text'} onClick={() => toggle('text')} help="text" />
        <ShapeTile active={shapeTool} />
      </Section>
      <Section title="Path tools">
        {PATH_TOOL_LIST.map((e) => entryTile(e, PATH_TOOL_ICONS[e.id], PATH_COLOR, (id) => openForm(id)))}
      </Section>
      <Section title="Toolpaths">
        {TOOLPATH_LIST.map((e) => entryTile(e, OP_ICONS[e.id], opColor({ type: e.id }), (id) => openForm(id)))}
      </Section>
      <Section title="Hold-down">
        {HOLD_DOWN_LIST.map((e) => entryTile(e, HOLD_DOWN_ICONS[e.id], opColor({ type: e.id === 'bridges' ? 'tabs' : e.id }), openHold))}
      </Section>
      <div className="h-2" />
    </div>
  )
}
