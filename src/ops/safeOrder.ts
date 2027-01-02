// WHAT "GROUP BY TOOL" PROPOSES: the program in an order that frees no part too early, with as
// few tool changes as that leaves room for. Per sheet, because each is a file of its own:
//
//   1. the registration holes (dowels, tile pins) first;
//   2. then everything that does not free a part;
//   3. then the cuts that do (`isThroughCut`, the export check's own rule), a part that lies
//      inside another before the one round it;
//   4. and within that, the fewest tool changes.
//
// What it never turns round: two operations whose cuts meet keep the order they have, unless
// rule 3 says otherwise. Clearing stays before finishing, an engraving after the pocket whose
// floor it is cut in. Nothing moves past an imported program: what it cuts is not known here.
// And nothing moves when that would change the height another cut starts at.
//
// Pure: the stores are read in tools/programOrder.ts.
import type { AnyOperation } from '../store/toolpathStore'
import { pathIdsOf } from '../store/toolpathStore'
import type { ImportedPath } from '../store/pathsStore'
import type { Tool } from '../store/toolStore'
import { isThroughCut, reachesThrough } from '../cam/programOps'
import { resolveStartZForOp } from '../cam/startHeight'
import { flattenPath } from '../cam/pathFlattener'
import { maxCutRadiusMM, pointInPolygon } from '../cam/geom'
import { getBBox } from '../canvas/selectionUtils'
import { groupBySheet, sameOrder, startToolOf, toolRuns } from './operationsOrder'

export interface OrderContext {
  paths: ImportedPath[]
  tools: Tool[]
  stock: { widthMM: number; heightMM: number }
  thicknessMM: number
  /** The sheet an operation is on: one program each. */
  sheetOf: (op: AnyOperation) => string
  isRegistration: (op: AnyOperation) => boolean
}

export interface OrderProposal {
  ops: AnyOperation[]
  /** Tool changes over all the sheets, as it is and as proposed. */
  changesBefore: number
  changesAfter: number
  /** It puts cuts ahead of one that frees their part, which run after it now. */
  safer: boolean
}

// ─── Where an operation cuts ───────────────────────────────────────────────────

/** The ground a cut takes, in cells of a grid every operation shares. Null: it may be anywhere. */
interface Ground { x0: number; y0: number; w: number; h: number; bits: Uint8Array | null }

const CELL_MM = 2
const MAX_CELLS = 4_000_000
// Segments are replaced, never mutated, so the array stands for its contents. Kept with the
// radius it was worked out for.
const grounds = new WeakMap<object, { r: number; ground: Ground | null }>()

function boxGround(x0: number, y0: number, x1: number, y1: number): Ground {
  const cx = Math.floor(x0 / CELL_MM), cy = Math.floor(y0 / CELL_MM)
  return { x0: cx, y0: cy, w: Math.floor(x1 / CELL_MM) - cx + 1, h: Math.floor(y1 / CELL_MM) - cy + 1, bits: null }
}

function groundOf(op: AnyOperation, ctx: OrderContext, pathById: Map<string, ImportedPath>): Ground | null {
  const roughing = 'roughingToolId' in op ? op.roughingToolId : undefined
  const r = Math.max(0, ...ctx.tools.filter((t) => t.id === op.toolId || t.id === roughing).map(maxCutRadiusMM))
  if (op.segments.length === 0) {
    // Not generated: its shapes, and a cutter's width round them.
    let box: [number, number, number, number] | null = null
    for (const id of pathIdsOf(op)) {
      const b = pathById.get(id) && getBBox(pathById.get(id)!.d)
      if (b) box = box ? [Math.min(box[0], b.minX), Math.min(box[1], b.minY), Math.max(box[2], b.maxX), Math.max(box[3], b.maxY)] : [b.minX, b.minY, b.maxX, b.maxY]
    }
    return box && boxGround(box[0] - 2 * r, box[1] - 2 * r, box[2] + 2 * r, box[3] + 2 * r)
  }
  const had = grounds.get(op.segments)
  if (had && had.r === r) return had.ground
  const ground = sweptGround(op, r)
  grounds.set(op.segments, { r, ground })
  return ground
}

function sweptGround(op: AnyOperation, r: number): Ground | null {
  const segs = op.segments
  // The moves below the stock's top, each from the one before it.
  const each = (f: (ax: number, ay: number, bx: number, by: number) => void) => {
    let prev: { x: number; y: number; z: number } | null = null
    for (const s of segs) {
      if (s.toolChange) continue
      if (!s.rapid && Math.min(s.z, prev?.z ?? s.z) < 1e-6) f(prev?.x ?? s.x, prev?.y ?? s.y, s.x, s.y)
      prev = s
    }
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  each((ax, ay, bx, by) => {
    minX = Math.min(minX, ax, bx); maxX = Math.max(maxX, ax, bx)
    minY = Math.min(minY, ay, by); maxY = Math.max(maxY, ay, by)
  })
  if (minX === Infinity) return null
  const reach = r + CELL_MM
  const g = boxGround(minX - reach, minY - reach, maxX + reach, maxY + reach)
  if (g.w * g.h > MAX_CELLS) return g   // all of its box: too much, never too little
  const bits = new Uint8Array(g.w * g.h)
  // One disc of cells, a row at a time: a cell's diagonal wider than the cutter, so a cut that
  // crosses only the corner of a cell still marks it.
  const k = Math.ceil(reach / CELL_MM)
  const rows: number[] = []
  for (let j = -k; j <= k; j++) rows.push(Math.floor(Math.sqrt(Math.max(0, (reach / CELL_MM) ** 2 - j * j))))
  let lastCell = -1
  const mark = (x: number, y: number) => {
    const cx = Math.floor(x / CELL_MM) - g.x0, cy = Math.floor(y / CELL_MM) - g.y0
    const at = cy * g.w + cx
    if (at === lastCell) return
    lastCell = at
    for (let j = -k; j <= k; j++) {
      const row = cy + j
      if (row < 0 || row >= g.h) continue
      const half = rows[j + k]
      bits.fill(1, row * g.w + Math.max(0, cx - half), row * g.w + Math.min(g.w, cx + half + 1))
    }
  }
  each((ax, ay, bx, by) => {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / CELL_MM))
    for (let i = 0; i <= n; i++) mark(ax + (bx - ax) * i / n, ay + (by - ay) * i / n)
  })
  return { ...g, bits }
}

function meet(a: Ground | null, b: Ground | null): boolean {
  if (!a || !b) return true
  const x0 = Math.max(a.x0, b.x0), x1 = Math.min(a.x0 + a.w, b.x0 + b.w)
  const y0 = Math.max(a.y0, b.y0), y1 = Math.min(a.y0 + a.h, b.y0 + b.h)
  if (x0 >= x1 || y0 >= y1) return false
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if ((!a.bits || a.bits[(y - a.y0) * a.w + x - a.x0]) && (!b.bits || b.bits[(y - b.y0) * b.w + x - b.x0])) return true
  }
  return false
}

// ─── What lies in what ─────────────────────────────────────────────────────────

const ringsCache = new WeakMap<ImportedPath, [number, number][][]>()
function ringsOf(p: ImportedPath): [number, number][][] {
  let r = ringsCache.get(p)
  if (!r) ringsCache.set(p, r = (flattenPath(p.d, 0.5) as [number, number][][]).filter((s) => s.length > 2))
  return r
}

const cutRound = (op: AnyOperation): op is AnyOperation & { side?: string } => op.type === 'profile' || op.type === 'trochoidal'

/** Does all of what `inner` cuts lie within one of the outlines `outer` is cut round? */
type Encloses = (outer: AnyOperation, inner: AnyOperation) => boolean

function enclosing(pathById: Map<string, ImportedPath>): Encloses {
  const shapes = new Map<AnyOperation, { ids: Set<string>; rings: [number, number][][]; points: [number, number][] }>()
  const shapeOf = (op: AnyOperation) => {
    let s = shapes.get(op)
    if (!s) {
      const ids = new Set(pathIdsOf(op))
      const rings = [...ids].flatMap((id) => { const p = pathById.get(id); return p ? ringsOf(p) : [] })
      const points = rings.flat()
      if (points.length === 0 && op.type === 'drill') points.push(...(op.points ?? []).map((q): [number, number] => [q.x, q.y]))
      shapes.set(op, s = { ids, rings, points })
    }
    return s
  }
  return (outer, inner) => {
    const a = shapeOf(outer), b = shapeOf(inner)
    // Two cuts on one path are beside each other, neither inside.
    if (b.points.length === 0 || [...b.ids].some((id) => a.ids.has(id))) return false
    return a.rings.some((ring) => b.points.every(([x, y]) => pointInPolygon(x, y, ring)))
  }
}

// ─── The order ─────────────────────────────────────────────────────────────────

/** First the registration holes, last what frees a part. A hidden cut frees nothing. */
const rankOf = (op: AnyOperation, ctx: OrderContext): 0 | 1 | 2 =>
  ctx.isRegistration(op) ? 0 : op.visible && isThroughCut(op, ctx.thicknessMM) ? 2 : 1

const changesIn = (ops: AnyOperation[]) => Math.max(0, toolRuns(ops).length - 1)

/** How often the order breaks the rules above: cuts after one that frees a part, registration
 *  holes after another cut, and a part cut free before one that lies in it. */
function breaches(ops: AnyOperation[], ctx: OrderContext, encloses: Encloses): number {
  const live = ops.filter((o) => o.visible && o.type !== 'gcode')
  const rank = live.map((o) => rankOf(o, ctx))
  const firstFree = rank.indexOf(2), firstCut = rank.findIndex((r) => r > 0)
  let n = 0
  rank.forEach((r, i) => { if ((r < 2 && firstFree >= 0 && i > firstFree) || (r === 0 && firstCut >= 0 && i > firstCut)) n++ })
  const freeing = live.filter((_, i) => rank[i] === 2)
  freeing.forEach((a, i) => { for (const b of freeing.slice(i + 1)) if (encloses(a, b)) n++ })
  return n
}

/** One sheet's stretch between imported programs. `pinned`: pairs that stay as they are ("a b"). */
function ordered(ops: AnyOperation[], ctx: OrderContext, pathById: Map<string, ImportedPath>, encloses: Encloses, pinned: ReadonlySet<string>): AnyOperation[] {
  const n = ops.length
  if (n < 2) return ops
  const rank = ops.map((o) => rankOf(o, ctx))
  const ground = ops.map((o) => groundOf(o, ctx, pathById))
  const after: number[][] = ops.map(() => [])
  const waits = new Int32Array(n)
  const before = (i: number, j: number) => { after[i].push(j); waits[j]++ }
  // An inside cut through the stock frees the piece inside it, and all that lies on that piece.
  const freesInside = ops.map((o) => cutRound(o) && o.side === 'inside' && reachesThrough(o, ctx.thicknessMM))
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const inFreed = freesInside[j] && encloses(ops[j], ops[i])
    if (pinned.has(`${ops[i].id} ${ops[j].id}`) || inFreed) before(i, j)
    else if (rank[i] > rank[j]) continue
    else if (rank[i] === 2 && encloses(ops[i], ops[j])) before(j, i)
    else if (rank[i] === 2 && encloses(ops[j], ops[i])) before(i, j)
    else if (meet(ground[i], ground[j])) before(i, j)
  }

  const start = ops.map(startToolOf), end = ops.map((o) => o.toolId)
  let best: number[] | null = null, bestCost = Infinity
  // A branch is taken only where there is a choice of tool, and the search stops when it has
  // done enough: the first order found is already a good one.
  let work = 0
  const WORK = 20_000_000
  const visit = (waits: Int32Array, done: Uint8Array, order: number[], tool: string | null, cost: number) => {
    for (;;) {
      work += n
      let low = 3, same = -1
      const choices = new Map<string, number>()
      for (let i = 0; i < n; i++) {
        if (done[i] || waits[i] > 0 || rank[i] > low) continue
        if (rank[i] < low) { low = rank[i]; same = -1; choices.clear() }
        if (same < 0 && start[i] === tool && end[i] === tool) same = i
        const key = `${start[i]}|${end[i]}`
        if (!choices.has(key)) choices.set(key, i)
      }
      const take = (i: number, waits: Int32Array, done: Uint8Array, order: number[]) => {
        done[i] = 1; order.push(i)
        for (const j of after[i]) waits[j]--
      }
      if (same >= 0) { take(same, waits, done, order); continue }
      if (choices.size === 0) {
        if (order.length === n && cost < bestCost) { best = order; bestCost = cost }
        return
      }
      const costOf = (i: number) => cost + (tool !== null && start[i] !== tool ? 1 : 0) + (start[i] !== end[i] ? 1 : 0)
      const next = [...choices.values()].sort((a, b) => a - b)
      for (const i of next.slice(0, -1)) {
        if (costOf(i) >= bestCost || (best && work > WORK)) continue
        const w = waits.slice(), d = done.slice(), o = [...order]
        take(i, w, d, o)
        visit(w, d, o, end[i], costOf(i))
      }
      // The last choice goes on from here, with no copy.
      const i = next[next.length - 1]
      if (costOf(i) >= bestCost || (best && work > WORK)) return
      cost = costOf(i); tool = end[i]
      take(i, waits, done, order)
    }
  }
  visit(waits, new Uint8Array(n), [], null, 0)
  return best ? (best as number[]).map((i) => ops[i]) : ops
}

/** Every sheet's operations in the places they have now, each stretch between imported programs
 *  in its new order; one that is no better than it was stays. */
function arrange(ops: AnyOperation[], sheets: AnyOperation[][], ctx: OrderContext, pathById: Map<string, ImportedPath>, encloses: Encloses, pinned: ReadonlySet<string>): AnyOperation[] {
  const put = new Map<AnyOperation, AnyOperation>()   // who stood there → who stands there now
  for (const was of sheets) {
    const next: AnyOperation[] = []
    let stretch: AnyOperation[] = []
    const flush = () => { next.push(...ordered(stretch, ctx, pathById, encloses, pinned)); stretch = [] }
    for (const o of was) { if (o.type === 'gcode') { flush(); next.push(o) } else stretch.push(o) }
    flush()
    const gain = breaches(was, ctx, encloses) - breaches(next, ctx, encloses)
    if (gain > 0 || (gain === 0 && changesIn(next) < changesIn(was))) was.forEach((o, k) => put.set(o, next[k]))
  }
  return ops.map((o) => put.get(o) ?? o)
}

/** The order the button offers, or null when the program is as good as it gets. */
export function proposedOrder(ops: AnyOperation[], ctx: OrderContext): OrderProposal | null {
  const pathById = new Map(ctx.paths.map((p) => [p.id, p]))
  const encloses = enclosing(pathById)
  const bySheet = (list: AnyOperation[]) => groupBySheet(list, ctx.sheetOf, [], (k) => k).map((g) => g.ops)
  const sum = (list: AnyOperation[][], f: (s: AnyOperation[]) => number) => list.reduce((n, s) => n + f(s), 0)
  const sheets = bySheet(ops)
  const changesBefore = sum(sheets, changesIn), breachesBefore = sum(sheets, (s) => breaches(s, ctx, encloses))
  // The usual answer, for the price of a look: every tool once already, and nothing out of place.
  const fewest = sum(sheets, (s) => Math.max(0, new Set(toolRuns(s).map((r) => r.toolId)).size - 1))
  if (breachesBefore === 0 && changesBefore <= fewest) return null

  const startOf = (list: AnyOperation[]) => new Map(list.map((o) => [o.id, resolveStartZForOp(o, list, ctx.paths, ctx.stock, ctx.tools).zMM]))
  const pinned = new Set<string>()
  const placeWas = new Map(ops.map((o, i) => [o.id, i]))
  let startWas: Map<string, number> | null = null
  for (;;) {
    const next = arrange(ops, sheets, ctx, pathById, encloses, pinned)
    if (sameOrder(next, ops)) return null
    // A MOVE MUST NOT CHANGE WHERE ANYTHING STARTS. A cut's depth is measured from the floor it
    // stands on, so a through-cut that found a pocket ahead of it would go that much deeper.
    startWas ??= startOf(ops)
    const startNow = startOf(next)
    const moved = ops.filter((o) => Math.abs(startWas!.get(o.id)! - startNow.get(o.id)!) > 1e-6)
    if (moved.length === 0) {
      const now = bySheet(next)
      return { ops: next, changesBefore, changesAfter: sum(now, changesIn), safer: sum(now, (s) => breaches(s, ctx, encloses)) < breachesBefore }
    }
    // What changed sides of such a cut goes back to the side it was on: first only what lies
    // where that cut does, and everything when that was not it.
    const place = new Map(next.map((o, i) => [o.id, i]))
    const had = pinned.size
    for (const near of [true, false]) {
      for (const o of moved) for (const other of ops) {
        const first = placeWas.get(o.id)! < placeWas.get(other.id)!
        if (first === place.get(o.id)! < place.get(other.id)!) continue
        if (near && !encloses(other, o) && !meet(groundOf(o, ctx, pathById), groundOf(other, ctx, pathById))) continue
        pinned.add(first ? `${o.id} ${other.id}` : `${other.id} ${o.id}`)
      }
      if (pinned.size > had) break
    }
    if (pinned.size === had) return null
  }
}

/** The fewest operations that had to move to turn `was` into `next`: the rest kept their order. */
export function movedIds(was: AnyOperation[], next: AnyOperation[]): Set<string> {
  const place = new Map(was.map((o, i) => [o.id, i]))
  const seq = next.map((o) => place.get(o.id)!)
  // Longest increasing run of old places, by patience sorting.
  const tails: number[] = [], back: number[] = []
  seq.forEach((v, i) => {
    let lo = 0, hi = tails.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (seq[tails[mid]] < v) lo = mid + 1; else hi = mid }
    back[i] = lo > 0 ? tails[lo - 1] : -1
    tails[lo] = i
  })
  const stayed = new Set<number>()
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = back[i]) stayed.add(i)
  return new Set(next.filter((_, i) => !stayed.has(i)).map((o) => o.id))
}
