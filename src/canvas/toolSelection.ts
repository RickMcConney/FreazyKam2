// THE TOOL AND THE SELECTION, kept apart both ways. A tool that makes a NEW item (a shape, a
// part, text, the pen) and a selection of existing objects are two different things to be
// doing, and showing both left an object's Properties above the new item's settings as if
// they belonged together:
//   - picking such a tool drops the selection (after the shape defaults have read it:
//     shapes/shapeDefaults subscribes first, and subscribers run in order);
//   - selecting an existing object while one is on puts the tool down.
// Tools that work ON the selection (Duplicate, Measure, Constrain, region, drill) keep it.
//
// What is NOT the user selecting, and keeps the tool on:
//   - a tool selecting what it made. That comes after the paths changed, often by more than
//     one step (placing adds the paths, then may edit them, then selects them) — so what is
//     remembered is the objects there were when the tool was picked: a selection of none of
//     those is of things made since, the tool's own;
//     (Today a placed shape, text or closed pen path puts its tool down itself, as
//     canvas/useShapeDraw does; this keeps a tool that stays on from undoing itself.)
//   - a change of paths and selection together (undo, redo, paste, delete, load);
//   - a selection emptied.
import { useUIStore } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import { NON_SHAPE_TOOLS } from './layers/ShapeHoverPreview'

/** Does this tool make a new item, rather than work on the selection? */
export function makesNew(tool: string): boolean {
  return !NON_SHAPE_TOOLS.has(tool) || tool === 'pen'
}

/** Is this selection change the user picking existing objects — ones there were when the
 *  tool was picked — and not a tool selecting what it made, or an edit that moved the
 *  selection with the paths? Pure. */
export function picksExisting(selected: string[], pathsChanged: boolean, existedAtPick: ReadonlySet<string>): boolean {
  if (pathsChanged || selected.length === 0) return false
  return selected.some((id) => existedAtPick.has(id))
}

/** Start keeping the two apart. Returns the unsubscribe. */
export function startToolSelectionLink(): () => void {
  const ids = () => new Set(usePathsStore.getState().paths.map((p) => p.id))
  let existedAtPick: ReadonlySet<string> = ids()
  const unUI = useUIStore.subscribe((s, prev) => {
    if (s.activeTool === prev.activeTool || !makesNew(s.activeTool)) return
    existedAtPick = ids()
    if (usePathsStore.getState().selectedIds.length > 0) usePathsStore.getState().setSelectedIds([])
  })
  const unPaths = usePathsStore.subscribe((s, prev) => {
    if (s.selectedIds === prev.selectedIds) return
    const ui = useUIStore.getState()
    if (makesNew(ui.activeTool) && picksExisting(s.selectedIds, s.paths !== prev.paths, existedAtPick)) ui.setActiveTool('select')
  })
  return () => { unUI(); unPaths() }
}
