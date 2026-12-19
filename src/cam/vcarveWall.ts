// THE WALL OF A FLAT-BOTTOMED V-CARVE IS ONE PASS. A sharp point's edge is the part of a carve
// a person looks at, and every lift and re-entry along it is a chance of a mark. So the moves that
// FORM the wall are taken out of the V-bit's path and cut last, as one continuous walk per
// connected wall: round the wall at the floor, up each spur into a point and back down the same
// groove, through a narrow neck and back, on round. Everything else — the floor loops, the
// middle of a stroke too narrow for a floor — is clearing, and is cut first (cam/vcarveRuns).
//
// WHICH MOVES ARE WALL is a question about the cut, not about which generator made the move:
// a move forms the wall where the V-cutter, at that depth, reaches the drawn outline — its
// distance from the outline equals the cutter's radius there. The lap of the floor's outline
// does (it stands a half-width off the wall, at the floor); a spur into a point does (it is
// the skeleton, whose radius is its depth's); a floor loop, a stepover in from the lap, does not.
//
// THE WALK is an Euler tour of the wall graph. The edges that hang off a loop — spurs, necks,
// whole branches of skeleton — are each cut twice, out and back, and taken as the walk reaches
// their root; the loops are cut once, with the wall on the right of the feed (climb for M3, as
// every inside cut here). A wall with no loop at all, a stroke narrower than its two walls
// everywhere, is walked end to end along its longest stretch, its side branches out and back.

import { vRadiusAtHeightMM } from './geom'
import type { MotionSegment } from '../store/toolpathStore'

type Pt = MotionSegment   // its flags belong to the move that ENDS at it

/** How far a wall move may stand off touching the outline, mm: the offsets' and the skeleton's
 *  own rounding, well under the finest floor-loop step (0.05 mm). */
export const WALL_TOL_MM = 0.02
/** Points nearer than this are one point of the wall graph, mm. */
const MERGE_MM = 0.005

/** Whether the V-cutter standing at p reaches the outline, and no further. */
function touches(p: { x: number; y: number; z: number }, tan: number, tipR: number, dist: (x: number, y: number) => number, tol: number): boolean {
  const r = p.z < 0 ? vRadiusAtHeightMM(-p.z, tan, tipR) : 0
  return Math.abs(dist(p.x, p.y) - r) <= tol
}

/**
 * A V-bit's path parted into what forms the wall and what does not. segs is a V-cutter's path
 * with its surface at Z0, straight moves only; the clearing keeps its runs (split where a wall
 * move was taken out) with lifts between them, the wall comes back as single moves [from, to].
 */
export function separateWall(segs: MotionSegment[], tan: number, tipR: number, safeZ: number, dist: (x: number, y: number) => number): { clearing: MotionSegment[]; wall: [Pt, Pt][] } {
  // The path's runs, as moves, each marked wall or not.
  const runs: { a: Pt; b: Pt; wall: boolean }[][] = []
  let prev: Pt | null = null
  for (const s of segs) {
    if (s.rapid || s.toolChange) { prev = s.rapid ? s : null; continue }
    const a = prev
    prev = s
    if (!a || a.rapid) { runs.push([]); continue }
    const mid = { x: (a.x + s.x) / 2, y: (a.y + s.y) / 2, z: (a.z + s.z) / 2 }
    const wall = (a.z < 0 || s.z < 0) &&
      touches(a, tan, tipR, dist, WALL_TOL_MM) && touches(s, tan, tipR, dist, WALL_TOL_MM) && touches(mid, tan, tipR, dist, 2 * WALL_TOL_MM)
    if (!runs.length) runs.push([])
    runs[runs.length - 1].push({ a, b: s, wall })
  }
  // A SHORT DETOUR BETWEEN TWO STRETCHES OF WALL IS THE WALL'S, and so is a short scrap at the end
  // of a run beside it. Where a corner of the drawn shape is rounded a little, the floor's outline
  // rounds it off a few tenths inside it: not touching the outline, but the way the lap gets from
  // one wall to the next. Left with the clearing, each is a run of its own — a lift apiece.
  const zMin = segs.reduce((m, s) => Math.min(m, s.z), 0)
  const detour = 4 * vRadiusAtHeightMM(-zMin, tan, tipR)
  for (const run of runs) {
    let i = 0
    while (i < run.length) {
      if (run[i].wall) { i++; continue }
      let j = i, len = 0
      while (j < run.length && !run[j].wall) { len += Math.hypot(run[j].b.x - run[j].a.x, run[j].b.y - run[j].a.y, run[j].b.z - run[j].a.z); j++ }
      const beside = (i > 0 && j < run.length) || ((i > 0 || j < run.length) && run.some((m) => m.wall))
      if (beside && len <= detour) for (let k = i; k < j; k++) run[k].wall = true
      i = j
    }
  }
  const clearing: MotionSegment[] = []
  const wall: [Pt, Pt][] = []
  for (const run of runs) {
    let open = false, last: Pt | null = null
    for (const m of run) {
      if (m.wall) { if (open && last) clearing.push({ x: last.x, y: last.y, z: safeZ, rapid: true }); open = false; wall.push([m.a, m.b]); continue }
      if (!open) {
        clearing.push({ x: m.a.x, y: m.a.y, z: safeZ, rapid: true })
        clearing.push({ x: m.a.x, y: m.a.y, z: m.a.z, rapid: false })
        open = true
      }
      clearing.push(m.b)
      last = m.b
    }
    if (open && last) clearing.push({ x: last.x, y: last.y, z: safeZ, rapid: true })
  }
  return { clearing, wall }
}

interface Node { x: number; y: number; z: number }
interface Edge { a: number; b: number; flags: Pt; len: number }

/** The wall moves as a graph: ends within MERGE_MM merged, and a move split wherever another
 *  one ends on it (a spur's root partway along a lap). Repeated moves are kept once. */
function buildGraph(moves: [Pt, Pt][]): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = []
  const grid = new Map<string, number[]>()
  const cell = MERGE_MM * 4
  const key = (x: number, y: number) => Math.floor(x / cell) + ',' + Math.floor(y / cell)
  const nodeAt = (p: { x: number; y: number; z: number }): number => {
    const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell)
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
      for (const k of grid.get((cx + i) + ',' + (cy + j)) ?? []) {
        const n = nodes[k]
        if (Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z) <= MERGE_MM) return k
      }
    nodes.push({ x: p.x, y: p.y, z: p.z })
    const k = key(p.x, p.y), list = grid.get(k)
    if (list) list.push(nodes.length - 1); else grid.set(k, [nodes.length - 1])
    return nodes.length - 1
  }
  let raw = moves.map(([p, q]) => ({ a: nodeAt(p), b: nodeAt(q), flags: q }))
  raw = raw.filter((e) => e.a !== e.b)

  // T-junctions: a node lying on an edge it is not an end of splits that edge there.
  const ecell = 1
  const egrid = new Map<string, number[]>()
  raw.forEach((e, i) => {
    const A = nodes[e.a], B = nodes[e.b]
    for (let cx = Math.floor((Math.min(A.x, B.x) - MERGE_MM) / ecell); cx <= Math.floor((Math.max(A.x, B.x) + MERGE_MM) / ecell); cx++)
      for (let cy = Math.floor((Math.min(A.y, B.y) - MERGE_MM) / ecell); cy <= Math.floor((Math.max(A.y, B.y) + MERGE_MM) / ecell); cy++) {
        const k = cx + ',' + cy, l = egrid.get(k)
        if (l) l.push(i); else egrid.set(k, [i])
      }
  })
  const splits = raw.map(() => [] as { t: number; n: number }[])
  nodes.forEach((n, ni) => {
    for (const i of egrid.get(Math.floor(n.x / ecell) + ',' + Math.floor(n.y / ecell)) ?? []) {
      const e = raw[i]
      if (e.a === ni || e.b === ni) continue
      const A = nodes[e.a], B = nodes[e.b]
      const dx = B.x - A.x, dy = B.y - A.y, dz = B.z - A.z, L2 = dx * dx + dy * dy + dz * dz
      if (!(L2 > 0)) continue
      const t = ((n.x - A.x) * dx + (n.y - A.y) * dy + (n.z - A.z) * dz) / L2
      if (t <= 1e-6 || t >= 1 - 1e-6) continue
      if (Math.hypot(A.x + t * dx - n.x, A.y + t * dy - n.y, A.z + t * dz - n.z) <= MERGE_MM) splits[i].push({ t, n: ni })
    }
  })
  const edges: Edge[] = []
  const seen = new Set<string>()
  const add = (a: number, b: number, flags: Pt) => {
    if (a === b) return
    const k = a < b ? a + ':' + b : b + ':' + a
    if (seen.has(k)) return
    seen.add(k)
    const A = nodes[a], B = nodes[b]
    edges.push({ a, b, flags, len: Math.hypot(B.x - A.x, B.y - A.y, B.z - A.z) })
  }
  raw.forEach((e, i) => {
    const s = splits[i].sort((p, q) => p.t - q.t)
    let from = e.a
    for (const { n } of s) { add(from, n, e.flags); from = n }
    add(from, e.b, e.flags)
  })
  return { nodes, edges }
}

/** The edges whose removal disconnects the graph (iterative Tarjan, parallel edges allowed). */
function bridgesOf(n: number, edges: Edge[], adj: number[][]): boolean[] {
  const isBridge = edges.map(() => false)
  const disc = new Array<number>(n).fill(-1), low = new Array<number>(n).fill(0)
  let time = 0
  for (let s = 0; s < n; s++) {
    if (disc[s] >= 0) continue
    const stack: { v: number; via: number; i: number }[] = [{ v: s, via: -1, i: 0 }]
    disc[s] = low[s] = time++
    while (stack.length) {
      const top = stack[stack.length - 1]
      if (top.i < adj[top.v].length) {
        const e = adj[top.v][top.i++]
        if (e === top.via) continue
        const u = edges[e].a === top.v ? edges[e].b : edges[e].a
        if (disc[u] < 0) { disc[u] = low[u] = time++; stack.push({ v: u, via: e, i: 0 }) }
        else low[top.v] = Math.min(low[top.v], disc[u])
      } else {
        stack.pop()
        if (stack.length) {
          const p = stack[stack.length - 1]
          low[p.v] = Math.min(low[p.v], low[top.v])
          if (low[top.v] > disc[p.v]) isBridge[top.via] = true
        }
      }
    }
  }
  return isBridge
}

/** Shortest paths (by length) from s, as the edge each node was reached by. */
function dijkstra(s: number, edges: Edge[], adj: number[][], within: Set<number>): { d: Map<number, number>; via: Map<number, number> } {
  const d = new Map<number, number>([[s, 0]]), via = new Map<number, number>(), done = new Set<number>()
  const open = [s]
  while (open.length) {
    let bi = 0
    for (let i = 1; i < open.length; i++) if (d.get(open[i])! < d.get(open[bi])!) bi = i
    const v = open.splice(bi, 1)[0]
    if (done.has(v)) continue
    done.add(v)
    for (const e of adj[v]) {
      const u = edges[e].a === v ? edges[e].b : edges[e].a
      if (!within.has(u)) continue
      const nd = d.get(v)! + edges[e].len
      if (nd < (d.get(u) ?? Infinity)) { d.set(u, nd); via.set(u, e); open.push(u) }
    }
  }
  return { d, via }
}

/**
 * The wall moves as continuous walks, one per connected wall, each down once and up once.
 * dist is the distance to the drawn outline, which says which side the wall is on; canLink
 * says whether a straight move cuts nothing the carve does not (cam/vcarveRuns linkTest).
 */
export function walkWall(moves: [Pt, Pt][], safeZ: number, dist: (x: number, y: number) => number, from: Pt | null, canLink: (a: Pt, b: Pt) => boolean = () => false): MotionSegment[] {
  if (!moves.length) return []
  const { nodes, edges } = buildGraph(moves)
  if (!edges.length) return []

  // The longest loop edge of each wall is cut in two at its middle: that is where its walk
  // starts and ends, on a plain stretch and never at a point.
  const adjOf = () => {
    const adj: number[][] = nodes.map(() => [])
    edges.forEach((e, i) => { adj[e.a].push(i); adj[e.b].push(i) })
    return adj
  }
  let adj = adjOf()
  let isBridge = bridgesOf(nodes.length, edges, adj)
  const comp = new Array<number>(nodes.length).fill(-1)
  const comps: number[][] = []
  for (let s = 0; s < nodes.length; s++) {
    if (comp[s] >= 0 || adj[s].length === 0) continue
    const list = [s]; comp[s] = comps.length
    for (let i = 0; i < list.length; i++) for (const e of adj[list[i]]) {
      const u = edges[e].a === list[i] ? edges[e].b : edges[e].a
      if (comp[u] < 0) { comp[u] = comps.length; list.push(u) }
    }
    comps.push(list)
  }
  const starts: number[] = []
  for (const list of comps) {
    let best = -1
    for (const v of list) for (const e of adj[v]) if (!isBridge[e] && (best < 0 || edges[e].len > edges[best].len)) best = e
    if (best < 0) { starts.push(-1); continue }
    const E = edges[best], A = nodes[E.a], B = nodes[E.b]
    nodes.push({ x: (A.x + B.x) / 2, y: (A.y + B.y) / 2, z: (A.z + B.z) / 2 })
    const m = nodes.length - 1
    comp.push(comp[E.a])
    edges.push({ a: m, b: E.b, flags: E.flags, len: E.len / 2 })
    edges[best] = { a: E.a, b: m, flags: E.flags, len: E.len / 2 }
    starts.push(m)
  }
  adj = adjOf()
  isBridge = bridgesOf(nodes.length, edges, adj)

  const other = (e: number, v: number) => (edges[e].a === v ? edges[e].b : edges[e].a)
  // How many times each edge is cut: a loop edge once, a branch out and back.
  const mult = edges.map((_, i) => (isBridge[i] ? 2 : 1))
  const used = edges.map(() => 0)
  const wallOnRight = (v: number, e: number): boolean => {
    const A = nodes[v], B = nodes[other(e, v)]
    const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy)
    if (L < 1e-9) return true
    const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, nx = dy / L * 0.05, ny = -dx / L * 0.05
    return dist(mx + nx, my + ny) < dist(mx - nx, my - ny)
  }

  const out: MotionSegment[] = []
  let at: Pt | null = from
  const order: number[] = []
  // Each wall in turn, nearest the tool first.
  const left = comps.map((_, i) => i)
  while (left.length) {
    let bi = 0
    if (at) {
      let bd = Infinity
      left.forEach((c, i) => {
        const s = starts[c] >= 0 ? starts[c] : comps[c][0]
        const d = Math.hypot(nodes[s].x - at!.x, nodes[s].y - at!.y)
        if (d < bd) { bd = d; bi = i }
      })
    }
    const c = left.splice(bi, 1)[0]
    order.push(c)
    const list = comps[c], within = new Set(list)
    let start = starts[c]
    if (start < 0) {
      // No loop: a tree of skeleton. Walk its longest stretch once, end to end, and every
      // branch off it out and back.
      const far = (s: number) => { const { d } = dijkstra(s, edges, adj, within); let b = s; for (const [k, v] of d) if (v > d.get(b)!) b = k; return b }
      const p = far(list[0]), q = far(p)
      const { via } = dijkstra(p, edges, adj, within)
      for (let v = q; v !== p; v = other(via.get(v)!, v)) mult[via.get(v)!] = 1
      start = p
    } else {
      // Loops joined so that some point has an odd number of loop edges (two loops sharing a
      // stretch): the shortest ways between those points are cut twice.
      const odd = list.filter((v) => adj[v].reduce((s, e) => s + mult[e], 0) % 2 === 1)
      while (odd.length >= 2) {
        const s = odd.shift()!
        const { d, via } = dijkstra(s, edges, adj, within)
        let bj = 0
        for (let j = 1; j < odd.length; j++) if ((d.get(odd[j]) ?? Infinity) < (d.get(odd[bj]) ?? Infinity)) bj = j
        const t = odd.splice(bj, 1)[0]
        for (let v = t; v !== s && via.has(v); v = other(via.get(v)!, v)) mult[via.get(v)!]++
      }
    }

    // If the tool stands at depth and cannot link to the seam, it may go in anywhere on a loop it
    // CAN link to: a re-entry from above is a mark of its own, worse than a seam off the straight.
    if (at && at.z < safeZ - 1e-9 && starts[c] >= 0 && !canLink(at, { ...nodes[start], rapid: false })) {
      const onLoop = list.filter((v) => adj[v].some((e) => !isBridge[e]))
        .map((v) => ({ v, d: Math.hypot(nodes[v].x - at!.x, nodes[v].y - at!.y) })).filter((q) => q.d <= 5)
        .sort((p, q) => p.d - q.d).slice(0, 40)
      const hit = onLoop.find((q) => canLink(at!, { ...nodes[q.v], rapid: false }))
      if (hit) start = hit.v
    }

    // Walk greedily, then splice in any part the walk passed by (Hierholzer).
    const walk = (v0: number, inEdge: number): number[] => {
      const steps: number[] = []
      let v = v0, prevE = inEdge
      for (;;) {
        let best = -1, bestP = Infinity
        for (const e of adj[v]) {
          if (used[e] >= mult[e]) continue
          const fresh = used[e] === 0
          let p: number
          if (isBridge[e] && mult[e] === 2) p = fresh && e !== prevE ? 0 : 4          // out first, back last
          else if (isBridge[e]) p = 3                                                 // a tree's way on
          else p = (wallOnRight(v, e) ? 1 : 2) + (e === prevE ? 0.5 : 0)              // round the loop
          if (p < bestP || (p === bestP && edges[e].len < edges[best].len)) { best = e; bestP = p }
        }
        if (best < 0) break
        used[best]++
        steps.push(best)
        prevE = best
        v = other(best, v)
      }
      return steps
    }
    // The tour as nodes visited, with the edge that arrived at each.
    let tour: { v: number; e: number }[] = [{ v: start, e: -1 }]
    const follow = (v: number, steps: number[]) => { const r: { v: number; e: number }[] = []; for (const e of steps) { v = other(e, v); r.push({ v, e }) } return r }
    tour.push(...follow(start, walk(start, -1)))
    for (let i = 0; i < tour.length; i++) {
      const { v, e } = tour[i]
      if (adj[v].some((x) => used[x] < mult[x])) {
        const sub = follow(v, walk(v, e))
        tour = [...tour.slice(0, i + 1), ...sub, ...tour.slice(i + 1)]
      }
    }
    // Onto the wall: straight across from where the tool stands if that cuts nothing the carve
    // does not (from the end of the clearing, across the floor it has just cut), else from above.
    const s0 = nodes[start]
    const s0p: Pt = { x: s0.x, y: s0.y, z: s0.z, rapid: false }
    if (at && at.z < safeZ - 1e-9 && canLink(at, s0p)) out.push({ ...s0p, rapid: false })
    else {
      if (at && at.z < safeZ - 1e-9) out.push({ x: at.x, y: at.y, z: safeZ, rapid: true })
      out.push({ x: s0.x, y: s0.y, z: safeZ, rapid: true })
      out.push({ ...s0p, rapid: false })
    }
    for (let i = 1; i < tour.length; i++) {
      const { v, e } = tour[i], n = nodes[v]
      const { x: _x, y: _y, z: _z, rapid: _r, ...flags } = edges[e].flags
      out.push({ ...flags, x: n.x, y: n.y, z: n.z, rapid: false })
    }
    const last = nodes[tour[tour.length - 1].v]
    at = { x: last.x, y: last.y, z: last.z, rapid: false }
  }
  if (at) out.push({ x: at.x, y: at.y, z: safeZ, rapid: true })
  return out
}
