// Central color palette — edit here to retheme the whole app.

import type { BuiltinMaterial } from './store/workpieceStore'
import { COLOR_TOKENS, type Theme } from './tokens'

// The theme the canvas, the 3D view and the lists draw in right now. App's useTheme sets it
// before children render, so a colour read during render is already the new theme's.
let activeTheme: Theme = 'dark'
export function setActiveTheme(theme: Theme) { activeTheme = theme }
export function getActiveTheme(): Theme { return activeTheme }

// All imported paths and created shapes share one color.
export const PATH_COLOR = COLOR_TOKENS.dark['op/path']  // blue-400

/** PATH_COLOR as the theme draws it: the stored colour stays the dark one (it is saved on
 *  every path), and the light theme shows that one a darker blue. */
export function pathColor(stored: string | undefined, theme: Theme = activeTheme): string {
  const c = stored ?? PATH_COLOR
  return theme === 'light' && c.toLowerCase() === PATH_COLOR ? COLOR_TOKENS.light['op/path'] : c
}

// One per layer of an import that has several (importers/layers.ts), in order of first
// appearance. The first is PATH_COLOR so a layer reads as "the usual" path; the rest are
// mid-tone hues that hold up on both the light and the dark canvas.
export const LAYER_COLORS = ['#60a5fa', '#f87171', '#fbbf24', '#34d399', '#c084fc', '#f472b6', '#22d3ee', '#a3e635']

// ─── Material colors (single source of truth) ───────────────────────────────
// One entry per material, used by both renderers:
//   light / dark — 2D canvas fill (Konva), picked per active theme
//   three        — 3D workpiece color (Three.js integer 0xRRGGBB), tuned for
//                  lit rendering so it differs slightly from the flat 2D fills
//   opacity      — optional 3D stock opacity (1 when absent); only clear stock sets it
export const MATERIAL_COLORS: Record<BuiltinMaterial, { light: string; dark: string; three: number; opacity?: number }> = {
  pine:      { light: '#e8c98a', dark: '#7a5828', three: 0xd4a86a },
  cedar:     { light: '#d9a878', dark: '#6a4326', three: 0xc88a5a },
  basswood:  { light: '#f2e4c4', dark: '#8a7650', three: 0xeedcb4 },
  oak:       { light: '#c8a060', dark: '#6a4820', three: 0xb5803d },
  maple:     { light: '#f0d9a8', dark: '#8a6e3a', three: 0xe8c98d },
  walnut:    { light: '#7a4a28', dark: '#3a2010', three: 0x6b3d1e },
  cherry:    { light: '#c47a45', dark: '#6a3a1a', three: 0x9c4a2e },
  mdf:       { light: '#c8b89a', dark: '#5a4a38', three: 0xc8b89a },
  plywood:   { light: '#d4b07a', dark: '#6a5030', three: 0xc9a96a },
  hdpe:      { light: '#d8ecd8', dark: '#3a5a3a', three: 0xe0e0e0 },
  delrin:    { light: '#f2f0ea', dark: '#4a4844', three: 0xf0eee6 },
  acrylic:   { light: '#dcebf2', dark: '#34505c', three: 0xcfe4ee, opacity: 0.6 },
  aluminum:  { light: '#c8ccd0', dark: '#4a5058', three: 0xa8b4b8 },
  brass:     { light: '#d4b94a', dark: '#8a7320', three: 0xc9a83a },
  other:     { light: '#e0e0e0', dark: '#404040', three: 0xc8c8c8 },
}

// THE ORIGINAL — the shape a selection's copies follow (a pattern's original, or what a
// linked duplicate follows; canvas/layers/DesignLayer). Green, the colour the canvas
// already gives "this one is held" (a constraint's held point, a treated corner). Not
// amber: amber is the tabs, a hovered toolpath's glow and every tool's hot point, so an
// amber outline read as a toolpath or a warning.
export const ORIGINAL_COLOR = '#22c55e'  // green-500

// Toolpath operation colors — fixed per type, stable across sessions.
//
// ONE RULE FOR EVERY ICON AND CHIP: its colour is the colour of what it leaves on the
// canvas. A toolpath is drawn in its type's colour; tabs, the double-sided flip axis and
// pins, and the tiling seams in theirs. The PATH TOOLS (Boolean, Offset, Pattern, Nest,
// Trace, Corners, Along Path, Duplicate) leave ordinary paths, so their buttons wear
// PATH_COLOR and their chips no tint — which is why they have no entry here.
//
// The types the design names (op/* tokens) take their colours from tokens.ts in both themes;
// the others keep their own hue and go darker in the light theme, far enough to stand out
// 3:1 from the light canvas and the stock on it (WCAG 1.4.11, as the op/* tokens do).
// tokens.test.ts checks that the two tables agree with the tokens, and the 3:1.
const opTok = (theme: Theme) => ({
  profile: COLOR_TOKENS[theme]['op/profile'],
  pocket:  COLOR_TOKENS[theme]['op/pocket'],
  drill:   COLOR_TOKENS[theme]['op/drill'],
  surface: COLOR_TOKENS[theme]['op/surface'],
  vcarve:  COLOR_TOKENS[theme]['op/vcarve'],
  inlay:   COLOR_TOKENS[theme]['op/inlay'],
  tabs:    COLOR_TOKENS[theme]['op/tabs'],
})
export const OP_TYPE_COLORS: Record<string, string> = {
  ...opTok('dark'),          // profile orange-500, pocket cyan-500, drill emerald-500, surface
                             // violet-500, vcarve pink-500, inlay yellow-500, tabs amber-500
  photovcarve: '#f472b6', // pink-400 — a v-carve variant, so a lighter shade of the same
  profile3d:  '#34d399', // emerald-400
  trochoidal: '#fb923c', // orange-400
  fluting:  '#f43f5e',  // rose-500 — a centreline carve, a neighbour of v-carve's pink
  doublesided: '#d97706', // amber-600 — the flip axis and pins draw in it on the canvas
  tiling:   '#0ea5e9',  // sky-500 — the seams draw in it on the canvas
  gcode:    '#6366f1',  // indigo-500
}

export const OP_TYPE_COLORS_LIGHT: Record<string, string> = {
  ...opTok('light'),
  photovcarve: '#ec4899', // pink-500
  profile3d:  '#059669', // emerald-600
  trochoidal: '#ea580c', // orange-600
  fluting:  '#e11d48',  // rose-600
  doublesided: '#b45309', // amber-700
  tiling:   '#0284c7',  // sky-600
  gcode:    '#4f46e5',  // indigo-600
}

/** OP_TYPE_COLORS for the given theme. */
export function opTypeColors(theme: Theme = activeTheme): Record<string, string> {
  return theme === 'light' ? OP_TYPE_COLORS_LIGHT : OP_TYPE_COLORS
}

/** An operation's colour on the canvas and in the lists. A flat-bottomed V-carve's END MILL
 *  half (`clearPass`) is a pocket in all but name — it clears a floor — so it wears the
 *  pocket's colour, and the V-bit's walls and floor loops stand out from it in the
 *  V-carve's. Read here rather than off the stored `color`, so ops saved before keep up. */
export function opColor(op: { type: string; color?: string; clearPass?: boolean }, theme: Theme = activeTheme): string {
  const table = opTypeColors(theme)
  if (op.type === 'vcarve' && op.clearPass) return table.pocket
  // The stored colour is the dark type colour (toolpathStore writes it); only a different
  // one is the operation's own and is kept in both themes.
  if (op.color && op.color.toLowerCase() !== (OP_TYPE_COLORS[op.type] ?? '').toLowerCase()) return op.color
  return table[op.type] ?? '#94a3b8'
}

// Tool bands in the Toolpaths list: one hue per tool, so a run of operations reads as a
// block and the SAME tool appearing twice reads as the same colour twice — which is the
// point, since two same-coloured bands with a tool change between them are a redundant
// change. Hues only (not finished colours): the strip mixes them per theme, tinting the
// band background and its border from the same value.
export const TOOL_BAND_HUES = [205, 145, 35, 280, 0, 175, 55, 310, 95, 240]

// Simulation cut trail — matches the 3D carved-surface color.
export const SIM_CUT_COLOR       = '#ffcc00'

// The 2D cut trail's chip-load heat map (sim/cutTrail.ts `heatBand`), indexed by band.
// Band 0 is a cut the chip gauge does not judge — a plunge, a ramp, a drill — in
// neutral grey; 1–3 are the rubbing side, darkest where the chip is thinnest; 4 is the
// gauge's sweet spot; 5 is a chip too heavy. No yellow, so nothing reads as halfway.
export const SIM_HEAT_COLORS = ['#9ca3af', '#7f1d1d', '#dc2626', '#f97316', '#22c55e', '#3b82f6'] as const

// 2D simulation tool indicator states.
export const SIM_TOOL_CUTTING_COLOR = '#ef4444'  // red   — actively cutting
export const SIM_TOOL_RAPID_COLOR   = '#9ca3af'  // gray  — rapid move

// 3D view background and its floor grid, per theme (three/bg, three/grid in tokens.ts): a
// neutral glow in the middle (`bg`, CSS hex) fading to the canvas's own colour at the edges
// (`edge`), so the 3D view sits in the app as the 2D canvas does. The grid in Three.js
// integer format.
export function threeColors(theme: Theme = activeTheme): { bg: string; edge: string; grid: number } {
  const t = COLOR_TOKENS[theme]
  return { bg: t['three/bg'], edge: t['bg/canvas'], grid: parseInt(t['three/grid'].slice(1), 16) }
}

// Z-datum highlight — gradient on the stock sides (3D) and the Z origin label
// (2D) that marks which face Z0 sits on (top surface vs. stock bottom).
export const Z_DATUM_COLOR       = '#38bdf8'   // sky-400
export const Z_DATUM_COLOR_THREE = 0x38bdf8    // Three.js integer format

// The machine's axes wherever they are drawn or named: the canvas origin arrows, the machine profile
// axis picture, and the X/Y/Z words in the G-code viewer. Z is the datum colour.
export const AXIS_COLORS = { x: '#ef4444', y: '#22c55e', z: Z_DATUM_COLOR } as const
