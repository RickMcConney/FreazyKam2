// Bridges ("holding strips" in the UI): short strips of a nested sheet that no through-cut
// crosses at full depth, joining the parts into one network that hangs on the sheet's edge.
//
// Tabs belong to ONE part and hold it to whatever is beside it — which on a tight nest is
// waste the neighbouring cuts have already cut loose, so the part and its "holder" fly off
// together. What keeps a part in place is a chain of material out to the edge of the sheet,
// and a BRIDGE is that chain made on purpose: every profile or trochoidal that gets down to
// one lifts to its top while it crosses it. The top stands a fixed height off the STOCK's
// bottom (profile.ts `holdTopZ`), so a shallow cut — a label — passes over untouched, and a
// cut to an onion skin is held. INSIDE cuts lift too: a large hole's SLUG is held to its part
// by strips running into it (`planSlugStrips`), the one job tabs were otherwise still needed
// for. A strip of the network never reaches a hole's cut — it goes OVERLAP_MM into its part.
//
// THE NETWORK (`planBridges`). Strips used to be whole lines across the sheet, and a line pays
// for every part it passes through, not only the ones it is there to hold: busy sheets took
// dozens. Now each strip is a JOIN between two neighbouring parts, or a part and the sheet's
// edge, laid square across the gap between them:
//   - Candidates come from points along every part's outline: the NEAREST other outline (or
//     sheet edge), wherever that direction is square to the part's own edge. The nearest
//     point is square to the far outline too, and nothing else lies between the two — so a
//     join is two short square crossings, never a slant or a run along an edge.
//   - A spanning forest of the cheapest joins (Kruskal) hangs every part on the frame — not
//     by a join each, by a chain of parts and joins.
//   - Then each part takes joins until it has `count` of them (the Tabs form's count), each
//     well apart from the part's others, so a long part is held at two stations and not
//     pivoting about one.
//   - The frame is one node for connectivity, but a network meeting it on only one side
//     takes a join to a second side when one is on offer.
// A join's length costs nothing: across open stock it lifts no cut at all.
//
// A toolpath is held off the bridges AFTER it is generated (`clampToBridges`): every move
// is clipped against each strip grown by the cutter's radius, and what lies inside is raised
// to the bridge's top. The cutter's edge must stay out of the strip, so its CENTRE must stay
// out of the grown strip — exact for any shape and any crossing angle, and blind to how the
// moves were made. Lift RANGES worked out along the cut path, the way tabs are, were tried
// first and each generator's own moves found a way past them: the plunge at a loop's start,
// a ramp descending into a strip, an open stroke's first point, a trochoidal loop swinging
// off its guide.
//
// Pure, so it runs in the worker and under the node tests.
import { flattenPath, ptSegDist } from './pathFlattener'
import { pointInPolygon, arcLengths } from './geom'
import { filletSpans } from './fillets'
import type { MotionSegment } from '../store/toolpathStore'
import { cellOfPoint, cellOffset, cellKey, type Cell } from './sheets'
import { tabRampShape, tabRampReachMM, type TabRamp, type RampShape } from './tabRamp'

/** One strip: its centreline from (x1, y1) to (x2, y2). `manual`: placed or moved BY HAND
 *  (click-to-place, a drag) — Apply re-lays the network round it and never replaces it. */
export interface BridgeLine { x1: number; y1: number; x2: number; y2: number; manual?: true }

/** Distance from (x, y) to a holding strip's centre line. */
export const distToBridgeLine = (x: number, y: number, l: Pick<BridgeLine, 'x1' | 'y1' | 'x2' | 'y2'>): number =>
  ptSegDist(x, y, l.x1, l.y1, l.x2, l.y2)

export interface BridgeSet {
  lines: BridgeLine[]
  /** How wide each strip is. */
  widthMM: number
  /** How high it stands above the bottom of the cut — a tab's height. */
  heightMM: number
  /** The parts it was placed for: what its chip selects, and what Place re-places over. */
  pathIds: string[]
  /** RAMP over the strips (cam/tabRamp), degrees from horizontal: a profile climbs onto each
   *  strip and back down instead of lifting straight up. Absent = square. A setting of the
   *  strips, as a tab's ramp is of the tab (tabStore `rampDeg`). */
  rampDeg?: number
}

export const BRIDGE_DEFAULTS = { widthMM: 5, heightMM: 2, count: 2 }

/** A stored bridge set read back safely — null when it is absent or has no lines. A line
 *  saved as a whole-sheet axis line (`axis`, `at`, `from`, `to`) reads as that segment. */
export function normalizeBridges(raw: unknown): BridgeSet | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
  const fin = (...v: unknown[]) => v.every((x) => typeof x === 'number' && Number.isFinite(x))
  const lines = (Array.isArray(r.lines) ? r.lines : []).flatMap((l): BridgeLine[] => {
    if (!l || typeof l !== 'object') return []
    const o = l as Record<string, number | string>
    if (fin(o.x1, o.y1, o.x2, o.y2)) return [{ x1: +o.x1, y1: +o.y1, x2: +o.x2, y2: +o.y2, ...((o.manual as unknown) === true ? { manual: true as const } : {}) }]
    if ((o.axis === 'x' || o.axis === 'y') && fin(o.at, o.from, o.to)) {
      return [o.axis === 'x' ? { x1: +o.at, y1: +o.from, x2: +o.at, y2: +o.to } : { x1: +o.from, y1: +o.at, x2: +o.to, y2: +o.at }]
    }
    return []
  })
  if (lines.length === 0) return null
  return {
    lines,
    widthMM: Math.max(0.5, num(r.widthMM, BRIDGE_DEFAULTS.widthMM)),
    heightMM: Math.max(0.1, num(r.heightMM, BRIDGE_DEFAULTS.heightMM)),
    pathIds: Array.isArray(r.pathIds) ? r.pathIds.filter((v): v is string => typeof v === 'string') : [],
    ...(typeof r.rampDeg === 'number' && r.rampDeg > 0 && r.rampDeg < 89 ? { rampDeg: r.rampDeg } : {}),
  }
}

/** What placement needs beyond the parts. */
export interface BridgePlacement {
  /** Joins each part should have — its tab count. */
  count: number
  /** How far the cutter reaches past its centre, for how near a join may sit to another. */
  toolRadiusMM: number
  widthMM: number
}

/** Where a join meets the frame, or the part at its far end. */
export type JoinEnd = { part: number } | { side: 'left' | 'right' | 'bottom' | 'top' }

/** One join of the network: its strip, the part it starts on, and what it reaches. */
export interface Join { line: BridgeLine; a: number; b: JoinEnd; gapMM: number; sheet: string }

// Sampling along each outline for candidate joins, how square a join must leave its part,
// how far a join may reach, and how far apart two joins on one part must stand (as a share
// of the part's larger dimension) — halved, then dropped, when a part cannot get its count.
const SAMPLE_MM = 3
const SAMPLES_PER_RING = 24
const SQUARE_COS = Math.sin(15 * Math.PI / 180)
export const MAX_JOIN_MM = 60
const SPREAD = 0.5
// How far a strip reaches into each part past the outline — the cut beside the outline is
// inside the strip whatever the gap, and the clamp grows it by the cutter besides.
export const OVERLAP_MM = 1
// How far a join to the frame reaches out from its part (see planBridges).
export const FRAME_STUB_MM = 20

// A CORNER is where the outline turns by more than CORNER_DEG within CORNER_WINDOW_MM either
// side of a vertex. Measured over a window, not vertex to vertex, so it does not depend on
// how finely the outline was flattened: at 0.25 mm a 3 mm fillet turns 47° per facet and
// would read as a corner by its facets, though over 1 mm it turns 38°. A tight bend between
// straighter stretches is a corner too, all the way round it (cam/fillets).
const CORNER_DEG = 40
const CORNER_WINDOW_MM = 1

/**
 * The corners of one flattened ring (see CORNER_DEG), a rounded one as points along its bend. A join whose strip lands on one holds
 * the part by a point, lifts the cut round a turn, and leaves a tab to trim that wraps the
 * corner — so the network keeps joins off them (`cornerClearMM`).
 */
export function ringCorners(r: [number, number][]): [number, number][] {
  const n = r.length
  const closed = n > 2 && Math.hypot(r[0][0] - r[n - 1][0], r[0][1] - r[n - 1][1]) < 1e-6
  const m = closed ? n - 1 : n
  if (m < 3) return []
  const at = (i: number) => r[((i % m) + m) % m]
  const cos = Math.cos(CORNER_DEG * Math.PI / 180)
  // The point `w` mm from vertex i along the outline, going `dir` (±1).
  const along = (i: number, dir: 1 | -1, w: number): [number, number] | null => {
    let left = w, j = i
    for (let k = 0; k < m; k++) {
      const nj = j + dir
      if (!closed && (nj < 0 || nj >= m)) return null
      const a = at(j), b = at(nj)
      const l = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (l >= left) { const u = left / l; return [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])] }
      left -= l; j = nj
    }
    return null
  }
  const out: [number, number][] = []
  for (let i = closed ? 0 : 1; i < (closed ? m : m - 1); i++) {
    const p = at(i), b = along(i, -1, CORNER_WINDOW_MM), f = along(i, 1, CORNER_WINDOW_MM)
    if (!b || !f) continue
    const ax = p[0] - b[0], ay = p[1] - b[1], bx = f[0] - p[0], by = f[1] - p[1]
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by)
    if (la < 1e-9 || lb < 1e-9) continue
    if ((ax * bx + ay * by) / (la * lb) < cos) out.push(p)
  }
  const spans = filletSpans(r)
  if (spans.length > 0) {
    const { lens, total } = arcLengths(r)
    for (const [s0, s1] of spans) {
      const steps = Math.max(1, Math.ceil((s1 - s0) / CORNER_WINDOW_MM))
      for (let k = 0; k <= steps; k++) out.push(pointOn(r, lens, (s0 + (k / steps) * (s1 - s0)) % total))
    }
  }
  return out
}

/** The point `s` mm along a polyline whose arc lengths are `cum`. */
function pointOn(r: [number, number][], cum: number[], s: number): [number, number] {
  let i = 0
  while (i < r.length - 2 && cum[i + 1] < s) i++
  const l = cum[i + 1] - cum[i], u = l > 0 ? (s - cum[i]) / l : 0
  return [r[i][0] + u * (r[i + 1][0] - r[i][0]), r[i][1] + u * (r[i + 1][1] - r[i][1])]
}

/**
 * Where a part's `count` joins SHOULD go: spots spread evenly the way tabs are, so a
 * rectangle asked for eight gets two a side rather than three on one side and one on
 * another. The outer outline is split into its RUNS — the stretches between corners
 * (`ringCorners`), or the whole loop for a curve with none — and the count is shared among
 * them by the square root of their usable length (the run less `clearMM` at each corner end):
 * a long side takes a little more than a short one, never three to one, and the short ends of
 * a long thin part take none at all. Largest remainder, so the shares add up to `count`.
 * Within a run its share is evenly spaced (two or fewer in all are spread apart instead —
 * see below). A run too short to hold one clear of its corners
 * takes none — unless no run can, when the corners are ignored (a part that small is held at
 * its corners, as the network's last tier allows).
 * Each spot carries `r`, half the spacing on its run: how near a join must land to fill it.
 */
export function targetSpots(rings: [number, number][][], count: number, clearMM: number): { x: number; y: number; r: number }[] {
  if (count <= 0) return []
  type Run = { ring: [number, number][]; cum: number[]; len: number; s0: number; s1: number; use: number }
  const runs: Run[] = []
  for (const r0 of rings) {
    const r = r0.slice()
    if (r.length < 3) continue
    if (Math.hypot(r[0][0] - r[r.length - 1][0], r[0][1] - r[r.length - 1][1]) > 1e-6) r.push(r[0])
    const { lens: cum, total: len } = arcLengths(r)
    if (len < 1e-6) continue
    // Corner positions as arc length along the ring.
    const cs = ringCorners(r).map(([cx, cy]) => {
      let best = 0, bd = Infinity
      for (let i = 0; i < r.length - 1; i++) {
        const l = cum[i + 1] - cum[i]
        if (l <= 0) continue
        const u = Math.max(0, Math.min(1, ((cx - r[i][0]) * (r[i + 1][0] - r[i][0]) + (cy - r[i][1]) * (r[i + 1][1] - r[i][1])) / (l * l)))
        const d = Math.hypot(r[i][0] + u * (r[i + 1][0] - r[i][0]) - cx, r[i][1] + u * (r[i + 1][1] - r[i][1]) - cy)
        if (d < bd - 1e-9) { bd = d; best = cum[i] + u * l }
      }
      return best
    }).sort((a, b) => a - b)
    // Corners within a window of each other are one corner (a tight curve reads as several).
    // Each as the stretch it covers, a rounded corner's points running on into one.
    const merged: [number, number][] = []
    for (const c of cs) {
      const last = merged[merged.length - 1]
      if (last && c - last[1] <= 2) last[1] = c
      else merged.push([c, c])
    }
    if (merged.length > 1 && merged[0][0] + len - merged[merged.length - 1][1] <= 2) {
      merged[0][0] = merged.pop()![0] - len
    }
    if (merged.length === 0) { runs.push({ ring: r, cum, len, s0: 0, s1: len, use: len }); continue }
    for (let i = 0; i < merged.length; i++) {
      const s0 = merged[i][1], s1 = i + 1 < merged.length ? merged[i + 1][0] : merged[0][0] + len
      runs.push({ ring: r, cum, len, s0: s0 + clearMM, s1: s1 - clearMM, use: s1 - s0 - 2 * clearMM })
    }
  }
  let usable = runs.filter((u) => u.use > 0)
  if (usable.length === 0) {
    // Too small for any spot clear of its corners: spread over the runs whole.
    usable = runs.map((u) => ({ ...u, s0: u.s0 - clearMM, s1: u.s1 + clearMM, use: u.s1 - u.s0 + 2 * clearMM })).filter((u) => u.use > 0)
  }
  if (usable.length === 0) return []
  const w = usable.map((u) => Math.sqrt(u.use)), W = w.reduce((a, b) => a + b, 0)
  const exact = w.map((x) => (count * x) / W)
  const share = exact.map(Math.floor)
  let left = count - share.reduce((a, b) => a + b, 0)
  // Largest remainder; ties to the longer run, then the earlier.
  const order = exact.map((_, i) => i).sort((a, b) => (exact[b] - share[b]) - (exact[a] - share[a]) || usable[b].use - usable[a].use || a - b)
  for (const i of order) { if (left <= 0) break; share[i]++; left-- }
  const at = (u: Run, f: number): [number, number] => {
    const s = ((u.s0 + f * u.use) % u.len + u.len) % u.len
    let lo = 0
    while (lo < u.cum.length - 2 && u.cum[lo + 1] < s) lo++
    const a = u.ring[lo], b = u.ring[lo + 1], l = u.cum[lo + 1] - u.cum[lo]
    const t = l > 0 ? (s - u.cum[lo]) / l : 0
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
  }
  // Where along its run each spot sits, as a fraction: evenly spaced, centred.
  const frac: number[][] = share.map((k) => Array.from({ length: k }, (_, j) => (j + 0.5) / k))
  // TWO JOINS OR FEWER: as far apart as their runs allow. Centred on a thin part's two long
  // sides they are one station twice, and the part pivots about it — held at both ends of a
  // diagonal it cannot. (With three or more, centred spots already surround the part.)
  if (count <= 2) {
    const solo = share.map((k, i) => (k === 1 ? i : -1)).filter((i) => i >= 0)
    for (let round = 0; round < 4 && solo.length > 1; round++) {
      for (const i of solo) {
        const others = solo.filter((o) => o !== i).map((o) => at(usable[o], frac[o][0]))
        let bestF = frac[i][0], bestD = -1
        for (let f = 0; f <= 1 + 1e-9; f += 1 / Math.max(1, Math.ceil(usable[i].use))) {
          const [x, y] = at(usable[i], f)
          const d = Math.min(...others.map(([ox, oy]) => Math.hypot(ox - x, oy - y)))
          if (d > bestD + 1e-9) { bestD = d; bestF = f }
        }
        frac[i][0] = bestF
      }
    }
  }
  const out: { x: number; y: number; r: number }[] = []
  usable.forEach((u, i) => {
    const k = share[i]
    for (const f of frac[i]) { const [x, y] = at(u, f); out.push({ x, y, r: u.use / (2 * k) }) }
  })
  return out
}

/** How far a join must stand off a corner: half the strip, the cutter beside it, and 1 mm —
 *  the stretch of the cut the strip lifts, plus room, as a tab is kept off one. */
export const cornerClearMM = (widthMM: number, toolRadiusMM: number) => widthMM / 2 + toolRadiusMM + 1

export const nearCorner = (corners: [number, number][], x: number, y: number, clearMM: number) =>
  corners.some(([cx, cy]) => Math.hypot(cx - x, cy - y) < clearMM)

// The least distance between segments p→q and a→b.
function segSegDist(px: number, py: number, qx: number, qy: number, ax: number, ay: number, bx: number, by: number): number {
  const d1 = (qx - px) * (ay - py) - (qy - py) * (ax - px), d2 = (qx - px) * (by - py) - (qy - py) * (bx - px)
  const d3 = (bx - ax) * (py - ay) - (by - ay) * (px - ax), d4 = (bx - ax) * (qy - ay) - (by - ay) * (qx - ax)
  if (d1 * d2 < 0 && d3 * d4 < 0) return 0
  const toSeg = (x: number, y: number, ux: number, uy: number, vx: number, vy: number) => {
    const dx = vx - ux, dy = vy - uy, l2 = dx * dx + dy * dy
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ux) * dx + (y - uy) * dy) / l2)) : 0
    return Math.hypot(x - ux - t * dx, y - uy - t * dy)
  }
  return Math.min(toSeg(px, py, ax, ay, bx, by), toSeg(qx, qy, ax, ay, bx, by), toSeg(ax, ay, px, py, qx, qy), toSeg(bx, by, px, py, qx, qy))
}

type Seg = { ax: number; ay: number; bx: number; by: number; owner: number }

/**
 * The bridge network for `parts` (see the header), sheet by sheet. Each join records the
 * part it starts on and the part or frame side it reaches — what the tests check the
 * network by; `placeBridges` is just its strips.
 */
export function planBridges(
  parts: { id: string; d: string }[], stock: { widthMM: number; heightMM: number },
  opts: BridgePlacement = { count: BRIDGE_DEFAULTS.count, toolRadiusMM: 3.175 / 2, widthMM: BRIDGE_DEFAULTS.widthMM },
): Join[] {
  type Part = { index: number; rings: [number, number][][]; size: number; corners: [number, number][] }
  const bySheet = new Map<string, { cell: Cell; parts: Part[] }>()
  parts.forEach((p, index) => {
    const rings = flattenPath(p.d, 0.25).filter((r) => r.length >= 2) as [number, number][][]
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const r of rings) for (const [x, y] of r) {
      if (x < minX) minX = x; if (x > maxX) maxX = x
      if (y < minY) minY = y; if (y > maxY) maxY = y
    }
    if (!(maxX > minX) && !(maxY > minY)) return
    const cell = cellOfPoint((minX + maxX) / 2, (minY + maxY) / 2, stock)
    const key = cellKey(cell)
    let s = bySheet.get(key)
    if (!s) { s = { cell, parts: [] }; bySheet.set(key, s) }
    // Corners of the OUTER outline only — no join starts from a hole (see candidatesFrom).
    const corners = rings.filter((r) => !rings.some((o) => o !== r && pointInPolygon(r[0][0], r[0][1], o))).flatMap(ringCorners)
    s.parts.push({ index, rings, size: Math.max(maxX - minX, maxY - minY), corners })
  })

  const joins: Join[] = []
  for (const [sheet, { cell, parts: sheetParts }] of bySheet) {
    const o = cellOffset(cell, stock)
    const X0 = o.x, Y0 = o.y, X1 = o.x + stock.widthMM, Y1 = o.y + stock.heightMM
    const SIDES = ['left', 'right', 'bottom', 'top'] as const
    // Every outline and the four sheet edges, in a grid of cells for nearest-point queries.
    // A side is owner -1 … -4.
    const segs: Seg[] = []
    sheetParts.forEach((p, k) => {
      for (const r of p.rings) for (let i = 1; i < r.length; i++) segs.push({ ax: r[i - 1][0], ay: r[i - 1][1], bx: r[i][0], by: r[i][1], owner: k })
    })
    segs.push({ ax: X0, ay: Y0, bx: X0, by: Y1, owner: -1 }, { ax: X1, ay: Y0, bx: X1, by: Y1, owner: -2 },
      { ax: X0, ay: Y0, bx: X1, by: Y0, owner: -3 }, { ax: X0, ay: Y1, bx: X1, by: Y1, owner: -4 })
    const CELL = 4
    const CONE_TAN = Math.tan(Math.asin(SQUARE_COS))
    const seenAt = new Int32Array(segs.length + 4)
    let queries = 0
    const grid = new Map<string, number[]>()
    const cellKeyOf = (i: number, j: number) => `${i},${j}`
    segs.forEach((sg, si) => {
      const i0 = Math.floor(Math.min(sg.ax, sg.bx) / CELL), i1 = Math.floor(Math.max(sg.ax, sg.bx) / CELL)
      const j0 = Math.floor(Math.min(sg.ay, sg.by) / CELL), j1 = Math.floor(Math.max(sg.ay, sg.by) / CELL)
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const k = cellKeyOf(i, j); const l = grid.get(k); if (l) l.push(si); else grid.set(k, [si])
      }
    })
    // The nearest point IN FRONT of (x, y) — within SQUARE_COS of the outward normal (nx, ny)
    // — on anything but part `self`, out to MAX_JOIN_MM. Only a segment's perpendicular foot
    // counts, so the join meets the far outline square as well. (Searching every direction
    // found the part on the far side of `self`, through `self` itself.)
    const nearest = (x: number, y: number, self: number, nx: number, ny: number, reach = MAX_JOIN_MM) => {
      let best: { d: number; x: number; y: number; owner: number } | null = null
      const ci = Math.floor(x / CELL), cj = Math.floor(y / CELL)
      const query = ++queries
      for (let ring = 0; ring * CELL <= reach + CELL; ring++) {
        if (best && (ring - 1) * CELL > best.d) break
        for (let i = ci - ring; i <= ci + ring; i++) for (let j = cj - ring; j <= cj + ring; j++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== ring) continue
          // Only cells that can hold something in front of the edge: a cell's centre more
          // than a cell's half-diagonal off the search cone holds nothing in it.
          if (ring > 1) {
            const vx = (i + 0.5) * CELL - x, vy = (j + 0.5) * CELL - y, dist = Math.hypot(vx, vy)
            const ahead = vx * nx + vy * ny, aside = Math.abs(vx * ny - vy * nx)
            if (ahead < -CELL || aside > ahead * CONE_TAN + CELL * 0.75 + 1e-9 && dist > 0) continue
          }
          for (const si of grid.get(cellKeyOf(i, j)) ?? []) {
            if (seenAt[si] === query) continue
            seenAt[si] = query
            const sg = segs[si]
            if (sg.owner === self) continue
            const dx = sg.bx - sg.ax, dy = sg.by - sg.ay, l2 = dx * dx + dy * dy
            if (l2 === 0) continue
            const u = ((x - sg.ax) * dx + (y - sg.ay) * dy) / l2
            if (u < 0 || u > 1) continue
            const px = sg.ax + u * dx, py = sg.ay + u * dy, d = Math.hypot(x - px, y - py)
            if (d > reach || (best && d >= best.d)) continue
            if (d > 1e-6 && ((px - x) * nx + (py - y) * ny) / d < Math.cos(Math.asin(SQUARE_COS))) continue
            best = { d, x: px, y: py, owner: sg.owner }
          }
        }
      }
      return best
    }
    // The frame side (x, y) faces along its outward normal (nx, ny), within the cone, and the
    // foot of the perpendicular on it — or null.
    const COS = Math.cos(Math.asin(SQUARE_COS))
    const frameAhead = (x: number, y: number, nx: number, ny: number) => {
      const hits = [
        -nx >= COS && y >= Y0 && y <= Y1 ? { d: x - X0, x: X0, y, owner: -1 } : null,
        nx >= COS && y >= Y0 && y <= Y1 ? { d: X1 - x, x: X1, y, owner: -2 } : null,
        -ny >= COS && x >= X0 && x <= X1 ? { d: y - Y0, x, y: Y0, owner: -3 } : null,
        ny >= COS && x >= X0 && x <= X1 ? { d: Y1 - y, x, y: Y1, owner: -4 } : null,
      ].filter((h): h is { d: number; x: number; y: number; owner: number } => !!h && h.d >= 0)
      return hits.sort((p, q) => p.d - q.d)[0] ?? null
    }
    // Whether the strip p→q would lift any cut but those of parts `a` and `b`: whether any
    // other outline crosses it or comes within `stripReach` of it. Crossing was all it asked
    // once, and a join out to the frame ran ALONGSIDE a neighbour's edge, a few mm off, and
    // lifted that cut the whole way — a long tab on a part it was not joining. The frame's own
    // edges are not cuts.
    const stripReach = opts.widthMM / 2 + 2 * opts.toolRadiusMM
    const blocked = (px: number, py: number, qx: number, qy: number, a: number, b: number) => {
      const i0 = Math.floor((Math.min(px, qx) - stripReach) / CELL), i1 = Math.floor((Math.max(px, qx) + stripReach) / CELL)
      const j0 = Math.floor((Math.min(py, qy) - stripReach) / CELL), j1 = Math.floor((Math.max(py, qy) + stripReach) / CELL)
      const query = ++queries
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        for (const si of grid.get(cellKeyOf(i, j)) ?? []) {
          if (seenAt[si] === query) continue
          seenAt[si] = query
          const sg = segs[si]
          if (sg.owner === a || sg.owner === b || sg.owner < 0) continue
          if (segSegDist(px, py, qx, qy, sg.ax, sg.ay, sg.bx, sg.by) < stripReach) return true
        }
      }
      return false
    }
    const crosses = (px: number, py: number, qx: number, qy: number, a: number, b: number) => {
      const i0 = Math.floor(Math.min(px, qx) / CELL), i1 = Math.floor(Math.max(px, qx) / CELL)
      const j0 = Math.floor(Math.min(py, qy) / CELL), j1 = Math.floor(Math.max(py, qy) / CELL)
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        for (const si of grid.get(cellKeyOf(i, j)) ?? []) {
          const sg = segs[si]
          if (sg.owner === a || sg.owner === b || sg.owner < 0) continue
          if (segSegDist(px, py, qx, qy, sg.ax, sg.ay, sg.bx, sg.by) === 0) return true
        }
      }
      return false
    }

    // Whether the strip p→q crosses an outline of part `a` or `b` anywhere but at its own two
    // ends — the strip starts ON a's outline and ends ON b's, so a crossing within `END_MM`
    // of an end is that end. The foot found by `nearest` is the nearest point of b's that
    // FACES the strip, which on a star can be the far side of an arm: the strip then runs in
    // through b's near arm and out again before it lands. Sampling three points along it
    // (below) missed that whenever all three fell between the arms.
    const END_MM = 1e-3
    const crossesOwn = (px: number, py: number, qx: number, qy: number, a: number, b: number) => {
      const len = Math.hypot(qx - px, qy - py)
      if (len <= 2 * END_MM) return false
      const rx = qx - px, ry = qy - py
      const i0 = Math.floor(Math.min(px, qx) / CELL), i1 = Math.floor(Math.max(px, qx) / CELL)
      const j0 = Math.floor(Math.min(py, qy) / CELL), j1 = Math.floor(Math.max(py, qy) / CELL)
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        for (const si of grid.get(cellKeyOf(i, j)) ?? []) {
          const sg = segs[si]
          if (sg.owner !== a && sg.owner !== b) continue
          const sx = sg.bx - sg.ax, sy = sg.by - sg.ay
          const den = rx * sy - ry * sx
          if (Math.abs(den) < 1e-12) continue
          const t = ((sg.ax - px) * sy - (sg.ay - py) * sx) / den
          const u = ((sg.ax - px) * ry - (sg.ay - py) * rx) / den
          if (u < 0 || u > 1) continue
          const along = t * len
          if (along > END_MM && along < len - END_MM) return true
        }
      }
      return false
    }

    // Candidate joins: square samples along each part's OUTER outline. A hole is skipped — a
    // join from its edge would run across the hole, whose inside cut does not lift, so the
    // strip would be cut through.
    // `lifts`: the strip would lift a third part's cut too (see `blocked`) — kept, but only
    // for when nothing else will do.
    // `atCorner`: either end lands within `cornerClear` of a corner of its part — kept, but
    // only for a part that cannot be held any other way.
    type Cand = { a: number; b: number; sx: number; sy: number; qx: number; qy: number; d: number; nx: number; ny: number; lifts: boolean; atCorner: boolean }
    const cornerClear = cornerClearMM(opts.widthMM, opts.toolRadiusMM)
    const insidePart = (pp: Part, x: number, y: number) => pp.rings.filter((r) => pointInPolygon(x, y, r)).length % 2 === 1
    const candidatesFrom = (ks: number[], reach: number): Cand[] => {
     const cands: Cand[] = []
     for (const k of ks) {
      const p = sheetParts[k]
      for (const r of p.rings) {
        if (p.rings.some((o) => o !== r && pointInPolygon(r[0][0], r[0][1], o))) continue
        // Outward is to the right of travel on a counter-clockwise ring, the left on a clockwise.
        let area = 0
        for (let i = 1; i < r.length; i++) area += r[i - 1][0] * r[i][1] - r[i][0] * r[i - 1][1]
        const out = area > 0 ? 1 : -1
        // At least SAMPLES_PER_RING round even a tiny part: at 3 mm a 25 mm outline had eight
        // points, few of them square to anything, and its count went unmet.
        let perimeter = 0
        for (let i = 1; i < r.length; i++) perimeter += Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1])
        const step = Math.min(SAMPLE_MM, perimeter / SAMPLES_PER_RING)
        let run = 0
        for (let i = 1; i < r.length; i++) {
          const [ax, ay] = r[i - 1], [bx, by] = r[i]
          const len = Math.hypot(bx - ax, by - ay)
          if (len === 0) continue
          const tx = (bx - ax) / len, ty = (by - ay) / len
          for (let t = (step - (run % step)) % step; t < len; t += step) {
            const sx = ax + tx * t, sy = ay + ty * t
            const nx = out * ty, ny = -out * tx
            // The frame, whatever its distance, where this edge faces one of its sides squarely:
            // the search below stops at `reach`, and an edge facing open stock (the outer side
            // of an outer part) found nothing and could never be held there.
            const frame = frameAhead(sx, sy, nx, ny)
            const q0 = nearest(sx, sy, k, nx, ny, reach)
            let q: { d: number; x: number; y: number; owner: number } | null = q0 && (!frame || q0.d <= frame.d) ? q0 : frame
            // OPEN STOCK. Nothing within reach in front, and no clear way to the frame (another
            // part stands between, or no side of it faces this edge): the edge faces open waste,
            // and open waste on a sheet is joined to its edge — so a stub into it holds the part,
            // as a frame join's stub does. Without it a side facing a part dragged more than
            // `reach` away had no join at all (its only frame join ran through that part), and
            // its share of the count went to the part's other sides: three on one, one on
            // another. The stub must itself be clear of every other cut, like any join.
            if (!q0 && (!frame || crosses(sx, sy, frame.x, frame.y, k, frame.owner))) {
              const ex = sx + nx * FRAME_STUB_MM, ey = sy + ny * FRAME_STUB_MM
              const inSheet = ex >= X0 && ex <= X1 && ey >= Y0 && ey <= Y1
              const side = Math.abs(nx) >= Math.abs(ny) ? (nx < 0 ? -1 : -2) : (ny < 0 ? -3 : -4)
              q = inSheet && !crosses(sx, sy, ex, ey, k, side) ? { d: FRAME_STUB_MM, x: ex, y: ey, owner: side } : null
            }
            if (!q) continue
            // Nothing else between the two ends: a strip across one gap, not through a part.
            // Crossing another outline is never a join; only passing near one is a last resort.
            if (q.d > 1e-6 && crosses(sx, sy, q.x, q.y, k, q.owner)) continue
            // Nor through either of the two it joins: `crosses` skips their outlines (the strip
            // starts and ends on them), so a foot on a triangle's FAR edge, reached through its
            // slanted near one, passed as a join across the gap. Its inside must be in neither.
            if (q.d > 1e-6 && crossesOwn(sx, sy, q.x, q.y, k, q.owner)) continue
            if (q.d > 1e-6 && [0.25, 0.5, 0.75].some((f) => {
              const mx = sx + f * (q.x - sx), my = sy + f * (q.y - sy)
              return insidePart(p, mx, my) || (q.owner >= 0 && insidePart(sheetParts[q.owner], mx, my))
            })) continue
            const atCorner = nearCorner(p.corners, sx, sy, cornerClear) || (q.owner >= 0 && nearCorner(sheetParts[q.owner].corners, q.x, q.y, cornerClear))
            cands.push({ a: k, b: q.owner, sx, sy, qx: q.x, qy: q.y, d: q.d, nx, ny, lifts: blocked(sx, sy, q.x, q.y, k, q.owner), atCorner })
          }
          run += len
        }
      }
     }
     return cands
    }
    const cands = candidatesFrom(sheetParts.map((_, k) => k), MAX_JOIN_MM)

    // Union-find over the parts and the frame (one node: the stock round a sheet is one piece).
    const FRAME = sheetParts.length
    const up = Array.from({ length: FRAME + 1 }, (_, i) => i)
    const find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i])))
    const node = (owner: number) => (owner < 0 ? FRAME : owner)
    // Where each part's joins land on it, and which way each faces off it (its outward normal
    // there; the far end of a join faces back along it).
    const at: [number, number][][] = sheetParts.map(() => [])
    const facing: [number, number][][] = sheetParts.map(() => [])
    const chosen: Cand[] = []
    // Where each part's joins should go (`targetSpots`), and which are still open.
    const spots = sheetParts.map((p) => targetSpots(
      p.rings.filter((r) => !p.rings.some((o) => o !== r && pointInPolygon(r[0][0], r[0][1], o))), opts.count, cornerClear))
    const open = spots.map((sp) => sp.map(() => true))
    const nearestOpen = (k: number, x: number, y: number) => {
      let best = -1, bd = Infinity
      spots[k].forEach((t, i) => { if (!open[k][i]) return; const d = Math.hypot(t.x - x, t.y - y); if (d < bd) { bd = d; best = i } })
      return { i: best, d: bd }
    }
    const fill = (k: number, x: number, y: number) => { const n = nearestOpen(k, x, y); if (n.i >= 0) open[k][n.i] = false }
    const take = (c: Cand) => {
      fill(c.a, c.sx, c.sy)
      if (c.b >= 0) fill(c.b, c.qx, c.qy)
      chosen.push(c)
      at[c.a].push([c.sx, c.sy]); facing[c.a].push([c.nx, c.ny])
      if (c.b >= 0) { at[c.b].push([c.qx, c.qy]); facing[c.b].push([-c.nx, -c.ny]) }
      up[find(c.a)] = find(node(c.b))
    }
    // Apart from every join a part already has — and not on top of a join either end.
    const clear = (c: Cand, spread: number) => {
      const far = (k: number, x: number, y: number) =>
        at[k].every(([px, py]) => Math.hypot(px - x, py - y) >= spread * sheetParts[k].size)
      return far(c.a, c.sx, c.sy) && (c.b < 0 || far(c.b, c.qx, c.qy))
    }
    // Shortest first; of joins across the same gap (to half a millimetre — a uniform gap offers
    // dozens), the one nearest where both its parts want a join, so the joins that hang the
    // network already stand on the even spacing the count is filled to.
    const spotCost = (c: Cand) => nearestOpen(c.a, c.sx, c.sy).d + (c.b >= 0 ? nearestOpen(c.b, c.qx, c.qy).d : 0)
    const byGapOrder = (cs: Cand[]) => {
      const cost = new Map(cs.map((c) => [c, spotCost(c)]))
      return [...cs].sort((p, q) => Math.round(p.d * 2) - Math.round(q.d * 2) || cost.get(p)! - cost.get(q)! || p.d - q.d)
    }
    let byGap = byGapOrder(cands)
    // 1. Hang everything on the frame: the cheapest joins that connect something new.
    const hang = () => {
      // As far apart on each part as the counting pass asks (a quarter of the part let the
      // middle of a stack take both its joins 30 mm apart on a 120 mm part, and be full).
      // Off the corners first; a corner join only for what nothing else will hang.
      for (const c of byGap) if (!c.lifts && !c.atCorner && find(c.a) !== find(node(c.b)) && clear(c, SPREAD)) take(c)
      for (const c of byGap) if (!c.lifts && !c.atCorner && find(c.a) !== find(node(c.b))) take(c)
      for (const c of byGap) if (!c.lifts && find(c.a) !== find(node(c.b))) take(c)
      for (const c of byGap) if (find(c.a) !== find(node(c.b))) take(c)
    }
    hang()
    // Parts that still do not reach it — a group out in open stock, further than a join is
    // looked for — search again with no limit: a join across open stock lifts no cut, so its
    // length costs nothing, and the cap is only there to keep the everyday search quick.
    const loose = sheetParts.map((_, k) => k).filter((k) => find(k) !== find(FRAME))
    if (loose.length > 0) {
      byGap = byGapOrder([...cands, ...candidatesFrom(loose, Math.hypot(stock.widthMM, stock.heightMM))])
      hang()
    }
    // 2. Up to its count for every part, ROUND ROBIN — one more join each per round, so joins
    // between neighbours are shared out evenly. Each is the candidate facing a NEW way off the
    // part (60° or more from every join it has) if there is one, and of those the FARTHEST from
    // its joins: by distance alone a thin bent part took joins all along the side facing its
    // neighbour and none on the other, held on one side only. Never nearer another join,
    // at either end, than a strip and the cut either side of it: past what the outline offers
    // well apart, a part stops short of its count. (A last pass with no spacing at all put
    // five of six joins on one spot, and a higher count only stacked more there.)
    // A strip and the cut either side — or, on a part too small for that, two thirds of it.
    const minSepOf = (k: number) => Math.min(opts.widthMM + 2 * opts.toolRadiusMM + 2, 0.66 * sheetParts[k].size)
    const nearestJoin = (k: number, x: number, y: number) =>
      at[k].reduce((m, [px, py]) => Math.min(m, Math.hypot(px - x, py - y)), Infinity)
    const touching = sheetParts.map(() => [] as Cand[])
    for (const c of byGap) { touching[c.a].push(c); if (c.b >= 0) touching[c.b].push(c) }
    const taken = new Set<Cand>(chosen)
    // Three TIERS, each run over the whole sheet until nothing grows before the next opens:
    // first only joins that suit both ends (onto a neighbour short of its count, and facing a
    // new way off it); then onto any neighbour, for a small part ringed by full ones; last at
    // half the spacing — a small part asked for three gets three, closer together than a big
    // one's. Tier by tier and not part by part, or one part out of good joins fell to the
    // looser tiers and spent its neighbour's free joins before the neighbour had its turn.
    // A fourth tier takes the joins that lift a third part's cut as well; a fifth, a quarter
    // of the spacing — a small part wedged among crowded neighbours, every join of theirs
    // already near where its own would land, is better held close than left short.
    // A last tier takes joins at a CORNER: a part too small to have any edge a strip clears
    // the corners of, after every other part has had its turn.
    const tiers: [boolean, number, boolean, boolean][] = [[true, 1, false, false], [false, 1, false, false], [false, 0.5, false, false], [false, 0.5, true, false], [false, 0.25, true, false], [false, 0.25, true, true]]
    for (const [respectFull, room, lifting, cornerOk] of tiers) {
    for (let grew = true; grew;) {
      grew = false
      for (let k = 0; k < sheetParts.length; k++) {
        if (at[k].length >= opts.count) continue
        let best: Cand | null = null, bestCost = Infinity
        for (const c of touching[k]) {
          if (taken.has(c) || (c.lifts && !lifting) || (c.atCorner && !cornerOk)) continue
          const [x, y] = c.a === k ? [c.sx, c.sy] : [c.qx, c.qy]
          const sep = nearestJoin(k, x, y)
          if (sep < room * minSepOf(k)) continue
          const o = c.a === k ? c.b : c.a
          // Not onto a part that has its count while there is any other way: the joins a
          // neighbour took onto a thin part filled its count from one side before it chose any
          // of its own.
          if (o >= 0 && ((respectFull && at[o].length >= opts.count) || nearestJoin(o, c.a === k ? c.qx : c.sx, c.a === k ? c.qy : c.sy) < room * minSepOf(o))) continue
          // The join nearest one of this part's OPEN spots (`targetSpots`) — and, onto a
          // neighbour, nearest one of ITS open spots too. In the first tier the far end must
          // land on an open spot of the neighbour's (within its spacing): the middle of a stack,
          // filling its count, otherwise spent the outer parts' joins on the side facing it, and
          // they were never held on their open side.
          const mine = nearestOpen(k, x, y)
          const [ox, oy] = c.a === k ? [c.qx, c.qy] : [c.sx, c.sy]
          const theirs = o >= 0 ? nearestOpen(o, ox, oy) : { i: -1, d: 0 }
          if (respectFull && o >= 0 && (theirs.i < 0 || theirs.d > spots[o][theirs.i].r + 1)) continue
          const cost = (mine.i >= 0 ? mine.d : 1e6) + 0.5 * (o >= 0 && theirs.i >= 0 ? theirs.d : 0)
          if (cost < bestCost - 1e-9) { best = c; bestCost = cost }
        }
        if (best) { take(best); taken.add(best); grew = true }
      }
    }
    }
    // 3. A network meeting the frame on one side only: one more join, to another side.
    const sides = new Set(chosen.filter((c) => c.b < 0).map((c) => c.b))
    if (sides.size === 1) {
      const other = byGap.find((c) => c.b < 0 && !c.lifts && !c.atCorner && !sides.has(c.b) && clear(c, SPREAD / 2))
      if (other) take(other)
    }

    for (const c of chosen) {
      // Across the gap — or, where two outlines touch and there is no gap to cross, along the
      // outward normal: a zero-length strip was counted as a join and held nothing.
      const ux = c.d > 1e-6 ? (c.qx - c.sx) / c.d : c.nx, uy = c.d > 1e-6 ? (c.qy - c.sy) / c.d : c.ny
      // A join to the frame stops FRAME_STUB_MM out. Its whole way to the edge was checked
      // clear of every other cut, so it runs through one stretch of uncut stock that is
      // joined to the edge already: the strip only has to bridge the part's own cut.
      const len = c.b < 0 ? Math.min(c.d, FRAME_STUB_MM) : c.d + OVERLAP_MM
      joins.push({
        line: { x1: c.sx - ux * OVERLAP_MM, y1: c.sy - uy * OVERLAP_MM, x2: c.sx + ux * len, y2: c.sy + uy * len },
        a: sheetParts[c.a].index,
        b: c.b < 0 ? { side: SIDES[-c.b - 1] } : { part: sheetParts[c.b].index },
        gapMM: c.d, sheet,
      })
    }
  }
  return joins
}

/** The strips of the bridge network for `parts` (see `planBridges`). */
export function placeBridges(
  parts: { id: string; d: string }[], stock: { widthMM: number; heightMM: number }, opts?: BridgePlacement,
): BridgeLine[] {
  return planBridges(parts, stock, opts).map((j) => j.line)
}

// A strip grown by the cutter, in its own frame: `along` from `lo` to `hi` from the origin
// in the direction (ux, uy), `across` within ±`half`.
type Box = {
  ox: number; oy: number; ux: number; uy: number; lo: number; hi: number; half: number
  // Its world-axis bounding box, slack by BOX_SLACK: a move whose own box misses it cannot
  // clip it, so the exact test is skipped (a pure filter — the output is unchanged).
  x0: number; y0: number; x1: number; y1: number
}
const BOX_SLACK = 1e-6
const missesBox = (bx: Box, ax: number, ay: number, cx: number, cy: number) =>
  Math.max(ax, cx) < bx.x0 || Math.min(ax, cx) > bx.x1 || Math.max(ay, cy) < bx.y0 || Math.min(ay, cy) > bx.y1
const local = (b: Box, x: number, y: number): [number, number] =>
  [(x - b.ox) * b.ux + (y - b.oy) * b.uy, -(x - b.ox) * b.uy + (y - b.oy) * b.ux]
// The part of move a→b inside box `b`, as [u0, u1] along the move, or null.
function clipBox(bx: Box, ax: number, ay: number, cx: number, cy: number): [number, number] | null {
  const [p, q] = local(bx, ax, ay), [r, s] = local(bx, cx, cy)
  return clip(p, q, r, s, bx.lo, bx.hi, -bx.half, bx.half)
}
const insideBox = (bx: Box, x: number, y: number) => {
  const [p, q] = local(bx, x, y)
  return p > bx.lo && p < bx.hi && q > -bx.half && q < bx.half
}

// Liang–Barsky: the part of segment a→b inside the box, as [u0, u1] along it, or null.
function clip(ax: number, ay: number, bx: number, by: number, x0: number, x1: number, y0: number, y1: number): [number, number] | null {
  const dx = bx - ax, dy = by - ay
  const lim: [number, number] = [0, 1]
  // The four edges in the order the array form took them, without an array per call.
  if (!clipEdge(-dx, ax - x0, lim) || !clipEdge(dx, x1 - ax, lim) || !clipEdge(-dy, ay - y0, lim) || !clipEdge(dy, y1 - ay, lim)) return null
  return lim[1] - lim[0] > 1e-12 ? lim : null
}
// One Liang–Barsky edge on [u0, u1] (in `lim`); false when the segment misses the box.
function clipEdge(p: number, q: number, lim: [number, number]): boolean {
  if (p === 0) return q >= 0
  const r = q / p
  if (p < 0) { if (r > lim[1]) return false; if (r > lim[0]) lim[0] = r }
  else { if (r < lim[0]) return false; if (r < lim[1]) lim[1] = r }
  return true
}

/**
 * The cut `segs` with every move kept out of every strip below `topZ`: wherever the tool
 * centre comes within `clearMM` of a strip, the move is raised to `topZ` — split at the strip's
 * edges, with a straight step up and down there. This is how bridges reach a toolpath: ONE
 * pass over the finished moves, so a plunge, a ramp, an open stroke, a trochoidal loop, a
 * finishing pass and a link through the kerf are all held off by the same test, exactly,
 * whatever made them. An arc that could reach a strip below `topZ` is followed as a polyline
 * (0.25 mm steps), since only a straight move can be raised part of the way.
 *
 * With `ramp`, the steps become slopes: see `rampOverStrips`.
 */
export function clampToBridges(segs: MotionSegment[], set: BridgeSet, clearMM: number, topZ: number, ramp?: TabRamp): MotionSegment[] {
  const half = set.widthMM / 2 + clearMM
  // Everything the cut can reach — every point, and every arc's whole circle — so a strip
  // nowhere near this toolpath is dropped before any move is tested against it. A sheet's
  // set holds every strip on it; one part's toolpath meets a few.
  const ext = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const s of segs) {
    if (s.x < ext.x0) ext.x0 = s.x
    if (s.x > ext.x1) ext.x1 = s.x
    if (s.y < ext.y0) ext.y0 = s.y
    if (s.y > ext.y1) ext.y1 = s.y
    if (s.arc) {
      const r = Math.hypot(s.x - s.arc.cx, s.y - s.arc.cy)
      ext.x0 = Math.min(ext.x0, s.arc.cx - r); ext.x1 = Math.max(ext.x1, s.arc.cx + r)
      ext.y0 = Math.min(ext.y0, s.arc.cy - r); ext.y1 = Math.max(ext.y1, s.arc.cy + r)
    }
  }
  const boxes = set.lines.flatMap((l): Box[] => {
    const len = Math.hypot(l.x2 - l.x1, l.y2 - l.y1)
    if (len < 1e-9) return []
    const ux = (l.x2 - l.x1) / len, uy = (l.y2 - l.y1) / len
    const lo = -clearMM, hi = len + clearMM
    // World corners of the box: origin + along·u + across·n, n = (−uy, ux).
    const xs = [lo, hi].flatMap((a) => [-half, half].map((c) => l.x1 + a * ux - c * uy))
    const ys = [lo, hi].flatMap((a) => [-half, half].map((c) => l.y1 + a * uy + c * ux))
    const b: Box = {
      ox: l.x1, oy: l.y1, ux, uy, lo, hi, half,
      x0: Math.min(...xs) - BOX_SLACK, y0: Math.min(...ys) - BOX_SLACK, x1: Math.max(...xs) + BOX_SLACK, y1: Math.max(...ys) + BOX_SLACK,
    }
    return [b]
  }).filter((b) => !missesBox(b, ext.x0, ext.y0, ext.x1, ext.y1))
  if (boxes.length === 0) return segs.slice()
  const out: MotionSegment[] = []
  // The points the clamp put at the strip top — where a ramp spreads out from.
  const held = new Set<MotionSegment>()
  let prev: MotionSegment | null = null
  for (const s of segs) {
    if (!prev || s.rapid || s.toolChange !== undefined || (prev.z >= topZ && s.z >= topZ)) { out.push(s); prev = s; continue }
    const from: MotionSegment = prev
    const pieces = s.arc ? arcAsLines(from, s) : [s]
    if (s.arc && !pieces.some((q, i) => touches(i === 0 ? from : pieces[i - 1], q, boxes))) { out.push(s); prev = s; continue }
    let at: MotionSegment = from
    for (const q of pieces) {
      for (const m of raiseMove(at, q, boxes, topZ, held)) out.push(m)
      at = q
    }
    prev = s
  }
  const final = ramp && held.size ? rampOverStrips(out, held, topZ, ramp) : out
  return held.size ? holdRapidsOverStrips(final, boxes, topZ, ramp) : final
}

/**
 * A RAPID MAY ONLY GO DOWN THROUGH GROUND THE PASSES CLEARED. A profile starts each depth
 * pass with a rapid down its own kerf to the pass above, then ramps — air, as long as
 * every earlier pass cut that kerf to its depth. Near a strip they did not: the clamp held
 * them at the strip top over it, and a ramp held them above their depth for its whole
 * reach either side, leaving a wedge of stock. Where a ring's start lay there, the tool
 * stood on the strip or its ramp and the G0 dropped it 2–3 mm into that stock at full speed
 * (the simulator's red G0 marks, on a sheet of stars). So within a strip's reach — the
 * strip grown by the ramp's length — a rapid that would go down below the top goes no lower
 * than where the tool already stands; the feed move after it takes the tool down, cutting,
 * as any descent into stock must. The deepest pass so far is the one standing lowest there,
 * so where the tool stands is the most the kerf has been cleared to.
 */
function holdRapidsOverStrips(segs: MotionSegment[], boxes: Box[], topZ: number, ramp?: TabRamp): MotionSegment[] {
  let zMin = Infinity
  for (const s of segs) if (s.z < zMin) zMin = s.z
  const reach = ramp ? tabRampReachMM(topZ - zMin, ramp) : 0
  const near = (x: number, y: number) => boxes.some((b) => {
    const [p, q] = local(b, x, y)
    return p > b.lo - reach && p < b.hi + reach && Math.abs(q) < b.half + reach
  })
  const out: MotionSegment[] = []
  for (const s of segs) {
    const last = out[out.length - 1]
    if (last && s.rapid && s.z < last.z && s.z < topZ && near(s.x, s.y)) {
      // Straight down where the tool stands: nothing to do. Anywhere else: across at its height.
      if (Math.abs(s.x - last.x) < 1e-9 && Math.abs(s.y - last.y) < 1e-9) continue
      out.push({ ...s, z: last.z })
      continue
    }
    out.push(s)
  }
  return out
}

/**
 * RAMPING OVER STRIPS. The clamp lifts the tool straight up at a strip's edge and drops it
 * straight down at the other, which is four dead stops per crossing. Here each stretch the
 * clamp held at the top spreads outward along the cut as the same ramp a tab gets
 * (cam/tabRamp.ts): Z becomes the HIGHER of the clamped move and the ramp, so a move is only
 * ever raised, never lowered — between any two emitted points both are straight lines and
 * the new one is above the old at both ends — and nothing the clamp kept the tool out of is
 * cut. A pass and the next are one run (joined by the plunge), so a strip across a loop's
 * start ramps across the seam as anywhere else. Arcs are followed as lines only where a
 * ramp reaches them, so the rest of the pass keeps its G2/G3.
 */
function rampOverStrips(segs: MotionSegment[], held: Set<MotionSegment>, topZ: number, ramp: TabRamp): MotionSegment[] {
  const out: MotionSegment[] = []
  let i = 0
  while (i < segs.length) {
    if (segs[i].rapid || segs[i].toolChange !== undefined || i === 0) { out.push(segs[i]); i++; continue }
    let j = i
    while (j < segs.length && !segs[j].rapid && segs[j].toolChange === undefined) j++
    rampRun(segs, i, j, held, topZ, ramp, out)
    i = j
  }
  return out
}

// One run of feed moves segs[i..j), starting from segs[i - 1].
function rampRun(segs: MotionSegment[], i: number, j: number, held: Set<MotionSegment>, topZ: number, ramp: TabRamp, out: MotionSegment[]): void {
  let any = false
  for (let k = i; k < j; k++) if (held.has(segs[k])) { any = true; break }
  if (!any) { for (let k = i; k < j; k++) out.push(segs[k]); return }

  // Every move as its straight pieces (an arc as its polyline), with arc length along the run.
  const start = segs[i - 1]
  const pieces: { seg: MotionSegment; lines: MotionSegment[]; s0: number; s1: number }[] = []
  let s = 0
  let at = start
  for (let k = i; k < j; k++) {
    const seg = segs[k]
    const lines = seg.arc ? arcAsLines(at, seg) : [seg]
    const s0 = s
    let p = at
    for (const q of lines) { s += Math.hypot(q.x - p.x, q.y - p.y); p = q }
    pieces.push({ seg, lines, s0, s1: s })
    at = seg
  }

  // The held stretches, each with the floor at its feet — the move's own depth either side.
  const shapes: RampShape[] = []
  for (let k = 0; k < pieces.length; k++) {
    if (!held.has(pieces[k].seg)) continue
    let e = k
    while (e + 1 < pieces.length && held.has(pieces[e + 1].seg)) e++
    const before = k > 0 ? pieces[k - 1].seg.z : start.z
    const after = e + 1 < pieces.length ? pieces[e + 1].seg.z : pieces[e].seg.z
    const zf = Math.min(before, after)
    // The stretch starts where the tool reached the top: the end of the move into it.
    const sh = tabRampShape({ start: k > 0 ? pieces[k - 1].s1 : 0, end: pieces[e].s1, tabZ: topZ }, zf, ramp)
    if (sh) shapes.push(sh)
    k = e
  }
  const spans = shapes.map((sh) => [Math.min(...sh.knots) - 1e-6, Math.max(...sh.knots) + 1e-6])
  const zAt = (u: number, z: number) => { for (const sh of shapes) z = Math.max(z, sh.zAt(u)); return z }
  const knots = shapes.flatMap((sh) => sh.knots).sort((a, b) => a - b)

  const put = (m: MotionSegment) => {
    const last = out[out.length - 1]
    if (last && !last.rapid && !m.arc && Math.abs(last.x - m.x) < 1e-9 && Math.abs(last.y - m.y) < 1e-9 && Math.abs(last.z - m.z) < 1e-9) return
    out.push(m)
  }
  let from = start
  let su = 0
  let kn = 0
  for (const pc of pieces) {
    // A move wholly at or above the top cannot be raised: keep it, arc and all.
    const touched = Math.min(from.z, pc.seg.z) < topZ - 1e-9 && spans.some(([a, b]) => pc.s1 >= a && pc.s0 <= b)
    if (!touched) { put(pc.seg); from = pc.seg; su = pc.s1; while (kn < knots.length && knots[kn] <= su) kn++; continue }
    for (const q of pc.lines) {
      const len = Math.hypot(q.x - from.x, q.y - from.y)
      const s1 = su + len
      const { arc: _arc, ...base } = q
      while (kn < knots.length && knots[kn] < s1 - 1e-6) {
        const u = knots[kn++]
        if (u <= su + 1e-6) continue
        const t = (u - su) / len
        put({ ...base, x: from.x + t * (q.x - from.x), y: from.y + t * (q.y - from.y), z: zAt(u, from.z + t * (q.z - from.z)) })
      }
      put({ ...base, z: zAt(s1, q.z) })
      from = q
      su = s1
    }
  }
}

function touches(a: MotionSegment, b: MotionSegment, boxes: Box[]): boolean {
  return boxes.some((bx) => !missesBox(bx, a.x, a.y, b.x, b.y)
    && (clipBox(bx, a.x, a.y, b.x, b.y) !== null || (a.x === b.x && a.y === b.y && insideBox(bx, a.x, a.y))))
}

// One straight move a→b, raised to `topZ` over the stretches of it inside any box.
function raiseMove(a: MotionSegment, b: MotionSegment, boxes: Box[], topZ: number, held?: Set<MotionSegment>): MotionSegment[] {
  const { arc: _arc, ...base } = b
  const spans: [number, number][] = []
  for (const bx of boxes) {
    if (missesBox(bx, a.x, a.y, b.x, b.y)) continue
    if (a.x === b.x && a.y === b.y) {
      if (insideBox(bx, a.x, a.y)) spans.push([0, 1])
    } else {
      const c = clipBox(bx, a.x, a.y, b.x, b.y)
      if (c) spans.push(c)
    }
  }
  if (spans.length === 0) return [b]
  spans.sort((p, q) => p[0] - q[0])
  const merged: [number, number][] = []
  for (const sp of spans) {
    const last = merged[merged.length - 1]
    if (last && sp[0] <= last[1]) last[1] = Math.max(last[1], sp[1]); else merged.push([...sp] as [number, number])
  }
  const pt = (u: number) => ({ x: a.x + u * (b.x - a.x), y: a.y + u * (b.y - a.y), z: a.z + u * (b.z - a.z) })
  const out: MotionSegment[] = []
  const put = (x: number, y: number, z: number) => {
    const last = out[out.length - 1]
    if (last && Math.abs(last.x - x) < 1e-9 && Math.abs(last.y - y) < 1e-9 && Math.abs(last.z - z) < 1e-9) return
    const m = { ...base, x, y, z }
    // At the strip top, on a move that had to be raised to get there.
    if (held && Math.abs(z - topZ) < 1e-9 && m.z > Math.min(a.z, b.z) - 1e-9 && Math.min(a.z, b.z) < topZ) held.add(m)
    out.push(m)
  }
  for (const [u0, u1] of merged) {
    const p0 = pt(u0), p1 = pt(u1)
    if (u0 > 0) put(p0.x, p0.y, p0.z)
    // Inside: never below the top. A move that crosses the top inside the strip (a ramp)
    // keeps its slope above it, so the kink where it meets the top is a point too. A move
    // that STARTS inside starts where the tool already is (raised by the move before), so
    // that point is not repeated.
    if (u0 > 0 || Math.max(p0.z, topZ) !== a.z) put(p0.x, p0.y, Math.max(p0.z, topZ))
    if ((p0.z - topZ) * (p1.z - topZ) < 0) {
      const uc = u0 + (u1 - u0) * (topZ - p0.z) / (p1.z - p0.z)
      const c = pt(uc)
      put(c.x, c.y, topZ)
    }
    put(p1.x, p1.y, Math.max(p1.z, topZ))
    if (u1 < 1) put(p1.x, p1.y, p1.z)
  }
  // The end, unless the last raised stretch runs right to it — then the tool ENDS raised,
  // and dropping it to the move's own depth there would cut into the strip.
  if (merged[merged.length - 1][1] < 1) put(b.x, b.y, b.z)
  return out
}

// An arc move from→to as straight moves 0.25 mm long: a sagitta of 0.25² / 8r, under 0.01 mm
// on any arc of 1 mm radius or more.
function arcAsLines(from: MotionSegment, to: MotionSegment): MotionSegment[] {
  const { cx, cy, cw } = to.arc!
  const r = Math.hypot(from.x - cx, from.y - cy)
  const a0 = Math.atan2(from.y - cy, from.x - cx), a1 = Math.atan2(to.y - cy, to.x - cx)
  let sweep = a1 - a0
  if (cw && sweep >= 0) sweep -= 2 * Math.PI
  if (!cw && sweep <= 0) sweep += 2 * Math.PI
  const n = Math.max(1, Math.ceil((Math.abs(sweep) * r) / 0.25))
  const { arc: _arc, ...base } = to
  const out: MotionSegment[] = []
  for (let k = 1; k <= n; k++) {
    const u = k / n
    out.push(k === n
      ? { ...base, x: to.x, y: to.y, z: to.z }
      : { ...base, x: cx + r * Math.cos(a0 + u * sweep), y: cy + r * Math.sin(a0 + u * sweep), z: from.z + u * (to.z - from.z) })
  }
  return out
}

/** A hole smaller than this across has no slug worth holding — a bolt hole's core drops out
 *  harmlessly — and is given no strips. */
export const MIN_SLUG_MM = 25

/**
 * STRIPS INTO A HOLE'S SLUG. An inside cut through the stock frees the middle of the hole —
 * the slug — and a large one dropped or thrown into the cutter is the one thing a tab was
 * still needed for. Each hole takes `count` strips at its `targetSpots`, square off its
 * outline and pointing INTO the hole: from OVERLAP_MM in the part round it, across the inside
 * cut's kerf, into the slug for FRAME_STUB_MM — less where the hole is smaller, and always
 * stopping short of anything drawn inside it (a part nested in the hole, another hole) by a
 * strip's reach. A spot with less room than the kerf and a margin takes none. A hole under
 * MIN_SLUG_MM across takes none.
 *
 * `others` are the outlines that may stand inside a hole (the parts and the other holes).
 * Pure, like `planBridges`.
 */
export function planSlugStrips(
  holes: { id: string; d: string }[], others: { id: string; d: string }[],
  opts: { count: number; toolRadiusMM: number; widthMM: number },
): { line: BridgeLine; hole: string }[] {
  const out: { line: BridgeLine; hole: string }[] = []
  const clear = cornerClearMM(opts.widthMM, opts.toolRadiusMM)
  const reach = opts.widthMM / 2 + 2 * opts.toolRadiusMM
  // The kerf an inside cut leaves runs a tool diameter in from the outline: a stub must
  // reach past it, with a millimetre to hold on.
  const minLen = 2 * opts.toolRadiusMM + 1
  const ringsOf = (d: string) => flattenPath(d, 0.25).filter((r) => r.length >= 3) as [number, number][][]
  // Every other outline flattened ONCE, each ring with its box: a nest is thousands of
  // outlines, and flattening them all again for every hole was holes × outlines flattens.
  const otherRings = others.map((o) => ({
    id: o.id,
    rings: ringsOf(o.d).map((r) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (const [x, y] of r) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
      return { r, x0, y0, x1, y1 }
    }),
  }))
  for (const h of holes) {
    const rings = ringsOf(h.d)
    if (rings.length === 0) continue
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const r of rings) for (const [x, y] of r) {
      if (x < minX) minX = x; if (x > maxX) maxX = x
      if (y < minY) minY = y; if (y > maxY) maxY = y
    }
    if (Math.min(maxX - minX, maxY - minY) < MIN_SLUG_MM) continue
    // The hole's outline itself and every other outline lying in its box: what a stub must stop short of.
    const segs: [number, number, number, number][] = []
    const add = (r: [number, number][]) => { for (let i = 1; i < r.length; i++) segs.push([r[i - 1][0], r[i - 1][1], r[i][0], r[i][1]]) }
    rings.forEach(add)
    for (const o of otherRings) {
      if (o.id === h.id) continue
      for (const b of o.rings) if (b.x0 >= minX && b.x1 <= maxX && b.y0 >= minY && b.y1 <= maxY) add(b.r)
    }
    // How far the ray from (x, y) along (nx, ny) runs before it meets an outline.
    const free = (x: number, y: number, nx: number, ny: number) => {
      let t = Infinity
      for (const [ax, ay, bx, by] of segs) {
        const ex = bx - ax, ey = by - ay, den = nx * ey - ny * ex
        if (Math.abs(den) < 1e-12) continue
        const wx = ax - x, wy = ay - y
        const tt = (wx * ey - wy * ex) / den, uu = (wx * ny - wy * nx) / den
        if (tt > 1e-3 && uu >= 0 && uu <= 1 && tt < t) t = tt
      }
      return t
    }
    for (const r of rings) {
      // Inward is to the LEFT of travel on a counter-clockwise ring, the right on a clockwise.
      let area = 0
      for (let i = 1; i < r.length; i++) area += r[i - 1][0] * r[i][1] - r[i][0] * r[i - 1][1]
      const inward = area > 0 ? 1 : -1
      for (const s of targetSpots([r], opts.count, clear)) {
        // The outline's direction at the spot: the segment it lies on.
        let best = 0, bd = Infinity
        for (let i = 1; i < r.length; i++) {
          const [ax, ay] = r[i - 1], [bx, by] = r[i]
          const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy
          const u = l2 > 0 ? Math.max(0, Math.min(1, ((s.x - ax) * dx + (s.y - ay) * dy) / l2)) : 0
          const d = Math.hypot(s.x - ax - u * dx, s.y - ay - u * dy)
          if (d < bd) { bd = d; best = i }
        }
        const [ax, ay] = r[best - 1], [bx, by] = r[best]
        const l = Math.hypot(bx - ax, by - ay) || 1
        const nx = -inward * (by - ay) / l, ny = inward * (bx - ax) / l
        const len = Math.min(FRAME_STUB_MM, free(s.x, s.y, nx, ny) - reach)
        if (!(len >= minLen)) continue
        out.push({ hole: h.id, line: { x1: s.x - nx * OVERLAP_MM, y1: s.y - ny * OVERLAP_MM, x2: s.x + nx * len, y2: s.y + ny * len } })
      }
    }
  }
  return out
}
