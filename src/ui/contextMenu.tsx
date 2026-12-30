// THE RIGHT-CLICK MENU, app-wide. A thing with something to offer opens its menu with
// `openContextMenu(e, items)`; there is one menu at a time, drawn by ContextMenuHost.
// Anywhere else a right click does nothing — the browser's own menu (Back, Reload, Inspect)
// is not this app's — except in a text field or over selected text, where its Cut, Copy,
// Paste and spelling are what the click is for.
import { useEffect } from 'react'
import { create } from 'zustand'
import { Ellipsis } from 'lucide-react'
import { ContextMenu, type MenuItem } from './index'

type Open = { x: number; y: number; items: MenuItem[]; label?: string }

const useContextMenuStore = create<{ open: Open | null; set: (o: Open | null) => void }>((set) => ({
  open: null,
  set: (open) => set({ open }),
}))

/** Open a menu at the pointer of this right click. Empty items: nothing opens, and the
 *  browser's menu stays shut all the same. */
export function openContextMenu(e: { clientX: number; clientY: number; preventDefault: () => void; stopPropagation: () => void }, items: MenuItem[], label?: string) {
  e.preventDefault()
  e.stopPropagation()
  useContextMenuStore.getState().set(items.length ? { x: e.clientX, y: e.clientY, items, label } : null)
}

/** Open a menu at a point on screen (client px): a menu that follows another in its place,
 *  or one a key opens beside the selection. */
export function openMenuAt(x: number, y: number, items: MenuItem[], label?: string) {
  useContextMenuStore.getState().set(items.length ? { x, y, items, label } : null)
}

/** A list row's right-click menu for a finger, which has no right click and no hover to show the
 *  row's buttons: shown on a touch screen only. */
export function RowMenuButton({ onOpen }: { onOpen: (e: React.MouseEvent) => void }) {
  return (
    <button type="button" aria-label="More actions" title="More actions"
      onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => { e.stopPropagation(); e.preventDefault() }}
      onClick={(e) => { e.stopPropagation(); onOpen(e) }}
      className="hidden touch:flex items-center justify-center w-8 h-8 -mr-1 rounded-md flex-shrink-0 text-icon">
      <Ellipsis size={18} />
    </button>
  )
}

/** Where the last menu opened: an item of it can open a further menu in the same place. */
export function lastMenuPoint(): { x: number; y: number } | null { return last }
let last: { x: number; y: number } | null = null
useContextMenuStore.subscribe((s) => { if (s.open) last = { x: s.open.x, y: s.open.y } })

export function closeContextMenu() { useContextMenuStore.getState().set(null) }

function nativeWanted(e: MouseEvent): boolean {
  const el = e.target as HTMLElement | null
  if (el?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return true
  return (window.getSelection()?.toString().length ?? 0) > 0
}

/** Mounted once, in App: the menu, and the rule that keeps the browser's menu away. */
export function ContextMenuHost() {
  const open = useContextMenuStore((s) => s.open)
  useEffect(() => {
    // Bubble phase on the document: after every handler in the app has had its say.
    const onContext = (e: MouseEvent) => { if (!e.defaultPrevented && !nativeWanted(e)) e.preventDefault() }
    document.addEventListener('contextmenu', onContext)
    return () => document.removeEventListener('contextmenu', onContext)
  }, [])
  if (!open) return null
  return <ContextMenu key={`${open.x},${open.y}`} x={open.x} y={open.y} items={open.items} label={open.label} onClose={closeContextMenu} />
}
