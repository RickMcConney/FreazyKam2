// THE RIGHT-CLICK MENU on the Design canvas. On a part: what can be done with the selection
// (the right click selects the part first, as a left click would). On empty canvas: paste,
// select all, a drawing tool, and the canvas's own settings. Every entry is something that
// already has a button or a key elsewhere; the menu only brings it to the pointer. Add
// toolpath, Modify, Shapes and Hold-down open the tool list's group as a menu in its place
// (design/toolMenus).
import { Route, Spline, PenTool, Type, Shapes, Copy, Scissors, ClipboardPaste, CopyPlus, FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw, Group, Ungroup, EyeOff, Eye, Trash2, SquareDashedMousePointer, Maximize, PencilLine } from 'lucide-react'
import { type MenuItem } from '../ui'
import { useUIStore } from '../store/uiStore'
import { openGroupMenuHere } from './toolMenus'
import { usePathsStore, bakePathsStep } from '../store/pathsStore'
import { useCanvasStore } from '../store/canvasStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { getBBox } from '../canvas/selectionUtils'
import { selectAllOnSheet } from '../canvas/useSheets'
import { splitCompoundPath } from '../canvas/nodeUtils'
import { pastePathsFromText } from '../io/pathClipboard'
import { pathVisual } from '../panels/pathVisual'
import { modKey, shortcutLabel } from '../shortcuts'
import { holdMenuItems } from './selectionHold'
import { RAIL_ICONS } from '../icons/registry'

/** Cut and Copy go through the document's own clipboard events, so they take exactly what
 *  Ctrl+C and Ctrl+X take (io/pathClipboard). */
function clip(kind: 'copy' | 'cut') {
  if (!document.execCommand(kind)) useUIStore.getState().showStatus(`Use ${modKey(kind === 'copy' ? 'C' : 'X')} to ${kind}.`)
}

/** Paste needs the clipboard read, which the browser may ask leave for — or refuse. */
async function paste() {
  try {
    const n = pastePathsFromText(await navigator.clipboard.readText())
    useUIStore.getState().showStatus(n > 0 ? `${n} path${n > 1 ? 's' : ''} pasted.` : 'Nothing to paste: copy parts first.')
  } catch {
    useUIStore.getState().showStatus(`The browser keeps the clipboard closed here: use ${modKey('V')}.`)
  }
}

/** Turn or flip the selection about the middle of its box, as Properties does. */
function transformSelection(step: { kind: 'mirror'; axis: 'x' | 'y' } | { kind: 'rotate'; angle: number }) {
  const { paths, selectedIds } = usePathsStore.getState()
  const sel = paths.filter((p) => selectedIds.includes(p.id))
  const boxes = sel.map((p) => getBBox(p.d)).filter((b): b is NonNullable<typeof b> => !!b)
  if (!boxes.length) return
  const cx = (Math.min(...boxes.map((b) => b.minX)) + Math.max(...boxes.map((b) => b.maxX))) / 2
  const cy = (Math.min(...boxes.map((b) => b.minY)) + Math.max(...boxes.map((b) => b.maxY))) / 2
  bakePathsStep(sel.map((p) => p.id), { ...step, cx, cy }, step.kind)
}

/** What can be done with the selection: the canvas's menu on a part, and the Objects list's
 *  on a row (which adds its own entries, such as Rename, after the name). */
export function selectionItems(extra: MenuItem[] = []): MenuItem[] {
  const ps = usePathsStore.getState()
  const ui = useUIStore.getState()
  const sel = ps.paths.filter((p) => ps.selectedIds.includes(p.id))
  const first = sel[0]
  if (!first) return []
  const n = sel.length
  const one = n === 1 ? first : null
  const compound = one ? splitCompoundPath(one.d).length > 1 : false
  const allVisible = sel.every((p) => p.visible)
  const grouped = sel.some((p) => (p.userGroups?.length ?? 0) > 0)
  return [
    { kind: 'label', label: one ? one.name || pathVisual(one).label : `${n} objects` },
    ...extra,
    { label: 'Add toolpath…', icon: <Route size={14} />, shortcut: shortcutLabel('add-toolpath'), onSelect: () => openGroupMenuHere('toolpaths') },
    ...holdMenuItems(ps.selectedIds),
    { label: 'Modify…', icon: <Spline size={14} />, shortcut: shortcutLabel('path-tools'), onSelect: () => openGroupMenuHere('pathtools') },
    ...(one && !one.imageSrc ? [compound
      ? { label: 'Split into parts', icon: <PencilLine size={14} />, title: 'This path is several outlines: make each its own path', onSelect: () => ps.splitPath(one.id, splitCompoundPath(one.d)) }
      : { label: 'Edit points', icon: <PencilLine size={14} />, title: 'Move, add and remove its points (double-click does it too)', onSelect: () => { ui.setActiveTool('select'); ui.setNodeEditPathId(one.id) } }] : []),
    // The clipboard and the turns as one row of icons each, so the menu stays short; each
    // names itself (and its key) on hover.
    { kind: 'separator' },
    { kind: 'icons', items: [
      { label: 'Cut', icon: <Scissors size={16} />, shortcut: modKey('X'), onSelect: () => clip('cut') },
      { label: 'Copy', icon: <Copy size={16} />, shortcut: modKey('C'), onSelect: () => clip('copy') },
      { label: 'Paste', icon: <ClipboardPaste size={16} />, shortcut: modKey('V'), onSelect: () => void paste() },
      // Copies follow the mouse: click to place each, Esc to finish.
      { label: 'Duplicate', icon: <CopyPlus size={16} />, shortcut: shortcutLabel('duplicate'), onSelect: () => ui.toggleStamp(ps.selectedIds) },
    ] },
    { kind: 'icons', items: [
      { label: 'Flip horizontally', icon: <FlipHorizontal2 size={16} />, onSelect: () => transformSelection({ kind: 'mirror', axis: 'x' }) },
      { label: 'Flip vertically', icon: <FlipVertical2 size={16} />, onSelect: () => transformSelection({ kind: 'mirror', axis: 'y' }) },
      { label: 'Rotate 90° left', icon: <RotateCcw size={16} />, onSelect: () => transformSelection({ kind: 'rotate', angle: 90 }) },
      { label: 'Rotate 90° right', icon: <RotateCw size={16} />, onSelect: () => transformSelection({ kind: 'rotate', angle: -90 }) },
    ] },
    { kind: 'separator' },
    // Group and Ungroup only where they apply, rather than two faded lines.
    ...(n >= 2 ? [{ label: 'Group', icon: <Group size={14} />, shortcut: shortcutLabel('group'), onSelect: () => ps.groupSelected() }] : []),
    ...(grouped ? [{ label: 'Ungroup', icon: <Ungroup size={14} />, shortcut: shortcutLabel('ungroup'), onSelect: () => ps.ungroupSelected() }] : []),
    { label: allVisible ? 'Hide' : 'Show', icon: allVisible ? <EyeOff size={14} /> : <Eye size={14} />, title: allVisible ? 'Hide on the canvas (the path is kept)' : 'Show on the canvas again', onSelect: () => ps.setPathsVisible(sel.map((p) => p.id), !allVisible) },
    { kind: 'separator' },
    { label: 'Delete', icon: <Trash2 size={14} />, shortcut: '⌫', danger: true, onSelect: () => ps.deleteSelected() },
  ]
}

const HoldIcon = RAIL_ICONS.holddown

export function canvasItems(): MenuItem[] {
  const ui = useUIStore.getState()
  const ps = usePathsStore.getState()
  return [
    { label: 'Paste', icon: <ClipboardPaste size={14} />, shortcut: modKey('V'), onSelect: () => void paste() },
    { label: 'Select all on sheet', icon: <SquareDashedMousePointer size={14} />, shortcut: shortcutLabel('select-all'), disabled: ps.paths.length === 0, onSelect: selectAllOnSheet },
    { kind: 'separator' },
    { label: 'Pen', icon: <PenTool size={14} />, shortcut: shortcutLabel('pen'), onSelect: () => ui.pickTool('pen') },
    { label: 'Text', icon: <Type size={14} />, shortcut: shortcutLabel('text'), onSelect: () => ui.pickTool('text') },
    { label: 'Shapes…', icon: <Shapes size={14} />, shortcut: shortcutLabel('shapes'), onSelect: () => openGroupMenuHere('shapes') },
    { kind: 'separator' },
    { label: 'Snap to grid', checked: ui.snapEnabled, shortcut: shortcutLabel('snap'), onSelect: () => ui.toggleSnap() },
    { label: 'Lock grid size', checked: !!ui.gridLock, title: 'Keep the grid at this size whatever the zoom', onSelect: () => ui.toggleGridLock(useCanvasStore.getState().zoomPct, useWorkpieceStore.getState().units) },
    { label: 'Lock dragging', checked: ui.moveLocked, shortcut: shortcutLabel('lock'), title: 'Parts move only by Shift-drag, arrow keys or typed values', onSelect: () => ui.toggleMoveLock() },
    { kind: 'separator' },
    { label: 'Hold-down…', icon: <HoldIcon size={14} />, title: 'How the parts are held: tabs and holding strips', onSelect: () => openGroupMenuHere('holddown') },
    { label: 'Zoom to fit', icon: <Maximize size={14} />, onSelect: () => useCanvasStore.getState().requestFit() },
  ]
}
