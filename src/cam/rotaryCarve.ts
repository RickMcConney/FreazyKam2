// THE ROTARY 3D CARVE: models on a bar (cam/rotary, cam/rotaryModel), cut by a tool that stays
// over the centreline while the A axis turns the stock under it.
//
// Three steps.
//  1. THE TARGET, as a RadialMap: how far out the finished surface stands at every (u, theta), the
//     furthest where a model folds back on itself. The model is sliced for it once, at a finer step than any pass
//     takes, and roughing and finish are both read off those slices. Round the models it also holds what must be left
//     standing: the stems the pieces hang on, and the stock past the cut's ends. So one question,
//     "how low may the tip go here", answers all of it, and no pass needs a rule of its own.
//  2. TIP HEIGHTS (`Envelope`): the lowest the tip can stand at (u, theta) without any of the tool
//     inside the target. Read off the map's own sample points, an edge's kept where it
//     really lies and not at its cell's middle, or it would move by up to half a cell. Nearly all the time goes here,
//     a question for every point of every pass, so what is under the tool is bounded by blocks and not gone through.
//  3. PASSES over a lattice of (u, theta), either spiralling round the bar or running along it.
//     Roughing goes down in layers from the stock as it is, square corners and all. What the tool
//     has already cut is kept as tip heights on the same lattice, so air is skipped and a move
//     between cuts clears the stock that stands there now, not the whole bar.
//
// ROUGHING GOES FROM THE TAIL TO THE CHUCK AND BACK, a layer each way, over one piece at a time. The chuck
// turns the bar, so what lies between it and the cut carries the whole twist: the piece nearest the tail is
// roughed first, and the stem at its base last of all, with solid wood behind the cut until then. A layer back
// is the layer out run in reverse (`reversed`), A and all, so it keeps the wood on the same side of the tool
// and winds A back. The finish still goes one way only, and is not marked by the play in the drive.
//
// SQUARE FACES ARE THE ROUGHING'S TO FINISH: a base, a shoulder, anything square across the bar. A tapered bit
// cannot leave one flat, as its side leans: it cut the skin the roughing had left flat into a cone. A straight
// mill can. So the allowance is left outwards and round the bar but NOT ALONG it (`Envelope`), and the mill then
// goes once round each square face with its side on it, since the spiral's own turns stop anywhere short of it.
// The finish has only the outside left to take, and does not go past a square end.
//
// Heights are radii: the tip's distance from the centreline. In a segment, Z is that less the
// radius the bare stock sweeps (rotarySweptRadiusMM), so Z0 is the outside of the turning stock as
// it is the top of a board, and travel at the safe height clears a square bar's corners.
import type { MotionSegment } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'
import type { StlModelBounds } from '../importers/svgImporter'
import type { RotaryShape } from './rotary'
import { maxCutRadiusMM, toolProfileHeightMM } from './geom'
import { barVertices, reachMM, type RotaryPlace } from './rotaryModel'
import { addNote } from './notes'

const DEG = Math.PI / 180
const TAU = 2 * Math.PI

export interface CarveModel { name: string; positions: Float32Array; indices: Uint32Array | null; bounds: StlModelBounds; place: RotaryPlace }

export interface RotaryCarveParams {
  bar: { shape: RotaryShape; lengthMM: number; sizeMM: number; chuckMM: number; tailMM: number
    /** No tailstock: past the last piece the bar is cut away to nothing, and its top is carved whole. */
    freeEnd?: boolean }
  /** 'around': a spiral, the stock turning steadily. 'along': passes the length of the bar. */
  direction: 'around' | 'along'
  /** The finish climbs. Round the bar only: passes along it go both ways. */
  climb?: boolean
  stepoverPercent: number
  /** Unset: the finish only, over stock already roughed. */
  roughing?: { tool: Tool; stepoverPercent: number; stepDownMM: number; allowanceMM: number; climb?: boolean }
  /** The stem left at each end of every piece, to hold it: its diameter. */
  stemMM: number
  safeHeightMM: number
}

// ─── The target ───────────────────────────────────────────────────────────────

const BLOCK_U = 8, BLOCK_TH = 8

export class RadialMap {
  readonly nu: number
  readonly du: number
  readonly dth: number
  /** Per cell the furthest sample: its radius (0: none), and where in the cell it lies. */
  readonly rho: Float32Array
  readonly su: Float32Array
  readonly sth: Float32Array
  /** …and the nearest, where the model folds back on itself: under a knight's ear there is a surface
   *  that the ear hides from the centreline's side, and a tool coming past at an angle can reach it. */
  readonly inner: Float32Array
  /** Of the ray down the middle of each column. */
  private readonly sin: Float64Array
  private readonly cos: Float64Array
  readonly innerU: Float32Array
  readonly innerTh: Float32Array
  rowMax!: Float32Array
  /** Blocks of cells, and bands of them all round: the furthest and the nearest in each. */
  readonly nb: number
  readonly nbu: number
  blockMax!: Float32Array
  blockMin!: Float32Array
  bandMax!: Float32Array
  bandMin!: Float32Array
  /** Half as long as it is wide: a collar's face is steep along the bar, and samples a whole cell
   *  apart there leave gaps in height that a fine tip dips into. */
  constructor(readonly u0: number, u1: number, readonly na: number, cellMM: number) {
    this.nu = Math.max(2, Math.ceil((u1 - u0) / (cellMM / 2)))
    this.du = (u1 - u0) / this.nu
    this.dth = TAU / na
    this.nb = Math.ceil(na / BLOCK_TH); this.nbu = Math.ceil(this.nu / BLOCK_U)
    const n = this.nu * na
    this.sin = Float64Array.from({ length: na }, (_, k) => Math.sin((k + 0.5) * this.dth))
    this.cos = Float64Array.from({ length: na }, (_, k) => Math.cos((k + 0.5) * this.dth))
    this.rho = new Float32Array(n); this.su = new Float32Array(n); this.sth = new Float32Array(n)
    this.inner = new Float32Array(n); this.innerU = new Float32Array(n); this.innerTh = new Float32Array(n)
  }

  add(u: number, v: number, w: number): void {
    let th = Math.atan2(-v, w)
    if (th < 0) th += TAU
    this.put(u, Math.sqrt(v * v + w * w), Math.min(this.na - 1, Math.floor(th / this.dth)), th)
  }

  private put(u: number, r: number, k: number, th: number): void {
    const i = Math.floor((u - this.u0) / this.du)
    if (i < 0 || i >= this.nu) return
    const at = i * this.na + k
    if (r > this.rho[at]) { this.rho[at] = r; this.su[at] = u; this.sth[at] = th }
    if (this.inner[at] === 0 || r < this.inner[at]) { this.inner[at] = r; this.innerU[at] = u; this.innerTh[at] = th }
  }

  /** No less than `r` all round row `i`. */
  fill(i: number, r: (th: number) => number): void {
    const u = this.u0 + (i + 0.5) * this.du
    for (let k = 0; k < this.na; k++) {
      const at = i * this.na + k, th = (k + 0.5) * this.dth, v = r(th)
      if (v > this.rho[at]) { this.rho[at] = v; this.su[at] = u; this.sth[at] = th }
    }
  }

  /** THE MODEL IS SLICED, ONCE. Every row of cells is a slice across the bar and every column a ray from its
   *  centreline, and what is kept is where the triangles cross them: each triangle by its slices, and along
   *  each slice by the rays, so nothing is asked about but what lands in a cell. Its corners, and its edges
   *  where a slice or a ray crosses them, are kept exactly where they lie, so a sharp edge keeps its place and
   *  a face square across the bar, which no slice need meet, still has its rim. */
  addMesh(p: Float32Array, idx: Uint32Array | null): void {
    const n = idx ? idx.length : p.length / 3
    for (let t = 0; t + 2 < n; t += 3) {
      const a = (idx ? idx[t] : t) * 3, b = (idx ? idx[t + 1] : t + 1) * 3, c = (idx ? idx[t + 2] : t + 2) * 3
      const au = p[a], av = p[a + 1], aw = p[a + 2], bu = p[b], bv = p[b + 1], bw = p[b + 2], cu = p[c], cv = p[c + 1], cw = p[c + 2]
      this.add(au, av, aw); this.add(bu, bv, bw); this.add(cu, cv, cw)
      this.edge(au, av, aw, bu, bv, bw); this.edge(bu, bv, bw, cu, cv, cw); this.edge(cu, cv, cw, au, av, aw)
      const from = Math.max(0, Math.ceil((Math.min(au, bu, cu) - this.u0) / this.du - 0.5))
      const to = Math.min(this.nu - 1, Math.floor((Math.max(au, bu, cu) - this.u0) / this.du - 0.5))
      for (let i = from; i <= to; i++) {
        const u = this.u0 + (i + 0.5) * this.du
        // Where the slice enters the triangle and where it leaves it: on two of its edges.
        let got = 0, pv = 0, pw = 0, qv = 0, qw = 0
        if ((au < u) !== (bu < u)) { const s = (u - au) / (bu - au); pv = av + (bv - av) * s; pw = aw + (bw - aw) * s; got = 1 }
        if ((bu < u) !== (cu < u)) { const s = (u - bu) / (cu - bu), v = bv + (cv - bv) * s, w = bw + (cw - bw) * s; if (got) { qv = v; qw = w } else { pv = v; pw = w } got++ }
        if (got === 1) { const s = (u - cu) / (au - cu); qv = cv + (av - cv) * s; qw = cw + (aw - cw) * s; got = 2 }
        if (got < 2) continue
        this.add(u, pv, pw); this.add(u, qv, qw)
        this.rays(u, pv, pw, u, qv, qw)
      }
    }
  }

  /** An edge, where slices cross it is taken with the slices: here where the rays do. */
  private edge(au: number, av: number, aw: number, bu: number, bv: number, bw: number): void { this.rays(au, av, aw, bu, bv, bw) }

  /** A straight line, where the rays cross it. */
  private rays(au: number, av: number, aw: number, bu: number, bv: number, bw: number): void {
    // Seen from the centreline a straight line never spans more than half a turn.
    const ta = Math.atan2(-av, aw)
    let span = Math.atan2(-bv, bw) - ta
    if (span > Math.PI) span -= TAU; else if (span < -Math.PI) span += TAU
    const x = ta / this.dth - 0.5, y = (ta + span) / this.dth - 0.5
    const from = Math.ceil(Math.min(x, y)), to = Math.floor(Math.max(x, y))
    const dv = bv - av, dw = bw - aw
    for (let q = from; q <= to; q++) {
      let k = q % this.na
      if (k < 0) k += this.na
      // Along the ray (-sin, cos): how far out the line crosses it, and how far along itself.
      const sin = this.sin[k], cos = this.cos[k], div = dv * cos + dw * sin
      if (div === 0) continue
      const s = Math.max(0, Math.min(1, -(av * cos + aw * sin) / div))
      const r = (aw + dw * s) * cos - (av + dv * s) * sin
      if (r > 0) this.put(au + (bu - au) * s, r, k, (k + 0.5) * this.dth)
    }
  }

  /** Once filled: what bounds every search over it. */
  finish(): void {
    this.rowMax = new Float32Array(this.nu)
    this.blockMax = new Float32Array(this.nbu * this.nb); this.blockMin = new Float32Array(this.nbu * this.nb).fill(Infinity)
    this.bandMax = new Float32Array(this.nbu); this.bandMin = new Float32Array(this.nbu).fill(Infinity)
    for (let i = 0; i < this.nu; i++) {
      const bi = Math.floor(i / BLOCK_U)
      for (let k = 0; k < this.na; k++) {
        const at = i * this.na + k, r = this.rho[at]
        if (r === 0) continue
        const n = this.inner[at] > 0 ? Math.min(r, this.inner[at]) : r, b = bi * this.nb + Math.floor(k / BLOCK_TH)
        if (r > this.rowMax[i]) this.rowMax[i] = r
        if (r > this.blockMax[b]) this.blockMax[b] = r
        if (n < this.blockMin[b]) this.blockMin[b] = n
        if (r > this.bandMax[bi]) this.bandMax[bi] = r
        if (n < this.bandMin[bi]) this.bandMin[bi] = n
      }
    }
  }
}

// ─── Tip heights ──────────────────────────────────────────────────────────────

const LUT = 1024
/** Surfaces this far apart on one ray are two, not one steep one. */
const HIDDEN_MM = 0.3

/** The tool's surface over its tip by distance from its axis. */
function profileTable(tool: Tool): { R: number; f: Float32Array } {
  const R = maxCutRadiusMM(tool)
  const f = new Float32Array(LUT + 2)
  for (let i = 0; i <= LUT + 1; i++) f[i] = toolProfileHeightMM(tool, Math.min(R, (i / LUT) * R))
  return { R, f }
}

/** With `growMM` an allowance is left outwards and ROUND the bar, and none along it: the tool counts as that
 *  much wider across the bar only, and stands that much higher. */
export class Envelope {
  /** How far the tool reaches, allowance and all. */
  readonly R: number
  private along: number
  private f: Float32Array
  constructor(private map: RadialMap, tool: Tool, private growMM = 0) {
    const t = profileTable(tool)
    this.along = t.R; this.R = t.R + growMM; this.f = t.f
  }

  /** The lowest radius the tip may stand at over (u, theta).
   *
   *  ALL THE CELLS UNDER THE TOOL ARE ASKED ABOUT, FEW ARE LOOKED AT. The map is cut into blocks that know
   *  their furthest and nearest, which bounds how high anything in them can hold the tool; a block that
   *  cannot beat the best so far is passed over whole. And the search starts from the cell that held the
   *  tool at the last point asked about, which is next door and nearly always holds it still. */
  at(u: number, th: number): number {
    const { map: m, R: wide, along: R, f } = this
    const k = LUT / R, R2 = R * R, narrow = R / wide, na = m.na
    this.best = 0
    if (this.held >= 0) this.look(this.held, u, th)
    const row = Math.floor((u - m.u0) / m.du / BLOCK_U), reach = Math.ceil(R / (m.du * BLOCK_U)) + 1
    const cell = Math.floor(th / m.dth), mid = Math.floor((((cell % na) + na) % na) / BLOCK_TH)
    const wideTh = BLOCK_TH * m.dth, lap = m.nb
    // Nearest first: they settle the answer.
    for (let n = 0; n <= 2 * reach; n++) {
      const bi = row + (n & 1 ? (n + 1) >> 1 : -(n >> 1))
      if (bi < 0 || bi >= m.nbu || m.bandMax[bi] <= 0) continue
      const i0 = bi * BLOCK_U, i1 = Math.min(m.nu, i0 + BLOCK_U)
      const near = Math.max(0, m.u0 + i0 * m.du - u, u - (m.u0 + i1 * m.du)), near2 = near * near
      if (near > R || m.bandMax[bi] - f[(near * k) | 0] <= this.best) continue
      const nearest = m.bandMin[bi] * narrow, turn = th - Math.floor(th / TAU) * TAU
      // Out from the middle both ways. The further round, the lower anything stands under the tool.
      for (let j = 0; j <= lap; j++) {
        const s = j & 1 ? (j + 1) >> 1 : -(j >> 1)
        let b = mid + s
        if (b < 0) b += lap; else if (b >= lap) b -= lap
        // The angle from the ray asked about to the block's nearer side.
        let away = 0
        if (j > 0) {
          const d = s > 0 ? b * wideTh - turn : turn - Math.min(TAU, (b + 1) * wideTh)
          away = d < -1e-6 ? d + TAU : Math.max(0, d)
        }
        if (away >= Math.PI / 2) { if (this.shut(s > 0 ? 1 : 2)) break; continue }
        const c = Math.cos(away), sin = Math.sin(away)
        const off = nearest * sin, d2 = off * off + near2
        // No block further round this way in the band can do better either; the other way, one step on.
        if (d2 > R2 || m.bandMax[bi] * c - f[(Math.sqrt(d2) * k) | 0] <= this.best) { if (this.shut(s > 0 ? 1 : 2)) break; continue }
        const at = bi * lap + b, top = m.blockMax[at]
        if (top * c <= this.best) continue
        const o2 = m.blockMin[at] * narrow * sin, e2 = o2 * o2 + near2
        if (e2 > R2 || top * c - f[(Math.sqrt(e2) * k) | 0] <= this.best) continue
        const c0 = b * BLOCK_TH, c1 = Math.min(na, c0 + BLOCK_TH)
        for (let i = i0; i < i1; i++) {
          if (m.rowMax[i] <= this.best) continue
          for (let q = i * na + c0; q < i * na + c1; q++) if (m.rho[q] > this.best) this.look(q, u, th)
        }
      }
      this.sides = 0
    }
    // Over nothing at all the tip goes to the centreline, with no allowance: a thread of that
    // thickness past a free end would only whip about.
    return this.best > 0 ? this.best + this.growMM : 0
  }

  private best = 0
  private held = -1
  private sides = 0
  /** One way round is done with; true when both are. */
  private shut(side: 1 | 2): boolean { this.sides |= side; return this.sides === 3 }

  /** How high the cell `q` holds the tip. */
  private look(q: number, u: number, th: number): void {
    const { map: m, R: wide, along: R, f } = this
    const k = LUT / R, R2 = R * R, narrow = R / wide
    const r = m.rho[q], d = m.sth[q] - th, h = r * Math.cos(d)
    if (h > this.best) {
      const across = r * Math.sin(d) * narrow, along = m.su[q] - u, d2 = across * across + along * along
      if (d2 <= R2) {
        const v = h - f[(Math.sqrt(d2) * k) | 0]
        if (v > this.best) { this.best = v; this.held = q }
      }
    }
    // The near surface behind the far one can hold the tool higher, being nearer its axis, or where the far one is clear of it.
    const n = m.inner[q]
    if (n === 0 || r - n < HIDDEN_MM) return
    const e = m.innerTh[q] - th, h2 = n * Math.cos(e)
    if (h2 <= this.best) return
    const across = n * Math.sin(e) * narrow, along = m.innerU[q] - u, d2 = across * across + along * along
    if (d2 > R2) return
    const v = h2 - f[(Math.sqrt(d2) * k) | 0]
    if (v > this.best) { this.best = v; this.held = q }
  }
}

/** The tip height at which the tool just touches the bare bar, by angle. */
function stockTips(bar: RotaryCarveParams['bar'], tool: Tool): (th: number) => number {
  const half = bar.sizeMM / 2
  if (bar.shape === 'round') return () => half
  const { R, f } = profileTable(tool)
  const table = new Float32Array(361)
  for (let q = 0; q <= 360; q++) {
    const th = (q / 360) * (Math.PI / 2)
    let best = 0
    for (let d = -90; d <= 90; d += 0.25) {
      const a = th + d * DEG, s = half / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)))
      const off = Math.abs(s * Math.sin(d * DEG))
      if (off <= R) best = Math.max(best, s * Math.cos(d * DEG) - f[(off / R * LUT) | 0])
    }
    table[q] = best
  }
  return (th) => {
    const x = (((th % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)) / (Math.PI / 2) * 360
    const i = Math.min(359, Math.floor(x))
    return table[i] + (table[i + 1] - table[i]) * (x - i)
  }
}

/** The bar's own surface, by angle. */
export const barSurface = (shape: RotaryShape, sizeMM: number) => (th: number): number =>
  shape === 'round' ? sizeMM / 2 : sizeMM / 2 / Math.max(Math.abs(Math.cos(th)), Math.abs(Math.sin(th)))

// ─── Square faces ─────────────────────────────────────────────────────────────

/** Within about 4 degrees of square across the bar. A face leaning by a taper's own 5 is not one. */
const SQUARE = 0.9975

/** A face square across the bar: where along it, which way it looks (1: towards the tail), how far out it reaches. */
interface SquareFace { u: number; out: 1 | -1; rim: number; area: number }

/** The square faces of a piece in the bar's frame, read off its triangles: those of one plane together, and only
 *  what is worth a turn of the bar. */
export function squareFaces(p: Float32Array, idx: Uint32Array | null): SquareFace[] {
  const planes = new Map<string, SquareFace>(), n = idx ? idx.length : p.length / 3
  // From inside a closed model a triangle looks out by the way it is wound; the sum over all of it says which way that is.
  let volume = 0
  for (let t = 0; t + 2 < n; t += 3) {
    const a = (idx ? idx[t] : t) * 3, b = (idx ? idx[t + 1] : t + 1) * 3, c = (idx ? idx[t + 2] : t + 2) * 3
    const e1u = p[b] - p[a], e1v = p[b + 1] - p[a + 1], e1w = p[b + 2] - p[a + 2]
    const e2u = p[c] - p[a], e2v = p[c + 1] - p[a + 1], e2w = p[c + 2] - p[a + 2]
    const nu = e1v * e2w - e1w * e2v, nv = e1w * e2u - e1u * e2w, nw = e1u * e2v - e1v * e2u, len = Math.hypot(nu, nv, nw)
    volume += p[a] * nu + p[a + 1] * nv + p[a + 2] * nw
    if (len === 0 || Math.abs(nu) < SQUARE * len) continue
    const u = (p[a] + p[b] + p[c]) / 3, out = nu > 0 ? 1 : -1, key = `${out} ${Math.round(u / 0.02)}`
    const f = planes.get(key) ?? { u, out, rim: 0, area: 0 }
    // Their furthest out along the bar, so the mill's side is never asked into the wood behind it.
    f.u = out > 0 ? Math.max(f.u, u) : Math.min(f.u, u)
    f.rim = Math.max(f.rim, Math.hypot(p[a + 1], p[a + 2]), Math.hypot(p[b + 1], p[b + 2]), Math.hypot(p[c + 1], p[c + 2]))
    f.area += len / 2
    planes.set(key, f)
  }
  return [...planes.values()].map((f) => (volume < 0 ? { ...f, out: -f.out as 1 | -1 } : f))
    .filter((f) => f.area > Math.max(3, 0.1 * Math.PI * f.rim * f.rim)).sort((s, t) => s.u - t.u)
}

// ─── Lattices ─────────────────────────────────────────────────────────────────

/** Points in cutting order. `turn` is the angle unwrapped, radians; `pass` numbers the turn of the
 *  spiral or the line along the bar a point is on. */
interface Lattice { n: number; u: Float32Array; turn: Float64Array; pass: Int32Array; joined: boolean }

type Zone = [number, number]

/** A spiral over each zone, a plain turn at each end so the ends are cut square. `pitch` gives the
 *  advance per turn at u.
 *
 *  WHICH HAND IT CUTS is which way the bar turns, as the tool always works from the chuck to the tail.
 *  With A counting up, the top of the bar goes away from someone with the chuck on their left, so the
 *  tool comes towards them over the wood with what is uncut on its left: conventional, for a clockwise
 *  spindle. `climb` counts A down. An M4 spindle is allowed for by the caller (cam/spindleHand). */
function spiral(zone: Zone, pitch: (u: number) => number, perTurn: number, climb = false): Lattice {
  const st = [zone[0]]
  while (st[st.length - 1] < zone[1] - 1e-6) st.push(Math.min(zone[1], st[st.length - 1] + pitch(st[st.length - 1])))
  // A sliver of a last step is shared with the one before it.
  const m = st.length
  if (m > 2 && st[m - 1] - st[m - 2] < 0.5 * (st[m - 2] - st[m - 3])) st[m - 2] = (st[m - 1] + st[m - 3]) / 2
  const turns = st.length + 1
  const n = turns * perTurn + 1
  const u = new Float32Array(n), turn = new Float64Array(n), pass = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    const t = Math.min(turns - 1, Math.floor(i / perTurn)), k = (i - t * perTurn) / perTurn
    const a = st[Math.max(0, t - 1)], b = st[Math.min(st.length - 1, t)]
    u[i] = a + (b - a) * k
    turn[i] = (climb ? -1 : 1) * (i / perTurn) * TAU
    pass[i] = t
  }
  return { n, u, turn, pass, joined: true }
}

/** The same path from its other end. Tool and bar both go the other way, and what is uncut lies the other way
 *  too, so it is on the same hand of the tool as before. */
function reversed(l: Lattice): Lattice {
  return { ...l, u: l.u.slice().reverse(), turn: l.turn.slice().reverse(), pass: l.pass.slice().reverse() }
}

/** The points of a lattice that `keep` says, in their order. */
function part(l: Lattice, keep: (i: number) => boolean): Lattice {
  const at = Array.from({ length: l.n }, (_, i) => i).filter(keep)
  return { ...l, n: at.length, u: Float32Array.from(at, (i) => l.u[i]), turn: Float64Array.from(at, (i) => l.turn[i]), pass: Int32Array.from(at, (i) => l.pass[i]) }
}

function lines(zone: Zone, count: number, stepMM: number): Lattice {
  const m = Math.max(2, Math.ceil((zone[1] - zone[0]) / stepMM) + 1)
  const n = count * m
  const u = new Float32Array(n), turn = new Float64Array(n), pass = new Int32Array(n)
  for (let l = 0; l < count; l++) for (let j = 0; j < m; j++) {
    const i = l * m + j, t = (l & 1 ? m - 1 - j : j) / (m - 1)
    u[i] = zone[0] + (zone[1] - zone[0]) * t
    turn[i] = (l / count) * TAU
    pass[i] = l
  }
  return { n, u, turn, pass, joined: true }
}

// ─── Motion ───────────────────────────────────────────────────────────────────

/** Over what stands there now, a link between cuts keeps this clear. */
const LINK_CLEAR_MM = 1
/** The tip sets down at a rapid to this above the stock and feeds the rest. */
const APPROACH_MM = 1
const RAMP = Math.tan(8 * DEG)
/** The mill's side stands this far off a square face: on it exactly, the face would lift the tool over itself. */
const FACE_CLEAR_MM = 0.01
/** A rib of stock this thin between two pieces is cleared with them: standing, it would snap off. */
const THIN_RIB_MM = 6

/** How high the stock stands along the bar, in bins of a millimetre: what a link has to clear. */
class Skyline {
  private h: Float32Array
  constructor(lengthMM: number, private start: number) { this.h = new Float32Array(Math.ceil(lengthMM) + 2).fill(start) }
  private bin(u: number) { return Math.max(0, Math.min(this.h.length - 1, Math.floor(u))) }
  over(a: number, b: number, reach: number): number {
    let top = 0
    for (let i = this.bin(Math.min(a, b) - reach); i <= this.bin(Math.max(a, b) + reach); i++) top = Math.max(top, this.h[i])
    return top
  }
  /** Lowered to what the tool has left over the zones it went over; everything else stands. */
  relevel(zones: Zone[], lat: Lattice[], tips: Float32Array[]): void {
    const next = this.h.slice()
    // Only the bins wholly inside: one that a zone's edge runs through has standing stock in it.
    for (const [a, b] of zones) for (let i = Math.ceil(a); i < Math.min(next.length, Math.floor(b)); i++) next[i] = 0
    lat.forEach((l, z) => { for (let i = 0; i < l.n; i++) { const b = this.bin(l.u[i]); if (tips[z][i] > next[b]) next[b] = tips[z][i] } })
    // A bin the lattice stepped over takes its neighbours' height.
    for (let i = 0; i < next.length; i++) if (next[i] === 0) next[i] = Math.max(next[i - 1] ?? 0, next[i + 1] ?? 0) || this.start
    this.h = next
  }
}

class Emitter {
  readonly segs: MotionSegment[] = []
  private u = 0
  private r: number
  private a = 0        // degrees, unwrapped
  private started = false
  constructor(private r0: number, private safeR: number, private centre: number, private across: boolean) { this.r = safeR }

  private push(u: number, r: number, a: number, rapid: boolean, extra: Partial<MotionSegment> = {}): void {
    this.segs.push({ x: this.across ? u : this.centre, y: this.across ? this.centre : u, z: r - this.r0, a, rapid, ...extra })
    this.u = u; this.r = r; this.a = a
  }
  /** The same angle on the turn nearest to where A stands, so nothing is ever wound back. */
  private nearest(a: number): number { return a + Math.round((this.a - a) / 360) * 360 }

  get height(): number { return this.r }
  /** Is the bar turned to this angle, whatever the number of turns? */
  isAt(aDeg: number): boolean { return this.started && Math.abs(this.nearest(aDeg) - this.a) < 1e-3 }
  /** What to add to angles that begin at this one, to go on from where A stands. */
  turnsTo(aDeg: number): number { return this.nearest(aDeg) - aDeg }

  toolChange(id: string): void { this.push(this.u, this.safeR, this.a, true, { toolChange: id }) }
  retract(): void { if (this.started) this.push(this.u, this.safeR, this.a, true) }

  /** To over (u, a), clear of everything between. Returns the turn's offset for the run. */
  goTo(u: number, aDeg: number, clearR: number, downTo: number): number {
    const a = this.nearest(aDeg)
    const over = this.started ? Math.min(this.safeR, clearR + LINK_CLEAR_MM) : this.safeR
    if (this.started && over > this.r + 1e-6) this.push(this.u, over, this.a, true)
    if (u !== this.u || a !== this.a || !this.started) this.push(u, Math.max(over, this.r), a, true)
    const near = downTo + APPROACH_MM
    if (near < this.r - 1e-6) this.push(u, near, a, true)
    this.started = true
    return a - aDeg
  }

  plunge(r: number): void { if (Math.abs(r - this.r) > 1e-6) this.push(this.u, r, this.a, false) }

  /** A stretch of cutting points, those a straight move already passes through left out. The
   *  controller moves U, Z and A in proportion, so a straight line in all three is one move. */
  cut(pts: { u: number; r: number; a: number }[], tolMM: number): void {
    let i = -1
    let from = { u: this.u, r: this.r, a: this.a }
    while (i < pts.length - 1) {
      let best = i + 1
      for (let j = i + 2; j < pts.length && Math.abs(pts[j].a - from.a) <= 30; j++) {
        const to = pts[j], span = Math.abs(to.a - from.a) + Math.abs(to.u - from.u)
        let ok = true
        for (let m = i + 1; m < j && ok; m++) {
          const p = pts[m], t = (Math.abs(p.a - from.a) + Math.abs(p.u - from.u)) / span
          if (Math.abs(from.r + (to.r - from.r) * t - p.r) > tolMM || Math.abs(from.u + (to.u - from.u) * t - p.u) > tolMM) ok = false
        }
        if (!ok) break
        best = j
      }
      const p = pts[best]
      const over = Math.hypot(p.u - from.u, (p.a - from.a) * DEG * Math.max(0.5, (p.r + from.r) / 2))
      // Steeper than 45 degrees down, it is more a plunge than a cut.
      this.push(p.u, p.r, p.a, false, from.r - p.r > over ? { feedScale: 0.5 } : {})
      from = p; i = best
    }
  }
}

// ─── The carve ────────────────────────────────────────────────────────────────

/** Stretches of the bar that overlap, or that lie within `gap` of each other, joined into one. */
function merge(zones: Zone[], gap = 0): Zone[] {
  const out: Zone[] = []
  for (const z of [...zones].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1]
    if (last && z[0] <= last[1] + gap) last[1] = Math.max(last[1], z[1]); else out.push([z[0], z[1]])
  }
  return out
}

export function generateRotaryCarve(models: CarveModel[], tool: Tool, across: boolean, p: RotaryCarveParams): MotionSegment[] {
  if (models.length === 0) throw new Error('There is no model on the bar')
  const { bar } = p
  const surface = barSurface(bar.shape, bar.sizeMM)
  const swept = bar.shape === 'round' ? bar.sizeMM / 2 : bar.sizeMM * Math.SQRT1_2
  const lo = bar.chuckMM, hi = bar.lengthMM - bar.tailMM

  // ── Where the pieces are, and the room round each for the tools to form its ends ──
  const rough = p.roughing
  const toolR = maxCutRadiusMM(tool), roughR = rough ? maxCutRadiusMM(rough.tool) : 0
  const wide = Math.max(toolR, roughR + (rough?.allowanceMM ?? 0))
  const room = 2 * wide + 0.6
  let reach = 0
  const pieces = models.map((m) => {
    const v = barVertices(m.positions, m.bounds, m.place)
    let a = Infinity, b = -Infinity
    for (let i = 0; i < v.length; i += 3) { if (v[i] < a) a = v[i]; if (v[i] > b) b = v[i] }
    reach = Math.max(reach, reachMM(v))
    if (a < lo - 1e-3 || b > hi + 1e-3) {
      throw new Error(b > hi + 1e-3 && bar.freeEnd ? `${m.name} runs past the end of the bar: move it, or use a longer bar`
        : `${m.name} runs into an end of the bar that is held: move it, or use a longer bar`)
    }
    return { m, v, a, b }
  }).sort((s, t) => s.a - t.a)
  for (let i = 1; i < pieces.length; i++) {
    if (pieces[i].a < pieces[i - 1].b) throw new Error(`${pieces[i - 1].m.name} and ${pieces[i].m.name} overlap on the bar: move them apart`)
  }
  if (reach > swept + 1e-3) addNote({ kind: 'region-skipped', short: 'A model reaches past the stock: that part cannot be cut' })
  const cramped = pieces.some((q, i) => (i > 0 ? q.a - pieces[i - 1].b : q.a - lo) < room - 0.5 || (!bar.freeEnd && i === pieces.length - 1 && hi - q.b < room - 0.5))
  if (cramped) addNote({ kind: 'region-skipped', short: 'Little room beside a piece: its end is left uncut' })
  // To a free end all that is left of the bar goes, a layer at a time over its whole length, so no
  // piece of it is ever cut loose. The zone runs on by what lets the tool's middle reach the end.
  const last = pieces[pieces.length - 1]
  const freeHi = bar.lengthMM + wide + 0.05
  // THE STEM AT THE BASE IS AS WIDE AS THE ROUGHING MILL, which then cuts it standing in one place, winding straight
  // down (`slot`). Any wider and it had to go over and back at every step down, for wood nobody needs gone. A ball
  // nose too: the round it leaves at the foot of each side is the one it left in a wider slot. Not for a bit with
  // leaning sides, nor where the finish needs more room.
  const slot = !!rough && p.direction === 'around' && (rough.tool.type === 'endmill' || rough.tool.type === 'bullnose' || rough.tool.type === 'ballnose')
    && 2 * toolR + 0.2 <= 2 * roughR + rough.allowanceMM
  const baseRoom = slot ? 2 * roughR + 2 * rough!.allowanceMM + 0.07 : room
  const zones = merge(pieces.map((q): Zone => [Math.max(lo, q.a - baseRoom), bar.freeEnd && q === last ? freeHi : Math.min(hi, q.b + room)]), THIN_RIB_MM)

  // ── The target ──
  const cell = Math.max(0.05, Math.min(0.12, tool.diameterMM / 12))
  const u0 = Math.max(0, zones[0][0] - 2 * wide), u1 = Math.min(bar.lengthMM, zones[zones.length - 1][1] + 2 * wide)
  const na = Math.min(4096, Math.ceil((TAU * Math.min(swept, Math.max(reach, 1))) / cell))
  const map = new RadialMap(u0, u1, na, cell)
  for (const q of pieces) map.addMesh(q.v, q.m.indices)
  const stem = Math.max(0.5, p.stemMM / 2)
  // THE STEM RUNS INTO THE PIECE until the piece is as thick as it is ALL ROUND. Stopped at its end,
  // a pawn's round head would hang on the point where the two touch, and a knight's ears, off to one
  // side of the centreline, on nothing at all. (A few empty cells are gaps between samples.)
  const rowThin = (i: number) => { let n = 0; for (let k = 0; k < na; k++) if (map.rho[i * na + k] < stem) n++; return n > na / 50 }
  const rowOf = (u: number) => Math.max(0, Math.min(map.nu - 1, Math.floor((u - u0) / map.du)))
  const stemRow = (i: number) => map.fill(i, () => stem)
  // The square faces, for a roughing bit with straight sides to cut to size, and which ends of the pieces are one.
  const straight = !!rough && rough.tool.type !== 'taper' && rough.tool.type !== 'vbit'
  const faces = straight ? pieces.flatMap((q) => squareFaces(q.v, q.m.indices).filter((f) => f.rim > stem + 0.3)) : []
  const flatEnd = (q: { a: number; b: number }, u: number, out: 1 | -1) => {
    let near = 0
    for (let i = rowOf(Math.min(u, u - out)); i <= rowOf(Math.max(u, u - out)); i++) if (u - out > q.a - 1 && u - out < q.b + 1) for (let k = 0; k < na; k++) near = Math.max(near, map.rho[i * na + k])
    // With room beside it for the mill: a neighbour or a held end too near, and the finish does what it can.
    const from = Math.max(lo, ...pieces.map((o) => (o.b < u ? o.b : -Infinity))), to = Math.min(bar.freeEnd ? Infinity : hi, ...pieces.map((o) => (o.a > u ? o.a : Infinity)))
    if ((out > 0 ? to - u : u - from) < 2 * roughR + 0.1) return false
    // All but a small chamfer of the end, and whole.
    return faces.some((f) => f.out === out && Math.abs(f.u - u) < 0.01 && f.rim >= 0.8 * near && f.area >= 0.75 * Math.PI * f.rim * f.rim)
  }
  const ends = pieces.map((q) => ({ a: flatEnd(q, q.a, -1), b: flatEnd(q, q.b, 1) }))
  for (const q of pieces) {
    const mid = rowOf((q.a + q.b) / 2)
    for (let i = rowOf(q.a); i < mid && rowThin(i); i++) stemRow(i)
    if (!(bar.freeEnd && q === last)) for (let i = rowOf(q.b); i > mid && rowThin(i); i--) stemRow(i)
  }
  for (let i = 0; i < map.nu; i++) {
    const u = u0 + (i + 0.5) * map.du
    if (!zones.some(([a, b]) => u >= a && u <= b)) map.fill(i, surface)
    else if (!pieces.some((q) => u >= q.a && u <= q.b) && !(bar.freeEnd && u > last.b)) stemRow(i)
  }
  map.finish()

  const out = new Emitter(swept, swept + p.safeHeightMM, bar.sizeMM / 2, across)
  const sky = new Skyline(bar.lengthMM, swept)
  /** The zone a tool's centre works over. */
  const inside = (z: Zone, r: number): Zone => [Math.min(z[0] + r, (z[0] + z[1]) / 2), Math.max(z[1] - r, (z[0] + z[1]) / 2)]

  /** How high the wood stands on the lines either side of a point on a line along the bar: the ridge between two
   *  is under the tool too when it comes down there. Round the bar the turns lie close enough. */
  const beside = (l: Lattice, stands: Float32Array, at: number): number => {
    let top = 0
    if (p.direction === 'along') for (let j = 0; j < l.n; j++) if (Math.abs(l.pass[j] - l.pass[at]) === 1 && Math.abs(l.u[j] - l.u[at]) < 0.5) top = Math.max(top, stands[j])
    return top
  }

  // ── One layer over the lattices: cut where the tip would go below what is there ──
  // `lowest`: how low the tip may go anywhere, for points far enough apart that the way between two matters.
  const layer = (lat: Lattice[], cur: Float32Array[], prev: Float32Array[], minMM: number, ramp: boolean, tolMM: number, r: number,
    lowest?: (u: number, turn: number) => number) => {
    lat.forEach((l, z) => {
      const need = (i: number) => cur[z][i] < prev[z][i] - minMM
      let i = 0
      while (i < l.n) {
        if (!need(i)) { i++; continue }
        // A short stretch with nothing to take is ridden across: a lift costs more.
        let e = i, gap = 0
        for (let j = i + 1; j < l.n; j++) {
          if (need(j)) { e = j; gap = 0 } else if (++gap > 12) break
        }
        // `was`: how high the stock stands under each.
        const pts: { u: number; r: number; a: number; was: number }[] = []
        for (let j = i; j <= e; j++) {
          const q = { u: l.u[j], r: cur[z][j], a: l.turn[j] / DEG, was: prev[z][j] }, p = pts[pts.length - 1]
          // UP A WALL BEFORE OVER IT, and over before down: straight from one point to the next cut
          // the corner off, a point's spacing deep into the face.
          // A gentler rise is one too where the wood meant to stay is higher than the way across.
          if (p && (Math.abs(q.r - p.r) > 2 * Math.hypot(q.u - p.u, (q.a - p.a) * DEG * Math.max(q.r, p.r))
            || (lowest && Math.abs(q.r - p.r) > 0.05 && lowest((q.u + p.u) / 2, (q.a + p.a) / 2 * DEG) > (q.r + p.r) / 2 + 0.02))) {
            pts.push(q.r > p.r ? { ...p, r: q.r } : { ...q, r: p.r })
          }
          pts.push(q)
        }
        // Down a slope along the cut and back, so an end mill never plunges its full step.
        let k = 0, run = 0
        const drop = prev[z][i] - cur[z][i]
        if (ramp && drop > 0.2) while (k < pts.length - 1 && run < drop / RAMP) {
          run += Math.hypot(pts[k + 1].u - pts[k].u, (pts[k + 1].a - pts[k].a) * DEG * pts[k].r); k++
        }
        const was = out.segs[out.segs.length - 1]
        const from = was ? (across ? was.x : was.y) : pts[k].u
        const top = Math.max(pts[k].was, pts[k].r)
        // STANDING WHERE THIS BEGINS, at the end of the last layer: no lift. Down the slope from here, back along it at
        // depth, and on. Only over what it has just cut, so no wood beside it matters.
        if (ramp && was && !was.toolChange && Math.abs(from - pts[0].u) < 1e-3 && out.isAt(pts[0].a)) {
          const turn = out.turnsTo(pts[0].a), high = out.height
          for (const q of pts) q.a += turn
          if (k === 0) out.plunge(pts[0].r)
          else {
            let gone = 0
            const slope = pts.slice(1, k + 1).map((q, j) => {
              gone += Math.hypot(q.u - pts[j].u, (q.a - pts[j].a) * DEG * pts[j].r)
              return { ...q, r: Math.max(q.r, high + (gone / run) * (q.r - high)) }
            })
            out.cut(slope, tolMM)
            out.cut(pts.slice(0, k).reverse(), tolMM)
          }
          out.cut(pts.slice(1), tolMM)
          i = e + 1
          continue
        }
        const turn = out.goTo(pts[k].u, pts[k].a, sky.over(from, pts[k].u, r), Math.max(top, beside(l, prev[z], i + k)))
        for (const q of pts) q.a += turn
        if (k > 0) {
          out.plunge(top)
          let left = run
          const back: typeof pts = []
          for (let j = k - 1; j >= 0; j--) {
            left -= Math.hypot(pts[j + 1].u - pts[j].u, (pts[j + 1].a - pts[j].a) * DEG * pts[j].r)
            back.push({ ...pts[j], r: Math.max(pts[j].r, pts[j].r + (left / run) * (top - pts[j].r)) })
          }
          out.cut(back, tolMM)
        } else out.plunge(pts[0].r)
        out.cut(pts.slice(1), tolMM)
        i = e + 1
      }
    })
  }

  const perTurnOf = (stepMM: number) => Math.max(48, Math.min(1440, Math.ceil((TAU * Math.min(swept, reach)) / stepMM)))

  // ── Roughing ──
  if (rough) {
    const env = new Envelope(map, rough.tool, rough.allowanceMM)
    const stock = stockTips(bar, rough.tool)
    const step = Math.max(0.1, rough.tool.diameterMM * rough.stepoverPercent / 100)
    const down = Math.max(0.1, rough.stepDownMM)
    const lowest = (u: number, turn: number) => env.at(u, ((turn % TAU) + TAU) % TAU)
    const heights = (l: Lattice) => Float32Array.from(l.turn, (t, i) => lowest(l.u[i], t))
    /** Every layer over one stretch of a zone's path, the first from its tail end. */
    const stretch = (l: Lattice, wholly: Zone) => {
      const low = heights(l)
      let prev = Float32Array.from(l.turn, stock)
      let deepest = Infinity, back = false
      for (const v of low) if (v < deepest) deepest = v
      for (let level = swept - down; ; level -= down) {
        const at = Math.max(level, deepest), cur = low.map((v) => Math.max(v, at))
        if (back) layer([l], [cur], [prev], 0.05, true, 0.02, roughR, lowest)
        else layer([reversed(l)], [cur.slice().reverse()], [prev.slice().reverse()], 0.05, true, 0.02, roughR, lowest)
        back = !back
        prev = prev.map((v, i) => Math.min(v, cur[i]))
        sky.relevel([wholly], [l], [prev])
        if (at <= deepest) break
      }
      return prev
    }
    // ── A square face: round it with the mill's side on it, winding down without a lift, and once more on the flat ──
    // The skin on the face reaches no further out than its rim and the allowance on that.
    const faceRing = (f: (typeof faces)[number], u: number) => wind(u, Math.min(swept, f.rim + rough.allowanceMM))
    /** In one place along the bar, from `top` down to where the tip may go. */
    const wind = (u: number, top: number) => {
      const n = perTurnOf(0.6), way = rough.climb ? -1 : 1
      const low = Float32Array.from({ length: n }, (_, i) => lowest(u, way * (i / n) * TAU))
      const floor = low.reduce((m, v) => Math.min(m, v), Infinity)
      if (floor > top - 0.05) return
      const turns = Math.ceil((top - floor) / Math.min(down, TAU * Math.max(0.5, floor) * RAMP)), pitch = (top - floor) / turns
      const count = (turns + 1) * n + Math.ceil(n / 36) + 1
      const pts = Array.from({ length: count }, (_, i) => ({ u, r: Math.max(low[i % n], floor, top - (i / n) * pitch), a: way * (i / n) * 360 }))
      const was = out.segs[out.segs.length - 1], from = was ? (across ? was.x : was.y) : u
      const turn = out.goTo(u, pts[0].a, sky.over(from, u, roughR), top)
      out.plunge(pts[0].r)
      out.cut(pts.slice(1).map((q) => ({ ...q, a: q.a + turn })), 0.02)
    }
    for (const z of [...zones].reverse()) {
      // Clear of the stock past the zone by the tool AND its allowance, so the first turn is a whole
      // one: any closer it rode up onto that wall for part of every turn and left a ragged lip.
      const c = inside(z, env.R + 0.05), round = p.direction === 'around', perTurn = perTurnOf(0.6)
      // ONE PATH OVER THE ZONE, cut up into stretches: what is cut is the same however it is cut up, and no turn is made twice.
      const l = round ? spiral(c, () => step, perTurn, rough.climb) : lines(c, Math.max(4, Math.ceil((TAU * swept) / step)), 0.5)
      const own = pieces.filter((q) => q.a >= z[0] && q.a <= z[1]).reverse()
      const rings = faces.filter((f) => f.u >= z[0] && f.u <= z[1]).map((f) => ({ f, u: f.u + f.out * (roughR + FACE_CLEAR_MM) })).filter(({ u }) => zones.some(([a, b]) => u >= a && u <= b))
      const parts: Lattice[] = [], tips: Float32Array[] = []
      let hiAt = l.n - 1, hiU = Infinity   // where the stretch before stopped
      own.forEach((q, i) => {
        // The body with the stem past it, then the stem at its base, as far as the next piece.
        const base = i === own.length - 1 ? -Infinity : own[i + 1].b
        for (const to of [q.a, base]) {
          if (slot && to === -Infinity && parts.length > 0) {
            // The allowance is left on the base. A square one's own ring then takes it off, last of all (`faceRing`).
            wind(Math.max(c[0], q.a - roughR - rough.allowanceMM), swept)
            continue
          }
          let s: Lattice, wholly: Zone
          if (round) {
            let t = Math.floor(hiAt / perTurn)
            while (t > 0 && l.u[t * perTurn] > to) t--
            const loAt = t * perTurn
            if (loAt >= hiAt) continue
            s = part(l, (j) => j >= loAt && j <= hiAt)
            wholly = [l.u[Math.min(hiAt, loAt + perTurn)], l.u[hiAt]]
            hiAt = loAt
          } else {
            const lo = to, hi = hiU
            s = part(l, (j) => l.u[j] >= lo && l.u[j] < hi)
            if (s.n === 0) continue
            wholly = [Math.max(c[0], lo), Math.min(c[1], hi)]
            hiU = lo
          }
          parts.push(s); tips.push(stretch(s, wholly))
          for (let k = rings.length - 1; k >= 0; k--) if (rings[k].u >= wholly[0]) faceRing(...rings.splice(k, 1).map((x) => [x.f, x.u] as const)[0])
        }
      })
      sky.relevel([z], parts, tips)
      for (const { f, u } of rings) faceRing(f, u)
    }
    if (rough.tool.id !== tool.id) out.toolChange(tool.id)
  }

  // ── The finish ──
  {
    const env = new Envelope(map, tool)
    const stock = stockTips(bar, tool)
    const step = Math.max(0.03, tool.diameterMM * p.stepoverPercent / 100)
    // Only what each piece needs: the room beside it has been cleared and is thrown away.
    const spans = merge(pieces.map((q, i): Zone => [Math.max(lo + toolR, ends[i].a ? q.a : q.a - toolR - 0.2),
      Math.min(bar.freeEnd && q === last ? bar.lengthMM + toolR : hi - toolR, ends[i].b ? q.b : q.b + toolR + 0.2)]))
    const lat = spans.map((z) => {
      if (p.direction === 'along') return lines(z, Math.max(8, Math.ceil((TAU * Math.min(swept, reach)) / step)), Math.min(0.12, step))
      // STEPS CLOSE UP WHERE THE SIDE IS STEEP, so the ridges stay as low on a collar's face as on
      // a plain cylinder: the advance is the stepover measured along the surface.
      const m = Math.ceil((z[1] - z[0]) / 0.1) + 1, RAYS = 16
      const tips = new Float32Array(m * RAYS)
      for (let j = 0; j < m; j++) for (let k = 0; k < RAYS; k++) tips[j * RAYS + k] = env.at(z[0] + j * 0.1, (k / RAYS) * TAU)
      const steep = new Float32Array(m)
      for (let j = 1; j < m; j++) {
        const s: number[] = []
        for (let k = 0; k < RAYS; k++) s.push(Math.abs(tips[j * RAYS + k] - tips[(j - 1) * RAYS + k]) / 0.1)
        steep[j] = s.sort((a, b) => a - b)[RAYS >> 1]
      }
      return spiral(z, (u) => {
        const j = Math.min(m - 1, Math.floor((u - z[0]) / 0.1))
        let s = 0
        for (let q = j; q <= Math.min(m - 1, j + Math.ceil(step / 0.1)); q++) s = Math.max(s, steep[q])
        return step / Math.min(4, Math.hypot(1, s))
      }, perTurnOf(0.15), p.climb)
    })
    const cur = lat.map((l) => { const e = new Float32Array(l.n); for (let i = 0; i < l.n; i++) e[i] = env.at(l.u[i], l.turn[i] % TAU); return e })
    const bare = lat.map((l) => { const e = new Float32Array(l.n); for (let i = 0; i < l.n; i++) e[i] = stock(l.turn[i]); return e })
    layer(lat, cur, bare, 0.01, false, 0.004, wide)
  }
  out.retract()
  return out.segs
}
