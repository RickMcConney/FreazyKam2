// A choice from the desktop app's menu bar (desktop/menu.js), carried out as its key or its
// button in the page would be.
import { runCommand } from '../components/CommandPalette'
import { dialogOpen } from '../ui/layers'
import { desktop } from './bridge'

// What a text field does by itself with these, as the page's own key handler leaves it to.
const FIELD_COMMANDS: Record<string, string> = { undo: 'undo', redo: 'redo', 'select-all': 'selectAll' }

const inField = () => {
  const el = document.activeElement as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
}

export function runMenuCommand(id: string): void {
  if (id in FIELD_COMMANDS && inField()) { document.execCommand(FIELD_COMMANDS[id]); return }
  // A dialog's question comes first, as it does for the keys.
  if (dialogOpen()) return
  runCommand(id)
}

export const installMenuCommands = (): (() => void) => desktop?.onCommand?.(runMenuCommand) ?? (() => {})
