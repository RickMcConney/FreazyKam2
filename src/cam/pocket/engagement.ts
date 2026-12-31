// How much of the cutter's width is in solid stock along a finished pocket path, so the moves
// that cut wider than the stepover can be fed slower.
//
// The first line of a level is a slot: nothing beside it is cut yet, so the whole diameter is
// in the stock, where every line after it takes only the stepover. It is read off the motion
// itself, not told by the strategies, so a slot anywhere counts: a raster restarting behind an
// island, a contour's innermost ring, a neck one cutter wide.
import type { MotionSegment } from '../../store/toolpathStore'
import type { Pt2 } from '../pathFlattener'
import { SweptArea } from './shared'

/** Most cells the grid of what is cut may use (one byte each; one grid, reused per level). */
const MAX_CELLS = 16_000_000

/** The stepover's share of the width cut, in a few fixed steps: every change of it ends a run
 *  that could have been one arc or line. Up to a third wider than the stepover is an ordinary
 *  cut: a ring that curves toward its stock takes that much all the way round. */
function loadStep(share: number): number {
  return share >= 0.75 ? 1 : share >= 0.5 ? 0.6 : 0.4
}

/** A piece of a level's cut, end point last. */
interface Piece { x: number; y: number; len: number; load: number }

/**
 * `segs` with every level cut that takes more than `stepover` (a share of the diameter) of the
 * cutter's width marked with its `loadScale`, split where that changes. The path itself stays
 * as it was. Ramps and plunges are left alone (they have a feed of their own) and do not count
 * as cutting, so what a ramp has thinned still reads as solid.
 */
export function markWideCuts(segs: MotionSegment[], radiusMM: number, stepover: number): MotionSegment[] {
  if (!(radiusMM > 0) || loadStep(stepover) === 1) return segs
  // A cut at one depth. Anything else passes through.
  const isCut = (i: number) => {
    const s = segs[i], p = segs[i - 1]
    return i > 0 && !s.rapid && !s.travel && !s.arc && !s.toolChange && Math.abs(s.z - p.z) < 1e-6
      && (s.feedScale ?? 1) === 1 && Math.hypot(s.x - p.x, s.y - p.y) > 1e-9
  }
  const levels = new Map<string, number[]>()
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let i = 1; i < segs.length; i++) {
    if (!isCut(i)) continue
    const key = segs[i].z.toFixed(4)
    const at = levels.get(key)
    if (at) at.push(i); else levels.set(key, [i])
    for (const s of [segs[i - 1], segs[i]]) {
      x0 = Math.min(x0, s.x); y0 = Math.min(y0, s.y); x1 = Math.max(x1, s.x); y1 = Math.max(y1, s.y)
    }
  }
  if (levels.size === 0) return segs
  const m = 2 * radiusMM
  const cell = Math.max(radiusMM / 20, Math.sqrt(((x1 - x0 + 2 * m) * (y1 - y0 + 2 * m)) / MAX_CELLS))
  // A pocket so big for its bit that the grid no longer sees a stepover: every cut at full feed,
  // as before there was any of this.
  if (cell > radiusMM / 4) return segs
  const area = new SweptArea(x0 - m, y0 - m, x1 + m, y1 + m, cell)

  const cutInto = new Map<number, Piece[]>()
  for (const at of levels.values()) {
    area.clear()
    // Consecutive cuts are one run; a lift, a link or another depth ends it.
    let run: { i: number; pieces: Piece[] }[] = []
    const endRun = () => {
      settle(run.flatMap((r) => r.pieces), radiusMM)
      for (const r of run) cutInto.set(r.i, joinEqual(r.pieces))
      run = []
    }
    for (let k = 0; k < at.length; k++) {
      const i = at[k]
      if (k > 0 && at[k - 1] !== i - 1) endRun()
      const a: Pt2 = [segs[i - 1].x, segs[i - 1].y], b: Pt2 = [segs[i].x, segs[i].y]
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      const u: Pt2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len]
      const n = Math.max(1, Math.ceil(len / (radiusMM / 4)))
      const pieces: Piece[] = []
      const width = (t: number) => area.uncutAhead([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u, radiusMM)
      // A piece is as wide as the wider of its two ends, so the feed is down before the stock
      // is met. Not at the very end of the move, where what lies ahead is the next one's to cut.
      let w = width(0)
      for (let j = 1; j <= n; j++) {
        const t = j / n
        const next = j < n ? width(t) : w
        const load = loadStep(stepover / Math.max(w, next, stepover))
        pieces.push({ x: j < n ? a[0] + (b[0] - a[0]) * t : b[0], y: j < n ? a[1] + (b[1] - a[1]) * t : b[1], len: len / n, load })
        w = next
      }
      area.add(a, b, radiusMM)
      run.push({ i, pieces })
    }
    endRun()
  }

  const out: MotionSegment[] = []
  for (let i = 0; i < segs.length; i++) {
    const pieces = cutInto.get(i)
    if (!pieces) { out.push(segs[i]); continue }
    for (const p of pieces) out.push(p.load < 1 ? { ...segs[i], x: p.x, y: p.y, loadScale: p.load } : { ...segs[i], x: p.x, y: p.y })
  }
  return out
}

/** Take out the changes of feed too short to matter: full feed for less than a diameter between
 *  two slow stretches stays slow, and a slow stretch no longer than that (the inside of a
 *  corner, which the machine slows for by itself) is left at full feed. */
function settle(pieces: Piece[], radiusMM: number): void {
  const each = (slow: boolean, f: (from: number, to: number, len: number) => void) => {
    for (let i = 0; i < pieces.length;) {
      let j = i, len = 0
      while (j < pieces.length && (pieces[j].load < 1) === slow) len += pieces[j++].len
      if (j > i) f(i, j, len)
      i = Math.max(j, i + 1)
    }
  }
  each(false, (from, to, len) => {
    if (from === 0 || to === pieces.length || len >= 2 * radiusMM) return
    const load = Math.max(pieces[from - 1].load, pieces[to].load)
    for (let i = from; i < to; i++) pieces[i].load = load
  })
  each(true, (from, to, len) => {
    if (len < 2 * radiusMM) for (let i = from; i < to; i++) pieces[i].load = 1
  })
}

/** Neighbouring pieces of one move at the same load as one again. */
function joinEqual(pieces: Piece[]): Piece[] {
  const out: Piece[] = []
  for (const p of pieces) {
    if (out.length > 0 && out[out.length - 1].load === p.load) out[out.length - 1] = p
    else out.push(p)
  }
  return out
}
