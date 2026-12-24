// OVERLAPPING CUTS THAT ARE MISTAKES (the export check, cam/exportPreflight). Most overlap is
// meant: a finish over its roughing, a V-carve in a pocket's floor, a hole in a part. Two kinds
// are not, and nothing else is reported:
//   • the cut round one part running into ANOTHER part — two parts closer together than the
//     cutter is wide, or drawn over each other;
//   • the same cut made twice — usually a copy left exactly on top of its original.
// Both are read off the TOOLPATHS, not the settings, so an allowance, a corner relief or a
// trochoidal's loops count for what they really cut. Pure, so it is tested without the stores.
import { pathIdsOf, type AnyOperation } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'
import { reachesProgram } from './programOps'
import { flattenPath, isOpenSubpath, ptSegDistSq, type Pt2 } from './pathFlattener'
import { arcAngles, distToRing, pointInPolygon, ringsBBox, toolRadiusAtHeight } from './geom'

/** A cut may reach this far into a neighbour before it is reported: parts nested exactly one
 *  cutter apart touch, and flattening and arc fitting move an edge by a few hundredths. */
export const INTRUSION_TOL_MM = 0.1
const FLATTEN_TOL_MM = 0.02

type Box = NonNullable<ReturnType<typeof ringsBBox>>
interface Part { id: string; name: string; rings: Pt2[][]; box: Box }
interface Move { ax: number; ay: number; bx: number; by: number; r: number }

export interface PartCut {
  /** The part whose cut it is, and the one it runs into. */
  byId: string; byName: string
  intoId: string; intoName: string
  /** How far into the part, at the worst place, and where the tool stands there (canvas mm). */
  depthMM: number; x: number; y: number
}

/** An outside cut round a part: what it goes round is kept. */
const cutsRoundPart = (op: AnyOperation): boolean =>
  (op.type === 'profile' || op.type === 'trochoidal') && op.side === 'outside'

/** The cutting moves of an operation as straight pieces, each once however many passes repeat it. */
function movesOf(op: AnyOperation, tool: Tool): Move[] {
  const seen = new Map<string, Move>()
  const key = (v: number) => Math.round(v * 100)
  const add = (ax: number, ay: number, bx: number, by: number, r: number) => {
    const a = `${key(ax)},${key(ay)}`, b = `${key(bx)},${key(by)}`
    const k = a < b ? `${a} ${b}` : `${b} ${a}`
    const old = seen.get(k)
    if (!old) seen.set(k, { ax, ay, bx, by, r })
    else if (r > old.r) old.r = r
  }
  for (let i = 1; i < op.segments.length; i++) {
    const p = op.segments[i - 1], s = op.segments[i]
    if (s.rapid || s.travel || s.toolChange) continue
    const z = Math.min(p.z, s.z)
    if (z >= 0) continue
    // The widest the cutter is anywhere in the stock: at its top, for a V-bit.
    const r = toolRadiusAtHeight(tool, -z)
    if (!s.arc) { add(p.x, p.y, s.x, s.y, r); continue }
    const { cx, cy, cw } = s.arc
    const R = Math.hypot(p.x - cx, p.y - cy)
    const { a0, a1 } = arcAngles(p.x, p.y, s.x, s.y, cx, cy, cw)
    const step = R > FLATTEN_TOL_MM ? 2 * Math.acos(1 - FLATTEN_TOL_MM / R) : Math.PI / 2
    const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / step))
    let x = p.x, y = p.y
    for (let k = 1; k <= n; k++) {
      const a = a0 + ((a1 - a0) * k) / n
      const nx = k === n ? s.x : cx + R * Math.cos(a), ny = k === n ? s.y : cy + R * Math.sin(a)
      add(x, y, nx, ny, r)
      x = nx; y = ny
    }
  }
  return [...seen.values()]
}

/** In the part's material: inside its outline and not in one of its holes. */
const inMaterial = (x: number, y: number, part: Part): boolean =>
  part.rings.reduce((n, ring) => n + (pointInPolygon(x, y, ring) ? 1 : 0), 0) % 2 === 1

const crosses = (m: Move, p: Pt2, q: Pt2): boolean => {
  const side = (ax: number, ay: number, bx: number, by: number, x: number, y: number) => (bx - ax) * (y - ay) - (by - ay) * (x - ax)
  return side(m.ax, m.ay, m.bx, m.by, p[0], p[1]) * side(m.ax, m.ay, m.bx, m.by, q[0], q[1]) < 0
    && side(p[0], p[1], q[0], q[1], m.ax, m.ay) * side(p[0], p[1], q[0], q[1], m.bx, m.by) < 0
}

/** How far a move's cutter reaches into a part (0 or less: it does not). */
function intrusion(m: Move, part: Part): number {
  const minX = Math.min(m.ax, m.bx) - m.r, maxX = Math.max(m.ax, m.bx) + m.r
  const minY = Math.min(m.ay, m.by) - m.r, maxY = Math.max(m.ay, m.by) + m.r
  const b = part.box
  if (maxX < b.minX || minX > b.maxX || maxY < b.minY || minY > b.maxY) return 0
  // The tool's centre inside the part: its whole radius, and the way in from the edge.
  let worst = 0
  for (const [x, y] of [[m.ax, m.ay], [(m.ax + m.bx) / 2, (m.ay + m.by) / 2], [m.bx, m.by]]) {
    if (inMaterial(x, y, part)) worst = Math.max(worst, m.r + Math.min(...part.rings.map((ring) => distToRing(x, y, ring))))
  }
  if (worst > 0) return worst
  let near = m.r * m.r
  for (const ring of part.rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const p = ring[j], q = ring[i]
      if (Math.max(p[0], q[0]) < minX || Math.min(p[0], q[0]) > maxX || Math.max(p[1], q[1]) < minY || Math.min(p[1], q[1]) > maxY) continue
      if (crosses(m, p, q)) return m.r
      near = Math.min(near, ptSegDistSq(p[0], p[1], m.ax, m.ay, m.bx, m.by), ptSegDistSq(q[0], q[1], m.ax, m.ay, m.bx, m.by),
        ptSegDistSq(m.ax, m.ay, p[0], p[1], q[0], q[1]), ptSegDistSq(m.bx, m.by, p[0], p[1], q[0], q[1]))
    }
  }
  return m.r - Math.sqrt(near)
}

/** Drawn wholly on another part (a boss, a raised letter): cutting into that part is the point. */
const liesOn = (part: Part, other: Part): boolean =>
  part.rings.every((ring) => ring.every(([x, y]) => inMaterial(x, y, other)
    || other.rings.some((o) => distToRing(x, y, o) <= INTRUSION_TOL_MM)))

/** Every pair of parts where the cut round one runs into the other, worst place of each, deepest first. */
export function cutsIntoParts(
  ops: readonly AnyOperation[],
  paths: readonly { id: string; name: string; d: string }[],
  toolsById: Readonly<Record<string, Tool>>,
): PartCut[] {
  const cuts = ops.filter((op) => reachesProgram(op) && cutsRoundPart(op) && toolsById[op.toolId])
  const ids = new Set(cuts.flatMap(pathIdsOf))
  if (ids.size < 2) return []
  const parts = new Map<string, Part>()
  for (const p of paths) {
    if (!ids.has(p.id)) continue
    const rings = flattenPath(p.d, FLATTEN_TOL_MM).filter((sp) => sp.length > 2 && !isOpenSubpath(sp))
    const box = ringsBBox(rings)
    if (box) parts.set(p.id, { id: p.id, name: p.name, rings, box })
  }
  // One entry per PAIR: two parts too close cut into each other, and that is one mistake.
  const worst = new Map<string, PartCut>()
  for (const op of cuts) {
    const own = pathIdsOf(op).flatMap((id) => parts.get(id) ?? [])
    if (own.length === 0) continue
    const moves = movesOf(op, toolsById[op.toolId])
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const m of moves) {
      minX = Math.min(minX, m.ax - m.r, m.bx - m.r); maxX = Math.max(maxX, m.ax + m.r, m.bx + m.r)
      minY = Math.min(minY, m.ay - m.r, m.by - m.r); maxY = Math.max(maxY, m.ay + m.r, m.by + m.r)
    }
    for (const part of parts.values()) {
      if (maxX < part.box.minX || minX > part.box.maxX || maxY < part.box.minY || minY > part.box.maxY) continue
      // One operation may cut a whole sheet (Optimize Path): name the part nearest the place.
      const others = own.filter((o) => o.id !== part.id && !liesOn(o, part))
      if (others.length === 0) continue
      let deep = INTRUSION_TOL_MM, at: Move | null = null
      for (const m of moves) {
        const d = intrusion(m, part)
        if (d > deep) { deep = d; at = m }
      }
      if (!at) continue
      const x = (at.ax + at.bx) / 2, y = (at.ay + at.by) / 2
      const reach = (o: Part) => Math.min(...o.rings.map((ring) => distToRing(x, y, ring)))
      const by = others.reduce((a, b) => (reach(b) < reach(a) ? b : a))
      const key = [by.id, part.id].sort().join(' ')
      if ((worst.get(key)?.depthMM ?? 0) < deep) {
        worst.set(key, { byId: by.id, byName: by.name, intoId: part.id, intoName: part.name, depthMM: deep, x, y })
      }
    }
  }
  return [...worst.values()].sort((a, b) => b.depthMM - a.depthMM)
}

type Trace = { ends: number[]; length: number; mid: number[] } | null
/** Kept with the toolpath, which is replaced and never edited in place: the check runs after every
 *  edit, and walking 800 000 moves again for each held the page a sixteenth of a second. */
const traces = new WeakMap<AnyOperation['segments'], Trace>()
function traceOf(op: AnyOperation): Trace {
  const had = traces.get(op.segments)
  if (had !== undefined) return had
  const t = traceMoves(op)
  traces.set(op.segments, t)
  return t
}

/** What an operation cuts, whatever order it cuts it in and wherever it starts. */
function traceMoves(op: AnyOperation): Trace {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity
  let length = 0, sx = 0, sy = 0
  for (let i = 1; i < op.segments.length; i++) {
    const p = op.segments[i - 1], s = op.segments[i]
    if (s.rapid || s.travel || s.toolChange || s.z >= 0) continue
    minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x)
    minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y)
    minZ = Math.min(minZ, s.z)
    // Across the stock only: a plunge stands wherever the cut happens to start.
    const l = Math.hypot(s.x - p.x, s.y - p.y)
    length += l; sx += ((s.x + p.x) / 2) * l; sy += ((s.y + p.y) / 2) * l
  }
  return length > 0 ? { ends: [minX, maxX, minY, maxY, minZ], length, mid: [sx / length, sy / length] } : null
}

/** Operations of one kind that make the same cut with the same tool, in groups of two or more. */
export function repeatedCuts(ops: readonly AnyOperation[]): AnyOperation[][] {
  const groups: { op: AnyOperation; trace: NonNullable<ReturnType<typeof traceOf>>; all: AnyOperation[] }[] = []
  for (const op of ops) {
    if (!reachesProgram(op)) continue
    const t = traceOf(op)
    if (!t) continue
    const same = groups.find((g) => g.op.type === op.type && g.op.toolId === op.toolId
      && g.trace.ends.every((v, i) => Math.abs(v - t.ends[i]) <= 0.05)
      && Math.abs(g.trace.length - t.length) <= 0.02 * t.length
      && g.trace.mid.every((v, i) => Math.abs(v - t.mid[i]) <= 0.5))
    if (same) same.all.push(op)
    else groups.push({ op, trace: t, all: [op] })
  }
  return groups.filter((g) => g.all.length > 1).map((g) => g.all)
}
