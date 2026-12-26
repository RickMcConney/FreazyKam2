// A REVOLVED MODEL: a line drawn beside the bar's centreline, turned about it into a solid, as a
// lathe tool's path makes a spindle. It is held in the document as its PROFILE, a list of (along the
// bar, radius) points in the place an imported STL keeps its file (`stlSrc`), so everything that
// takes an STL (the bar, the 3D view, Rotary Carve) takes one of these and none of them knows.
import type { StlModelBounds } from '../importers/svgImporter'
import { flattenPath } from './pathFlattener'

const PREFIX = 'revolve:'
/** Facets round the model: a chord of the circle stands within 3 microns of it at 20 mm. */
const FACETS = 180
const FLATNESS_MM = 0.01
/** A line this near the centreline is on it. */
const ON_AXIS_MM = 0.05

export interface RevolveProfile { closed: boolean; pts: [number, number][] }

/**
 * The profile a path makes, or why it makes none. `across`: the bar lies along the drawing's X;
 * `axisMM` is where its centreline is on the other axis.
 */
export function revolveProfile(d: string, across: boolean, axisMM: number): RevolveProfile | { error: string } {
  const subs = flattenPath(d, FLATNESS_MM).filter((s) => s.length >= 2)
  if (subs.length === 0) return { error: 'This path has no length' }
  if (subs.length > 1) return { error: 'This path is in several pieces: join them into one line first' }
  const raw = subs[0].map(([x, y]): [number, number] => (across ? [x, y - axisMM] : [y, axisMM - x]))
  const lo = Math.min(...raw.map((p) => p[1])), hi = Math.max(...raw.map((p) => p[1]))
  if (lo < -ON_AXIS_MM && hi > ON_AXIS_MM) return { error: 'The path crosses the centreline: draw one side of the shape only' }
  if (Math.max(hi, -lo) <= ON_AXIS_MM) return { error: 'The path lies on the centreline: draw it to one side' }
  const pts = raw.map(([u, r]): [number, number] => [u, Math.abs(r) <= ON_AXIS_MM ? 0 : Math.abs(r)])
  const us = pts.map((p) => p[0])
  if (Math.max(...us) - Math.min(...us) < 0.1) return { error: 'The path has no length along the bar' }
  const first = pts[0], last = pts[pts.length - 1]
  const closed = pts.length > 3 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-3
  return { closed, pts }
}

/** The profile as the text a path keeps it in. */
export const encodeRevolve = (p: RevolveProfile): string =>
  PREFIX + (p.closed ? 'closed' : 'open') + ':' + p.pts.map(([u, r]) => `${+u.toFixed(4)},${+r.toFixed(4)}`).join(';')

export const isRevolve = (src: string): boolean => src.startsWith(PREFIX)

/** Its box, standing on Z as it lies along the bar. */
export function revolveBounds(p: RevolveProfile): StlModelBounds {
  const us = p.pts.map((q) => q[0]), R = Math.max(...p.pts.map((q) => q[1]))
  return { minX: -R, maxX: R, minY: -R, maxY: R, minZ: +Math.min(...us).toFixed(4), maxZ: +Math.max(...us).toFixed(4) }
}

/** The solid's triangles. An open line is closed by a flat face down to the centreline at each end. */
export function revolveMesh(src: string): Float32Array {
  const [, kind, list] = src.split(':')
  const pts = list.split(';').map((s) => s.split(',').map(Number) as [number, number])
  if (kind === 'open') {
    if (pts[0][1] > 0) pts.unshift([pts[0][0], 0])
    if (pts[pts.length - 1][1] > 0) pts.push([pts[pts.length - 1][0], 0])
  }
  const cos = new Float64Array(FACETS + 1), sin = new Float64Array(FACETS + 1)
  for (let k = 0; k <= FACETS; k++) {
    const a = ((k % FACETS) / FACETS) * 2 * Math.PI
    cos[k] = Math.cos(a); sin[k] = Math.sin(a)
  }
  const out: number[] = []
  const put = (p: [number, number], k: number) => out.push(p[1] * cos[k], p[1] * sin[k], p[0])
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]
    if (a[0] === b[0] && a[1] === b[1]) continue
    for (let k = 0; k < FACETS; k++) {
      if (a[1] > 0) { put(a, k); put(a, k + 1); put(b, k) }
      if (b[1] > 0) { put(a, k + 1); put(b, k + 1); put(b, k) }
    }
  }
  return new Float32Array(out)
}
