import type { HandleType } from './types'
import type { CanvasMode } from './useGesture'

// The canvas has ONE cursor, worked out here from state. It used to be read from refs
// (the mode, the Space key), so it changed only when something else re-rendered the
// stage, and the tab, strip and seam layers each wrote their own cursor somewhere else
// (issue #48).

function svgCursor(svg: string, hotX: number, hotY: number, fallback: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotX} ${hotY}, ${fallback}`
}

// A crosshair with a plus: a click here places something new, on an existing object too.
// Dark with a light edge, so it shows on either theme and on any material.
export const PLACE_CURSOR = (() => {
  const d = 'M12 3v18M3 12h18M21 18v8M17 22h8'
  return svgCursor(`<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" fill="none"><path d="${d}" stroke="white" stroke-width="4"/><path d="${d}" stroke="black" stroke-width="1.5"/></svg>`, 12, 12, 'crosshair')
})()

// A curved arrow round the point it turns about. CSS has no rotate cursor of its own.
export const ROTATE_CURSOR = (() => {
  const d = 'M17.5 6.5A8 8 0 1 0 20 12M20 4v4h-4'
  return svgCursor(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${d}" stroke="white" stroke-width="4"/><path d="${d}" stroke="black" stroke-width="1.75"/></svg>`, 12, 12, 'grab')
})()

// The handles sit on an axis-aligned box, so a corner's diagonal is fixed: the top-left
// and bottom-right corners pull along one diagonal, the other two along the other.
export const RESIZE_CURSOR: Record<HandleType, string> = {
  tl: 'nwse-resize', br: 'nwse-resize',
  tr: 'nesw-resize', bl: 'nesw-resize',
  t: 'ns-resize', b: 'ns-resize',
  l: 'ew-resize', r: 'ew-resize',
}

/** What the cursor needs to know of the gesture in flight: its kind, and a resize's handle. */
export interface ModeCursor { type: CanvasMode['type']; handle?: HandleType }

export interface CursorState {
  mode: ModeCursor
  spaceHeld: boolean
  /** Set by a layer while the pointer is over something of its own: a handle, a tab, a strip, a seam. */
  hover: string | null
  /** A part the select tool would pick up here, with dragging not locked. */
  overObject: boolean
  activeTool: string
  nodeEdit: boolean
  shapeToolOn: boolean
}

export function canvasCursor(s: CursorState): string {
  // A gesture keeps the cursor of what started it, whatever the pointer passes over.
  switch (s.mode.type) {
    case 'pan': return 'grabbing'
    case 'move': return 'move'
    case 'resize': return s.mode.handle ? RESIZE_CURSOR[s.mode.handle] : 'crosshair'
    case 'rotate': return ROTATE_CURSOR
    case 'dragbox': return 'crosshair'
  }
  // Space held: a press now pans, in any tool.
  if (s.spaceHeld) return 'grab'
  if (s.hover) return s.hover
  if (s.nodeEdit) return 'default'
  if (s.activeTool === 'drill' || s.activeTool === 'pen') return 'crosshair'
  if (s.shapeToolOn) return PLACE_CURSOR
  if (s.activeTool !== 'select' && s.activeTool !== 'region') return 'crosshair'
  return s.overObject ? 'move' : 'default'
}
