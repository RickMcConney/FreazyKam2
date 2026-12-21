// CUTS PAST THE STOCK (issue #34). A feed move below the stock top with the WHOLE bit past
// the edge of the stock is cutting air where the drawing meant material: a part drawn partly
// off the stock, stock set smaller than the board, or an imported program laid out for other
// stock. It is read from the simulated program, so it covers imported G-code as well.
//
// The whole bit, not its centre: an outside profile round a part flush with the stock edge
// runs the bit with its near side ON the edge — the centre a radius past it — and that is a
// part cut to the edge, not a mistake. So a move counts once its centre is more than a radius
// past the edge (and OFF_STOCK_TOL_MM more), which is when the bit no longer touches the
// stock. Surfacing keeps its centre on the stock, so it never counts.
//
// Rapids are the rapid check's (sim/rapidGouge.ts), and a move wholly at or above the stock
// top touches nothing. Consecutive offending moves make one STRETCH, reported once, at its
// worst — a part off the edge is a few hundred short moves, not a few hundred problems.
import type { SimSegment, ToolState } from './gcodeParser'

/** Past the edge by less than this is rounding, not a cut off the stock. */
export const OFF_STOCK_TOL_MM = 0.05

/** One stretch of moves cutting with the whole bit past the stock edge. */
export interface OffStockRun {
  /** The first move of the stretch, and its G-code line. */
  segIdx: number
  lineIdx: number
  /** How far the bit's near side is past the edge at its worst, mm. */
  overMM: number
}

/** Program X/Y plus orgX/orgY is the position in the stock, as the rapid check has it. */
type Stock = { widthMM: number; heightMM: number; orgX: number; orgY: number }

/** How far (x, y) lies outside the rectangle [0, W] × [0, H]; 0 inside. */
function outside(x: number, y: number, W: number, H: number): number {
  const dx = Math.max(-x, x - W, 0), dy = Math.max(-y, y - H, 0)
  return Math.hypot(dx, dy)
}

/**
 * Every stretch of feed moves below the stock top whose bit lies wholly past the stock edge.
 * Segment Z is TOP-referenced (0 = stock top), as simStore holds it. Pure.
 */
export function findOffStock(segments: readonly SimSegment[], toolStates: readonly ToolState[], stock: Stock): OffStockRun[] {
  const { widthMM: W, heightMM: H, orgX, orgY } = stock
  if (!(W > 0 && H > 0)) return []
  const out: OffStockRun[] = []
  let run: OffStockRun | null = null
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]
    const cutting = !s.rapid && Math.min(s.z, s.prevZ) < -1e-6
    if (!cutting) continue   // a lift or a rapid between two off-stock moves keeps one stretch
    const r = (toolStates[s.toolStateIdx]?.toolDiameterMM ?? 0) / 2
    // A straight move and a rectangle: the farthest point out is one of its ends.
    const over = Math.max(outside(s.prevX + orgX, s.prevY + orgY, W, H), outside(s.x + orgX, s.y + orgY, W, H)) - r
    if (over <= OFF_STOCK_TOL_MM) { run = null; continue }   // back on the stock: the stretch ends
    if (run) run.overMM = Math.max(run.overMM, over)
    else { run = { segIdx: i, lineIdx: s.lineIdx, overMM: over }; out.push(run) }
  }
  return out
}
