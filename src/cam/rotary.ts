// ROTARY STOCK: a bar held between a chuck and a tailstock, turned by the machine's A axis.
//
// The drawing shows it FROM THE SIDE: as long as the bar, as tall as its size, with the
// rotary's centreline half way up. So the stock's box (width, height, thickness) still means
// what it does for a board, and everything that reads it (the canvas, fit, snapping, the
// rulers) goes on working. Those three, the work origin and the Z datum are WORKED OUT from
// what is here (`rotaryBox`) and never set on their own while the stock is rotary.
//
// Plain data and arithmetic: the stock's store, the canvas and the 3D view all read it.
import { drawingAxes, originWorldXY, toMachine, type MachineXDir, type OriginPosition } from './machineFrame'

export type RotaryShape = 'round' | 'square'
/** The machine axis the rotary's centreline lies along. */
export type RotaryAxis = 'x' | 'y'

/** The board the stock was before, so turning rotary off gives it back. */
export interface FlatStock {
  widthMM: number
  heightMM: number
  thicknessMM: number
  origin: OriginPosition
  zOrigin: 'top' | 'bottom'
}

export interface RotaryStock {
  shape: RotaryShape
  axis: RotaryAxis
  lengthMM: number
  /** A round bar's DIAMETER, a square bar's side. */
  sizeMM: number
  /** How much of each end is not to be cut: what the chuck grips, and the tailstock's end.
   *  The chuck is at the low end of the axis on the drawing (left, or the bottom). */
  chuckMM: number
  tailMM: number
  /** A tailstock holds the far end. Without one that end is free: nothing of it is held, and the
   *  last piece's top is carved right to its middle. */
  tailstock: boolean
  /** Where along the bar the work zero is. Across it, zero is always the centreline. */
  zeroAt: 'chuck' | 'middle' | 'tail'
  /** How far in from the part that is HELD the zero lies, at the chuck or a tailstock. Never at the
   *  end itself: every post finishes with a return to X0 Y0, and a chuck stands wider than the wood
   *  the safe height clears. */
  zeroInMM: number
  /** Z0: the centreline, which does not move with the stock's size, or the stock's surface. */
  zZero: 'centre' | 'surface'
  flat: FlatStock
}

export const DEFAULT_ROTARY: Omit<RotaryStock, 'flat'> = {
  shape: 'round', axis: 'x', lengthMM: 200, sizeMM: 50, chuckMM: 10, tailMM: 10, tailstock: true, zeroAt: 'chuck', zeroInMM: 15, zZero: 'centre',
}

/** Does the bar lie ACROSS the drawing (along its width), rather than up it? */
export const rotaryRunsAcross = (axis: RotaryAxis, dir: MachineXDir): boolean =>
  drawingAxes(dir).across.toLowerCase() === axis

/** The stock's box on the drawing, and the origin that goes with it. */
export function rotaryBox(r: RotaryStock, dir: MachineXDir): FlatStock {
  const across = rotaryRunsAcross(r.axis, dir)
  const end = { chuck: 0, middle: 1, tail: 2 }[r.zeroAt]
  const origin = (across ? ['mid-left', 'center', 'mid-right'] : ['bottom-center', 'center', 'top-center'])[end] as OriginPosition
  return {
    widthMM: across ? r.lengthMM : r.sizeMM,
    heightMM: across ? r.sizeMM : r.lengthMM,
    thicknessMM: r.sizeMM,
    origin, zOrigin: 'top',
  }
}

/** The work zero from the chuck end of the bar. */
export function rotaryZeroMM(r: RotaryStock): number {
  const mid = r.lengthMM / 2
  if (r.zeroAt === 'middle') return mid
  if (r.zeroAt === 'chuck') return Math.min(mid, r.chuckMM + r.zeroInMM)
  // A free end has nothing to run into.
  return r.tailstock ? Math.max(mid, r.lengthMM - r.tailMM - r.zeroInMM) : r.lengthMM
}

/**
 * The work zero on the drawing, for any stock: `originWorldXY` for a board, and on a bar the point of
 * its centreline `rotaryZeroMM` along. EVERYTHING that states a position from the zero asks this.
 */
export function workOriginXY(origin: OriginPosition, widthMM: number, heightMM: number, rotary: RotaryStock | null): { x: number; y: number } {
  const o = originWorldXY(origin, widthMM, heightMM)
  if (!rotary) return o
  if (origin === 'center') return o
  // Which way the bar lies is said by the origin that goes with it (rotaryBox).
  return origin.startsWith('mid') ? { x: rotaryZeroMM(rotary), y: o.y } : { x: o.x, y: rotaryZeroMM(rotary) }
}

/** The radius the turning stock sweeps: a square bar's corners reach past its faces. */
export const rotarySweptRadiusMM = (r: Pick<RotaryStock, 'shape' | 'sizeMM'>): number =>
  r.shape === 'round' ? r.sizeMM / 2 : r.sizeMM * Math.SQRT1_2

/** Added to a rotary toolpath's Z (measured from the radius the bare stock sweeps) to state it from
 *  the work zero. */
export const rotaryZOffsetMM = (r: Pick<RotaryStock, 'shape' | 'sizeMM' | 'zZero'>): number =>
  rotarySweptRadiusMM(r) - (r.zZero === 'centre' ? 0 : r.sizeMM / 2)

/** Where the top of the bar stands in work Z, a square one with a flat face up: where a touch plate
 *  lies on it. Not the outside it sweeps, which its corners reach past. */
export const rotarySurfaceZMM = (r: Pick<RotaryStock, 'zZero' | 'sizeMM'>): number => (r.zZero === 'centre' ? r.sizeMM / 2 : 0)

/** What it takes to read a program for the bar, in numbers alone (a worker has no stores). */
export interface RotaryFrame {
  bar: Pick<RotaryStock, 'shape' | 'lengthMM' | 'sizeMM'>
  across: boolean
  sweptMM: number
  /** The program's zero along the bar, from the chuck end. */
  zeroMM: number
  /** +1 where the machine's axis runs from the chuck to the tail, -1 where it runs back. A turns
   *  about the MACHINE's axis, right-handed, so a bar lying the other way round is counted back. */
  aSign: 1 | -1
}

export function rotaryFrame(r: RotaryStock, dir: MachineXDir): RotaryFrame {
  const across = rotaryRunsAcross(r.axis, dir)
  const [mx, my] = toMachine(across ? 1 : 0, across ? 0 : 1, dir)
  const box = rotaryBox(r, dir), org = workOriginXY(box.origin, box.widthMM, box.heightMM, r)
  return {
    bar: { shape: r.shape, lengthMM: r.lengthMM, sizeMM: r.sizeMM }, across, sweptMM: rotarySweptRadiusMM(r),
    zeroMM: across ? org.x : org.y, aSign: mx + my < 0 ? -1 : 1,
  }
}

const num = (v: unknown, min: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min ? v : fallback
const one = <T extends string>(v: unknown, of: readonly T[], fallback: T): T => of.includes(v as T) ? v as T : fallback

/** A rotary stock as a file or this browser kept it, made whole, or null when there is none. */
export function normalizeRotary(v: unknown): RotaryStock | null {
  if (!v || typeof v !== 'object') return null
  const r = v as Partial<RotaryStock>
  const d = DEFAULT_ROTARY
  const f = (r.flat ?? {}) as Partial<FlatStock>
  return fitMargins({
    shape: one(r.shape, ['round', 'square'], d.shape),
    axis: one(r.axis, ['x', 'y'], d.axis),
    lengthMM: num(r.lengthMM, 0.1, d.lengthMM),
    sizeMM: num(r.sizeMM, 0.1, d.sizeMM),
    chuckMM: num(r.chuckMM, 0, d.chuckMM),
    tailMM: num(r.tailMM, 0, d.tailMM),
    tailstock: r.tailstock !== false,
    zeroAt: one(r.zeroAt, ['chuck', 'middle', 'tail'], d.zeroAt),
    zeroInMM: num(r.zeroInMM, 0, d.zeroInMM),
    zZero: one(r.zZero, ['centre', 'surface'], d.zZero),
    flat: {
      widthMM: num(f.widthMM, 0.1, 300), heightMM: num(f.heightMM, 0.1, 200), thicknessMM: num(f.thicknessMM, 0.1, 18),
      origin: one(f.origin, ['top-left', 'top-center', 'top-right', 'mid-left', 'center', 'mid-right', 'bottom-left', 'bottom-center', 'bottom-right'], 'bottom-left'),
      zOrigin: one(f.zOrigin, ['top', 'bottom'], 'top'),
    },
  })
}

/** How much of the tail end is held: none of it with no tailstock. */
export const heldTailMM = (r: Pick<RotaryStock, 'tailMM' | 'tailstock'>): number => (r.tailstock ? r.tailMM : 0)

/** The two margins never take the whole bar: a shorter bar shortens them. */
export function fitMargins(r: RotaryStock): RotaryStock {
  const most = r.lengthMM * 0.9
  const sum = r.chuckMM + r.tailMM
  if (sum <= most) return r
  return { ...r, chuckMM: r.chuckMM * most / sum, tailMM: r.tailMM * most / sum }
}

/** The forms that cut, hold or lay out a flat board. None of them means anything on a bar. */
const FLAT_ONLY: ReadonlySet<string> = new Set([
  'profile', 'pocket', 'drill', 'vcarve', 'surface', 'inlay', 'trochoidal', 'photovcarve', 'profile3d', 'fluting',
  'tabs', 'bridges', 'doublesided', 'tiling', 'nest',
])
/** …and those that make and cut a thing on a bar, which mean nothing on a board. */
const ROTARY_ONLY: ReadonlySet<string> = new Set(['rotary3d', 'revolve'])
export const ROTARY_ONLY_REASON = 'Needs rotary stock: set it in Project settings'
export const FLAT_ONLY_REASON = 'For flat stock only: this project has rotary stock'
export const flatOnly = (formId: string): boolean => FLAT_ONLY.has(formId)
/** Why a form may not open on this stock, or null. */
export const wrongStock = (formId: string, rotary: boolean): string | null =>
  rotary ? (flatOnly(formId) ? FLAT_ONLY_REASON : null) : ROTARY_ONLY.has(formId) ? ROTARY_ONLY_REASON : null
