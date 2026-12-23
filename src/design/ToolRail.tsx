// THE TOOL LIST (01 Design, left): every tool under each other, in groups, an icon and its
// name on each row, so nothing has to be remembered behind a button. Under the list's title
// (and the fold of the whole list) Measure and Constrain stand above the groups,
// always in reach:
//   Draw        — the pen, text and rectangle, a tile each; under them a Shapes and a Parts
//                 button, each drawing the one picked from it last. Its arrow unfolds it, in
//                 the list, to all of them (S does it for Shapes)
//   Modify      — the edits that make or change paths (Boolean, Offset, Corners…)
//   Toolpaths   — each CAM operation
//   Hold-down   — tabs, holding strips
//   Job         — how the job is laid out on the machine: double-sided, tiling
// COLOUR, by the app's one rule (colors.ts): an icon wears the colour of what it leaves on the
// canvas. Drawing, shapes, parts and Modify make paths, so they are the path blue; each
// toolpath its type's colour; tabs and strips amber, the double-sided flip and the tiling seams theirs;
// Measure leaves nothing, so grey, and Constrain the green of a held point. A group's
// icon in its header is its colour, so the groups tell apart
// even folded to icons; Toolpaths and Job (many colours) have the text's colour.
//
// Each group folds by its header, and one button by the title folds or unfolds every group
// that shows. The whole list folds to its icons, with the name on hover, to give the canvas
// the room.
//
// Above the groups a Draw / CAM switch shows one half of the list: Draw and Modify, or Toolpaths, Hold-down and Job. Arming a tool or opening a form of the other half
// (from ⌘K, a menu or a key) switches to it. CAM turns the move lock on (Lock dragging);
// Draw puts it back as it was. Beside the list's title, Tiles / List sets the rows as tiles
// (icon over name, three across, in a wider panel; the first choice and the default) or as a
// list (icon and name on a line). All of it is remembered (uiStore railCollapsed,
// railOpenGroups, railMode, railView).
//
// A row arms its tool or opens its form in the start panel, which takes the list's place
// until it is done or closed (design/StartPanel): something new is set up where it was started. The same rows open as a small menu by the part from a right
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
import { PICKER_PARTS, PICKER_SHAPES, RECT_TILE, SHAPES, SHAPE_NAME } from '../panels/draw/ShapePanel'
import { opColor } from '../colors'
import { withShortcut } from '../shortcuts'
import { helpAttr, type HelpTopic } from '../help/helpTopics'
import { cx, Segmented, TileName } from '../ui'
import { armShape, openClock } from './toolMenus'
import { useStartPanel } from './StartPanel'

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

/** A button that draws the one picked from it last, and unfolds to all of them (Shapes, Parts). */
type Picker = { key: 'shapes' | 'parts'; label: string; last: Row; rows: Row[] }

type Group = {
  key: string; label: string; Icon: IconComponent; rows: Row[]
  /** Under the rows: the Draw group's Shapes and Parts buttons. */
  pickers?: Picker[]
  /** Its header icon's colour; none for a group of many colours, or of none. */
  color?: string
}

/** Every row of a group, those its pickers unfold to included. */
const allRows = (g: Group) => [...g.rows, ...(g.pickers ?? []).flatMap((p) => p.rows)]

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
  const lastShape = useUIStore((s) => s.lastShapeType)
  const lastPart = useUIStore((s) => s.lastPartType)
  const clockLeft = useUIStore((s) => s.clockPanelOpen && s.formSide === 'left')
  // opColor reads the active theme: re-render on a switch.
  useUIStore((s) => s.darkMode)
  const form = useUIStore((s) => s.openFormId)
  const formActive = useUIStore((s) => s.machineFormActive)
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
  const shapeRow = (s: (typeof SHAPES)[number]): Row => {
    const name = SHAPE_NAME[s.type] ?? s.label
    return { key: s.type, name, title: `${name} — click, then draw it on the canvas`, icon: s.icon, color: PATH,
      active: activeTool === s.type, help: 'shape', onClick: () => armShape(s.type) }
  }
  // Not a shape tool: a clock is a whole going train, worked out in its own panel.
  const clock: Row = { key: 'clock', name: 'Clock', title: 'Clock — a whole going train from the beat', icon: <Clock size={16} />,
    color: PATH, active: clockLeft, onClick: () => openClock() }
  const picker = (key: Picker['key'], label: string, rows: Row[], last: string, first: string): Picker =>
    ({ key, label, rows, last: rows.find((r) => r.key === last) ?? rows.find((r) => r.key === first)! })
  const entry = (e: Entry, Icon: IconComponent, open: () => void, color?: string): Row => {
    const reason = unfitReason(e.id, sel, paths)
    return {
      key: e.id, name: e.label, title: reason ? `${e.label}: ${reason}` : `${e.label}: ${e.desc}`,
      icon: <Icon size={16} />, color, active: openForm_ === e.id, reason: reason ?? undefined, help: e.help,
      onClick: open,
    }
  }

  const groups: Group[] = [
    { key: 'draw', label: 'Draw', Icon: RAIL_ICONS.drawgroup, color: PATH, rows: [
      tool('pen', 'Pen', 'Pen — click to add points, drag for curves', 'pen', PATH),
      tool('text', 'Text', 'Text', 'text', PATH),
      shapeRow(SHAPES.find((s) => s.type === RECT_TILE)!),
    ], pickers: [
      picker('shapes', 'Shapes', PICKER_SHAPES.map(shapeRow), lastShape, 'circle'),
      picker('parts', 'Parts', [...PICKER_PARTS.map(shapeRow), clock], lastPart, 'gear'),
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
  // Selecting is what a click does when no tool is on, so it has no row: a tool is put down by
  // Esc, its own row again or the × of its settings (V does it too).
  // Measure and Constrain stand above the groups: always in reach, as they act on
  // what is there rather than make something.
  const top: Row[] = [
    tool('measure', 'Measure', 'Measure — click two points', 'measure'),
    tool('constrain', 'Constrain', 'Constrain — hold one part relative to another', undefined, HELD),
  ]
  return { top, groups }
}

const MODES: { value: RailMode; label: string; title: string; Icon: IconComponent }[] = [
  { value: 'draw', label: 'Draw', title: 'Drawing tools: pen, text, shapes and parts, modify', Icon: RAIL_ICONS.draw },
  { value: 'cam', label: 'CAM', title: 'Cutting tools: toolpaths, hold-down, job. Locks dragging, so parts stay put', Icon: RAIL_ICONS.cam },
]

export default function ToolRail() {
  const { top, groups: allGroups } = useGroups()
  // While something new is set up its panel stands in the list's place. The list is hidden,
  // not unmounted: it still switches to the half and group of what is active, and comes back
  // scrolled where it was.
  const replaced = useStartPanel() !== null
  const collapsed = useUIStore((s) => s.railCollapsed)
  const openGroups = useUIStore((s) => s.railOpenGroups)
  const mode = useUIStore((s) => s.railMode)
  const tiles = useUIStore((s) => s.railView) === 'tiles' && !collapsed
  const groups = allGroups.filter((g) => railModeOf(g.key) === mode)
  const pickerOpen = useUIStore((s) => s.shapePicker)
  // Esc folds an unfolded Shapes or Parts.
  useEffect(() => {
    if (!pickerOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role="dialog"], [role="menu"]')) useUIStore.getState().setShapePicker(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pickerOpen])
  const anyOpen = groups.some((g) => openGroups.includes(g.key))
  // A tool armed or a form opened from elsewhere (⌘K, a menu, a key) shows in the list: its
  // group opens, in its half. Only when what is active changes, so folding it stays folded.
  const activeGroup = allGroups.find((g) => allRows(g).some((r) => r.active))
  const activeKey = activeGroup && `${activeGroup.key}/${allRows(activeGroup).find((r) => r.active)?.key}`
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
  // `current`: in an unfolded Shapes or Parts, the one its button draws, marked as a pressed one.
  const main = (r: Row, current = false) => (
    <button key={r.key} type="button" data-row onClick={() => { hideTip(); r.onClick() }}
      aria-label={r.name} aria-pressed={r.active} aria-current={current || undefined} title={collapsed || r.reason ? undefined : r.title}
      onMouseEnter={showTip(r.name, r.reason)} onMouseLeave={hideTip}
      {...(r.help ? helpAttr(r.help) : {})}
      className={cx('flex items-center flex-shrink-0 rounded-md transition-colors',
        collapsed ? 'h-7 w-9 justify-center'
          : tiles ? 'h-[64px] min-w-0 flex-col justify-start gap-1 px-px pt-2.5 border'
          : 'h-7 w-full min-w-0 gap-2.5 px-2 text-left',
        // A tile is a raised block, as the Shapes and Parts buttons are; a list row is bare.
        r.active || current ? cx('bg-hover text-primary font-semibold', tiles && 'border-default')
          : cx('text-secondary hover:text-primary hover:bg-hover', tiles && 'bg-raised border-subtle'))}>
      {icon(r)}
      {/* A tile's name may take two lines (Smooth curve, Photo V-Carve), set close, and every
          tile is tall enough for two, so all tiles are one size whatever their names. The icon
          sits at a fixed height from the top, so the icons of a row line up; under it the name
          is centred in a two-line box, so a one-line name sits level with the middle of a
          two-line one beside it (where it breaks: ui TileName). The tile keeps 2 px at its sides, so the longest one-word name
          (Escapement) fits on its line: 1 px of padding and the 1 px border. */}
      {!collapsed && (tiles
        ? <span className="w-full h-[28px] flex items-center justify-center">
            <span className="text-center text-label leading-[14px] line-clamp-2">
              <TileName name={r.name} />
            </span>
          </span>
        : <span className="truncate text-body">{r.name}</span>)}
    </button>
  )
  // The rows of a block: a column, or tiles three across.
  const rows = (rs: Row[], extra?: string, current?: string) => (
    <div className={cx(tiles ? 'grid grid-cols-3 gap-1' : 'flex flex-col', collapsed && 'items-center', extra)}>{rs.map((r) => main(r, r.key === current))}</div>
  )
  // A Shapes or Parts button, the list's full width: the one picked from it last, and an
  // arrow that unfolds it to all of them under it, in the list itself. As tiles it is a raised
  // block, as the tiles are, and the arrow carries its name; as a list it is a bare row, as
  // the rows are, and the arrow alone, which leaves the name its room. Folded to icons: the
  // last one's icon, the arrow under it.
  const pickerBlock = (p: Picker) => {
    const open = pickerOpen === p.key
    const label = open ? `Fold ${p.label}` : p.key === 'shapes' ? withShortcut('All shapes', 'shapes') : 'All parts'
    const toggle = () => { hideTip(); ui().setShapePicker(open ? null : p.key) }
    const r = p.last
    return (
      // Unfolded as tiles, the button and its tiles are one tray, tinted with the path blue and
      // framed, so the tiles read as the button's, not as more of the group's.
      <div key={p.key} data-group={p.key} className={cx('flex flex-col flex-shrink-0', collapsed && 'items-center', tiles && 'mt-1',
        tiles && open && '-mx-1 p-1 rounded-lg border border-default')}
        style={tiles && open ? { background: `color-mix(in srgb, ${PATH} 8%, transparent)` } : undefined}>
        {collapsed ? (<>
          {main(r)}
          <button type="button" aria-label={label} aria-expanded={open} onClick={toggle}
            onMouseEnter={showTip(label)} onMouseLeave={hideTip}
            className="w-9 h-5 flex items-center justify-center rounded-md text-icon hover:text-primary hover:bg-hover">
            <ChevronDown size={14} className={cx('transition-transform', open && 'rotate-180')} />
          </button>
        </>) : (
          <div className={cx('flex items-stretch rounded-md', tiles ? 'h-9 bg-raised border border-subtle' : 'h-7')}>
            <button type="button" onClick={() => { hideTip(); r.onClick() }} aria-pressed={r.active} title={r.title}
              {...(r.help ? helpAttr(r.help) : {})}
              className={cx('flex-1 min-w-0 flex items-center gap-2.5 px-2 rounded-md text-left transition-colors', tiles && 'rounded-r-none',
                r.active ? 'bg-hover text-primary font-semibold' : 'text-secondary hover:text-primary hover:bg-hover')}>
              {icon(r)}
              <span className="truncate text-body">{r.name}</span>
            </button>
            <button type="button" onClick={toggle} aria-expanded={open} aria-label={label} title={label}
              className={cx('flex items-center justify-center gap-1 rounded-md flex-shrink-0 transition-colors',
                tiles ? 'pl-2 pr-1.5 border-l border-subtle rounded-l-none text-label' : 'w-7',
                open ? 'text-primary bg-hover' : 'text-secondary hover:text-primary hover:bg-hover')}>
              {tiles && p.label}
              <ChevronDown size={14} className={cx('text-icon transition-transform', open && 'rotate-180')} />
            </button>
          </div>
        )}
        {/* Unfolded: the tiles under it, or the rows set in under a line. */}
        {open && <div data-pick className={cx('mt-1', !collapsed && !tiles && 'ml-3.5 pl-1 border-l border-subtle')}>{rows(p.rows, undefined, r.key)}</div>}
      </div>
    )
  }

  return (
    <>
      <nav aria-label="Tools"
        className={cx('flex-shrink-0 flex-col min-h-0 bg-panel border-r border-default overflow-hidden pt-1.5', replaced ? 'hidden' : 'flex',
          collapsed ? 'w-[48px] items-center' : tiles ? 'w-[256px] px-1.5' : 'w-[184px] px-1.5')}>
        {/* Tiles / List, fold all and the fold of the whole list, without a title: the list
            speaks for itself, and a title did not fit beside them in the narrow list. Under it
            the stock, then the Draw / CAM switch, then Measure and Constrain: always in
            reach, as only the groups below scroll. 12 px between each: 11 px here and the 1 px
            round the head's Tiles / List switch make the 12 px the others have below them. */}
        <div className={cx('flex items-center gap-1 flex-shrink-0 h-8 mb-[11px]', collapsed ? 'justify-center' : 'pr-0.5')}>
          {/* First, in the same spot folded or not, so folding and unfolding is one click with
              the pointer left where it is. */}
          <button type="button" onClick={() => { hideTip(); ui().setRailCollapsed(!collapsed) }}
            title={collapsed ? 'Show the tools\' names' : 'Fold the list to its icons'}
            aria-label={collapsed ? 'Expand the tool list' : 'Collapse the tool list'}
            className={cx('flex items-center justify-center w-7 h-7 rounded-md text-icon hover:text-primary hover:bg-hover flex-shrink-0', !collapsed && 'ml-1')}>
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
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
              {open && g.pickers && (
                <div className={cx('flex flex-col', collapsed && 'items-center', !collapsed && !tiles && 'pl-3')}>{g.pickers.map(pickerBlock)}</div>
              )}
            </div>
          )
        })}
        </div>
      </nav>
      {tip && !replaced && (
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
