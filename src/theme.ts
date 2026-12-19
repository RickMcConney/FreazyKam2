// ─── Icon sizes (px) ───────────────────────────────────────────────────────
// Used as <Icon size={ICON.sm} />. Change here to scale all icons.
export const ICON = {
  xs:  12,   // status indicators inline with text
  sm:  15,   // action buttons inside panels
  md:  16,   // toolbar / rail / palette buttons — the design draws every interface icon at 16
  lg:  22,   // empty-state illustrations
} as const

// Material fill colors now live in ./colors (MATERIAL_COLORS) as the single
// source of truth shared with the 3D view. Import them from there.

// ─── Canvas (Konva) colors ──────────────────────────────────────────────────
// Konva draws to a bitmap canvas — it can't use CSS variables, so it reads the same design
// tokens from tokens.ts. Call canvasTheme(darkMode) for the active theme's set.

import { COLOR_TOKENS, type Theme } from './tokens'

function canvasColors(theme: Theme) {
  const t = COLOR_TOKENS[theme]
  return {
    bg: t['bg/canvas'],   // the canvas container's background (App) uses the same token
    ruler: {
      bg:     t['bg/panel'],
      border: t['border/subtle'],
      corner: t['bg/panel'],
      tickMj: t['text/tertiary'],
      tickMn: t['border/default'],
      label:  t['text/secondary'],
    },
    grid: {
      originLine: t['axis/x'],
      originX:    t['canvas/axis-x'],   // the X axis line through the origin
      originY:    t['canvas/axis-y'],
      axisMj:     t['canvas/grid-major'],
      axisNorm:   t['canvas/grid-major'],
      axisMn:     t['canvas/grid-minor'],
      mmLabel:    t['text/tertiary'],
      guide:      t['canvas/guide'],
    },
    workpiece: {
      fill:  t['material/stock-fill'],
      edge:  t['material/stock-edge'],
      label: t['material/stock-label'],
    },
    path: {
      selected: t['text/primary'],
    },
    rapid: t['canvas/rapid'],
    // The shape tool's previews (hover and drag-out).
    shapePreview: { stroke: t['tint/select-fg'], fill: theme === 'dark' ? 'rgba(147, 197, 253, 0.16)' : 'rgba(29, 78, 216, 0.10)' },
  }
}

const CANVAS_DARK = canvasColors('dark')
const CANVAS_LIGHT = canvasColors('light')

export function canvasTheme(dark: boolean) {
  return dark ? CANVAS_DARK : CANVAS_LIGHT
}
