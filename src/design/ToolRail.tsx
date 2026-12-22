// THE TOOL LIST (01 Design, left): every tool under each other, in groups, an icon and its
// name on each row, so nothing has to be remembered behind a button. Under the list's title
// (and the fold of the whole list) Select, Measure and Constrain stand above the groups,
// always in reach:
//   Draw        — the pen, a row per curve type (no card of its own), and Text
//   Shapes      — each shape tool
//   Parts       — each parametric part, and the clock
//   Modify      — the edits that make or change paths (Boolean, Offset, Corners…)
//   Toolpaths   — each CAM operation
//   Hold-down   — tabs, holding strips
//   Job         — how the job is laid out on the machine: double-sided, tiling
// COLOUR, by the app's one rule (colors.ts): an icon wears the colour of what it leaves on the
// canvas. Drawing, shapes, parts and Modify make paths, so they are the path blue; each
// toolpath its type's colour; tabs and strips amber, the double-sided flip and the tiling seams theirs;
// Select and Measure leave nothing, so grey, and Constrain the green of a held point. A group's
// icon in its header is its colour, so the groups tell apart
// even folded to icons; Toolpaths and Job (many colours) have the text's colour.
//
// Each group folds by its header, and one button by the title folds or unfolds every group
// that shows. The whole list folds to its icons, with the name on hover, to give the canvas
// the room.
//
// Above the groups a Draw / CAM switch shows one half of the list: Draw, Shapes, Parts and
// Modify, or Toolpaths, Hold-down and Job. Arming a tool or opening a form of the other half
// (from ⌘K, a menu or a key) switches to it. CAM turns the move lock on (Lock dragging);
// Draw puts it back as it was. Beside the list's title, Tiles / List sets the rows as tiles
// (icon over name, three across, in a wider panel; the first choice and the default) or as a
// list (icon and name on a line). All of it is remembered (uiStore railCollapsed,
// railOpenGroups, railMode, railView).
//
// A row arms its tool or opens its form in the start panel beside the list (something new is
// set up where it was started). The same rows open as a small menu by the part from a right
// click or A and E, or show here with S (design/toolMenus). Import is in the File menu.
import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, ClipboardList, Clock, LayoutGrid, List, PanelLeftClose, PanelLeftOpen, SlidersHorizontal } from 'lucide-react'
import { openProjectSettings } from './openProjectSettings'
import { useSetupFacts, type CardLine } from './setupFacts'
import { HOLD_DOWN_LIST, JOB_LIST, PATH_TOOL_LIST, TOOLPATH_LIST, unfitReason, type Entry } from './AddToolpaths'
import { openHoldDown, type HoldDownForm } from './openHoldDown'
import { useUIStore, openForm, CAM_GROUPS, railModeOf, type RailMode } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import { HOLD_DOWN_ICONS, OP_ICONS, PATH_TOOL_ICONS, RAIL_ICONS, type IconComponent } from '../icons/registry'
import { SHAPES, PART_TYPES, SHAPE_NAME } from '../panels/draw/ShapePanel'
import { LinearIcon, BezierIcon, CatmullRomIcon, SplineIcon, ArcIcon } from '../panels/draw/penCurveIcons'
import type { PenCurveType } from '../cam/penCurves'
import { opColor } from '../colors'
import { withShortcut } from '../shortcuts'
import { helpAttr, type HelpTopic } from '../help/helpTopics'
import { cx, Segmented } from '../ui'
import { armShape } from './toolMenus'

// The pen, a row per curve type: each arms the pen drawing that kind of line.
const PEN_CURVES: [PenCurveType, string, () => ReactNode, string][] = [
  ['linear', 'Lines', LinearIcon, 'Straight lines from point to point'],
  ['bezier', 'Bézier', BezierIcon, 'Curves with handles: drag as you click to shape them'],
  ['catmull-rom', 'Smooth curve', CatmullRomIcon, 'Catmull-Rom: a smooth curve through every point'],
  ['cubic-spline', 'Spline', SplineIcon, 'Cubic spline: the roundest curve through every point'],
  ['arc-fit', 'Arcs', ArcIcon, 'Circular arcs fitted through the points'],
]

type Row = {
  key: string
  name: string
  /** The tooltip in the full list: what it does, its shortcut, or why it does not fit the selection. */
  title: string
  icon: ReactNode
  color?: string
  active: boolean
  /** Why it cannot work on the selection now, shown at once on hover. The row is not faded:
   *  it still opens, and its form says the rest. */
  reason?: string
  help?: HelpTopic
  onClick: () => void
}

type Group = {
  key: string; label: string; Icon: IconComponent; rows: Row[]
  /** Its header icon's colour; none for a group of many colours, or of none. */
  color?: string
}

/** A group's icon on a tile tinted with its colour: a category, where a tool is a bare icon. */
function GroupTile({ g, size }: { g: Group; size: 'sm' | 'md' }) {
  const c = g.color ?? 'rgb(var(--text-primary))'
  return (
    <span className={cx('flex items-center justify-center flex-shrink-0', size === 'md' ? 'w-7 h-7 rounded-md' : 'w-5 h-5 rounded')}
      style={{ color: c, background: `color-mix(in srgb, ${c} 18%, transparent)` }}>
      <g.Icon size={size === 'md' ? 14 : 12} />
    </span>
  )
}

// Theme-following colours, from the tokens (tokens.css).
const PATH = 'rgb(var(--op-path))'
const HELD = 'rgb(var(--status-ok))'

function useGroups(): { top: Row[]; groups: Group[] } {
  const activeTool = useUIStore((s) => s.activeTool)
  const clockOpen = useUIStore((s) => s.clockPanelOpen)
  const penCurve = useUIStore((s) => s.penCurveType)
  // opColor reads the active theme: re-render on a switch.
  useUIStore((s) => s.darkMode)
  const form = useUIStore((s) => s.openFormId)
  const formActive = useUIStore((s) => s.machineFormActive)
  const nodeEdit = useUIStore((s) => s.nodeEditPathId)
  const paths = usePathsStore((s) => s.paths)
  const selectedIds = usePathsStore((s) => s.selectedIds)
  const sel = paths.filter((p) => selectedIds.includes(p.id))
  const ui = () => useUIStore.getState()
  const openForm_ = formActive ? form : null

  const toggle = (tool: 'pen' | 'text' | 'measure' | 'constrain') => {
    const s = ui()
    s.pickTool(s.activeTool === tool ? 'select' : tool)
  }
  const tool = (key: 'pen' | 'text' | 'measure' | 'constrain', name: string, title: string, help?: HelpTopic, color?: string): Row => {
    const Icon = RAIL_ICONS[key]
    return { key, name, title: withShortcut(title, key), icon: <Icon size={16} />, color, active: activeTool === key, help, onClick: () => toggle(key) }
  }
  const shape = ({ type, label, icon }: (typeof SHAPES)[number]): Row => ({
    key: type, name: SHAPE_NAME[type] ?? label, title: `${SHAPE_NAME[type] ?? label} — click, then draw it on the canvas`,
    icon, color: PATH, active: activeTool === type, help: 'shape',
    onClick: () => armShape(type),
  })
  const entry = (e: Entry, Icon: IconComponent, open: () => void, color?: string): Row => {
    const reason = unfitReason(e.id, sel, paths)
    return {
      key: e.id, name: e.label, title: reason ? `${e.label}: ${reason}` : `${e.label}: ${e.desc}`,
      icon: <Icon size={16} />, color, active: openForm_ === e.id, reason: reason ?? undefined, help: e.help,
      onClick: open,
    }
  }

  const pen = ([type, name, Icon, desc]: (typeof PEN_CURVES)[number]): Row => ({
    key: `pen-${type}`, name, title: withShortcut(`Pen · ${name}: ${desc}. Shift-click: a straight segment`, 'pen'),
    icon: <Icon />, color: PATH, active: activeTool === 'pen' && penCurve === type, help: 'pen',
    onClick: () => {
      const s = ui()
      if (s.activeTool === 'pen' && s.penCurveType === type) { s.pickTool('select'); return }
      s.setPenCurveType(type)
      if (s.activeTool !== 'pen') s.pickTool('pen')
    },
  })

  const SelectIcon = RAIL_ICONS.select
  const select: Row = { key: 'select', name: 'Select', title: withShortcut('Select', 'select'), icon: <SelectIcon size={16} />,
    active: activeTool === 'select' && !nodeEdit && !openForm_ && !clockOpen,
    onClick: () => ui().pickTool('select') }
  const groups: Group[] = [
    { key: 'draw', label: 'Draw', Icon: RAIL_ICONS.pen, color: PATH, rows: [
      ...PEN_CURVES.map(pen),
      tool('text', 'Text', 'Text', 'text', PATH),
    ] },
    { key: 'shapes', label: 'Shapes', Icon: RAIL_ICONS.shapes, color: PATH,
      rows: SHAPES.filter((s) => !PART_TYPES.has(s.type)).map(shape) },
    { key: 'parts', label: 'Parts', Icon: RAIL_ICONS.parts, color: PATH, rows: [
      ...SHAPES.filter((s) => PART_TYPES.has(s.type)).map(shape),
      // Not a shape tool: a clock is a whole going train, worked out in its own panel.
      { key: 'clock', name: 'Clock', title: 'Clock — a whole going train from the beat', icon: <Clock size={16} />, color: PATH,
        active: clockOpen, onClick: () => { ui().setActiveTool('select'); ui().setClockPanelOpen(true, 'left') } },
    ] },
    { key: 'pathtools', label: 'Modify', Icon: RAIL_ICONS.pathtools, color: PATH,
      rows: PATH_TOOL_LIST.map((e) => entry(e, PATH_TOOL_ICONS[e.id], () => openForm(e.id, undefined, 'left'), PATH)) },
    { key: 'toolpaths', label: 'Toolpaths', Icon: RAIL_ICONS.toolpath,
      rows: TOOLPATH_LIST.map((e) => entry(e, OP_ICONS[e.id], () => openForm(e.id, undefined, 'left'), opColor({ type: e.id }))) },
    { key: 'holddown', label: 'Hold-down', Icon: RAIL_ICONS.holddown, color: opColor({ type: 'tabs' }),
      rows: HOLD_DOWN_LIST.map((e) => {
        // Holding strips are tabs between parts: the tabs' colour.
        const r = entry(e, HOLD_DOWN_ICONS[e.id], () => openHoldDown(e.id as HoldDownForm, undefined, 'left'), opColor({ type: 'tabs' }))
        // Holding strips are the Tabs form on its strips kind: lit with Tabs, not on their own.
        return e.id === 'bridges' ? { ...r, active: false } : r
      }) },
    { key: 'job', label: 'Job', Icon: ClipboardList,
      rows: JOB_LIST.map((e) => entry(e, HOLD_DOWN_ICONS[e.id], () => openForm(e.id, undefined, 'left'), opColor({ type: e.id }))) },
  ]
  // Select, Measure and Constrain stand above the groups: always in reach, as they act on
  // what is there rather than make something.
  const top: Row[] = [
    select,
    tool('measure', 'Measure', 'Measure — click two points', 'measure'),
    tool('constrain', 'Constrain', 'Constrain — hold one part relative to another', undefined, HELD),
  ]
  return { top, groups }
}

const MODES: { value: RailMode; label: string; title: string; Icon: IconComponent }[] = [
  { value: 'draw', label: 'Draw', title: 'Drawing tools: draw, shapes, parts, modify', Icon: RAIL_ICONS.pen },
  { value: 'cam', label: 'CAM', title: 'Cutting tools: toolpaths, hold-down, job. Locks dragging, so parts stay put', Icon: RAIL_ICONS.toolpath },
]

export default function ToolRail() {
  const { top, groups: allGroups } = useGroups()
  const collapsed = useUIStore((s) => s.railCollapsed)
  const openGroups = useUIStore((s) => s.railOpenGroups)
  const mode = useUIStore((s) => s.railMode)
  const tiles = useUIStore((s) => s.railView) === 'tiles' && !collapsed
  const groups = allGroups.filter((g) => railModeOf(g.key) === mode)
  const anyOpen = groups.some((g) => openGroups.includes(g.key))
  // A tool armed or a form opened from elsewhere (⌘K, a menu, a key) shows in the list: its
  // group opens, in its half. Only when what is active changes, so folding it stays folded.
  const activeGroup = allGroups.find((g) => g.rows.some((r) => r.active))
  const activeKey = activeGroup && `${activeGroup.key}/${activeGroup.rows.find((r) => r.active)?.key}`
  useEffect(() => {
    const g = activeKey?.split('/')[0]
    const s = useUIStore.getState()
    if (g && (!s.railOpenGroups.includes(g) || railModeOf(g) !== s.railMode)) s.showRailGroup(g)
  }, [activeKey])
  // The name beside a row while the list is folded to its icons, and why a tool does not fit
  // the selection, at once, in every view: under a tile, beside a row. Fixed, so the list's
  // scrolling does not clip it.
  const [tip, setTip] = useState<{ text: string; left: number; top: number; below: boolean } | null>(null)
  const showTip = (text: string, reason?: string) => (e: React.MouseEvent<HTMLElement>) => {
    if (!collapsed && !reason) return
    const r = e.currentTarget.getBoundingClientRect()
    const shown = collapsed ? (reason ? `${text}: ${reason}` : text) : reason!
    setTip(tiles ? { text: shown, left: Math.max(4, r.left), top: r.bottom + 4, below: true }
      : { text: shown, left: r.right + 8, top: r.top + r.height / 2, below: false })
  }
  const hideTip = () => setTip(null)
  const ui = () => useUIStore.getState()
  const icon = (r: Row) => (
    <span className={cx('flex items-center justify-center flex-shrink-0', tiles ? 'w-5 h-5 [&>svg]:w-5 [&>svg]:h-5' : 'w-4 h-4 [&>svg]:w-4 [&>svg]:h-4',
      !r.color && (r.active ? 'text-primary' : 'text-icon'))}
      style={r.color ? { color: r.color } : undefined}>
      {r.icon}
    </span>
  )
  const row = (r: Row) => (
    <button key={r.key} type="button" data-row onClick={() => { hideTip(); r.onClick() }}
      aria-label={r.name} aria-pressed={r.active} title={collapsed || r.reason ? undefined : r.title}
      onMouseEnter={showTip(r.name, r.reason)} onMouseLeave={hideTip}
      {...(r.help ? helpAttr(r.help) : {})}
      className={cx('flex items-center flex-shrink-0 rounded-md transition-colors',
        collapsed ? 'h-7 w-9 justify-center'
          : tiles ? 'h-[64px] min-w-0 flex-col justify-start gap-1 px-0.5 pt-2.5'
          : 'h-7 w-full min-w-0 gap-2.5 px-2 text-left',
        r.active ? 'bg-hover text-primary font-semibold' : 'text-secondary hover:text-primary hover:bg-hover')}>
      {icon(r)}
      {/* A tile's name may take two lines (Smooth curve, Photo V-Carve), set close, and every
          tile is tall enough for two, so all tiles are one size whatever their names. The icon
          sits at a fixed height from the top, so the icons of a row line up; under it the name
          is centred in a two-line box, so a one-line name sits level with the middle of a
          two-line one beside it. A name breaks only between words, never at a hyphen, so
          V-Carve stays whole. The tile keeps 2 px at its sides, so the longest one-word name
          (Escapement) fits on its line. */}
      {!collapsed && (tiles
        ? <span className="w-full h-[28px] flex items-center justify-center">
            <span className="text-center text-label leading-[14px] line-clamp-2">
              {r.name.split(' ').map((w, i) => <span key={i}>{i > 0 && ' '}<span className="whitespace-nowrap">{w}</span></span>)}
            </span>
          </span>
        : <span className="truncate text-body">{r.name}</span>)}
    </button>
  )
  // The rows of a block: a column, or tiles three across.
  const rows = (rs: Row[], extra?: string) => (
    <div className={cx(tiles ? 'grid grid-cols-3 gap-1' : 'flex flex-col', collapsed && 'items-center', extra)}>{rs.map(row)}</div>
  )

  return (
    <>
      <nav aria-label="Tools"
        className={cx('flex-shrink-0 flex flex-col min-h-0 bg-panel border-r border-default overflow-hidden pt-1.5',
          collapsed ? 'w-[48px] items-center' : tiles ? 'w-[248px] px-1.5' : 'w-[184px] px-1.5')}>
        {/* Tiles / List, fold all and the fold of the whole list, without a title: the list
            speaks for itself, and a title did not fit beside them in the narrow list. Under it
            the stock, then the Draw / CAM switch, then Select, Measure and Constrain: always in
            reach, as only the groups below scroll. 12 px between each: 11 px here and the 1 px
            round the head's Tiles / List switch make the 12 px the others have below them. */}
        <div className={cx('flex items-center gap-1 flex-shrink-0 h-8 mb-[11px]', collapsed ? 'justify-center' : 'pr-0.5')}>
          {!collapsed && (
            <Segmented size="sm" value={tiles ? 'tiles' : 'list'} onChange={(v) => ui().setRailView(v)} title="Show the tools as"
              className="[&>button]:px-1.5 mr-auto"
              options={[
                { value: 'tiles', label: '', icon: <LayoutGrid size={14} aria-label="Tiles" />, title: 'Tiles: three across' },
                { value: 'list', label: '', icon: <List size={14} aria-label="List" />, title: 'List: a tool on each line' },
              ]} />
          )}
          {!collapsed && (
            <button type="button" onClick={() => ui().setRailGroupsOpen(!anyOpen)}
              title={anyOpen ? 'Fold all groups' : 'Unfold all groups'} aria-label={anyOpen ? 'Fold all groups' : 'Unfold all groups'}
              className="flex items-center justify-center w-7 h-7 rounded-md text-icon hover:text-primary hover:bg-hover flex-shrink-0">
              {anyOpen ? <ChevronsDownUp size={16} /> : <ChevronsUpDown size={16} />}
            </button>
          )}
          <button type="button" onClick={() => { hideTip(); ui().setRailCollapsed(!collapsed) }}
            title={collapsed ? 'Show the tools\' names' : 'Fold the list to its icons'}
            aria-label={collapsed ? 'Expand the tool list' : 'Collapse the tool list'}
            className="flex items-center justify-center w-7 h-7 rounded-md text-icon hover:text-primary hover:bg-hover flex-shrink-0">
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>
        <StockRow collapsed={collapsed} narrow={!tiles} />
        {collapsed ? (
          // Folded to icons: Draw and CAM as two icons on one raised block.
          <div role="group" aria-label="Tool set" className="flex flex-col items-center gap-0.5 p-0.5 mb-3 rounded-md bg-raised border border-subtle">
            {MODES.map((m) => (
              <button key={m.value} type="button" aria-label={m.label} aria-pressed={mode === m.value}
                onClick={() => { hideTip(); ui().setRailMode(m.value) }}
                onMouseEnter={showTip(m.title)} onMouseLeave={hideTip}
                className={cx('w-8 h-7 flex items-center justify-center rounded-[5px]',
                  mode === m.value ? 'bg-hover text-primary' : 'text-icon hover:text-primary')}>
                <m.Icon size={16} />
              </button>
            ))}
          </div>
        ) : (
          <Segmented value={mode} onChange={(v) => ui().setRailMode(v)} title="Which tools show"
            className="flex mb-3 mx-0.5 [&>button]:flex-1"
            options={MODES.map((m) => ({ value: m.value, label: m.label, title: m.title }))} />
        )}
        {rows(top, 'flex-shrink-0 mb-2')}
        {/* The groups, the one part that scrolls, under a hairline that shows where. */}
        <div onScroll={hideTip} className={cx('flex-1 min-h-0 flex flex-col overflow-y-auto overflow-x-hidden pt-2 pb-1.5 border-t border-default',
          collapsed ? 'items-center w-full' : '-mx-1.5 px-1.5')}>
        {groups.map((g, i) => {
          const open = openGroups.includes(g.key)
          return (
            // Folded to icons, the open group is a tray: its icon and its rows on one raised block,
            // so where it starts and ends shows without a line.
            // In CAM, Toolpaths, Hold-down and Job are each a step of their own, set apart.
            // An open group keeps 12 px under its rows, so the next group's title reads as
            // the start of a new group rather than one more row.
            <div key={g.key} data-group={g.key} className={cx('flex flex-col flex-shrink-0', open && (collapsed ? 'mb-1' : 'mb-3'), i > 0 && CAM_GROUPS.has(g.key) && 'mt-4',
              collapsed && 'items-center', collapsed && open && 'w-10 my-0.5 py-0.5 rounded-lg bg-raised border border-subtle')}>
              {collapsed ? (
                // Folded to icons: each group is its tile, which opens or folds it; an open
                // group's rows follow it, under a rule.
                <>
                  <button type="button" aria-label={open ? `Fold ${g.label}` : `Show ${g.label}`} aria-expanded={open}
                    onClick={() => { hideTip(); ui().toggleRailGroup(g.key) }}
                    onMouseEnter={showTip(g.label)} onMouseLeave={hideTip}
                    className="w-9 h-9 flex items-center justify-center rounded-md hover:bg-hover">
                    <GroupTile g={g} size="md" />
                  </button>
                  {open && <span className="w-6 h-px bg-default my-0.5" />}
                </>
              ) : (
                <button type="button" onClick={() => ui().toggleRailGroup(g.key)}
                  aria-expanded={open} title={open ? `Fold ${g.label}` : `Show ${g.label}`}
                  className={cx('flex items-center gap-1.5 h-7 px-1 rounded text-section uppercase hover:text-primary', open ? 'text-primary' : 'text-secondary')}>
                  {open ? <ChevronDown size={12} className="text-icon flex-shrink-0" /> : <ChevronRight size={12} className="text-icon flex-shrink-0" />}
                  <GroupTile g={g} size="sm" />
                  <span className="truncate">{g.label}</span>
                </button>
              )}
              {/* The open group's rows: set in under the header as a list, full width as
                  tiles (folded to icons, in the tray). */}
              {open && rows(g.rows, !collapsed && !tiles ? 'pl-3' : undefined)}
            </div>
          )
        })}
        </div>
      </nav>
      {tip && (
        <div role="tooltip" className={cx('fixed z-50 px-2 py-1', !tip.below && '-translate-y-1/2',
          'rounded-md bg-inverse text-on-inverse text-label whitespace-nowrap pointer-events-none shadow-md')}
          style={{ left: tip.left, top: tip.top }}>
          {tip.text}
        </div>
      )}
    </>
  )
}

// THE STOCK, at the head of the tool list in both halves: what is drawn on and cut from,
// in short (its swatch, material and size), opening the project settings where it and the
// job are set. Above the Draw / CAM switch, as it belongs to neither: drawing needs its size
// as much as cutting does. Folded, its swatch alone; in the narrow list, without the
// settings icon, which leaves the size room for its digits.
function StockRow({ collapsed, narrow }: { collapsed: boolean; narrow: boolean }) {
  const { stock, job } = useSetupFacts()
  const open = useUIStore((s) => s.sheet === 'project')
  const text = (l: CardLine) => (typeof l === 'string' ? l : l.text)
  const tip = ['Stock & Job: the project settings', ...stock.lines.map(text), ...job.lines.map(text)].join('\n')
  if (collapsed) return (
    <button type="button" onClick={openProjectSettings} title={tip} aria-label="Stock & Job"
      className={cx('w-9 h-9 mb-3 flex items-center justify-center rounded-md hover:bg-hover flex-shrink-0', open && 'bg-hover')}>
      {stock.tile}
    </button>
  )
  return (
    <button type="button" onClick={openProjectSettings} title={tip} aria-label="Stock & Job"
      className={cx('mx-0.5 mb-3 py-1.5 flex items-center gap-2 px-2 rounded-md bg-raised border hover:border-default text-left flex-shrink-0',
        open ? 'border-default' : 'border-subtle')}>
      {stock.tile}
      {/* Material over size, each on its line: side by side they do not fit the list's width. */}
      <span className="flex-1 min-w-0 flex flex-col">
        <span className="truncate text-label text-secondary">{text(stock.lines[0])}</span>
        <span className="truncate text-label text-tertiary">{text(stock.lines[1])}</span>
      </span>
      {!narrow && <SlidersHorizontal size={14} className="text-icon flex-shrink-0" />}
    </button>
  )
}
