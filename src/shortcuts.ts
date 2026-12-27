// THE KEYBOARD SHORTCUTS, in one table: App's key handler matches against it, tooltips read
// their "(V)" from it, and the Help panel lists it. shortcuts.test.ts checks that no two
// entries share a key in the same place.
//
// `where` says when a shortcut works:
//   anywhere — every step (save, open, undo…)
//   canvas   — while the 2D canvas is on screen (Design, Toolpaths, Simulate in 2D)
//   design   — the drawing tools, only in the Design step, which is where the tool rail is
//   edit     — Design and Toolpaths, where the selection is something to delete or group
//   simulate — the Simulate step, where the player is
// Single-key shortcuts never fire while typing in a field.

import { desktop } from './desktop/bridge'

export type ShortcutWhere = 'anywhere' | 'canvas' | 'design' | 'edit' | 'simulate'

export interface Shortcut {
  id: string
  /** The key as KeyboardEvent.key gives it, lower-case for letters; ' ' for Space. */
  keys: string[]
  mod?: boolean
  shift?: boolean
  where: ShortcutWhere
  label: string
  group: 'File' | 'Edit' | 'Tools' | 'Canvas' | 'Simulate'
}

export const SHORTCUTS: Shortcut[] = [
  { id: 'new', keys: ['n'], mod: true, where: 'anywhere', label: 'New project', group: 'File' },
  { id: 'open', keys: ['o'], mod: true, where: 'anywhere', label: 'Open project', group: 'File' },
  { id: 'save', keys: ['s'], mod: true, where: 'anywhere', label: 'Save project', group: 'File' },
  // A browser asks where on every save, so there it is the same thing.
  ...(desktop?.files ? [{ id: 'save-as', keys: ['s'], mod: true, shift: true, where: 'anywhere' as const, label: 'Save project as a new file', group: 'File' as const }] : []),

  { id: 'palette', keys: ['k'], mod: true, where: 'anywhere', label: 'Search commands, objects, operations and tools', group: 'File' },
  { id: 'undo', keys: ['z'], mod: true, where: 'anywhere', label: 'Undo', group: 'Edit' },
  { id: 'redo', keys: ['y'], mod: true, where: 'anywhere', label: 'Redo', group: 'Edit' },
  { id: 'redo-alt', keys: ['z'], mod: true, shift: true, where: 'anywhere', label: 'Redo', group: 'Edit' },
  { id: 'duplicate', keys: ['d'], mod: true, where: 'edit', label: 'Duplicate: copies follow the mouse, click to place each one, Esc to finish', group: 'Edit' },
  { id: 'group', keys: ['g'], mod: true, where: 'edit', label: 'Group selected paths', group: 'Edit' },
  { id: 'ungroup', keys: ['g'], mod: true, shift: true, where: 'edit', label: 'Ungroup', group: 'Edit' },
  { id: 'delete', keys: ['Delete', 'Backspace'], where: 'edit', label: 'Delete selected', group: 'Edit' },
  { id: 'select-all', keys: ['a'], mod: true, where: 'edit', label: 'Select all on sheet', group: 'Edit' },
  { id: 'deselect', keys: ['a'], mod: true, shift: true, where: 'edit', label: 'Deselect all (Esc too)', group: 'Edit' },

  { id: 'select', keys: ['v'], where: 'design', label: 'Select', group: 'Tools' },
  { id: 'pen', keys: ['p'], where: 'design', label: 'Pen', group: 'Tools' },
  { id: 'text', keys: ['t'], where: 'design', label: 'Text', group: 'Tools' },
  { id: 'shapes', keys: ['s'], where: 'design', label: 'Shapes', group: 'Tools' },
  { id: 'path-tools', keys: ['e'], where: 'design', label: 'Modify — boolean, offset, corners…', group: 'Tools' },
  { id: 'add-toolpath', keys: ['a'], where: 'edit', label: 'Add toolpath', group: 'Tools' },
  { id: 'measure', keys: ['m'], where: 'canvas', label: 'Measure — click two points', group: 'Tools' },
  { id: 'constrain', keys: ['c'], where: 'design', label: 'Constrain — hold one part relative to another', group: 'Tools' },

  { id: 'snap', keys: ['g'], where: 'canvas', label: 'Snap to grid on / off', group: 'Canvas' },
  { id: 'lock', keys: ['l'], where: 'canvas', label: 'Lock dragging — parts move only by Shift-drag, arrows or typed values', group: 'Canvas' },

  { id: 'sim-controls', keys: ['h'], where: 'simulate', label: 'Hide or show the player and readouts, for a clean screenshot', group: 'Simulate' },
  { id: 'play', keys: [' '], where: 'simulate', label: 'Play / pause the simulation', group: 'Simulate' },
  // The program, one operation at a time (issue #17). In Design they act only while an
  // operation's form is open (and the arrows then do not nudge what it cuts); in Simulate
  // they move the playhead.
  { id: 'prev-op', keys: ['ArrowLeft'], where: 'anywhere', label: 'Previous operation — in Design while one is open, in Simulate to the start of the one before', group: 'Simulate' },
  { id: 'next-op', keys: ['ArrowRight'], where: 'anywhere', label: 'Next operation — in Design while one is open, in Simulate to the start of the next', group: 'Simulate' },
  { id: 'hide-op', keys: ['h'], where: 'design', label: 'Hide or show the open operation — kept out of the exported G-code while hidden', group: 'Edit' },
]

const byId = new Map(SHORTCUTS.map((s) => [s.id, s]))

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const ARROWS: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' }

/** A key held with the platform's command key: "⌘V", "Ctrl+V". */
export const modKey = (k: string, shift = false): string => (IS_MAC ? `${shift ? '⇧' : ''}⌘${k}` : `Ctrl+${shift ? 'Shift+' : ''}${k}`)

/** How a shortcut is written: "V", "⌘G", "Ctrl+Shift+G", "Space". */
export function shortcutLabel(id: string): string {
  const s = byId.get(id)
  if (!s) return ''
  const k = s.keys[0] === ' ' ? 'Space' : s.keys[0].length === 1 ? s.keys[0].toUpperCase() : ARROWS[s.keys[0]] ?? s.keys[0]
  if (!s.mod) return (s.shift ? 'Shift+' : '') + k
  return modKey(k, s.shift)
}

/** A tooltip with its shortcut: "Pen (P)". */
export function withShortcut(label: string, id: string): string {
  const k = shortcutLabel(id)
  return k ? `${label} (${k})` : label
}

/** The shortcut a key press means, given where the user is. */
export function matchShortcut(
  e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey?: boolean },
  ctx: { step: 'design' | 'simulate' | 'machine'; canvas: boolean },
): Shortcut | null {
  const mod = e.ctrlKey || e.metaKey
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
  for (const s of SHORTCUTS) {
    if (!!s.mod !== mod) continue
    if (!s.keys.includes(key)) continue
    // Shift matters for the modifier shortcuts (⌘G / ⇧⌘G) and is ignored on single keys.
    if (s.mod && !!s.shift !== e.shiftKey) continue
    if (!applies(s.where, ctx)) continue
    return s
  }
  return null
}

export function applies(where: ShortcutWhere, ctx: { step: string; canvas: boolean }): boolean {
  switch (where) {
    case 'anywhere': return true
    case 'canvas': return ctx.canvas
    case 'design': return ctx.canvas && ctx.step === 'design'
    case 'edit': return ctx.canvas && ctx.step === 'design'
    case 'simulate': return ctx.step === 'simulate'
  }
}
