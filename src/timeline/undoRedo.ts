// Undo and redo as the user means them, wherever they ask: the keys, the top bar, ⌘K, a menu.
import { useUIStore } from '../store/uiStore'
import { useTimelineStore } from './timelineStore'

// The local (node-edit/pen/drill) history only while it has something to undo; otherwise the
// timeline's — e.g. a cross-path join clears the local stack and is undone via the timeline
// event it wrote.
export function undo(): void {
  const ui = useUIStore.getState()
  if (ui.nodeEditUndo && ui.nodeEditCanUndo) ui.nodeEditUndo()
  else useTimelineStore.getState().undo()
}

export function redo(): void {
  const ui = useUIStore.getState()
  if (ui.nodeEditRedo && ui.nodeEditCanRedo) ui.nodeEditRedo()
  else useTimelineStore.getState().redo()
}
