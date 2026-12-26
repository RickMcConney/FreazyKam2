// A MODEL ON THE BAR (cam/rotary). An STL on rotary stock is held by its own axis: which way of
// the model runs from the chuck to the tail, how far it is turned about the bar, its scale, and
// how far along its middle sits. Everything that reads the model (the carve, the canvas picture,
// the 3D view) takes its vertices through `barVertices`, so they cannot disagree.
//
// THE BAR'S FRAME. U runs from the chuck to the tail, W is up (towards the tool) and V = W x U.
// A point of the bar is (u, rho, theta), theta turning from W towards -V, which is the right-handed
// turn about U: the way the A axis counts. The tool stands over the centreline, so with A at
// theta it cuts the bar at theta.
import type { StlModelBounds } from '../importers/svgImporter'

export type ModelUp = 'z+' | 'z-' | 'x+' | 'x-' | 'y+' | 'y-'
export const MODEL_UPS: readonly ModelUp[] = ['z+', 'z-', 'x+', 'x-', 'y+', 'y-']

export interface RotaryPlace {
  /** The way of the model that points from the chuck to the tail. */
  up: ModelUp
  /** Turned about the bar, degrees, as the A axis counts. */
  turnDeg: number
  scale: number
  /** The model's middle, from the chuck end of the bar. */
  atMM: number
  /** The bar lay across the drawing when the outline was last set (rotarySeat). */
  across: boolean
}

// Model axis index and sign for U, V, W: right-handed, U x V = W.
const FRAMES: Record<ModelUp, [number, number, number, number, number, number]> = {
  'z+': [2, 1, 0, 1, 1, 1], 'z-': [2, -1, 1, 1, 0, 1],
  'x+': [0, 1, 1, 1, 2, 1], 'x-': [0, -1, 2, 1, 1, 1],
  'y+': [1, 1, 2, 1, 0, 1], 'y-': [1, -1, 0, 1, 2, 1],
}

const lows = (b: StlModelBounds) => [b.minX, b.minY, b.minZ]
const highs = (b: StlModelBounds) => [b.maxX, b.maxY, b.maxZ]

/** The model's length along the bar and its width across it, unscaled. */
export function modelOnBar(b: StlModelBounds, up: ModelUp): { lengthMM: number; widthMM: number } {
  const f = FRAMES[up], lo = lows(b), hi = highs(b)
  return { lengthMM: hi[f[0]] - lo[f[0]], widthMM: Math.max(hi[f[2]] - lo[f[2]], hi[f[4]] - lo[f[4]]) }
}

/** The model's vertices in the bar's frame, as (u, V, W) triples, about the centreline. Its box's
 *  middle goes on the centreline. */
export function barVertices(positions: Float32Array, b: StlModelBounds, place: RotaryPlace): Float32Array {
  const [ui, us, vi, vs, wi, ws] = FRAMES[place.up]
  const lo = lows(b), hi = highs(b)
  const cu = (lo[ui] + hi[ui]) / 2, cv = (lo[vi] + hi[vi]) / 2, cw = (lo[wi] + hi[wi]) / 2
  const k = place.scale, c = Math.cos(place.turnDeg * Math.PI / 180), s = Math.sin(place.turnDeg * Math.PI / 180)
  const out = new Float32Array(positions.length)
  for (let i = 0; i < positions.length; i += 3) {
    const v = (positions[i + vi] - cv) * vs * k, w = (positions[i + wi] - cw) * ws * k
    out[i] = place.atMM + (positions[i + ui] - cu) * us * k
    out[i + 1] = v * c - w * s
    out[i + 2] = w * c + v * s
  }
  return out
}

/** How far the model reaches from the centreline. */
export function reachMM(bar: Float32Array): number {
  let r = 0
  for (let i = 0; i < bar.length; i += 3) r = Math.max(r, bar[i + 1] * bar[i + 1] + bar[i + 2] * bar[i + 2])
  return Math.sqrt(r)
}
