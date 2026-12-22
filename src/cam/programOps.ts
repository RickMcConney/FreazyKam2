import type { AnyOperation } from '../store/toolpathStore'

/**
 * Does this operation reach a generated G-code program? Done, visible, with a toolpath, and
 * generated here rather than imported (an imported .gcode op is its own program and is
 * played on its own — see io/CLAUDE.md).
 *
 * THE ONE COPY of the rule. `generateGcode` walks exactly these ops, so everything that
 * predicts or summarises the program — the export check, the per-sheet count, the
 * simulator's reload key, the SD upload's "nothing to send" — must ask the same question,
 * or it describes a different file from the one written. The SD upload's own copy had
 * already lost the imported-G-code clause. Kept free of imports so the sheet layout and the
 * stores can use it without a cycle.
 */
export const reachesProgram = (op: AnyOperation): boolean =>
  op.visible && op.status === 'done' && op.type !== 'gcode' && op.segments.length > 0

// Within this of the stock's thickness, a cut is a cut THROUGH it.
const THROUGH_TOL_MM = 0.01

/** How deep an operation goes: its depth, or its maximum depth for the kinds that vary. */
export const opDepthMM = (op: AnyOperation): number | undefined =>
  'depthMM' in op && typeof op.depthMM === 'number' ? op.depthMM
    : 'maxDepthMM' in op && typeof op.maxDepthMM === 'number' ? op.maxDepthMM : undefined

/** A profile (or trochoidal) cut outside or on its line, deep enough to free what it goes
 *  round: what is cut after it is cut in a part that may have moved. */
export function isThroughCut(op: AnyOperation, thicknessMM: number): boolean {
  if (op.type !== 'profile' && op.type !== 'trochoidal') return false
  if ('side' in op && op.side === 'inside') return false
  const d = opDepthMM(op)
  return d !== undefined && d >= thicknessMM - THROUGH_TOL_MM
}
