// ONE PLACE FOR THE APP'S ICONS. The design's icons are Lucide; the few it has no glyph for
// (inlay, tabs, along path, fluting) are drawn in the same 24-unit, 2-stroke style.
//
// Two kinds of mark for an operation:
//   OpGlyph   — the small geometric mark the design puts in front of every toolpath (a ring
//               for Profile, a block for Pocket, a dot for Drill, a triangle for V-Carve…),
//               in the colour of what it leaves on the canvas.
//   OP_ICONS  — the full Lucide icon, for menus where a glyph alone would not say enough.
import type { ComponentType, CSSProperties } from 'react'
import {
  Anchor, Box, Circle, CircleDot, Columns3, CopyPlus, DraftingCompass, Drill, Fence, FileCode, FlipHorizontal2, Image as ImageIcon,
  Layers, LayoutGrid, Link2, PenTool, RefreshCw, Route, Ruler, Shapes, Spline,
  SquaresUnite, Star, Target, Type, Import, SquareSquare, Blocks, VectorSquare, PencilSparkles,
} from 'lucide-react'
import { TabsIcon, AlongPathIcon, FlutingIcon, WeldIcon } from '../panels/pathToolIcons'

export type IconComponent = ComponentType<{ size?: number; className?: string; style?: CSSProperties; strokeWidth?: number }>

// Interface icons are 16 px (the design draws every rail, bar and panel icon at 16).
export const ICON_SIZE = 16

export const InlayIcon = ({ size = 24, className, style }: { size?: number; className?: string; style?: CSSProperties }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} style={style}>
    <path d="M2 1h20a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-6v2H8V8H2a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1z" />
    <path d="M2 14h6v2h8v-2h6a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z" />
  </svg>
)

/** The CAM operations and the two job types, by operation type. */
export const OP_ICONS: Record<string, IconComponent> = {
  profile: Circle, trochoidal: RefreshCw, pocket: Target, drill: CircleDot,
  surface: Layers, vcarve: Star, photovcarve: ImageIcon, inlay: InlayIcon, profile3d: Box,
  fluting: FlutingIcon, gcode: FileCode, tabs: TabsIcon,
  doublesided: FlipHorizontal2, tiling: Columns3,
}

/** The path tools, by the form that runs them (MachinePanel's OpType). */
export const PATH_TOOL_ICONS: Record<string, IconComponent> = {
  boolean: SquaresUnite, offset: SquareSquare, pattern: LayoutGrid, nest: Blocks,
  trace: PencilSparkles, nodeedit: VectorSquare, tabs: TabsIcon, along: AlongPathIcon, weld: WeldIcon,
  duplicate: CopyPlus,
}

/** Hold-down's entries (design/AddToolpaths `HOLD_DOWN`): tabs, holding strips, the two jobs. */
export const HOLD_DOWN_ICONS: Record<string, IconComponent> = {
  tabs: TabsIcon, bridges: Fence, doublesided: FlipHorizontal2, tiling: Columns3,
}

/** The drawing tools on the tool rail. */
export const RAIL_ICONS = {
  // The two halves (draw, cam), the groups (drawgroup, pathtools, toolpath, holddown) and the
  // tools each have an icon of their own: folded, they stand in one column.
  draw: DraftingCompass, cam: Drill, drawgroup: Shapes, pen: PenTool, text: Type,
  measure: Ruler, constrain: Link2, import: Import, toolpath: Route, pathtools: Spline, holddown: Anchor,
} satisfies Record<string, IconComponent>

type Glyph = 'ring' | 'ring-dashed' | 'block' | 'dot' | 'triangle' | 'triangle-outline' | 'square' | 'star' | 'hexagon' | 'diamond' | 'diamond-outline' | 'bar' | 'half' | 'columns'

const OP_GLYPH: Record<string, Glyph> = {
  profile: 'ring', trochoidal: 'ring-dashed', pocket: 'block', drill: 'dot',
  vcarve: 'triangle', photovcarve: 'triangle-outline', surface: 'square', inlay: 'star',
  profile3d: 'hexagon', fluting: 'diamond', gcode: 'diamond-outline', tabs: 'bar',
  doublesided: 'half', tiling: 'columns',
}

/** The design's mark for an operation type: 12 px by default, in `color`. */
export function OpGlyph({ type, color, size = 12, className }: { type: string; color: string; size?: number; className?: string }) {
  const g = OP_GLYPH[type] ?? 'ring'
  const s = { fill: color, stroke: 'none' }
  const o = { fill: 'none', stroke: color, strokeWidth: 1.5 }
  let mark: React.ReactNode
  switch (g) {
    case 'ring': mark = <circle cx="6" cy="6" r="5" {...o} />; break
    case 'ring-dashed': mark = <circle cx="6" cy="6" r="5" {...o} strokeDasharray="2.5 1.5" />; break
    case 'block': mark = <rect x="0.5" y="0.5" width="11" height="11" rx="3" {...s} />; break
    case 'dot': mark = <circle cx="6" cy="6" r="5.5" {...s} />; break
    case 'triangle': mark = <path d="M0.5 1h11L6 11.5z" {...s} />; break
    case 'triangle-outline': mark = <path d="M1.2 1.5h9.6L6 10.5z" {...o} strokeLinejoin="round" />; break
    case 'square': mark = <rect x="1" y="1" width="10" height="10" rx="2.5" {...o} />; break
    case 'star': mark = <path d="M6 0.5l1.7 3.6 3.8.5-2.8 2.6.7 3.8L6 9.2l-3.4 1.8.7-3.8L.5 4.6l3.8-.5z" {...s} />; break
    case 'hexagon': mark = <path d="M6 0.5l4.9 2.8v5.5L6 11.5 1.1 8.8V3.3z" {...s} />; break
    case 'diamond': mark = <path d="M6 0.5L11.5 6 6 11.5 0.5 6z" {...s} />; break
    case 'diamond-outline': mark = <path d="M6 1.2L10.8 6 6 10.8 1.2 6z" {...o} />; break
    case 'bar': mark = <rect x="0.5" y="4" width="11" height="4" rx="1.5" {...s} />; break
    case 'half': mark = <><circle cx="6" cy="6" r="5" {...o} /><path d="M6 1a5 5 0 0 1 0 10z" {...s} /></>; break
    case 'columns': mark = <><rect x="1" y="1" width="4" height="10" rx="1" {...s} /><rect x="7" y="1" width="4" height="10" rx="1" {...s} /></>; break
  }
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" className={className} aria-hidden style={{ flexShrink: 0 }}>
      {mark}
    </svg>
  )
}
