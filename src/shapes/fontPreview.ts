// The sample of a font shown in the font list, as SVG markup.
import { commandsToD } from './textGenerator'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildPreviewSVG(font: any, text: string, strokes: boolean): string {
  if (!font) return ''
  try {
    const size = 32
    const path = font.getPath(text, 0, size, size)
    const bb = path.getBoundingBox()
    if (!bb || bb.x2 <= bb.x1 || bb.y2 <= bb.y1) return ''
    const pad = 3
    const vw = bb.x2 - bb.x1 + pad * 2
    const vh = bb.y2 - bb.y1 + pad * 2
    // Not opentype.js's own toPathData: it writes NaN for a coordinate a hair off a whole number, and
    // the browser drops every letter from there on. Ours is Y-up, so it is turned over below.
    const d = commandsToD(path.commands, 0, 0)
    // Single-stroke fonts are open polylines — stroke them; outline fonts fill.
    const paint = strokes
      ? `fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"`
      : `fill="currentColor"`
    return (
      `<svg xmlns="http://www.w3.org/2000/svg"` +
      ` viewBox="${bb.x1 - pad} ${bb.y1 - pad} ${vw} ${vh}"` +
      ` height="44" preserveAspectRatio="xMinYMid meet"` +
      ` style="display:block;max-width:100%"` +
      ` aria-hidden="true"><path transform="scale(1 -1)" d="${d}" ${paint}/></svg>`
    )
  } catch {
    return ''
  }
}
