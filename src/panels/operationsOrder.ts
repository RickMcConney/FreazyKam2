// Ordering maths for the Toolpaths list (ToolpathsPanel). Pure so the index arithmetic — the part that
// is easy to get subtly wrong and impossible to eyeball — is unit-testable without React.
import type { AnyOperation } from '../store/toolpathStore'

/** One operation's work with one tool. `stage` is set only on an operation that uses two —
 *  a 3D profile roughing with another bit — which has a row in each tool's run. */
export interface RunRow { op: AnyOperation; stage?: 'rough' | 'finish' }
export interface Run { toolId: string; rows: RunRow[] }

// The handover is a marker among a 3D profile's segments — half a million of them when it
// never roughed — and the list asks on every render. Segments are replaced,
// never mutated, so the array stands for its contents.
const roughedCache = new WeakMap<object, boolean>()
/** The tool an operation starts with: its roughing tool when it really roughed (a
 *  `toolChange` marker, the rule of `initialToolId` in cam/gcode), else the one it is filed under. */
export function startToolOf(op: AnyOperation): string {
  if (op.type !== 'profile3d' || !op.roughingToolId) return op.toolId
  let roughed = roughedCache.get(op.segments)
  if (roughed === undefined) {
    roughed = op.segments.some((s) => s.toolChange)
    roughedCache.set(op.segments, roughed)
  }
  return roughed ? op.roughingToolId : op.toolId
}

/**
 * Maximal stretches of CONSECUTIVE work with one tool.
 *
 * Consecutive, not "all ops with this tool id": the ops list is flat and new operations
 * append to the end, so it can read A, B, A. That costs two tool changes, and a view
 * that groups by tool id (the Paths panel) draws two groups and hides the third.
 *
 * Work, not operations: a 3D profile that roughs with the 6 mm and finishes with a taper
 * is a row in the 6 mm's run and another in the taper's. Filed under its finishing tool
 * alone, the list hid a tool change the machine stops for.
 */
export function toolRuns(operations: AnyOperation[]): Run[] {
  const runs: Run[] = []
  const add = (toolId: string, row: RunRow) => {
    const last = runs[runs.length - 1]
    if (last && last.toolId === toolId) last.rows.push(row)
    else runs.push({ toolId, rows: [row] })
  }
  for (const op of operations) {
    const start = startToolOf(op)
    if (start === op.toolId) { add(op.toolId, { op }); continue }
    add(start, { op, stage: 'rough' })
    add(op.toolId, { op, stage: 'finish' })
  }
  return runs
}

/** Tool changes the program will perform, which is one fewer than its runs. */
export const toolChangeCount = (operations: AnyOperation[]): number =>
  Math.max(0, toolRuns(operations).length - 1)

/**
 * Ops rearranged so each tool's operations are contiguous, keeping the order the tools
 * first appear and the relative order within each tool. The fewest tool changes reachable
 * without reordering anything beyond what grouping demands.
 */
export function groupedByTool(ops: AnyOperation[]): AnyOperation[] {
  const order: string[] = []
  const byTool = new Map<string, AnyOperation[]>()
  for (const op of ops) {
    if (!byTool.has(op.toolId)) { byTool.set(op.toolId, []); order.push(op.toolId) }
    byTool.get(op.toolId)!.push(op)
  }
  return order.flatMap((t) => byTool.get(t)!)
}

export const sameOrder = (a: AnyOperation[], b: AnyOperation[]): boolean =>
  a.length === b.length && a.every((o, i) => o.id === b[i].id)

/**
 * `ids` moved so they sit at index `to` of the CURRENT list.
 *
 * `to` counts positions in the pre-move list — that is what the drop indicator is drawn
 * between — so items pulled out from before it have to be discounted, or every drag to
 * the right lands one slot short. Ids keep their existing relative order, which is what
 * makes dragging a whole run a block move rather than a shuffle.
 */
export function reorderedFor(ops: AnyOperation[], ids: string[], to: number): AnyOperation[] {
  const idSet = new Set(ids)
  const moving = ops.filter((o) => idSet.has(o.id))
  if (moving.length === 0) return ops
  const rest = ops.filter((o) => !idSet.has(o.id))
  const clamped = Math.max(0, Math.min(ops.length, to))
  const removedBefore = ops.slice(0, clamped).filter((o) => idSet.has(o.id)).length
  const at = clamped - removedBefore
  return [...rest.slice(0, at), ...moving, ...rest.slice(at)]
}

export interface SheetGroup<C> { cell: C; key: string; ops: AnyOperation[] }

/**
 * The program split by sheet, for the Toolpaths list's folders. Each sheet is its own
 * file on the machine (`buildGcodeInputs`), so what runs on it is the SUBSEQUENCE of the
 * program on that sheet — program order is kept inside each group, and tool runs and tool
 * changes are counted per group, never across a sheet boundary.
 *
 * Groups come in `cells` order (the sheets' reading order, "Sheet k + 1" everywhere) and
 * only for sheets with something on them. An op whose cell is not in `cells` gets a group
 * after them rather than vanishing from the list.
 */
export function groupBySheet<C>(ops: AnyOperation[], cellOf: (op: AnyOperation) => C, cells: C[], keyOf: (c: C) => string): SheetGroup<C>[] {
  const byKey = new Map<string, SheetGroup<C>>()
  for (const op of ops) {
    const cell = cellOf(op)
    const key = keyOf(cell)
    let g = byKey.get(key)
    if (!g) { g = { cell, key, ops: [] }; byKey.set(key, g) }
    g.ops.push(op)
  }
  const order = new Map(cells.map((c, i) => [keyOf(c), i]))
  return [...byKey.values()].sort((a, b) => (order.get(a.key) ?? Infinity) - (order.get(b.key) ?? Infinity))
}

/**
 * Every V-carve batch with ALL its end-mill clearing ahead of ALL its V-bit work, so the
 * batch costs one tool change however many regions it carves. A new batch is made in that
 * order; this is for one that grew in an edit — clearing switched on, or a region added —
 * whose new halves land behind V-bit work already there. Putting each clearing half just
 * before its OWN V-bit half (as this once did) also cuts correctly, but changes tool twice
 * per region. Only clearing halves move, to just before the batch's first V-bit half;
 * everything else keeps its order. The same array back when nothing is out of place.
 */
export function clearingFirst(operations: AnyOperation[]): AnyOperation[] {
  // Which half of a two-tool operation this is; null for anything else. A pocket with a
  // finishing tool is ordered by the same rule: all its clearing, then all its finishing.
  // A pocket finished with its OWN tool is not: there is no tool change to save, so each pocket
  // is finished before the next is started (`finishBesideClearing`).
  const half = (o: AnyOperation): 'clear' | 'finish' | null =>
    o.type === 'vcarve' && o.clearing ? (o.clearPass ? 'clear' : 'finish')
      : o.type === 'pocket' && o.finishing && !sameToolFinish(o) ? (o.finishHalf ? 'finish' : 'clear') : null
  const firstVbit = new Map<string, string>()      // batch → its first V-bit half
  const moved = new Map<string, AnyOperation[]>()  // that op's id → the clearing to go before it
  const movedIds = new Set<string>()
  for (const o of operations) {
    const which = half(o)
    if (!which || !('pathId' in o)) continue
    const batch = o.batchId ?? `path:${o.pathId}`
    const first = firstVbit.get(batch)
    if (which === 'finish') { if (!first) firstVbit.set(batch, o.id); continue }
    if (!first) continue
    moved.set(first, [...(moved.get(first) ?? []), o])
    movedIds.add(o.id)
  }
  const grouped = movedIds.size === 0 ? operations
    : operations.filter((o) => !movedIds.has(o.id)).flatMap((o) => [...(moved.get(o.id) ?? []), o])
  return finishBesideClearing(grouped)
}

/** A pocket whose finishing half uses the clearing tool again ('Same tool'). */
function sameToolFinish(o: AnyOperation): boolean {
  return o.type === 'pocket' && !!o.finishing && o.finishing.toolId === o.finishing.clearToolId
}

/**
 * Each same-tool pocket's finishing half straight after its own clearing half: clear A,
 * finish A, clear B, finish B. With one bit there is no tool change for the batch order to
 * save, and finishing a pocket while the tool is over it beats coming back across the job.
 * The same array when nothing moves.
 */
function finishBesideClearing(operations: AnyOperation[]): AnyOperation[] {
  const key = (o: AnyOperation) => o.type === 'pocket' ? `${o.batchId ?? ''}|${o.pathId}` : ''
  const finishOf = new Map<string, AnyOperation>()
  for (const o of operations) if (sameToolFinish(o) && o.type === 'pocket' && o.finishHalf) finishOf.set(key(o), o)
  if (finishOf.size === 0) return operations
  const placed = new Set<string>()
  const out: AnyOperation[] = []
  for (const o of operations) {
    if (o.type === 'pocket' && o.finishHalf && finishOf.get(key(o)) === o) {
      // Placed after its clearing half; one with no clearing half stays where it is.
      if (!operations.some((c) => c.type === 'pocket' && !c.finishHalf && sameToolFinish(c) && key(c) === key(o))) out.push(o)
      continue
    }
    out.push(o)
    if (o.type === 'pocket' && !o.finishHalf && sameToolFinish(o)) {
      const f = finishOf.get(key(o))
      if (f && !placed.has(f.id)) { out.push(f); placed.add(f.id) }
    }
  }
  return out.every((o, i) => o === operations[i]) ? operations : out
}

/** A run's rows with each BATCH (the operations one Generate made: same batchId and type, side
 *  by side in the cut order) gathered into one group. A two-tool operation's rough and finish
 *  rows stay rows. Pure. */
export function batchGroups(rows: RunRow[]): { key: string; rows: RunRow[] }[] {
  const out: { key: string; rows: RunRow[] }[] = []
  for (const r of rows) {
    const key = !r.stage && r.op.batchId ? `${r.op.batchId}:${r.op.type}` : `op:${r.op.id}`
    const last = out[out.length - 1]
    if (last && last.key === key && !key.startsWith('op:')) last.rows.push(r)
    else out.push({ key, rows: [r] })
  }
  return out
}
