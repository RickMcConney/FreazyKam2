// HOW FAR OFF THE WOOD OF A BAR IS, for the 3D view's pan and zoom (trackpadGestures.ts). A board can be
// taken for its top face; a turned piece cannot: a neck lies many millimetres under the bare bar's
// radius, so distances measured to that shrank to nothing before the camera had reached the wood.
import * as THREE from 'three'
import type { RotaryField } from '../sim/rotaryField'

/** Wood thinner than this is not drawn (rotaryStock), and so is not there to hit. */
export const GONE_MM = 0.08

type Bar = Pick<RotaryField, 'r' | 'nu' | 'na' | 'du' | 'dth'>

/** Where a ray in the BAR'S OWN FRAME (three/rotaryStock: X along it, the angle from Y towards Z) first
 *  meets the wood as it is cut now, as a distance along it. Null: it passes by. */
export function rayToBar(ray: THREE.Ray, bar: Bar, lengthMM: number, sweptMM: number): number | null {
  const { origin: o, direction: d } = ray
  // The stretch inside the bare bar: between its end faces, and within the radius it sweeps.
  let t0 = 0, t1 = Infinity
  if (Math.abs(d.x) < 1e-12) { if (o.x < 0 || o.x > lengthMM) return null } else {
    const a = -o.x / d.x, b = (lengthMM - o.x) / d.x
    t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b))
  }
  const A = d.y * d.y + d.z * d.z, B = o.y * d.y + o.z * d.z, C = o.y * o.y + o.z * o.z - sweptMM * sweptMM
  if (A < 1e-12) { if (C > 0) return null } else {
    const q = B * B - A * C
    if (q < 0) return null
    t0 = Math.max(t0, (-B - Math.sqrt(q)) / A); t1 = Math.min(t1, (-B + Math.sqrt(q)) / A)
  }
  if (!(t1 > t0)) return null
  const inWood = (t: number) => {
    const y = o.y + d.y * t, z = o.z + d.z * t
    const i = Math.max(0, Math.min(bar.nu - 1, Math.round((o.x + d.x * t) / bar.du)))
    const k = ((Math.round(Math.atan2(z, y) / bar.dth) % bar.na) + bar.na) % bar.na
    const r = bar.r[i * bar.na + k]
    return r >= GONE_MM && Math.hypot(y, z) <= r
  }
  const n = Math.max(32, Math.min(1500, Math.ceil((t1 - t0) / 0.15))), step = (t1 - t0) / n
  // From inside the wood (the camera has gone through a face) there is nothing in front to measure to
  // until the ray has come out.
  let out = t0 > 0
  for (let s = 0; s <= n; s++) {
    const t = t0 + s * step
    if (!inWood(t)) { out = true; continue }
    if (!out) continue
    let lo = Math.max(t0, t - step), hi = t
    for (let k = 0; k < 12; k++) { const m = (lo + hi) / 2; if (inWood(m)) hi = m; else lo = m }
    return hi
  }
  return null
}
