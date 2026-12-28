// THE ROTARY STOCK AS IT IS CUT: one radius per (u, angle) cell, the way a board is one height per
// (x, y) cell (sim/heightfield). The tool stands over the centreline and the bar turns under it
// (cam/rotaryModel has the frame), so what a cell loses is worked out along its own ray: the first
// radius at which the ray meets the tool. One radius per ray cannot hold an undercut, and a tool
// over the centreline cannot cut one.
import { segTool, type SimSegment, type ToolState } from './gcodeParser'
import { RAPID_GOUGE_MIN_MM, type RapidGouge } from './rapidGouge'
import { barSurface } from '../cam/rotaryCarve'
import type { RotaryFrame, RotaryStock } from '../cam/rotary'

const TAU = 2 * Math.PI
const LUT = 512
const MARK_MIN_MM = 0.1

/** A tool's surface over its tip, by distance from its axis. */
export interface ToolSurface { R: number; f: Float32Array }

export function surfaceOf(ts: ToolState, slimMM = 0): ToolSurface {
  const r = ts.toolDiameterMM / 2, R = Math.max(0.05, r - slimMM)
  const tan = ts.toolVbitHalfAngleTan, tip = ts.toolTipRadiusMM ?? 0
  const corner = ts.toolBallNose ? r : Math.min(r, ts.toolCornerRadiusMM ?? 0)
  const f = new Float32Array(LUT + 2)
  for (let i = 0; i <= LUT + 1; i++) {
    const d = Math.min(R, (i / LUT) * R) + slimMM
    if (tan) {
      // A cone blended into a ball on its tip (a V-bit's has none).
      const dT = tip / Math.sqrt(1 + tan * tan)
      f[i] = d <= dT ? tip - Math.sqrt(Math.max(0, tip * tip - d * d))
        : tip - Math.sqrt(Math.max(0, tip * tip - dT * dT)) + (d - dT) / tan
    } else if (corner > 0) {
      const e = Math.max(0, d - (r - corner))
      f[i] = corner - Math.sqrt(Math.max(0, corner * corner - e * e))
    }
  }
  return { R, f }
}

export class RotaryField {
  readonly nu: number
  readonly na: number
  readonly du: number
  readonly dth: number
  /** Radius by cell, rows along the bar. Row i is at u = i * du, column k at angle k * dth. */
  readonly r: Float32Array
  /** 1 where a rapid left the surface. */
  readonly mark: Uint8Array
  private readonly sin: Float32Array
  private readonly cos: Float32Array
  dirty = true

  constructor(readonly bar: Pick<RotaryStock, 'shape' | 'lengthMM' | 'sizeMM'>, readonly cellMM: number) {
    const swept = bar.shape === 'round' ? bar.sizeMM / 2 : bar.sizeMM * Math.SQRT1_2
    this.nu = Math.max(2, Math.ceil(bar.lengthMM / cellMM) + 1)
    this.du = bar.lengthMM / (this.nu - 1)
    this.na = Math.max(64, Math.ceil((TAU * swept) / cellMM / 8) * 8)   // a column on every face's middle and every corner
    this.dth = TAU / this.na
    this.r = new Float32Array(this.nu * this.na)
    this.mark = new Uint8Array(this.nu * this.na)
    this.sin = new Float32Array(this.na); this.cos = new Float32Array(this.na)
    for (let k = 0; k < this.na; k++) { this.sin[k] = Math.sin(k * this.dth); this.cos[k] = Math.cos(k * this.dth) }
    this.reset()
  }

  reset(): void {
    const s = barSurface(this.bar.shape, this.bar.sizeMM)
    const row = Float32Array.from({ length: this.na }, (_, k) => s(k * this.dth))
    for (let i = 0; i < this.nu; i++) this.r.set(row, i * this.na)
    this.mark.fill(0)
    this.dirty = true
  }

  /**
   * One move: the tip from (u0, a0, r0) to (u1, a1, r1), angles in radians, radii from the
   * centreline. Returns the most it took off any one cell. `rapid` marks what it lowers; a cut
   * clears the mark wherever it reaches.
   *
   * `from` and `to` cut only that stretch of the move, as playback does frame by frame. THE STAMPS ARE THE WHOLE
   * MOVE'S, wherever it is cut in two: laid out afresh over each stretch they fell in other places at every
   * playback speed, and the finish of the wood changed with it. So the wood trails the tool by up to a stamp.
   */
  carve(u0: number, a0: number, r0: number, u1: number, a1: number, r1: number, tool: ToolSurface, rapid: boolean, from = 0, to = 1): number {
    const far = Math.max(r0, r1, 1)
    const len = Math.hypot(u1 - u0, r1 - r0, (a1 - a0) * far)
    // Stamped closely enough that the ridges between stamps are microns.
    const n = Math.max(1, Math.ceil(len / Math.max(this.cellMM * 0.75, tool.R * 0.12)))
    let most = 0
    const first = from > 0 ? Math.floor(from * n + 1e-9) + 1 : len === 0 ? 1 : 0, last = to >= 1 ? n : Math.floor(to * n + 1e-9)
    // Half of what lies between two stamps: at the very edge of the tool a stamp is a sliver narrower than that,
    // and the row there, a flat face's, came out in teeth. Taken at the outside of the bar, where they lie furthest apart.
    const outside = this.bar.shape === 'round' ? this.bar.sizeMM / 2 : this.bar.sizeMM * Math.SQRT1_2
    const between = Math.hypot(u1 - u0, r1 - r0, (a1 - a0) * outside) / n / 2
    for (let s = first; s <= last; s++) {
      const t = s / n
      most = Math.max(most, this.stamp(u0 + (u1 - u0) * t, a0 + (a1 - a0) * t, r0 + (r1 - r0) * t, tool, rapid, between))
    }
    return most
  }

  private stamp(u: number, a: number, tipR: number, { R, f }: ToolSurface, rapid: boolean, between: number): number {
    const { nu, na, du, dth, r, mark, sin, cos } = this
    const tip = Math.max(0.02, tipR), k = LUT / R
    const i0 = Math.max(0, Math.ceil((u - R) / du)), i1 = Math.min(nu - 1, Math.floor((u + R) / du))
    const mid = Math.round(a / dth), off = a - mid * dth
    const so = Math.sin(off), co = Math.cos(off)
    let most = 0
    for (let i = i0; i <= i1; i++) {
      const x = Math.abs(i * du - u), half = Math.max(Math.min(between, R), Math.sqrt(Math.max(0, R * R - x * x))), base = i * na
      const start = tip + f[(x * k) | 0]
      for (let side = -1; side <= 1; side += 2) {
        for (let j = side < 0 ? 1 : 0; j < na / 4; j++) {
          // The ray's angle from the tool's axis: j columns off, less the part-cell the tool is at.
          const sj = side * sin[j], cj = cos[j]
          const sd = Math.abs(sj * co - cj * so), cd = cj * co + sj * so
          if (cd < 0.02) break
          let s = start / cd
          if (s * sd > half) break
          let c = (mid + side * j) % na
          if (c < 0) c += na
          const at = base + c, had = r[at]
          if (had < s && !(mark[at] && !rapid)) continue
          // Along the ray the tool's surface rises as the ray leans away from it.
          for (let it = 0; it < 4; it++) {
            const y = s * sd
            if (y > half) { s = Infinity; break }
            s = (tip + f[Math.min(LUT, (Math.sqrt(x * x + y * y) * k) | 0)]) / cd
          }
          // Further out than the tool's side the ray is in wood again: what is there still stands
          // (an ear beside the centreline, with the tool cutting between them). A radius cannot
          // say there is a gap under it, so the cell waits until the tool takes the outside too.
          if (s < had && (had * sd > half || had * cd < tip + f[Math.min(LUT, (Math.sqrt(x * x + had * sd * had * sd) * k) | 0)])) continue
          if (s < had) {
            if (had - s > most) most = had - s
            r[at] = s
            // A graze under what the grid can tell is not a rapid in the wood.
            mark[at] = rapid ? (had - s > MARK_MIN_MM ? 1 : mark[at]) : 0
            this.dirty = true
          } else if (!rapid && mark[at] && s <= had + 0.01) { mark[at] = 0; this.dirty = true }
        }
      }
    }
    return most
  }
}

const RAD = Math.PI / 180

/**
 * A program parsed for rotary stock, put on the bar in place: A as the bar counts it, and how far
 * each move goes over the wood for what the controller counts (`SimSegment.surf`). Z must already be
 * measured from the radius the bare stock sweeps, and X/Y be on the drawing's axes.
 */
export function movesOntoBar(segs: SimSegment[], frame: RotaryFrame): void {
  for (const s of segs) {
    s.a = (s.a ?? 0) * frame.aSign; s.prevA = (s.prevA ?? 0) * frame.aSign
    const along = Math.hypot(s.x - s.prevX, s.y - s.prevY, s.z - s.prevZ), da = s.a - s.prevA
    const counted = Math.hypot(along, da)
    const r = Math.max(0.5, frame.sweptMM + (s.z + s.prevZ) / 2)
    s.surf = counted > 0 ? Math.hypot(along, da * RAD * r) / counted : 1
  }
}

/** Where a move is along the bar, from the chuck end. */
export const alongBar = (x: number, y: number, frame: RotaryFrame): number => (frame.across ? x : y) + frame.zeroMM

/** Carve one move of a program (on the bar: `movesOntoBar`) from `from` to `to`, fractions of it. */
export function carveMove(field: RotaryField, s: SimSegment, frame: RotaryFrame, tool: ToolSurface, from = 0, to = 1): number {
  // Wholly outside what the bare stock sweeps: it touches nothing.
  if (s.z >= 0 && s.prevZ >= 0) return 0
  const u0 = alongBar(s.prevX, s.prevY, frame), u1 = alongBar(s.x, s.y, frame)
  const a0 = s.prevA! * RAD, a1 = s.a! * RAD, r0 = frame.sweptMM + s.prevZ, r1 = frame.sweptMM + s.z
  return field.carve(u0, a0, r0, u1, a1, r1, tool, s.rapid, from, to)
}

/** The rapids that go into the bar, as sim/rapidGouge finds a board's: each is JUDGED with the tool
 *  slimmed past what the grid can place, then carved at its real size. */
export function* scanRotaryRapids(segs: SimSegment[], toolStates: ToolState[], frame: RotaryFrame): Generator<void, RapidGouge[]> {
  const cell = Math.max(0.2, Math.sqrt((frame.bar.lengthMM * TAU * frame.sweptMM) / 700_000))
  const field = new RotaryField(frame.bar, cell)
  const real = toolStates.map((t) => surfaceOf(t)), slim = toolStates.map((t) => surfaceOf(t, Math.min(cell * 1.5, t.toolDiameterMM / 4)))
  const out: RapidGouge[] = []
  for (let i = 0; i < segs.length; i++) {
    if (i % 64 === 63) yield
    const s = segs[i], k = toolStates[s.toolStateIdx] ? s.toolStateIdx : toolStates.indexOf(segTool(s, toolStates))
    if (k < 0) continue
    if (s.rapid) {
      const took = carveMove(field, s, frame, slim[k])
      if (took > RAPID_GOUGE_MIN_MM) out.push({ segIdx: i, lineIdx: s.lineIdx, depthMM: took, x: s.x, y: s.y })
    }
    carveMove(field, s, frame, real[k])
  }
  return out
}
