// V-carve toolpath using the medial axis (Voronoi-based) algorithm from JSPoly.
//
// Pipeline:
//  1. Flatten path → polylines; classify into (outer, holes[]) regions.
//  2. Scale coordinates ×SCALE so JSPoly gets integer precision.
//  3. Compute medial axis via JSPoly.construct_medial_axis().
//  4. Prune noisy leaf branches that arise from curve discretization.
//  5. Build a graph of skeleton segments; traverse with a Dijkstra-based
//     Euler-path algorithm (ported from vcarve.js) to minimise rapid travel.
//  6. Convert each skeleton point: r (scaled radius) → Z depth by asking the tool
//     how far below the surface its tip sits when its profile is `r` wide there —
//     f(r) in cam/geom.ts — capped at maxDepth. For a V-bit that is the familiar
//     r/tan(halfAngle); a taper adds the ball on its tip, which is why a stroke
//     narrower than the taper comes out round-bottomed instead of pointed.

import { GeometryTooSmallError } from './errors'
import { classifySubpaths, centroidX, isVCutter, tipBallRadiusMM, vProfileHeightMM, vRadiusAtHeightMM } from './geom'
import { jspoly as JSPOLY } from './lib/jspoly.js'
// jspoly.js's internal methods reference `JSPoly` as a bare global (written for <script> context).
// In ES module scope it's never defined, so we pin it on globalThis once at import time.
;(globalThis as any).JSPoly = JSPOLY
import { flattenPath, splitSelfIntersecting, requireClosedSubpaths, ptSegDist, type Pt2 } from './pathFlattener'
import { addNote } from './notes'
import type { MotionSegment } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'
import { GridFrame, cellForCount } from './pocket/grid'
import { ClearanceField } from './pocket/clearance'
import { inDepthPasses, type DepthPasses } from './depthPasses'
import { outlineDistance } from './vcarveRuns'

const SCALE = 100 // 1 mm → 100 integer units; gives 0.01 mm precision for JSPoly

// ─── Public interface ─────────────────────────────────────────────────────────

export interface VCarveParams {
  angleDeg: number    // full included angle of the V-bit (e.g. 60)
  maxDepthMM: number
  islandDs: string[]  // additional paths treated as holes
  startNear?: { x: number; y: number }  // CNC mm — where the tool is before this operation
  zStartMM?: number   // male text inlay: shift the Z=0 plane down by this amount before computing depth
  safeHeightMM?: number
  /** Leave out the skeleton where it sits AT the depth cap (both ends of an edge at or past
   *  the cap's radius). For a carve whose cap is a floor something else traces: the exact-
   *  floor socket's wall band, whose skeleton runs along the floor's outline at the cap on
   *  every plain stretch of wall — exactly the line vFloorFinish laps (cam/inlay.ts). */
  skipCapped?: boolean
  /** With skipCapped: the wall band's FLOOR-SIDE edge. Given only when the floor past it is
   *  cleared by something else, so the skeleton beside it past the cap can go too. */
  bandFloorEdgeD?: string
  /** Cut in several passes, and/or with a finishing pass (cam/depthPasses). Absent = one. */
  passes?: DepthPasses
}

// ─── Internal types ───────────────────────────────────────────────────────────

interface Seg { point0: { x: number; y: number; radius: number }; point1: { x: number; y: number; radius: number } }
interface XY  { x: number; y: number }
interface GraphNode { id: string; x: number; y: number; r: number; connections: Set<string>; visited: boolean }
type Graph = Record<string, { node: string; weight: number }[]>
interface TPoint { x: number; y: number; r: number }

// ─── PriorityQueue (min-heap) ─────────────────────────────────────────────────

class PriorityQueue<V = string> {
  private values: { val: V; priority: number }[] = []
  get size() { return this.values.length }

  enqueue(val: V, priority: number) {
    this.values.push({ val, priority })
    this._bubbleUp()
  }

  dequeue() {
    if (!this.values.length) return null
    const min = this.values[0]
    const end = this.values.pop()!
    if (this.values.length) { this.values[0] = end; this._sinkDown() }
    return min
  }

  private _bubbleUp() {
    let idx = this.values.length - 1
    const el = this.values[idx]
    while (idx > 0) {
      const pIdx = Math.floor((idx - 1) / 2)
      const par = this.values[pIdx]
      if (el.priority >= par.priority) break
      this.values[pIdx] = el; this.values[idx] = par; idx = pIdx
    }
  }

  private _sinkDown() {
    let idx = 0
    const len = this.values.length
    const el = this.values[0]
    while (true) {
      const lIdx = 2 * idx + 1, rIdx = 2 * idx + 2
      let swap: number | null = null
      if (lIdx < len && this.values[lIdx].priority < el.priority) swap = lIdx
      if (rIdx < len) {
        const rp = this.values[rIdx].priority
        if ((swap === null && rp < el.priority) || (swap !== null && rp < this.values[lIdx].priority)) swap = rIdx
      }
      if (swap === null) break
      this.values[idx] = this.values[swap]; this.values[swap] = el; idx = swap
    }
  }
}

// ─── Graph utilities (ported from vcarve.js) ──────────────────────────────────

// The graph as numbers, built once per graph (it is never changed after buildGraph), so a
// search runs on typed arrays instead of string-keyed Maps. A traversal runs one search per
// hop — thousands on a large traced region — and the Maps were most of its time. Nodes are
// numbered in the graph's own key order and each node's edges kept in their order, and the
// queue compares priorities only, so the search visits, ties and returns exactly as before.
interface GraphIndex {
  ids: string[]
  index: Map<string, number>
  start: Int32Array      // edges of node i are [start[i], start[i + 1])
  to: Int32Array
  w: Float64Array
  dist: Float64Array
  pred: Int32Array
  seen: Int32Array       // dist/pred of node i are valid when seen[i] === stamp
  stamp: number
}
const graphIndexes = new WeakMap<Graph, GraphIndex>()
function indexOf(graph: Graph): GraphIndex {
  const hit = graphIndexes.get(graph)
  if (hit) return hit
  const ids = Object.keys(graph)
  const index = new Map(ids.map((id, i) => [id, i]))
  const start = new Int32Array(ids.length + 1)
  let m = 0
  for (let i = 0; i < ids.length; i++) { start[i] = m; m += graph[ids[i]].length }
  start[ids.length] = m
  const to = new Int32Array(m), w = new Float64Array(m)
  for (let i = 0, e = 0; i < ids.length; i++) for (const { node, weight } of graph[ids[i]]) { to[e] = index.get(node)!; w[e++] = weight }
  const gi: GraphIndex = { ids, index, start, to, w, dist: new Float64Array(ids.length), pred: new Int32Array(ids.length), seen: new Int32Array(ids.length), stamp: 0 }
  graphIndexes.set(graph, gi)
  return gi
}

function dijkstraToAnyTarget(graph: Graph, startNode: string, targetSet: Set<string>) {
  const g = indexOf(graph)
  const s = g.index.get(startNode)
  if (s === undefined) {
    // Not a node of the graph: only a start that is itself a target is reachable.
    return targetSet.has(startNode)
      ? { path: [startNode] as string[] | null, distance: 0, targetId: startNode as string | null }
      : { path: null as string[] | null, distance: Infinity, targetId: null as string | null }
  }
  const stamp = ++g.stamp
  const { dist, pred, seen, ids, start, to, w } = g
  const at = (i: number) => (seen[i] === stamp ? dist[i] : Infinity)
  const pq = new PriorityQueue<number>()
  seen[s] = stamp; dist[s] = 0; pred[s] = -1
  pq.enqueue(s, 0)

  while (pq.size) {
    const { val: cur, priority: curDist } = pq.dequeue()!
    if (targetSet.has(ids[cur])) {
      // Walk the predecessor chain back to the start. Every reached node but the start has a
      // predecessor, so the chain always ends there.
      const path: string[] = []
      for (let c = cur; c !== -1; c = pred[c]) path.push(ids[c])
      path.reverse()
      return { path: path as string[] | null, distance: dist[cur], targetId: ids[cur] as string | null }
    }
    if (curDist > at(cur)) continue
    for (let e = start[cur]; e < start[cur + 1]; e++) {
      const node = to[e]
      const nd = curDist + w[e]
      if (nd < at(node)) {
        seen[node] = stamp; dist[node] = nd; pred[node] = cur; pq.enqueue(node, nd)
      }
    }
  }

  return { path: null as string[] | null, distance: Infinity, targetId: null as string | null }
}

function nodeKey(x: number, y: number): string {
  return `${x.toFixed(1)},${y.toFixed(1)}`
}

function buildGraph(segs: Seg[]): { nodeMap: Map<string, GraphNode>; graph: Graph } {
  const nodeMap = new Map<string, GraphNode>()
  const graph: Graph = {}

  for (const seg of segs) {
    const k0 = nodeKey(seg.point0.x, seg.point0.y)
    const k1 = nodeKey(seg.point1.x, seg.point1.y)

    if (!nodeMap.has(k0)) {
      nodeMap.set(k0, { id: k0, x: seg.point0.x, y: seg.point0.y, r: seg.point0.radius, connections: new Set(), visited: false })
      graph[k0] = []
    }
    if (!nodeMap.has(k1)) {
      nodeMap.set(k1, { id: k1, x: seg.point1.x, y: seg.point1.y, r: seg.point1.radius, connections: new Set(), visited: false })
      graph[k1] = []
    }

    if (k0 !== k1) {
      const n0 = nodeMap.get(k0)!, n1 = nodeMap.get(k1)!
      if (!n0.connections.has(k1)) {
        n0.connections.add(k1); n1.connections.add(k0)
        const dist = Math.hypot(n0.x - n1.x, n0.y - n1.y)
        graph[k0].push({ node: k1, weight: dist })
        graph[k1].push({ node: k0, weight: dist })
      }
    }
  }

  return { nodeMap, graph }
}

function findNearestNode(nodeMap: Map<string, GraphNode>, refX: number, refY: number): GraphNode | null {
  let min = Infinity, start: GraphNode | null = null
  nodeMap.forEach(p => {
    const d = Math.hypot(p.x - refX, p.y - refY)
    if (d < min) { min = d; start = p }
  })
  return start
}

// The unvisited node nearest a point, found on a grid instead of by scanning every node:
// once a traversal runs out of leaves it asks this on EVERY hop, and the full scan was most
// of a large region's traversal. Same answer as findClosestUnvisited — the nearest by the
// same distance, ties to the node first in nodeMap order. Visited nodes are dropped from
// their cell as the search meets them (nothing is un-visited within one traversal).
class UnvisitedGrid {
  private readonly g: GridFrame
  private readonly buckets: number[][]
  constructor(private readonly nodes: GraphNode[]) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const p of nodes) { if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y }
    this.g = new GridFrame(minX, minY, maxX, maxY, cellForCount(Math.max(maxX - minX, maxY - minY), nodes.length))
    this.buckets = Array.from({ length: this.g.cols * this.g.rows }, () => [] as number[])
    nodes.forEach((p, i) => this.buckets[this.g.row(p.y) * this.g.cols + this.g.col(p.x)].push(i))
  }
  closest(cur: GraphNode): GraphNode | null {
    const g = this.g
    const cx = g.col(cur.x), cy = g.row(cur.y)
    let best = Infinity, bestI = -1
    const visit = (cell: number) => {
      const b = this.buckets[cell]
      let w = 0
      for (let k = 0; k < b.length; k++) {
        const i = b[k], p = this.nodes[i]
        if (p.visited) continue
        b[w++] = i
        if (p.id === cur.id) continue
        const d = Math.hypot(p.x - cur.x, p.y - cur.y)
        if (d < best || (d === best && i < bestI)) { best = d; bestI = i }
      }
      b.length = w
    }
    for (let r = 0, maxRing = g.maxRing; r <= maxRing; r++) {
      // Anything in ring r is at least (r − 1) cells away: strictly farther, so no tie either.
      if (bestI >= 0 && (r - 1) * g.cell > best) break
      g.forRing(cx, cy, r, visit)
    }
    return bestI >= 0 ? this.nodes[bestI] : null
  }
}


// `leaves` is every node of degree 1, in nodeMap order — degree never changes during a
// traversal, so it is listed once instead of rescanning every node at every hop.
function findTargetNodes(leaves: GraphNode[], unvisited: UnvisitedGrid, cur: GraphNode): GraphNode[] {
  const targets: GraphNode[] = []
  for (const p of leaves) if (!p.visited) targets.push(p)
  if (targets.length === 0) {
    const fallback = unvisited.closest(cur)
    if (fallback) targets.push(fallback)
  }
  return targets
}

function findClosestTarget(curId: string, nodeMap: Map<string, GraphNode>, graph: Graph, leaves: GraphNode[], unvisited: UnvisitedGrid) {
  const curNode = nodeMap.get(curId)!
  const targets = findTargetNodes(leaves, unvisited, curNode)
  if (!targets.length) return { target: null, path: null }

  const targetSet = new Set(targets.map(t => t.id))
  const result = dijkstraToAnyTarget(graph, curId, targetSet)
  if (!result.path || !result.targetId) return { target: null, path: null }
  return { target: nodeMap.get(result.targetId) ?? null, path: result.path }
}

function findStartNodes(nodeMap: Map<string, GraphNode>, refX = 0, refY = 0): GraphNode[] {
  const starts: GraphNode[] = []
  nodeMap.forEach(n => { if (n.connections.size === 1) starts.push(n) })

  if (!starts.length) {
    // No leaf nodes (closed loops like O) — start from the node nearest to the entry position
    const fallback = findNearestNode(nodeMap, refX, refY)
    return fallback ? [fallback] : []
  }

  if (starts.length <= 4) return starts

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  starts.forEach(n => {
    minX = Math.min(minX, n.x); minY = Math.min(minY, n.y)
    maxX = Math.max(maxX, n.x); maxY = Math.max(maxY, n.y)
  })
  const corners = [
    { x: minX, y: minY }, { x: maxX, y: minY },
    { x: minX, y: maxY }, { x: maxX, y: maxY },
  ]
  const seen = new Set<string>()
  const result: GraphNode[] = []
  for (const corner of corners) {
    let best: GraphNode | null = null, bestD = Infinity
    for (const n of starts) {
      const d = Math.hypot(n.x - corner.x, n.y - corner.y)
      if (d < bestD) { bestD = d; best = n }
    }
    if (best && !seen.has(best.id)) { seen.add(best.id); result.push(best) }
  }
  return result
}

function makeEdgeKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`
}

function findPossiblePath(
  nodeMap: Map<string, GraphNode>,
  graph: Graph,
  startNode: GraphNode,
): { toolpath: TPoint[]; travelDistance: number } {
  nodeMap.forEach(n => { n.visited = false })
  const leaves: GraphNode[] = []
  nodeMap.forEach(n => { if (n.connections.size === 1) leaves.push(n) })
  const unvisited = new UnvisitedGrid([...nodeMap.values()])

  const toolpath: TPoint[] = []
  const traversed = new Set<string>()
  let travel = 0
  let node = startNode

  node.visited = true
  toolpath.push({ x: node.x, y: node.y, r: node.r })

  let result = findClosestTarget(node.id, nodeMap, graph, leaves, unvisited)

  while (result.target && result.path && result.path.length > 1) {
    const path = result.path
    let prevId = node.id
    for (let i = 1; i < path.length; i++) {
      const next = nodeMap.get(path[i])!
      next.visited = true
      travel += Math.hypot(next.x - node.x, next.y - node.y)
      toolpath.push({ x: next.x, y: next.y, r: next.r })
      traversed.add(makeEdgeKey(prevId, path[i]))
      prevId = path[i]
      node = next
    }
    result = findClosestTarget(node.id, nodeMap, graph, leaves, unvisited)
  }

  // Second pass: cover any edges not yet traversed (handles loops/cycles).
  const untraversed = new Map<string, { from: string; to: string }>()
  nodeMap.forEach((n, key) => {
    n.connections.forEach(connId => {
      const ek = makeEdgeKey(key, connId)
      if (!traversed.has(ek) && !untraversed.has(ek)) untraversed.set(ek, { from: key, to: connId })
    })
  })

  // The nodes with an untraversed edge, kept up to date as edges are taken rather than
  // rebuilt from every untraversed edge on each step (O(E²) over the sweep).
  const endpoints = new Set<string>()
  const openAt = new Map<string, number>()
  const open = (id: string) => { openAt.set(id, (openAt.get(id) ?? 0) + 1); endpoints.add(id) }
  const close = (id: string) => { const c = openAt.get(id)! - 1; openAt.set(id, c); if (c === 0) endpoints.delete(id) }
  for (const { from, to } of untraversed.values()) { open(from); open(to) }
  const take = (ek: string) => {
    const e = untraversed.get(ek)
    if (!e) return
    untraversed.delete(ek)
    close(e.from); close(e.to)
  }

  while (untraversed.size > 0) {

    if (!endpoints.has(node.id)) {
      const nav = dijkstraToAnyTarget(graph, node.id, endpoints)
      if (!nav.path || nav.path.length < 2) break
      for (let i = 1; i < nav.path.length; i++) {
        const nxt = nodeMap.get(nav.path[i])!
        const ek = makeEdgeKey(nav.path[i - 1], nav.path[i])
        toolpath.push({ x: nxt.x, y: nxt.y, r: nxt.r })
        traversed.add(ek); take(ek)
        travel += Math.hypot(nxt.x - node.x, nxt.y - node.y)
        node = nxt
      }
    }

    let advanced = false
    for (const connId of node.connections) {
      const ek = makeEdgeKey(node.id, connId)
      if (untraversed.has(ek)) {
        const far = nodeMap.get(connId)!
        toolpath.push({ x: far.x, y: far.y, r: far.r })
        traversed.add(ek); take(ek)
        travel += Math.hypot(far.x - node.x, far.y - node.y)
        node = far
        advanced = true
        break
      }
    }
    if (!advanced) continue
  }

  return { toolpath, travelDistance: travel }
}

// entrySX/entrySY are in scaled units (mm × SCALE)
function findBestPath(segs: Seg[], entrySX = 0, entrySY = 0): TPoint[] {
  if (!segs.length) return []
  const { nodeMap, graph } = buildGraph(segs)
  const startNodes = findStartNodes(nodeMap, entrySX, entrySY)

  let bestPath: TPoint[] = []
  let bestCost = Infinity
  for (const startNode of startNodes) {
    const entryDist = Math.hypot(startNode.x - entrySX, startNode.y - entrySY)
    const { toolpath, travelDistance } = findPossiblePath(nodeMap, graph, startNode)
    const totalCost = travelDistance + entryDist
    if (totalCost < bestCost) { bestCost = totalCost; bestPath = toolpath }
  }
  return bestPath
}

// THE SKELETON OF ONE REGION NEED NOT BE ONE PIECE. JSPoly's filter angle drops the
// near-tangent edges, and that can cut a region's medial axis in two. `findBestPath`
// walks only the component it starts in — its leaf search and its sweep of leftover
// edges both go by shortest path through the graph, and neither can reach a piece the
// graph does not connect — so every other piece was silently never cut. Each component
// is walked on its own here, nearest first, with a lift between them like the lift
// between regions. A single component takes exactly the road it always did.
function connectedComponents(segs: Seg[]): Seg[][] {
  const parent = new Map<string, string>()
  const find = (k: string): string => {
    let r = k
    while (parent.get(r) !== r) r = parent.get(r)!
    let c = k
    while (c !== r) { const n = parent.get(c)!; parent.set(c, r); c = n }
    return r
  }
  const keys = segs.map((sg) => [nodeKey(sg.point0.x, sg.point0.y), nodeKey(sg.point1.x, sg.point1.y)] as const)
  for (const [a, b] of keys) {
    if (!parent.has(a)) parent.set(a, a)
    if (!parent.has(b)) parent.set(b, b)
    const ra = find(a), rb = find(b)
    if (ra !== rb) parent.set(ra, rb)
  }
  const byRoot = new Map<string, Seg[]>()
  segs.forEach((sg, i) => {
    const r = find(keys[i][0])
    const list = byRoot.get(r)
    if (list) list.push(sg); else byRoot.set(r, [sg])
  })
  return [...byRoot.values()]
}

// entrySX/entrySY are in scaled units (mm × SCALE). One toolpath per connected piece of
// the skeleton, in cutting order.
function findBestPaths(segs: Seg[], entrySX = 0, entrySY = 0): TPoint[][] {
  const comps = connectedComponents(segs)
  if (comps.length <= 1) {
    const only = findBestPath(segs, entrySX, entrySY)
    return only.length ? [only] : []
  }
  const out: TPoint[][] = []
  let cx = entrySX, cy = entrySY
  const left = comps.slice()
  while (left.length > 0) {
    let bi = 0, bd = Infinity
    left.forEach((c, i) => {
      for (const sg of c) {
        for (const pt of [sg.point0, sg.point1]) {
          const d = Math.hypot(pt.x - cx, pt.y - cy)
          if (d < bd) { bd = d; bi = i }
        }
      }
    })
    const [comp] = left.splice(bi, 1)
    const path = findBestPath(comp, cx, cy)
    // A piece that is a single point (a zero-length segment on its own) has nothing to
    // cut along, and plunging there would only drill a cone into the middle of the shape.
    if (path.length < 2) continue
    out.push(path)
    const last = path[path.length - 1]
    cx = last.x; cy = last.y
  }
  return out
}

/** Test hook: the traversal as the generator runs it. */
export const __vcarveTraverse = (segs: Seg[], entrySX = 0, entrySY = 0): TPoint[][] =>
  findBestPaths(segs, entrySX, entrySY)

// ─── The medial axis, checked ─────────────────────────────────────────────────

// JSPoly rounds its input to whole units (0.01 mm) and needs outlines that do not touch or
// cross once rounded. Given one that does it raises no error: it invents points. A wall
// band's floor outline came out of Clipper as the real ring and two specks 0.005 mm across
// sharing a vertex with it; rounded, the specks were lines lying over the ring, and the
// V-bit was sent 257 mm off the stock at full depth. Where a shape stands decides how it
// rounds, so one copy of a logo in four had it. Hence both halves here:
//
//  - the rings are handed over rounded, with repeated points and specks taken out;
//  - whatever comes back is CHECKED against the walls, and nothing that fails is cut.

/** A ring rounded as JSPoly will round it, without the points that then repeat. */
function roundedRing(ring: XY[]): XY[] {
  const out: XY[] = []
  for (const p of ring) {
    const x = Math.round(p.x), y = Math.round(p.y)
    const prev = out[out.length - 1]
    if (!prev || prev.x !== x || prev.y !== y) out.push({ x, y })
  }
  while (out.length > 1 && out[0].x === out[out.length - 1].x && out[0].y === out[out.length - 1].y) out.pop()
  return out
}

/** A hole smaller than this encloses nothing a bit could leave standing: 0.05 × 0.05 mm. */
const SPECK_AREA = (0.05 * SCALE) ** 2
const ringArea = (r: XY[]) => Math.abs(r.reduce((a, p, i) => {
  const n = r[(i + 1) % r.length]
  return a + p.x * n.y - n.x * p.y
}, 0)) / 2

/** How far a skeleton may stray from its own claim: well over the rounding and the chords of
 *  its parabolas, well under anything that shows in a cut. */
const SKELETON_TOL = 0.05 * SCALE

/**
 * The skeleton segments that are what they say: inside the region, and never nearer a wall
 * than their radius allows. The second is exact (the radius runs linearly along a segment)
 * and is what catches a stray — to leave the region it has to cross a wall.
 */
function soundSegments(segs: Seg[], outer: XY[], holes: XY[][]): Seg[] {
  const field = new ClearanceField([outer, ...holes].map((r, i) => ({ pts: r.map((p): Pt2 => [p.x, p.y]), keepInside: i === 0 })))
  const inside = (p: XY) => field.containsPoint([p.x, p.y])
  const firm: Seg[] = [], out: Seg[] = []
  for (const s of segs) {
    const [a, b] = s.point0.radius <= s.point1.radius ? [s.point0, s.point1] : [s.point1, s.point0]
    if (!Number.isFinite(a.x + a.y + a.radius + b.x + b.y + b.radius)) continue
    if (a.radius > SKELETON_TOL) {
      if (field.isClear([a.x, a.y], [b.x, b.y], a.radius - SKELETON_TOL)) firm.push(s)
      continue
    }
    // Running out to the wall itself (a corner), where the near end has no clearance to
    // check: the far half has, and the far end has to be inside.
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, r: (a.radius + b.radius) / 2 }
    if (b.radius <= SKELETON_TOL
      ? Math.hypot(b.x - a.x, b.y - a.y) < SCALE
      : inside(b) && field.isClear([m.x, m.y], [b.x, b.y], Math.max(0, m.r - SKELETON_TOL))) out.push(s)
  }
  // A piece that crosses no wall is all on one side of them, so one point speaks for it.
  for (const piece of connectedComponents(firm)) if (inside(piece[0].point0)) pushAllSegs(out, piece)
  return out.length === segs.length ? segs : out
}
/** Test hook. */
export const __soundSegments = soundSegments
const pushAllSegs = (to: Seg[], from: Seg[]) => { for (const s of from) to.push(s) }

// Where the outline sits on the rounding grid is what decides whether it goes wrong, so a
// second try is the same outline moved by a fraction of a unit (under 0.005 mm).
const NUDGES: XY[] = [{ x: 0, y: 0 }, { x: 0.37, y: 0.41 }, { x: -0.29, y: 0.23 }, { x: 0.13, y: -0.47 }]

function medialAxis(outer: XY[], holes: XY[][]): Seg[] {
  let best: Seg[] = [], bestLost = Infinity, error: unknown = null
  for (const n of NUDGES) {
    const move = (r: XY[]) => roundedRing(r.map((p) => ({ x: p.x + n.x, y: p.y + n.y })))
    const o = move(outer)
    const hs = holes.map(move).filter((h) => h.length >= 3 && ringArea(h) >= SPECK_AREA)
    if (o.length < 3) continue
    let segs: Seg[]
    try {
      segs = JSPOLY.construct_medial_axis(
        o, hs,
        0.1,              // discretize threshold
        2,                // CENTRAL_ANGLE method
        7 * Math.PI / 8, // filtering angle (exclude near-tangent edges)
      )
    } catch (e) { error = e; continue }
    const sound = soundSegments(segs, o, hs)
    const lost = segs.length - sound.length
    if (segs.length && lost < bestLost) {
      const back = (p: Seg['point0']) => ({ ...p, x: p.x - n.x, y: p.y - n.y })
      best = n.x || n.y ? sound.map((s) => ({ point0: back(s.point0), point1: back(s.point1) })) : sound
      bestLost = lost
    }
    if (bestLost === 0) break
  }
  if (!best.length && error) throw error
  if (best.length && bestLost > 0) addNote({ kind: 'region-skipped', short: 'V-carve left out part of an area it could not trace' })
  return best
}

// ─── Branch pruning (ported from toolPath.js) ────────────────────────────────

// Removes noisy short branches produced by curve discretization.
// Leaf endpoints with a very small radius that sit near short outline segments
// (indicating a curve rather than a sharp corner) are pruned back to the nearest junction.
//
// A leaf is only noise when the outline is locally *smooth* — short segments alone
// don't prove that: genuine corners between two curves (Roboto lowercase terminals,
// j/y tail tips) also adjoin short flattened segments. A real corner has a large
// tangent break at its vertex, while flattening noise on a smooth curve stays small.
// The break must be measured over a ±TURN_WINDOW arc-length window, not one vertex
// pair: font outlines contain near-duplicate vertices (Bézier joins) that split a
// corner's angle across two vertices — Roboto 't' reads 15° at a single vertex but
// 94° over the window, while smooth-curve windows stay under 17°.
const SHARP_CORNER_TURN = 25 * Math.PI / 180
const TURN_WINDOW = 0.15 * SCALE

// Direction change of the outline across vertex vi, measured between the points
// ±window arc length away along the ring (0 = straight through).
function windowTurnAt(ring: XY[], vi: number, window: number): number {
  const dir = (step: 1 | -1): XY | null => {
    const n = ring.length
    const v = ring[vi]
    let acc = 0
    let prev = v
    for (let s = 1; s <= n; s++) {
      const p = ring[(((vi + step * s) % n) + n) % n]
      acc += Math.hypot(p.x - prev.x, p.y - prev.y)
      prev = p
      if (acc >= window) return { x: p.x - v.x, y: p.y - v.y }
    }
    return null
  }
  const din = dir(-1), dout = dir(1)
  if (!din || !dout) return 0
  const a1 = Math.atan2(-din.y, -din.x) // incoming direction (window point → vertex)
  const a2 = Math.atan2(dout.y, dout.x)
  let t = Math.abs(a2 - a1)
  if (t > Math.PI) t = 2 * Math.PI - t
  return t
}

/** Test hook: switch the containment pruning off, to compare the carve with and without it. */
let containmentPruning = true
export const __setContainmentPruning = (on: boolean) => { containmentPruning = on }

function pruneNoisyBranches(segs: Seg[], path: XY[], holes: XY[][], maxRadius: number, capR = Infinity): Seg[] {
  const outlines = [path, ...holes]
  const { nodeMap } = buildGraph(segs)

  const leafsToCheck: { key: string; x: number; y: number }[] = []
  nodeMap.forEach((n, key) => {
    if (n.connections.size === 1 && n.r < maxRadius * 0.1) leafsToCheck.push({ key, x: n.x, y: n.y })
  })

  const minSegLength = maxRadius * 0.8
  const pruneKeys = new Set<string>()

  for (const leaf of leafsToCheck) {
    let bestDist = Infinity, bestSegLen = 0
    let bestOutline: XY[] | null = null, bestIdx = -1

    for (const outline of outlines) {
      const nVerts = outline.length
      for (let pi = 0; pi < nVerts - 1; pi++) {
        const p1 = outline[pi], p2 = outline[(pi + 1) % nVerts]
        const d1 = Math.hypot(leaf.x - p1.x, leaf.y - p1.y)
        const d2 = Math.hypot(leaf.x - p2.x, leaf.y - p2.y)

        if (Math.min(d1, d2) < bestDist) {
          bestDist = Math.min(d1, d2)
          const closestIdx = d1 < d2 ? pi : (pi + 1) % nVerts
          const prev = outline[(closestIdx - 1 + nVerts) % nVerts]
          const curr = outline[closestIdx]
          const next = outline[(closestIdx + 1) % nVerts]
          const len1 = Math.hypot(curr.x - prev.x, curr.y - prev.y)
          const len2 = Math.hypot(next.x - curr.x, next.y - curr.y)
          bestSegLen = Math.max(len1, len2)
          bestOutline = outline
          bestIdx = closestIdx
        }
      }
    }

    const turn = bestOutline ? windowTurnAt(bestOutline, bestIdx, TURN_WINDOW) : 0
    if (turn < SHARP_CORNER_TURN && bestSegLen < minSegLength) pruneKeys.add(leaf.key)
  }

  const segByNode: Record<string, number[]> = {}
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]
    const k0 = nodeKey(s.point0.x, s.point0.y)
    const k1 = nodeKey(s.point1.x, s.point1.y)
    ;(segByNode[k0] ??= []).push(i)
    ;(segByNode[k1] ??= []).push(i)
  }

  // Walk inward from each noise leaf and cut the chain back to the nearest JUNCTION.
  //
  // The walk is staged, not applied as it goes, because a chain is only a *branch* when
  // something else carries on past its far end. Reaching another leaf instead means the
  // walk has traversed the whole connected component: on a simple shape — a leaf, a petal,
  // an oval — the medial axis is one unbranched chain from tip to tip with no junction
  // anywhere, so applying the removal deletes the entire toolpath for that shape. That is
  // what "pruneNoisyBranches removed all segments" was, and where a shape survived it did
  // so with a stub of spine and a fraction of its depth (scratch/verror.fkam: 4 of 17
  // traced leaf shapes, three carving 1.4–1.8 mm deep instead of the full 3 mm).
  //
  // Genuine discretization noise is unaffected: a noise spur hangs OFF the spine, so its
  // walk ends at the junction where it meets it and still prunes.
  //
  // Bounded by length as well, because "ends at a junction" is not enough on its own. A
  // shape whose axis forks near one tip gives the walk a junction to stop at only after it
  // has run the entire spine, so a misjudged tip took 56 of 60 segments with it and left
  // the fork — a 2 mm stub carving 1.6 mm deep on a 10 mm shape. Noise is by definition a
  // small part of what it is noise on: a flattening spur is a fraction of a percent of the
  // axis, so a quarter is an order of magnitude of headroom and still far below anything
  // load-bearing.
  const MAX_PRUNE_FRACTION = 0.25
  const segLen = (s: Seg) => Math.hypot(s.point1.x - s.point0.x, s.point1.y - s.point0.y)
  const totalLen = segs.reduce((a, s) => a + segLen(s), 0)

  // A BRANCH WHOSE CUT THE JUNCTION ALREADY MAKES IS DEAD WEIGHT, whatever reaches it.
  // The rule above only sees leaves that touch the outline (r ≈ 0). JSPoly's near-tangent
  // filter (the 7π/8 passed to construct_medial_axis) cuts the branch toward a vertex of a
  // gently curving wall off PART WAY, leaving a stub that stops 0.3–1 mm short of the wall
  // with a radius far above the noise threshold — on a flat-bottomed V-carve's wall band
  // that was a tick every flattened vertex along every curve (99 on one region of
  // scratch/logotest), each a plunge out and back that cuts nothing.
  //
  // The test is exact, not a heuristic: the tool at a skeleton point (c, r) carves a cone
  // whose rim is the disc (c, r), and if disc (c1, r1) lies inside disc (c0, r0) — that is
  // |c1 − c0| + r1 ≤ r0 — the cone at c1 lies inside the cone at c0 (triangle inequality,
  // and for a taper because its profile is convex and increasing). Along an edge both c and
  // r run linearly, so containment at the nodes covers every point between them. So a leaf
  // chain whose every node's disc sits inside the JUNCTION's disc (within CONTAINED_TOL)
  // adds at most that much to the cut, and removing it loses nothing more. The radius is
  // the one the bit actually CUTS at, min(r, capR): past the depth cap the tool rides at
  // the cap and its rim is capR whatever the skeleton's r says. Using r there called a
  // branch into a wide region's middle covered by a junction that never cut that wide,
  // and the plain V-carve of scratch/logotest lost up to 1.17 mm of depth.
  const CONTAINED_TOL = 0.01 * SCALE
  const containKeys = new Set<string>()
  if (containmentPruning) nodeMap.forEach((n, key) => { if (n.connections.size === 1 && !pruneKeys.has(key)) containKeys.add(key) })
  if (!pruneKeys.size && !containKeys.size) return segs

  const removeSet = new Set<number>()
  for (const startKey of [...pruneKeys, ...containKeys]) {
    const byContainment = containKeys.has(startKey)
    const chain: number[] = []
    const chainNodes: GraphNode[] = []
    const staged = new Set<number>()
    let current = startKey
    let currentNode = nodeMap.get(current)
    let reachedJunction = false
    while (currentNode && currentNode.connections.size <= 2) {
      chainNodes.push(currentNode)
      const segIndices = segByNode[current]
      if (!segIndices) break
      let nextKey: string | null = null
      for (const si of segIndices) {
        if (!removeSet.has(si) && !staged.has(si)) {
          staged.add(si)
          chain.push(si)
          const seg = segs[si]
          const k0 = nodeKey(seg.point0.x, seg.point0.y)
          const k1 = nodeKey(seg.point1.x, seg.point1.y)
          nextKey = k0 === current ? k1 : k0
        }
      }
      if (!nextKey) break
      current = nextKey
      currentNode = nodeMap.get(current)
      if (currentNode && currentNode.connections.size > 2) { reachedJunction = true; break }
    }
    if (byContainment) {
      const j = reachedJunction ? currentNode : undefined
      const rj = Math.min(j?.r ?? 0, capR)
      if (!j || !chainNodes.every((n) => Math.hypot(n.x - j.x, n.y - j.y) + Math.min(n.r, capR) <= rj + CONTAINED_TOL)) continue
    }
    const chainLen = chain.reduce((a, si) => a + segLen(segs[si]), 0)
    if (reachedJunction && chainLen <= totalLen * MAX_PRUNE_FRACTION) {
      for (const si of chain) removeSet.add(si)
    }
  }

  return segs.filter((_, i) => !removeSet.has(i))
}

// ─── Public entry point ───────────────────────────────────────────────────────

export async function generateVCarve(
  d: string,
  tool: Tool,
  params: VCarveParams,
): Promise<MotionSegment[]> {
  if (!isVCutter(tool)) throw new Error('V-Carve requires a V-bit tool')

  const halfAngle = (params.angleDeg / 2) * (Math.PI / 180)
  const tanHalfAngle = Math.tan(halfAngle)
  if (tanHalfAngle < 1e-6) throw new Error('Invalid V-bit angle')

  // The ball ground on a taper's tip; 0 for a V-bit, which then reduces every
  // formula below to exactly the cone laws this file has always used.
  const tipR = tipBallRadiusMM(tool)
  // Depth below the surface at a skeleton point of clearance radius `rScaled`.
  const depthAtRadius = (rScaled: number) => vProfileHeightMM(rScaled / SCALE, tanHalfAngle, tipR)

  // Maximum tool radius in scaled units (used for pruning thresholds)
  const maxRadiusScaled = vRadiusAtHeightMM(params.maxDepthMM, tanHalfAngle, tipR) * SCALE

  // A v-carve cuts the MEDIAL AXIS of a region — the ridge equidistant from its walls —
  // so it needs walls on every side. An open path has none, and closing it implicitly
  // carves the medial axis of a shape that was never drawn.
  const flat = flattenPath(d, 0.05)
  requireClosedSubpaths(flat, {
    cut: 'a V-carve',
    remedy: 'Close the path, or use a centerline profile with the V-bit to cut a groove along it.',
  })
  const allSubpathsPt2 = splitSelfIntersecting(flat)
  if (!allSubpathsPt2.length) throw new GeometryTooSmallError('No geometry found in path')

  const islandPt2: Pt2[][] = []
  for (const iD of params.islandDs) {
    const islandFlat = flattenPath(iD, 0.05)
    requireClosedSubpaths(islandFlat, {
      cut: 'a V-carve', noun: 'Island path',
      remedy: 'Close the path, or take it out of the islands.',
    })
    for (const sub of splitSelfIntersecting(islandFlat)) {
      if (sub.length >= 3) islandPt2.push(sub)
    }
  }

  const regions = classifySubpaths([...allSubpathsPt2, ...islandPt2])
  // Sort regions left-to-right by centroid X so text cuts in reading order
  regions.sort((a, b) => centroidX(a.outer) - centroidX(b.outer))

  // Current cutter position in scaled units — used to pick the best start node per region
  let curSX = (params.startNear?.x ?? 0) * SCALE
  let curSY = (params.startNear?.y ?? 0) * SCALE

  const zStart = params.zStartMM ?? 0
  const safeZ = params.safeHeightMM ?? 5

  const segs: MotionSegment[] = []

  const zAtRadius = (rScaled: number) => -Math.min(zStart + depthAtRadius(rScaled), params.maxDepthMM)

  // A RUN THAT CROSSES THE DEPTH CAP IS TWO RUNS. The machine drives Z linearly between the
  // two points emitted for a medial edge, and that is exact for a V-bit only while both ends
  // are on the r/tan law. Clamp the far end to the cap and the straight line from the near
  // end to it runs SHALLOWER than the law the whole way — at the 90° corner of a capped
  // inlay socket the wall came out 0.5 mm proud for 2 mm along the diagonal, which is wood
  // the plug lands on. (The inlay used to cap its wall carves at 2.5× the socket depth to
  // keep the cap out of reach of every edge, and paid for it with a V-groove cut below the
  // floor all round.) So the edge is split where its radius reaches the cap's: on the law up
  // to there, flat at the cap after. An edge that never crosses it is untouched.
  const capRScaled = vRadiusAtHeightMM(Math.max(0, params.maxDepthMM - zStart), tanHalfAngle, tipR) * SCALE

  // Z ALONG A MEDIAL EDGE IS NOT A STRAIGHT LINE FOR A TAPER, and the machine interpolates
  // it as one. A V-bit's depth law r/tanθ is linear in the clearance radius, and the radius
  // runs linearly along a medial edge, so the two emitted endpoints describe the whole move
  // exactly. A taper's law is an ARC wherever the bit is riding its tip ball — and f is
  // convex, so the straight chord across that arc runs DEEPER than the profile, and deeper
  // means WIDER. The small radii that put the tool on its ball are exactly the ones at
  // sharp corners, so the whole error collects there: a 5°/side taper with a 1 mm tip cut
  // 0.18–0.37 mm outside the shape at the point of a star, a wedge and an L, where the
  // same shapes came out exact with a V-bit.
  //
  // So bisect the move until the chord follows the profile. The test is in CUT WIDTH, not
  // in Z: near the tip the profile is nearly flat, where a Z error of a few microns is a
  // wide miss. Both `r` and XY run linearly along the edge, so the midpoint of a run is an
  // honest sample of it. Gated on tipR — a V-bit inserts nothing and its output is
  // unchanged, byte for byte.
  // Bisection alone is not enough, because it only samples the MIDDLE of a run. The ball
  // arc lives at radii below `kneeR` and that can be a few percent of a long medial edge —
  // on a 60 mm wedge the midpoint error read 0.0075 mm, under tolerance, while the first
  // 3 % of the move was cutting 0.4 mm outside the shape. So split each run at the knee
  // first: what is left either side is the smooth arc or the straight cone, and on those
  // the midpoint IS representative.
  const CHORD_TOL_MM = 0.01
  const MAX_BISECT = 10
  const widthAtZ = (z: number) => vRadiusAtHeightMM(-z, tanHalfAngle, tipR)
  const kneeRScaled = (tipR / Math.sqrt(1 + tanHalfAngle * tanHalfAngle)) * SCALE   // r·cosθ

  function emitRun(a: TPoint, za: number, b: TPoint, zb: number, out: MotionSegment[]) {
    const lo = Math.min(a.r, b.r), hi = Math.max(a.r, b.r)
    if (lo < kneeRScaled && kneeRScaled < hi) {
      const t = (kneeRScaled - a.r) / (b.r - a.r)
      const knee: TPoint = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), r: kneeRScaled }
      const zk = zAtRadius(kneeRScaled)
      refineRun(a, za, knee, zk, out, 0)
      out.push({ x: knee.x / SCALE, y: knee.y / SCALE, z: zk, rapid: false })
      refineRun(knee, zk, b, zb, out, 0)
    } else {
      refineRun(a, za, b, zb, out, 0)
    }
  }

  function refineRun(a: TPoint, za: number, b: TPoint, zb: number, out: MotionSegment[], depth: number) {
    if (depth >= MAX_BISECT) return
    const mr = (a.r + b.r) / 2
    const zTrue = zAtRadius(mr)
    // Where both ends are already at max depth this is 0 and the run stops splitting.
    if (Math.abs(widthAtZ((za + zb) / 2) - widthAtZ(zTrue)) <= CHORD_TOL_MM) return
    const mid: TPoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, r: mr }
    refineRun(a, za, mid, zTrue, out, depth + 1)
    out.push({ x: mid.x / SCALE, y: mid.y / SCALE, z: zTrue, rapid: false })
    refineRun(mid, zTrue, b, zb, out, depth + 1)
  }

  // flattenPath adds a closing duplicate for Z paths (first === last).
  // JSPoly expects an open polygon ring — strip the duplicate if present.
  const toScaledXY = (pts: Pt2[]): XY[] => {
    let out = pts.map(([x, y]) => ({ x: x * SCALE, y: y * SCALE }))
    if (out.length > 1) {
      const f = out[0], l = out[out.length - 1]
      if (Math.abs(f.x - l.x) < 0.5 && Math.abs(f.y - l.y) < 0.5) out = out.slice(0, -1)
    }
    return out
  }

  const floorEdges = params.skipCapped && params.bandFloorEdgeD
    ? flattenPath(params.bandFloorEdgeD, 0.05).map(toScaledXY).filter((r) => r.length >= 3) : []

  let skippedRegions = 0
  for (const { outer, holes } of regions) {
    const scaledOuter = toScaledXY(outer)
    const scaledHoles = holes.map(toScaledXY)

    if (scaledOuter.length < 3) continue

    let jsSegs: Seg[] = []
    try {
      jsSegs = medialAxis(scaledOuter, scaledHoles)
    } catch (e) {
      console.error('JSPoly medial axis error:', e)
      skippedRegions++
      continue
    }
    if (!jsSegs.length) {
      console.warn('JSPoly returned no segments for region', scaledOuter.length, 'pts')
      skippedRegions++
      continue
    }

    jsSegs = pruneNoisyBranches(jsSegs, scaledOuter, scaledHoles, maxRadiusScaled, capRScaled)
    if (!jsSegs.length) {
      console.warn('pruneNoisyBranches removed all segments')
      skippedRegions++
      continue
    }

    // Both ends AT the cap's radius: the tip rides on the floor's outline there, which the
    // caller laps anyway (see skipCapped). Only AT it — 0.005 mm either side, for the
    // skeleton's own rounding. Further in (r past the cap) the skeleton runs down the middle
    // of a floor too narrow for a band, and that line is floor clearing nothing else does:
    // dropping it too left a 0.16 mm ridge down a narrow logo stroke, and with the V-bit's
    // floor loops off, 1.9 mm of stock.
    //
    // BUT PAST THE CAP BESIDE THE BAND'S FLOOR EDGE IS A CORNER, not a narrow floor. Where the
    // band is wider than a corner's radius its inner edge pinches to a point, and the skeleton
    // bows in round it, past the cap: a 90° bit 2 mm deep left 13 such stubs on a logo with
    // 2.4 mm corners (a 60° bit none), each its own plunge into floor the loops clear. A
    // narrow floor has no band edge beside it — both its nearest edges are walls — so the
    // distance to that edge tells the two apart.
    if (params.skipCapped) {
      const tol = 0.01 * SCALE
      const onOutline = (r: number) => Math.abs(r - capRScaled) <= tol
      const besideFloor = (s: Seg) => {
        if (!floorEdges.length || Math.min(s.point0.radius, s.point1.radius) < capRScaled - tol) return false
        const x = (s.point0.x + s.point1.x) / 2, y = (s.point0.y + s.point1.y) / 2
        const reach = (s.point0.radius + s.point1.radius) / 2 + 0.02 * SCALE
        return floorEdges.some((ring) => ring.some((a, i) => {
          const b = ring[(i + 1) % ring.length]
          return ptSegDist(x, y, a.x, a.y, b.x, b.y) <= reach
        }))
      }
      const kept: Seg[] = [], dropped: Seg[] = []
      for (const s of jsSegs) ((onOutline(s.point0.radius) && onOutline(s.point1.radius)) || besideFloor(s) ? dropped : kept).push(s)
      jsSegs = kept
      // What hung off a dropped stub is left as a crumb of its own: a spoke toward a vertex of
      // the corner's chords. It goes when the floor finish already cuts it. Short of the cap
      // that is the disc test of pruneNoisyBranches, against the points where the skeleton
      // crosses the floor's outline — the lap rides through every one. Past the cap it is
      // floor, and the loops clear it: allowed only close beside what was dropped, so a
      // narrow floor running on from a corner keeps its line. A spur out to a sharp corner is
      // in no disc at the cap, and stays.
      if (floorEdges.length && kept.length && dropped.length) {
        const lap: XY[] = []
        for (const { point0: a, point1: b } of [...kept, ...dropped]) {
          for (const p of [a, b]) if (onOutline(p.radius)) lap.push(p)
          if ((a.radius - capRScaled) * (b.radius - capRScaled) < 0) {
            const t = (capRScaled - a.radius) / (b.radius - a.radius)
            lap.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) })
          }
        }
        const gone = dropped.flatMap((s) => [s.point0, s.point1])
        const within = (p: XY, pts: XY[], d: number) => pts.some((q) => Math.hypot(p.x - q.x, p.y - q.y) <= d)
        const covered = (p: Seg['point0']) => p.radius >= capRScaled - tol
          ? within(p, gone, 0.25 * capRScaled)
          : within(p, lap, capRScaled - p.radius + 0.02 * SCALE)
        jsSegs = connectedComponents(kept).filter((c) => !c.every((s) => covered(s.point0) && covered(s.point1))).flat()
      }
      if (!jsSegs.length) continue
    }

    // THE RADIUS IS NOT ALWAYS LINEAR ALONG A MEDIAL EDGE. Between two walls it is, and two
    // points describe the edge exactly. Between a wall and a corner of the shape (a parabola,
    // chorded) or two corners (the mouth of a narrow channel) it is CONVEX, so the straight
    // move between the ends runs deeper — wider — than the clearance in its middle: ~0.1 mm
    // past the corners at a 1 mm channel's mouth. The clearance can be measured exactly (the
    // distance to the drawn outline), so an edge whose middle the chord overshoots by more than
    // the tolerance, in cut width, is bisected at the true radius until it does not.
    const regionDist = outlineDistance([outer, ...holes])
    const capRMM = capRScaled / SCALE
    const followRadius = (a: TPoint, b: TPoint, out: TPoint[], depth: number) => {
      if (depth >= MAX_BISECT) return
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2
      const rTrue = regionDist(mx / SCALE, my / SCALE)
      const rLin = (a.r + b.r) / 2 / SCALE
      if (Math.min(rLin, capRMM) - Math.min(rTrue, capRMM) <= CHORD_TOL_MM) return
      const mid: TPoint = { x: mx, y: my, r: rTrue * SCALE }
      followRadius(a, mid, out, depth + 1)
      out.push(mid)
      followRadius(mid, b, out, depth + 1)
    }

    for (const path of findBestPaths(jsSegs, curSX, curSY)) {
      const toolpath: TPoint[] = [path[0]]
      for (let i = 1; i < path.length; i++) { followRadius(path[i - 1], path[i], toolpath, 0); toolpath.push(path[i]) }
      const first = toolpath[0]
      const firstZ = zAtRadius(first.r)

      segs.push({ x: first.x / SCALE, y: first.y / SCALE, z: safeZ, rapid: true })
      segs.push({ x: first.x / SCALE, y: first.y / SCALE, z: firstZ, rapid: false })

      let prev = first, prevZ = firstZ
      for (let i = 1; i < toolpath.length; i++) {
        const pt = toolpath[i]
        const z = zAtRadius(pt.r)
        if ((prev.r - capRScaled) * (pt.r - capRScaled) < 0) {
          const t = (capRScaled - prev.r) / (pt.r - prev.r)
          const cap: TPoint = { x: prev.x + t * (pt.x - prev.x), y: prev.y + t * (pt.y - prev.y), r: capRScaled }
          const zc = zAtRadius(capRScaled)
          if (tipR > 0) emitRun(prev, prevZ, cap, zc, segs)
          segs.push({ x: cap.x / SCALE, y: cap.y / SCALE, z: zc, rapid: false })
          prev = cap; prevZ = zc
        }
        // The machine drives Z linearly between the points we emit. For a V-bit that is
        // exact; for a taper it is not, and the error lands on sharp corners — see
        // refineRun. Nothing is inserted for a V-bit.
        if (tipR > 0) emitRun(prev, prevZ, pt, z, segs)
        segs.push({ x: pt.x / SCALE, y: pt.y / SCALE, z, rapid: false })
        prev = pt; prevZ = z
      }

      const last = toolpath[toolpath.length - 1]
      segs.push({ x: last.x / SCALE, y: last.y / SCALE, z: safeZ, rapid: true })

      // Update current position to this piece's exit for the next one's start selection
      curSX = last.x
      curSY = last.y
    }
  }

  if (!segs.length) throw new GeometryTooSmallError('Could not compute V-Carve medial axis — check that the selected path is a closed shape')
  // A region skipped above is uncut — a letter missing from a word — and until now only
  // the console said so. Every region failing is the error just above; some failing is
  // a note the user sees (cam/notes.ts).
  if (skippedRegions > 0) {
    addNote({ kind: 'region-skipped', short: `V-carve skipped ${skippedRegions} of ${regions.length} areas` })
  }

  return inDepthPasses(segs, params.passes, -zStart, safeZ)
}
