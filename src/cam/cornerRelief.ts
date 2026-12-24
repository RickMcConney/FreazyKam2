// CORNER RELIEF ON A TOOLPATH — dogbones the operation cuts, not the drawing.
//
// A round tool leaves its own radius in every corner it cuts into, so a square-cornered part
// will not seat in a pocket or a slot cut with it. A RELIEF cuts a little further at each such
// corner so it will: a tool-sized bite out of both walls. Here it is a setting of the Pocket
// or Profile operation rather than a change to the path (tools/cornerTreatment does that), so
// the size follows the tool — choose a smaller one and the next Generate makes smaller bones —
// and the drawing, its SVG/DXF export and its tabs stay exactly as drawn.
//
// It works on the FLATTENED design rings, just before they are offset: each corner gets a disk
// one tool radius (plus RELIEF_CLEAR_MM) across, added to the area the tool works in. On the
// tool's side of the ring (`in`: a pocket wall, an inside profile) the disk is UNIONED in; on
// the far side (`out`: an outside profile, an island, a hole in a pocket) it is SUBTRACTED from
// the material. The offset that follows then has room to put the tool's centre on the disk's
// centre, and the tool cuts the bone.
//
//   dogbone   centred on the corner's bisector a disk radius out: it just reaches the corner
//             and bites equally into both walls.
//   minimal   the same, `shortMM` further out along the bisector: it stops that far short of
//             the corner, so it bites less into the walls and the bone shows less. The part
//             then needs a slightly eased corner to seat (or a tap).
//   tbone     centred a disk radius along the LONGER wall: it bites only past the end of the
//             shorter one — into the end grain of a mortise, say, not its face.
//
// WHICH CORNERS. Only those on the tool's side that turn by at least MIN_TURN_DEG, and a
// ROUNDED corner tighter than the tool counts as one: the tool cannot follow a curve tighter
// than its own radius, so for it that is a sharp corner, and the bone goes where the sharp
// corner would have been (the meeting point of the two straight runs either side). A curve
// the tool can follow gets nothing.

import { differenceD, unionD, FillRule } from 'clipper2-ts'
import { ptSegDist, signedArea, type Pt2 } from './pathFlattener'

export type CornerRelief = 'dogbone' | 'minimal' | 'tbone'
/** What an operation stores: a relief, or 'none' (as absent, which every older one reads as). */
export type ReliefSetting = CornerRelief | 'none'

export const CORNER_RELIEF_LABEL: Record<CornerRelief, string> = {
  dogbone: 'Dogbone', minimal: 'Minimal dogbone', tbone: 'T-bone',
}

/** How far short of the corner a minimal dogbone stops, as a percentage of the tool's
 *  diameter, when the operation does not say. */
export const DEFAULT_RELIEF_SHORT_PCT = 10

/** A touch over the tool's radius, so the offset is never asked to fit the tool exactly. */
export const RELIEF_CLEAR_MM = 0.2

/** A corner turns by at least this to get a relief: a hexagon's (60°) does, a 16-sided
 *  circle's (22.5°) does not. */
export const MIN_TURN_DEG = 25

export interface ReliefParams {
  style: CornerRelief
  /** The radius of the tool that cuts the finished wall, mm. */
  toolRadiusMM: number
  /** Minimal only: how far short of the corner the bone stops, mm. */
  shortMM?: number
}

/** The tool's side of a ring: `in` — inside it (a pocket's wall, an inside profile);
 *  `out` — outside it (an outside profile, an island, a hole in a pocket). */
export type ToolSide = 'in' | 'out'

const SAMPLE_TOL_MM = 0.005
const PRECISION = 6

interface Corner { at: Pt2; tin: Pt2; tout: Pt2; turn: number; lin: number; lout: number }

const sub = (a: Pt2, b: Pt2): Pt2 => [a[0] - b[0], a[1] - b[1]]
const len = (v: Pt2) => Math.hypot(v[0], v[1])
const unit = (v: Pt2): Pt2 => { const l = len(v); return l < 1e-12 ? [0, 0] : [v[0] / l, v[1] / l] }
const cross = (a: Pt2, b: Pt2) => a[0] * b[1] - a[1] * b[0]
const signedTurn = (a: Pt2, b: Pt2) => Math.atan2(cross(a, b), a[0] * b[0] + a[1] * b[1])

function dropClosingDuplicate(ring: Pt2[]): Pt2[] {
  const n = ring.length
  if (n > 1 && Math.abs(ring[0][0] - ring[n - 1][0]) < 1e-9 && Math.abs(ring[0][1] - ring[n - 1][1]) < 1e-9) return ring.slice(0, -1)
  return ring
}

/**
 * The corners of a CCW ring that turn toward `sign` (+1 left, −1 right) by MIN_TURN_DEG or
 * more, a run of short turns that together bend tighter than `radius` counting as one.
 */
export function findCorners(ring: Pt2[], sign: 1 | -1, radius: number): Corner[] {
  const n = ring.length
  if (n < 3) return []
  const edge = (i: number) => sub(ring[(i + 1) % n], ring[i])          // edge i: vertex i → i+1
  const turnAt = (i: number) => signedTurn(edge((i - 1 + n) % n), edge(i))
  const turns = ring.map((_, i) => turnAt(i))
  const lens = ring.map((_, i) => len(edge(i)))
  // Start the scan at the vertex that turns least, so no run is cut in two by the wrap.
  let start = 0
  for (let i = 1; i < n; i++) if (Math.abs(turns[i]) < Math.abs(turns[start])) start = i
  const bendy = (i: number) => Math.abs(turns[i]) > 1e-3
  const out: Corner[] = []
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n
    if (!bendy(i)) continue
    // Grow a run from i while its turns keep one direction and bend tighter than `radius`:
    // on a curve of radius ρ each chord is about ρ times the turn at its ends, so a chord
    // long for its turns is a straight between two corners (a slot's two ends), not a curve.
    let total = turns[i], last = i, steps = 0
    while (k + steps + 1 < n) {
      const j = (last + 1) % n
      if (!bendy(j) || Math.sign(turns[j]) !== Math.sign(total)) break
      if (lens[last] / ((Math.abs(turns[last]) + Math.abs(turns[j])) / 2) >= radius) break
      total += turns[j]; last = j; steps++
    }
    k += steps
    if (Math.sign(total) !== sign || Math.abs(total) < (MIN_TURN_DEG * Math.PI) / 180) continue
    // A run that turns back on itself (a slot's round end) has no corner to relieve.
    if (Math.abs(total) > Math.PI - 0.05) continue
    const tin = unit(edge((i - 1 + n) % n)), tout = unit(edge(last))
    // The corner the tool sees: where the straight runs either side of the run would meet.
    let at: Pt2 = ring[i]
    if (last !== i) {
      const c = cross(tin, tout)
      if (Math.abs(c) < 1e-6) continue
      const d = sub(ring[last], ring[i])
      const a = cross(d, tout) / c
      at = [ring[i][0] + tin[0] * a, ring[i][1] + tin[1] * a]
    }
    out.push({ at, tin, tout, turn: Math.abs(total), lin: lens[(i - 1 + n) % n], lout: lens[last] })
  }
  return out
}

function disk(cx: number, cy: number, r: number): { x: number; y: number }[] {
  const step = 2 * Math.acos(Math.max(-1, 1 - SAMPLE_TOL_MM / r))
  const m = Math.max(16, Math.ceil((2 * Math.PI) / step))
  // Circumscribed, not inscribed: the chords then never cut inside the true circle.
  const rr = r / Math.cos(Math.PI / m)
  return Array.from({ length: m }, (_, i) => {
    const a = (2 * Math.PI * i) / m
    return { x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) }
  })
}

/** The disk that relieves one corner, as [cx, cy], or null when it would change nothing. */
function reliefCentre(c: Corner, R: number, p: ReliefParams): Pt2 | null {
  const bis = unit([c.tout[0] - c.tin[0], c.tout[1] - c.tin[1]])   // into the corner's mouth
  if (len(bis) === 0) return null
  // Where the tool's centre sits in the corner without relief: R / cos(turn/2) from it.
  const reach = R / Math.cos(c.turn / 2)
  if (p.style === 'tbone') {
    const u: Pt2 = c.lin >= c.lout ? [-c.tin[0], -c.tin[1]] : c.tout
    return [c.at[0] + u[0] * R, c.at[1] + u[1] * R]
  }
  const d = R + (p.style === 'minimal' ? Math.max(0, p.shortMM ?? 0) : 0)
  if (d >= reach - 1e-6) return null
  return [c.at[0] + bis[0] * d, c.at[1] + bis[1] * d]
}

/**
 * How far past the drawn walls the bones of `rings` reach, at most: 0 when no corner gets
 * one. A bone sits in a corner whichever way the ring turns there (a hole's corners are cut
 * from outside it), so both hands are looked at. Never less than the true reach — the start
 * height is read with it (cam/startHeight), and too little starts a cut inside solid stock.
 */
export function reliefReachMM(rings: Pt2[][], p: ReliefParams | undefined): number {
  if (!p || p.toolRadiusMM <= 0) return 0
  const R = p.toolRadiusMM + RELIEF_CLEAR_MM
  let reach = 0
  for (const ring of rings) {
    const base = dropClosingDuplicate(ring)
    if (base.length < 3) continue
    const ccw = signedArea(base) >= 0 ? base : [...base].reverse()
    for (const c of [...findCorners(ccw, 1, p.toolRadiusMM), ...findCorners(ccw, -1, p.toolRadiusMM)]) {
      const ctr = reliefCentre(c, R, p)
      if (!ctr) continue
      // How deep the bone's centre stands inside the nearer of the two walls…
      const d = Math.hypot(ctr[0] - c.at[0], ctr[1] - c.at[1])
      const inside = p.style === 'tbone' ? 0 : d * Math.cos(c.turn / 2)
      // …and, at a rounded corner, how far its sharp point is from the curve drawn there.
      const off = Math.min(...ccw.map((a, i) => { const b = ccw[(i + 1) % ccw.length]; return ptSegDist(c.at[0], c.at[1], a[0], a[1], b[0], b[1]) }))
      reach = Math.max(reach, R - inside + off)
    }
  }
  return reach
}

/**
 * `ring` with a relief cut at each corner on `side` — see the file comment. Returns the
 * ring unchanged (as its only element) when no corner needs one, and keeps its winding.
 * An `out` relief can split a thin ring in two, so the answer is a list.
 */
export function relieveRing(ring: Pt2[], side: ToolSide, p: ReliefParams): Pt2[][] {
  const base = dropClosingDuplicate(ring)
  if (base.length < 3 || p.toolRadiusMM <= 0) return [ring]
  const wasCCW = signedArea(base) >= 0
  const ccw = wasCCW ? base : [...base].reverse()
  const R = p.toolRadiusMM + RELIEF_CLEAR_MM
  const corners = findCorners(ccw, side === 'in' ? 1 : -1, p.toolRadiusMM)
  const disks = corners.flatMap((c) => {
    const ctr = reliefCentre(c, R, p)
    return ctr ? [disk(ctr[0], ctr[1], R)] : []
  })
  if (disks.length === 0) return [ring]
  const subject = [ccw.map(([x, y]) => ({ x, y }))]
  const result = side === 'in'
    ? unionD(subject, disks, FillRule.NonZero, PRECISION)
    : differenceD(subject, disks, FillRule.NonZero, PRECISION)
  const rings = result.map((r) => r.map(({ x, y }) => [x, y] as Pt2)).filter((r) => r.length >= 3)
  // A union that does not come back as one outline (a disk bridging a slit into a hole) is
  // not a corner relief any more; leave the ring as drawn rather than cut something odd.
  if (side === 'in' && (rings.length !== 1 || signedArea(rings[0]) <= 0)) return [ring]
  const solids = rings.filter((r) => signedArea(r) > 1e-6)
  if (solids.length === 0) return [ring]
  return solids.map((r) => (wasCCW ? r : [...r].reverse()))
}

/** Every ring of `rings` relieved on `side`. */
export function relieveRings(rings: Pt2[][], side: ToolSide, p: ReliefParams | undefined): Pt2[][] {
  if (!p) return rings
  return rings.flatMap((r) => relieveRing(r, side, p))
}

/** The relief an operation asks for, sized for the tool that cuts the finished wall. */
export function reliefFor(
  op: { cornerRelief?: ReliefSetting; reliefShortPct?: number },
  toolRadiusMM: number,
): ReliefParams | undefined {
  if (!op.cornerRelief || op.cornerRelief === 'none' || toolRadiusMM <= 0) return undefined
  return {
    style: op.cornerRelief,
    toolRadiusMM,
    ...(op.cornerRelief === 'minimal'
      ? { shortMM: (2 * toolRadiusMM * (op.reliefShortPct ?? DEFAULT_RELIEF_SHORT_PCT)) / 100 }
      : {}),
  }
}
