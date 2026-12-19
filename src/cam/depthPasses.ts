// A V-CARVE IN SEVERAL PASSES. The generator works out the one path that cuts the shape to
// size; this repeats it at shallower levels first, and can leave a last light pass to finish.
//
// It is done to the finished toolpath, not in the generators, because of what a V-cutter is:
// raised by any amount it cuts a narrower groove INSIDE the one it was to cut, so a pass
// clamped to a level can never mark the walls — whatever the move was for (a skeleton run, a
// lap of a flat floor, a floor-clearing loop). That is not true of a tool with a flat end.

import { zPasses } from './geom'
import type { MotionSegment } from '../store/toolpathStore'

export interface DepthPasses {
  /** The most the tip goes down in one pass, mm. Absent/0 = all of it at once. */
  stepDownMM?: number
  /** FINISHING PASS: the passes before it stay this much (mm, in depth) above the final cut,
   *  and the whole carve is then cut once at size. Absent/0 = none. */
  finishMM?: number
}

type Pt = MotionSegment
interface Run { cut: boolean; pts: Pt[]; lengthMM: number }

const EPS = 1e-6

/**
 * `segs` in depth passes measured down from `surfaceZ`. Each stretch between lifts is taken
 * down to depth before the next is started. A pass cuts only what the one before it left
 * above the path: the shallow ends of a carve are at size after the first, and running them
 * again would be air.
 */
export function inDepthPasses(segs: MotionSegment[], passes: DepthPasses | undefined, surfaceZ: number, safeZ: number, stayDown = false): MotionSegment[] {
  const step = Math.max(0, passes?.stepDownMM ?? 0)
  const finish = Math.max(0, passes?.finishMM ?? 0)
  if (!(step > 0) && !(finish > 0)) return segs

  const out: MotionSegment[] = []
  for (const chain of chainsOf(segs)) {
    const path = finish > 0 ? chain.map((p) => ({ ...p, z: p.z + finish })) : chain
    const depth = surfaceZ - path.reduce((m, p) => Math.min(m, p.z), Infinity)
    if (depth <= EPS) continue   // shallower than the finishing pass takes by itself
    const levels = step > 0 ? zPasses(depth, step, surfaceZ) : [surfaceZ - depth]
    // Raised by the finishing allowance, the shallow ends stand above the surface: air.
    let above = finish > 0 ? surfaceZ : Infinity
    for (const level of levels) {
      emitPass(runsBelow(path, above, level), above, safeZ, out, stayDown)
      above = level
    }
  }
  // One sweep of the whole carve, exactly as the generator made it.
  if (finish > 0) for (const s of segs) out.push(s)
  return out
}

/** The cutting moves between lifts, each as its points (the first is where the tool goes in). */
function chainsOf(segs: MotionSegment[]): Pt[][] {
  const chains: Pt[][] = []
  let cur: Pt[] | null = null
  let at: MotionSegment | null = null
  for (const s of segs) {
    if (s.toolChange) { cur = null; continue }
    if (s.rapid) { cur = null; at = s; continue }
    if (!cur) {
      cur = []
      chains.push(cur)
      // A descent that is not straight down is part of the cut.
      if (at && Math.hypot(at.x - s.x, at.y - s.y) > EPS) cur.push({ x: at.x, y: at.y, z: at.z, rapid: false })
    }
    cur.push(s)
  }
  // A lone plunge still cuts its cone.
  return chains.map((c) => (c.length === 1 ? [c[0], c[0]] : c))
}

/** The path split where it crosses `above` and `level`: the stretches below `above` are cut,
 *  no deeper than `level`; the rest an earlier pass has cut already. */
function runsBelow(path: Pt[], above: number, level: number): Run[] {
  const runs: Run[] = []
  const clamp = (p: Pt, cut: boolean): Pt => (cut && p.z < level ? { ...p, z: level } : p)
  const add = (a: Pt, b: Pt, cut: boolean) => {
    let run = runs[runs.length - 1]
    if (!run || run.cut !== cut) { run = { cut, pts: [clamp(a, cut)], lengthMM: 0 }; runs.push(run) }
    run.pts.push(clamp(b, cut))
    run.lengthMM += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
  }
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i]
    // An arc is kept whole.
    if (b.arc) { add(a, b, Math.min(a.z, b.z) < above - EPS); continue }
    const ts = [above, level]
      .filter((z) => Number.isFinite(z) && (a.z - z) * (b.z - z) < 0)
      .map((z) => ({ t: (z - a.z) / (b.z - a.z), z }))
      .sort((p, q) => p.t - q.t)
    let from = a
    for (const { t, z } of ts) {
      const mid: Pt = { ...b, x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y), z }
      add(from, mid, (from.z + mid.z) / 2 < above - EPS)
      from = mid
    }
    add(from, b, (from.z + b.z) / 2 < above - EPS)
  }
  return runs
}

/** stayDown: follow every stretch already at size rather than lift over a long one — a flat
 *  V-carve's wall is one pass at every depth, so no re-entry lands on the finished edge. */
function emitPass(runs: Run[], above: number, safeZ: number, out: MotionSegment[], stayDown: boolean) {
  let last: Pt | null = null
  const lift = () => { if (last) out.push({ x: last.x, y: last.y, z: safeZ, rapid: true }); last = null }
  runs.forEach((run, i) => {
    if (!run.cut) {
      const next = runs[i + 1]
      if (!last || !next) return
      const [a, b] = [run.pts[0], next.pts[0]]
      // Out to a corner and back, all of it cut already: the tool is where it has to be.
      if (Math.hypot(a.x - b.x, a.y - b.y) < 0.01 && Math.abs(a.z - b.z) < 0.01) return
      // Short: stay down and follow the groove. Long: lift over it.
      if (stayDown || run.lengthMM <= 2 * (safeZ - above)) for (const p of run.pts.slice(1)) { out.push({ ...p, rapid: false }); last = p }
      else lift()
      return
    }
    const start = run.pts[0]
    if (!last) {
      out.push({ x: start.x, y: start.y, z: safeZ, rapid: true })
      out.push({ x: start.x, y: start.y, z: start.z, rapid: false })
    }
    for (const p of run.pts.slice(1)) { out.push(p); last = p }
  })
  lift()
}
