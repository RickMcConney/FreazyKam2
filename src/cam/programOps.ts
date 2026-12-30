import type { AnyOperation, MotionSegment, Profile3dOperation, Rotary3dOperation } from '../store/toolpathStore'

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

/** One operation cut with two bits, a roughing one and its own: a 3D Profile, or a Rotary Carve. */
export const roughsAndFinishes = (op: AnyOperation): op is Profile3dOperation | Rotary3dOperation =>
  op.type === 'profile3d' || op.type === 'rotary3d'

// Within this of the stock's thickness, a cut is a cut THROUGH it.
const THROUGH_TOL_MM = 0.01

/** How deep an operation goes: its depth, or its maximum depth for the kinds that vary. */
export const opDepthMM = (op: AnyOperation): number | undefined =>
  'depthMM' in op && typeof op.depthMM === 'number' ? op.depthMM
    : 'maxDepthMM' in op && typeof op.maxDepthMM === 'number' ? op.maxDepthMM : undefined

/** Is it in the program the EXPORT will write? What reaches it now, and what is out of date:
 *  the export regenerates those first. Not a failed one, nor one still to be generated. */
export const willReachProgram = (op: AnyOperation): boolean =>
  reachesProgram(op) || (op.visible && op.status === 'needs-update' && op.type !== 'gcode')

/** The G-code file to send when the job is one that was opened, not made here; null when there are
 *  toolpaths of our own, or nothing at all. */
export function openedGcode(ops: AnyOperation[]): { filename: string; gcode: string } | { error: string } | null {
  if (ops.some(willReachProgram)) return null
  const files = ops.flatMap((o) => (o.type === 'gcode' && o.visible && o.status === 'done' ? [o] : []))
  if (files.length === 0) return null
  if (files.length > 1) return { error: `${files.length} G-code files are open. Hide all but the one to send, with the eye on its row in Program, or use Upload` }
  const { filename, gcode } = files[0]
  return gcode ? { filename, gcode } : { error: `Open ${filename} again to send it: a saved project does not keep the text of a G-code file` }
}

/** How far below the STOCK's top an operation's floor lies. Its depth is measured from the
 *  surface it starts on, so a 6 mm cut on the floor of a 6 mm recess reaches 12 — read as 6, a
 *  part cut free there was never called loose. Not generated yet: from the stock's top. */
export function cutBottomMM(op: AnyOperation): number | undefined {
  const d = opDepthMM(op)
  return d === undefined ? undefined : d - (op.generatedWith?.startZMM ?? 0)
}

/** Does the cut go right through the stock? THE ONE COPY of the depth half of the question. */
export function reachesThrough(op: AnyOperation, thicknessMM: number): boolean {
  const b = cutBottomMM(op)
  return b !== undefined && b >= thicknessMM - THROUGH_TOL_MM
}

/** The safe height an operation's toolpath was made with: its stamp, or for one from an older
 *  file, the height of its highest rapid. */
function builtSafeHeightMM(op: AnyOperation): number | undefined {
  if (op.generatedWith) return op.generatedWith.safeHeightMM
  let top: number | undefined
  for (const s of op.segments) if (s.rapid && (top === undefined || s.z > top)) top = s.z
  return top
}

/** A finished toolpath that travels at another safe height than the job's now. An imported
 *  program is never one: it is as it was written. */
export function safeHeightDrifted(op: AnyOperation, safeHeightMM: number): boolean {
  if (op.type === 'gcode' || op.status !== 'done') return false
  const built = builtSafeHeightMM(op)
  return built !== undefined && Math.abs(built - safeHeightMM) > 1e-9
}

// The generators come down at rapid to 1 mm over the stock before they feed.
const APPROACH_MM = 1

/**
 * `segs`, made to travel at one safe height, travelling at another: the height IS the Z of the
 * travel moves, and no cut depends on it. Regenerating for it cost a 3D Profile a minute to come
 * out the same — move for move for every kind but that one, which weighs a lift against a ride
 * across (an old choice there is a little slower or quicker, never unsafe).
 * `scripts/safe-height-restate.mts` compares the two over real projects.
 * Null when it cannot be told apart from the approach height: those are generated again.
 */
export function segmentsAtSafeHeight(segs: MotionSegment[], fromMM: number, toMM: number): MotionSegment[] | null {
  if (fromMM <= APPROACH_MM + 1e-9) return null
  return segs.map((s) => (Math.abs(s.z - fromMM) < 1e-9 ? { ...s, z: toMM } : s))
}

/** A drifted operation (`safeHeightDrifted`) at the safe height given, or null (above). */
export function atSafeHeight(op: AnyOperation, safeHeightMM: number): AnyOperation | null {
  const from = builtSafeHeightMM(op)
  const segments = from === undefined ? null : segmentsAtSafeHeight(op.segments, from, safeHeightMM)
  if (!segments) return null
  return { ...op, segments, ...(op.generatedWith ? { generatedWith: { ...op.generatedWith, safeHeightMM } } : {}) } as AnyOperation
}

/** A profile (or trochoidal) cut outside or on its line, deep enough to free what it goes
 *  round: what is cut after it is cut in a part that may have moved. */
export function isThroughCut(op: AnyOperation, thicknessMM: number): boolean {
  if (op.type !== 'profile' && op.type !== 'trochoidal') return false
  if ('side' in op && op.side === 'inside') return false
  return reachesThrough(op, thicknessMM)
}

/** The feed override `op` runs `toolId` at. A 3D Profile's roughing bit has its own; with ONE bit
 *  for both passes there is no change between them, and the operation's covers both. Everything that
 *  asks what a tool runs at in an operation goes through this. */
export const overrideFor = (op: AnyOperation, toolId: string): Pick<AnyOperation, 'feedPercent' | 'spindlePercent' | 'plungePercent'> => {
  const { feedPercent, spindlePercent, plungePercent } =
    roughsAndFinishes(op) && toolId === op.roughingToolId && toolId !== op.toolId ? op.roughingFeeds ?? {} : op
  return { feedPercent, spindlePercent, plungePercent }
}
