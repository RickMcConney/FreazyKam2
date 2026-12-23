// THE TOOL LIST'S GROUPS, ELSEWHERE. What used to open a picker in a window beside the tool
// list now either
//   - opens the group's rows as a small menu where it was asked for: a right click's Add
//     toolpath, Modify, Hold-down or Shapes opens it in the right-click menu's place, A and E
//     and the way back of a form on the right open it beside the selection, and the objects'
//     + menu's Shape and Parametric part open it at the +. The same rows as the tool list,
//     with the same icons and colours; what is picked opens in the panel on the side the
//     menu was opened from (uiStore formSide, toolSide);
//   - or shows the group in the tool list itself (shapes and parts: their button in Draw
//     unfolded to all of them), its first row focused (S, the command
//     palette's Shapes and Parts, the way back of a form on the left, beside the list).
import type { ReactNode } from 'react'
import { Clock } from 'lucide-react'
import { type MenuItem } from '../ui'
import { lastMenuPoint, openMenuAt } from '../ui/contextMenu'
import { useUIStore, openForm, closeStarted } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import { clientPointOf, visibleRectMM } from '../store/canvasStore'
import { getBBox } from '../canvas/selectionUtils'
import { makesNew } from '../canvas/toolSelection'
import { HOLD_DOWN_LIST, PATH_TOOL_LIST, TOOLPATH_LIST, unfitReason, type Entry } from './AddToolpaths'
import { openHoldDown, type HoldDownForm } from './openHoldDown'
import { HOLD_DOWN_ICONS, OP_ICONS, PATH_TOOL_ICONS, type IconComponent } from '../icons/registry'
import { SHAPES, PART_TYPES, RECT_TILE, SHAPE_NAME } from '../panels/draw/ShapePanel'
import type { ShapeType } from '../shapes/shapeGenerators'
import { opColor } from '../colors'

/** A group of the tool list (design/ToolRail), by its key there. */
export type ToolGroup = 'shapes' | 'parts' | 'pathtools' | 'toolpaths' | 'holddown'
/** The groups that open as a menu by the part: all of them. */
export type MenuGroup = ToolGroup

const MENU_TITLE: Record<MenuGroup, string> = { shapes: 'Shapes', parts: 'Parts', pathtools: 'Modify', toolpaths: 'Add toolpath', holddown: 'Hold-down' }

const PATH = 'rgb(var(--op-path))'

/** The panel what is picked opens in: the side of the screen the menu was opened from. */
type Side = 'left' | 'right'
/** The side a point is on: over the project panel is right, the canvas and the tools left. */
const sideAt = (x: number): Side => {
  const panel = document.querySelector('[data-project-panel]')?.getBoundingClientRect()
  return panel && x >= panel.left ? 'right' : 'left'
}

/** Arm a shape tool, as its row in the tool list does. It becomes what the list's Shapes or
 *  Parts button draws; the rectangle has a tile of its own, so it leaves Shapes as it was. */
export function armShape(type: ShapeType, side: Side = 'left') {
  const ui = useUIStore.getState()
  if (ui.activeTool === type) { ui.setActiveTool('select'); return }
  if (!closeStarted()) return
  ui.setClockPanelOpen(false)
  ui.setActiveTool(type, side)
  if (PART_TYPES.has(type)) ui.setLastPartType(type)
  else if (type !== RECT_TILE) ui.setLastShapeType(type)
}

/** Open the clock designer for a new clock: a part, though not a shape tool. */
export function openClock(side: Side = 'left') {
  const ui = useUIStore.getState()
  ui.setActiveTool('select')
  ui.setClockPanelOpen(true, side)
  if (useUIStore.getState().clockPanelOpen) ui.setLastPartType('clock')
}

const tinted = (icon: ReactNode, color: string) =>
  <span className="flex [&>svg]:w-3.5 [&>svg]:h-3.5" style={{ color }}>{icon}</span>

/** A group's rows as menu items: what the tool list shows, each saying why where it does not fit the selection. */
export function groupMenuItems(g: MenuGroup, side: Side = 'left'): MenuItem[] {
  const { paths, selectedIds } = usePathsStore.getState()
  const sel = paths.filter((p) => selectedIds.includes(p.id))
  const entry = (e: Entry, Icon: IconComponent, color: string, open: () => void): MenuItem => {
    const reason = unfitReason(e.id, sel, paths)
    return { label: e.label, icon: tinted(<Icon size={14} />, color), title: reason ? `${e.label}: ${reason}` : e.desc, note: reason ?? undefined, onSelect: open }
  }
  const items: MenuItem[] = g === 'toolpaths' ? TOOLPATH_LIST.map((e) => entry(e, OP_ICONS[e.id], opColor({ type: e.id }), () => openForm(e.id, undefined, side)))
    : g === 'pathtools' ? PATH_TOOL_LIST.map((e) => entry(e, PATH_TOOL_ICONS[e.id], PATH, () => openForm(e.id, undefined, side)))
      : g === 'holddown' ? HOLD_DOWN_LIST.map((e) => entry(e, HOLD_DOWN_ICONS[e.id], opColor({ type: 'tabs' }), () => openHoldDown(e.id as HoldDownForm, undefined, side)))
        : SHAPES.filter((s) => (g === 'parts') === PART_TYPES.has(s.type)).map((s): MenuItem => ({ label: SHAPE_NAME[s.type] ?? s.label, icon: tinted(s.icon, PATH), onSelect: () => armShape(s.type, side) }))
  // Not a shape tool: a clock is a whole going train, worked out in its own panel (ToolRail).
  if (g === 'parts') items.push({ label: 'Clock', icon: tinted(<Clock size={14} />, PATH), title: 'A whole going train from the beat',
    onSelect: () => openClock(side) })
  return [{ kind: 'label', label: MENU_TITLE[g] }, ...items]
}

/** The group as a menu at a point on screen. */
export function openGroupMenu(g: MenuGroup, x: number, y: number) {
  openMenuAt(x, y, groupMenuItems(g, sideAt(x)), MENU_TITLE[g])
}

/** The group as a menu where the right-click menu just was: picked from it, in its place. */
export function openGroupMenuHere(g: MenuGroup) {
  const at = lastMenuPoint()
  if (at) openMenuAt(at.x, at.y, groupMenuItems(g, sideAt(at.x)), MENU_TITLE[g])
}

/** The group as a menu from the keyboard: beside the selection (its right edge, halfway up),
 *  or in the middle of the canvas when nothing is selected. */
export function openGroupMenuAtSelection(g: MenuGroup, side: Side = 'left') {
  const ui = useUIStore.getState()
  if (ui.step !== 'design') { ui.setStep('design'); if (useUIStore.getState().step !== 'design') return }
  const { paths, selectedIds } = usePathsStore.getState()
  const boxes = paths.filter((p) => selectedIds.includes(p.id)).map((p) => getBBox(p.d)).filter((b): b is NonNullable<typeof b> => !!b)
  let at: { x: number; y: number } | null = null
  if (boxes.length) {
    const maxX = Math.max(...boxes.map((b) => b.maxX))
    const midY = (Math.min(...boxes.map((b) => b.minY)) + Math.max(...boxes.map((b) => b.maxY))) / 2
    const p = clientPointOf(maxX, midY)
    if (p) at = { x: p.x + 8, y: p.y }
  }
  if (!at) {
    const v = visibleRectMM()
    at = v ? clientPointOf((v.minX + v.maxX) / 2, (v.minY + v.maxY) / 2) : null
  }
  if (at) openMenuAt(at.x, at.y, groupMenuItems(g, side), MENU_TITLE[g])
}

/** Show a group in the tool list: opened there, in its half, its first row focused; shapes and
 *  parts by unfolding their button in Draw, the one picked last focused. What was
 *  being set up in the list's place is put away first (a changed form asks). */
export function showToolGroup(key: ToolGroup) {
  const ui = useUIStore.getState()
  if (ui.step !== 'design') { ui.setStep('design'); if (useUIStore.getState().step !== 'design') return }
  if (!closeStarted()) return
  if (makesNew(useUIStore.getState().activeTool)) useUIStore.getState().setActiveTool('select')
  const picker = key === 'shapes' || key === 'parts'
  useUIStore.getState().showRailGroup(picker ? 'draw' : key)
  useUIStore.getState().setShapePicker(picker ? key : null)
  requestAnimationFrame(() => {
    const group = document.querySelector(`nav[aria-label="Tools"] [data-group="${key}"]`)
    if (!picker) { group?.querySelector<HTMLElement>('[data-row]')?.focus(); return }
    // The focus goes to the one picked last, the one marked: on the first tile its ring
    // read as a second shape selected.
    group?.querySelector<HTMLElement>('[data-pick] [data-row][aria-current]')?.focus({ preventScroll: true })
    group?.scrollIntoView({ block: 'nearest' })
  })
}
