// WELD — join the loose ends of open paths into closed shapes (Path Tools → Weld).
//
// The unit is the open SUBPATH (a "piece"), and only its two end points ever join. A piece
// is used only if it ends up in a CLOSED shape: one that does not is left exactly as it was,
// so a stray line in the selection comes through untouched.
//
//  1. PRUNE: a piece with an end that has nothing within reach cannot be in a loop, and
//     nor can one that only met that piece. Doing this first is what stops a stray tail
//     from taking the end a real side needed.
//  2. PAIR the ends that are left, nearest first.
//  3. WALK the chains, taking a loop out each time one comes back to a point it has been
//     through, so shapes touching at a corner come out separately.
//  4. CLEAR what the shapes now cover. A drawing often holds an outline twice — a closed
//     polyline with the same outline in loose lines on top — and welding the lines as well
//     left two shapes exactly one over the other, both picked up by the next selection. So
//     lines that retrace a closed shape already there are used up and make no second one,
//     and an open path lying wholly along a new shape goes too.
//
// Segments keep their kind: an arc stays an arc, with no flattening and no cubics.

import { parseD, flattenPath, type AbsCmd } from '../cam/pathFlattener'
import { stringifyD } from '../importers/svgImporter'
import { getBBox } from '../canvas/selectionUtils'
import { round4 } from '../util/num'

type Pt = { x: number; y: number }
// S, T and Q are written out as cubics: they lean on the segment before them, which a
// reversed or re-ordered path no longer has.
type Seg = Extract<AbsCmd, { t: 'L' | 'C' | 'A' }>
type Piece = { path: number; sub: number; start: Pt; segs: Seg[]; length: number }
type Step = { piece: number; rev: boolean }

/** Points this close are the same corner, whatever the gap setting. */
const SAME_POINT_MM = 0.01

export interface WeldResult {
  /** Each closed shape, and the indices of the input paths it was made from. */
  shapes: { d: string; from: number[] }[]
  /** What is left of each path that gave up a piece; null when nothing is. */
  rest: Map<number, string | null>
  /** Loops that only retraced a closed shape already drawn: used up, with nothing made. */
  retraced: number
  /** The `others` those loops retraced, by index. */
  over: number[]
  /** Input paths that still have an open end. */
  openLeft: number
  /** The smallest gap between two ends still open that is over the limit. */
  nextGapMM: number | null
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)
const mid = (a: Pt, b: Pt): Pt => ({ x: round4((a.x + b.x) / 2), y: round4((a.y + b.y) / 2) })
const last = <T,>(a: T[]): T => a[a.length - 1]
const endPt = (p: Piece): Pt => last(p.segs)

/** The path's subpaths, each as its own commands, starting with an M. */
function subpathsOf(d: string): AbsCmd[][] {
  const subs: AbsCmd[][] = []
  let start: Pt = { x: 0, y: 0 }
  for (const c of parseD(d)) {
    if (c.t === 'M') { start = { x: c.x, y: c.y }; subs.push([c]); continue }
    // Drawing on after a Z starts again from the same point.
    if (!subs.length || last(last(subs)).t === 'Z') subs.push([{ t: 'M', ...start }])
    last(subs).push(c)
  }
  return subs.filter((s) => s.length > 1)
}

function segsOf(cmds: AbsCmd[]): { start: Pt; segs: Seg[] } {
  const m = cmds[0] as Pt
  const start = { x: m.x, y: m.y }
  let cur = start
  let lastC: Pt | null = null, lastQ: Pt | null = null
  const segs: Seg[] = []
  const quad = (q: Pt, x: number, y: number) => segs.push({
    t: 'C', x1: cur.x + (2 / 3) * (q.x - cur.x), y1: cur.y + (2 / 3) * (q.y - cur.y),
    x2: x + (2 / 3) * (q.x - x), y2: y + (2 / 3) * (q.y - y), x, y,
  })
  const mirrored = (c: Pt | null): Pt => (c ? { x: 2 * cur.x - c.x, y: 2 * cur.y - c.y } : cur)
  for (const c of cmds.slice(1)) {
    if (c.t === 'M' || c.t === 'Z') continue
    let nextC: Pt | null = null, nextQ: Pt | null = null
    if (c.t === 'L' || c.t === 'A') segs.push({ ...c })
    else if (c.t === 'C') { segs.push({ ...c }); nextC = { x: c.x2, y: c.y2 } }
    else if (c.t === 'S') {
      const c1 = mirrored(lastC)
      segs.push({ t: 'C', x1: c1.x, y1: c1.y, x2: c.x2, y2: c.y2, x: c.x, y: c.y })
      nextC = { x: c.x2, y: c.y2 }
    } else if (c.t === 'Q') { nextQ = { x: c.x1, y: c.y1 }; quad(nextQ, c.x, c.y) }
    else { nextQ = mirrored(lastQ); quad(nextQ, c.x, c.y) }
    lastC = nextC; lastQ = nextQ
    cur = { x: c.x, y: c.y }
  }
  return { start, segs }
}

function reversed(start: Pt, segs: Seg[]): { start: Pt; segs: Seg[] } {
  const out: Seg[] = []
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i]
    const to = i > 0 ? segs[i - 1] : start
    const { x, y } = to
    if (s.t === 'L') out.push({ t: 'L', x, y })
    else if (s.t === 'C') out.push({ t: 'C', x1: s.x2, y1: s.y2, x2: s.x1, y2: s.y1, x, y })
    else out.push({ ...s, sw: s.sw ? 0 : 1, x, y })
  }
  const e = segs[segs.length - 1]
  return { start: { x: e.x, y: e.y }, segs: out }
}

/**
 * `seg` with its ends moved to `a` and `b`. A curve's handles go with its ends. An arc is
 * turned and scaled as a whole, because the same radius between moved ends can bulge by far
 * more than the ends moved — unless it is nearly a full circle, where the ends are so close
 * together that scaling would blow it up, and a short line closes the gap instead.
 */
function refit(from: Pt, seg: Seg, a: Pt, b: Pt): Seg[] {
  if (dist(from, a) < 1e-9 && dist(seg, b) < 1e-9) return [seg]
  if (seg.t === 'L') return [{ t: 'L', x: b.x, y: b.y }]
  if (seg.t === 'C') return [{
    t: 'C', x1: seg.x1 + a.x - from.x, y1: seg.y1 + a.y - from.y,
    x2: seg.x2 + b.x - seg.x, y2: seg.y2 + b.y - seg.y, x: b.x, y: b.y,
  }]
  const chord = dist(from, seg)
  if (chord < 1e-9 || (seg.lg && 2 * Math.max(seg.rx, seg.ry) > 4 * chord)) {
    const out: Seg[] = []
    if (dist(from, a) > 1e-9) out.push({ t: 'L', x: from.x, y: from.y })
    out.push(seg)
    if (dist(seg, b) > 1e-9) out.push({ t: 'L', x: b.x, y: b.y })
    return out
  }
  const k = dist(a, b) / chord
  const turn = Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(seg.y - from.y, seg.x - from.x)
  return [{ ...seg, rx: seg.rx * k, ry: seg.ry * k, ang: round4(seg.ang + (turn * 180) / Math.PI), x: b.x, y: b.y }]
}

type Ring = { pts: [number, number][]; box: [number, number, number, number] }

function ringOf(pts: [number, number][], close: boolean): Ring {
  const box: Ring['box'] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of pts) {
    if (x < box[0]) box[0] = x; if (y < box[1]) box[1] = y
    if (x > box[2]) box[2] = x; if (y > box[3]) box[3] = y
  }
  return { pts: close && pts.length ? [...pts, pts[0]] : pts, box }
}

/** Does `a` run along `b`, never more than `tol` off it? Checked every millimetre or closer. */
function runsAlong(a: Ring, b: Ring, tol: number): boolean {
  if (a.box[0] < b.box[0] - tol || a.box[1] < b.box[1] - tol || a.box[2] > b.box[2] + tol || a.box[3] > b.box[3] + tol) return false
  // Consecutive samples are nearly always on the same side of `b` or the next one.
  let hint = 0
  const n = b.pts.length - 1
  const near = (x: number, y: number) => {
    for (let k = 0; k < n; k++) {
      const i = (hint + k) % n
      const [x0, y0] = b.pts[i], [x1, y1] = b.pts[i + 1]
      const dx = x1 - x0, dy = y1 - y0, l2 = dx * dx + dy * dy
      const t = l2 ? Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / l2)) : 0
      if (Math.hypot(x - x0 - t * dx, y - y0 - t * dy) <= tol) { hint = i; return true }
    }
    return false
  }
  for (let i = 1; i < a.pts.length; i++) {
    const [x0, y0] = a.pts[i - 1], [x1, y1] = a.pts[i]
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)))
    for (let s = i === 1 ? 0 : 1; s <= steps; s++) if (!near(x0 + ((x1 - x0) * s) / steps, y0 + ((y1 - y0) * s) / steps)) return false
  }
  return a.pts.length > 1 && n > 0
}
const sameOutline = (a: Ring, b: Ring, tol: number) => runsAlong(a, b, tol) && runsAlong(b, a, tol)

/** The closed outline the steps go round, or null if it has no inside. `moved`: the most any end went. */
function closedD(pieces: Piece[], loop: Step[]): { d: string; ring: Ring; moved: number } | null {
  const runs = loop.map(({ piece, rev }) => {
    const p = pieces[piece]
    return rev ? reversed(p.start, p.segs) : { start: p.start, segs: p.segs }
  })
  // Each pair of ends meets halfway.
  const joints = runs.map((r, i) => mid(last(runs[(i + runs.length - 1) % runs.length].segs), r.start))
  const moved = Math.max(...runs.map((r, i) => dist(r.start, joints[i])))
  const cmds: AbsCmd[] = [{ t: 'M', ...joints[0] }]
  runs.forEach((r, i) => {
    let from = r.start
    r.segs.forEach((s, j) => {
      const a = j === 0 ? joints[i] : from
      const b = j === r.segs.length - 1 ? joints[(i + 1) % runs.length] : { x: s.x, y: s.y }
      cmds.push(...refit(from, s, a, b))
      from = { x: s.x, y: s.y }
    })
  })
  // The Z draws the last side itself when it is straight.
  if (last(cmds).t === 'L') cmds.pop()
  cmds.push({ t: 'Z' })
  const d = stringifyD(cmds)

  // Two strokes lying side by side close into a line with no inside. Measured as a fan of
  // unsigned triangles, so a figure of eight, whose halves cancel, still counts as a shape.
  const ring = flattenPath(d, 0.05)[0] ?? []
  let area = 0, perimeter = 0
  for (let i = 1; i < ring.length; i++) {
    const [ox, oy] = ring[0], [ax, ay] = ring[i - 1], [bx, by] = ring[i]
    area += Math.abs((ax - ox) * (by - oy) - (ay - oy) * (bx - ox)) / 2
    perimeter += Math.hypot(bx - ax, by - ay)
  }
  return area > 0.01 * perimeter ? { d, ring: ringOf(ring, true), moved } : null
}

/** Every two ends within `reach` of each other, nearest first. End 2i is piece i's start, 2i+1 its end. */
function endPairs(ends: Pt[], reach: number): { a: number; b: number; gap: number }[] {
  const cell = (v: number) => Math.floor(v / reach)
  const grid = new Map<string, number[]>()
  const pairs: { a: number; b: number; gap: number }[] = []
  ends.forEach((p, b) => {
    const cx = cell(p.x), cy = cell(p.y)
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const a of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
        const gap = dist(ends[a], p)
        if (gap <= reach) pairs.push({ a, b, gap })
      }
    }
    const k = `${cx},${cy}`
    const list = grid.get(k)
    if (list) list.push(b); else grid.set(k, [b])
  })
  return pairs.sort((p, q) => p.gap - q.gap)
}

/** One round of prune, pair and walk over the pieces in `alive`. */
function findLoops(pieces: Piece[], ends: Pt[], pairs: ReturnType<typeof endPairs>, alive: Set<number>): Step[][] {
  // ── Prune ──
  const live = new Set(alive)
  const near = new Map<number, number[]>()
  for (const { a, b, gap } of pairs) {
    const pa = a >> 1, pb = b >> 1
    if (!live.has(pa) || !live.has(pb)) continue
    // A short dash is not a shape because its two ends are near each other.
    if (pa === pb && gap > pieces[pa].length / 2) continue
    for (const [e, o] of [[a, b], [b, a]]) { const l = near.get(e); if (l) l.push(o); else near.set(e, [o]) }
  }
  const degree = new Map([...near].map(([e, l]) => [e, l.length]))
  const queue = [...live].filter((p) => !degree.get(2 * p) || !degree.get(2 * p + 1))
  while (queue.length) {
    const p = queue.pop()!
    if (!live.delete(p)) continue
    for (const e of [2 * p, 2 * p + 1]) for (const o of near.get(e) ?? []) {
      if (!live.has(o >> 1)) continue
      const left = degree.get(o)! - 1
      degree.set(o, left)
      if (left === 0) queue.push(o >> 1)
    }
  }

  // ── Pair ──
  const mate = new Map<number, number>()
  const root = new Map<number, number>()
  const length = new Map<number, number>()
  const find = (p: number): number => {
    let r = p
    while (root.has(r)) r = root.get(r)!
    while (p !== r) { const n = root.get(p)!; root.set(p, r); p = n }
    return r
  }
  const lengthOf = (r: number) => length.get(r) ?? pieces[r].length
  for (const { a, b, gap } of pairs) {
    if (!live.has(a >> 1) || !live.has(b >> 1) || mate.has(a) || mate.has(b)) continue
    const ra = find(a >> 1), rb = find(b >> 1)
    if (ra === rb) { if (gap > lengthOf(ra) / 2) continue }
    else { length.set(ra, lengthOf(ra) + lengthOf(rb)); root.set(rb, ra) }
    mate.set(a, b); mate.set(b, a)
  }

  // ── Walk ──
  const loops: Step[][] = []
  const seen = new Set<number>()
  const walk = (entry: number) => {
    const closing = mate.get(entry)
    let at = closing === undefined ? ends[entry] : mid(ends[entry], ends[closing])
    let stack: (Step & { at: Pt })[] = []
    for (let e: number | undefined = entry; e !== undefined && !seen.has(e >> 1);) {
      seen.add(e >> 1)
      stack.push({ piece: e >> 1, rev: (e & 1) === 1, at })
      const exit: number = e ^ 1
      const next = mate.get(exit)
      at = next === undefined ? ends[exit] : mid(ends[exit], ends[next])
      let run = 0
      for (let s = stack.length - 1; s >= 0; s--) {
        run += pieces[stack[s].piece].length
        if (Math.abs(stack[s].at.x - at.x) > SAME_POINT_MM || dist(stack[s].at, at) > SAME_POINT_MM || run < 4 * SAME_POINT_MM) continue
        loops.push(stack.slice(s).map(({ piece, rev }) => ({ piece, rev })))
        stack = stack.slice(0, s)
        break
      }
      e = next
    }
  }
  // Chains with a loose end first, from that end; what is left is already closed.
  for (const p of live) for (const e of [2 * p, 2 * p + 1]) if (!mate.has(e) && !seen.has(p)) walk(e)
  for (const p of live) if (!seen.has(p)) walk(2 * p)
  return loops
}

/**
 * Join the open ends of `ds` that are within `maxGapMM` of each other into closed shapes.
 * `others`: the rest of the drawing, only looked at for closed shapes already there.
 */
export function weldPaths(ds: string[], maxGapMM: number, others: string[] = []): WeldResult {
  const reach = Math.max(maxGapMM, 0.001)
  const subs = ds.map(subpathsOf)
  const pieces: Piece[] = []
  const twinOf = new Map<number, number>()   // a line drawn twice: the copy → the first
  const byShape = new Map<string, number>()
  subs.forEach((list, path) => list.forEach((cmds, sub) => {
    if (cmds.some((c) => c.t === 'Z')) return
    const { start, segs } = segsOf(cmds)
    if (!segs.length) return
    const isClosed = segs.length > 1 && dist(start, segs[segs.length - 1]) < 1e-6
    if (isClosed) return
    const keyOf = (s: Pt, g: Seg[]) => stringifyD([{ t: 'M', ...s }, ...g])
    const ring = flattenPath(keyOf(start, segs), 0.05)[0] ?? []
    let length = 0
    for (let i = 1; i < ring.length; i++) length += Math.hypot(ring[i][0] - ring[i - 1][0], ring[i][1] - ring[i - 1][1])
    if (length < 1e-6) return
    const i = pieces.push({ path, sub, start, segs, length }) - 1
    const back = reversed(start, segs)
    const twin = byShape.get(keyOf(start, segs)) ?? byShape.get(keyOf(back.start, back.segs))
    if (twin !== undefined) twinOf.set(i, twin)
    else byShape.set(keyOf(start, segs), i)
  }))

  const ends = pieces.flatMap((p) => [p.start, endPt(p)])
  const pairs = endPairs(ends, reach)
  const alive = new Set(pieces.keys())
  for (const copy of twinOf.keys()) alive.delete(copy)

  // Closed outlines already drawn, read only where a new shape lands on one.
  const drawn = [...ds, ...others].map((d) => ({ d, rings: null as Ring[] | null }))
  const alreadyDrawn = (ring: Ring, tol: number) => drawn.findIndex((o) => {
    const box = getBBox(o.d)
    if (!box || ring.box[0] < box.minX - tol || ring.box[1] < box.minY - tol || ring.box[2] > box.maxX + tol || ring.box[3] > box.maxY + tol) return false
    o.rings ??= subpathsOf(o.d).flatMap((cmds) => {
      const pts = flattenPath(stringifyD(cmds), 0.05)[0] ?? []
      const closed = cmds.some((c) => c.t === 'Z') || (pts.length > 2 && Math.hypot(pts[0][0] - last(pts)[0], pts[0][1] - last(pts)[1]) < 1e-6)
      return closed ? [ringOf(pts, true)] : []
    })
    return o.rings.some((r) => sameOutline(ring, r, tol))
  })

  const shapes: WeldResult['shapes'] = []
  const made: { ring: Ring; tol: number }[] = []
  const over = new Set<number>()
  let retraced = 0
  const used = new Set<number>()
  // Again while it finds something: a loop taken out can leave another that can now close.
  for (let found = true; found;) {
    found = false
    for (const loop of findLoops(pieces, ends, pairs, alive)) {
      const shape = closedD(pieces, loop)
      if (!shape) continue
      found = true
      for (const { piece } of loop) { used.add(piece); alive.delete(piece) }
      const { d, ring, moved } = shape
      // Curves are flattened to 0.05 mm, each in its own way.
      const tol = moved + 0.1
      const twice = made.some((m) => sameOutline(ring, m.ring, Math.max(tol, m.tol)))
      const under = twice ? -1 : alreadyDrawn(ring, tol)
      made.push({ ring, tol })
      if (under >= ds.length) over.add(under - ds.length)
      if (twice || under >= 0) { retraced++; continue }
      shapes.push({ d, from: [...new Set(loop.map((s) => pieces[s.piece].path))] })
    }
  }
  for (const [copy, first] of twinOf) if (used.has(first)) used.add(copy)
  for (const [i, p] of pieces.entries()) {
    if (used.has(i) || !made.length) continue
    const run = ringOf(flattenPath(stringifyD([{ t: 'M', ...p.start }, ...p.segs]), 0.05)[0] ?? [], false)
    if (made.some((m) => runsAlong(run, m.ring, m.tol))) used.add(i)
  }

  const rest = new Map<number, string | null>()
  const taken = new Set([...used].map((i) => `${pieces[i].path}/${pieces[i].sub}`))
  for (const path of new Set([...used].map((i) => pieces[i].path))) {
    const left = subs[path].filter((_, sub) => !taken.has(`${path}/${sub}`))
    rest.set(path, left.length ? left.map(stringifyD).join(' ') : null)
  }

  const open = [...pieces.keys()].filter((i) => !used.has(i))
  let nextGapMM: number | null = null
  // Only advice for the form, so a drawing with thousands of loose ends goes without.
  if (open.length <= 1000) {
    const loose = open.filter((i) => !twinOf.has(i)).flatMap((i) => [2 * i, 2 * i + 1])
    for (let i = 0; i < loose.length; i++) for (let j = i + 1; j < loose.length; j++) {
      const gap = dist(ends[loose[i]], ends[loose[j]])
      const p = loose[i] >> 1
      if (gap <= reach || (p === loose[j] >> 1 && gap > pieces[p].length / 2)) continue
      if (nextGapMM === null || gap < nextGapMM) nextGapMM = gap
    }
  }
  return { shapes, rest, retraced, over: [...over], openLeft: new Set(open.map((i) => pieces[i].path)).size, nextGapMM }
}
