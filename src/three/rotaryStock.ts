// ROTARY STOCK IN THE 3D VIEW (cam/rotary): the bar as it is cut (sim/rotaryField), the chuck and the
// tailstock's point that hold it, and the centreline it turns on.
//
// Everything here is built in the BAR'S OWN FRAME and stood in the scene by `poseBar`: three's X
// runs from the chuck to the tail, Y is up at A0 and the angle turns from Y towards Z, which is how
// the A axis counts (cam/rotaryModel). The stock turns under the tool as it does on the machine, so
// playback turns the group and never the tool; the models and the toolpaths ride in the same frame.
import * as THREE from 'three'
import { heldTailMM, type RotaryFrame, type RotaryStock } from '../cam/rotary'
import { barSurface } from '../cam/rotaryCarve'
import type { MotionSegment } from '../store/toolpathStore'
import type { SimSegment, ToolState } from '../sim/gcodeParser'
import { GONE_MM, rayToBar } from './barDepth' // what a tip run along the centreline leaves is under GONE_MM
import { carveMove, RotaryField, surfaceOf, type ToolSurface } from '../sim/rotaryField'

const RAD = Math.PI / 180

/** Stand a group that is built in the bar's frame where the drawing has the bar, turned to A. */
export function poseBar(g: THREE.Object3D, bar: { sizeMM: number } | null, across: boolean, aDeg = 0): void {
  if (!bar) { g.position.set(0, 0, 0); g.rotation.set(0, 0, 0, 'XYZ'); return }
  const m = bar.sizeMM / 2
  // CNC +Y is three's -Z, so a bar running up the drawing is turned a quarter anticlockwise.
  g.position.set(across ? 0 : m, m, across ? -m : 0)
  g.rotation.set(-aDeg * RAD, across ? 0 : Math.PI / 2, 0, 'YXZ')
}

/** A rotary toolpath as lines round the bar, long turns drawn as the arcs they are. */
export function rotaryToolpathPositions(segs: MotionSegment[], across: boolean, sweptMM: number): Float32Array {
  const out: number[] = []
  const at = (u: number, r: number, a: number) => out.push(u, r * Math.cos(a), r * Math.sin(a))
  for (let i = 1; i < segs.length; i++) {
    const p = segs[i - 1], c = segs[i]
    const u0 = across ? p.x : p.y, u1 = across ? c.x : c.y
    const r0 = sweptMM + p.z, r1 = sweptMM + c.z, a0 = (p.a ?? 0) * RAD, a1 = (c.a ?? 0) * RAD
    const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (10 * RAD)))
    for (let k = 0; k < n; k++) for (const t of [k / n, (k + 1) / n]) at(u0 + (u1 - u0) * t, r0 + (r1 - r0) * t, a0 + (a1 - a0) * t)
  }
  return new Float32Array(out)
}

export interface RotaryLook { map: THREE.Texture; tileMM: [number, number]; opacity: number; lineColor: string }

const MAX_CELLS = 1_100_000
const CHECKPOINTS = 14

export class RotaryStockView {
  readonly group = new THREE.Group()
  /** The wood alone, for the Stock switch and to see the models through it. */
  private readonly wood = new THREE.Group()
  /** The far end's face, which shrinks as a free end is cut away. */
  private readonly tailEnd: THREE.Mesh
  /** The centreline, drawn through everything: off for a clean picture. */
  readonly line: THREE.LineSegments
  readonly field: RotaryField
  private readonly tex: THREE.DataTexture
  private readonly markTex: THREE.DataTexture
  private readonly mats: THREE.MeshLambertMaterial[] = []
  private readonly tools: ToolSurface[]
  // What has been carved: every move before `next`, and `part` of that one.
  private next = 0
  private part = 0
  private saved: { next: number; r: Float32Array; mark: Uint8Array }[] = []
  catchingUp = false

  constructor(private readonly bar: RotaryStock, private readonly frame: RotaryFrame,
    private readonly segments: SimSegment[], toolStates: ToolState[], look: RotaryLook) {
    const L = bar.lengthMM, D = bar.sizeMM, swept = frame.sweptMM
    this.field = new RotaryField(bar, Math.max(0.12, Math.sqrt((L * 2 * Math.PI * swept) / MAX_CELLS)))
    const { nu, na } = this.field
    this.tools = toolStates.map((t) => surfaceOf(t))
    this.tex = new THREE.DataTexture(this.field.r, na, nu, THREE.RedFormat, THREE.FloatType)
    this.markTex = new THREE.DataTexture(this.field.mark, na, nu, THREE.RedFormat, THREE.UnsignedByteType)
    this.markTex.unpackAlignment = 1
    for (const t of [this.tex, this.markTex]) { t.wrapS = THREE.RepeatWrapping; t.needsUpdate = true }

    this.wood.add(new THREE.Mesh(this.surfaceGeometry(), this.surfaceMaterial(look)))
    this.wood.add(new THREE.Mesh(this.endGeometry(false, look.tileMM), this.woodMaterial(look, 0.55)))
    this.tailEnd = new THREE.Mesh(this.endGeometry(true, look.tileMM), this.woodMaterial(look, bar.tailstock ? 0.55 : 1))
    this.wood.add(this.tailEnd)
    this.group.add(this.wood)

    const steel = new THREE.MeshLambertMaterial({ color: 0x7d858d })
    const add = (geo: THREE.BufferGeometry) => this.group.add(new THREE.Mesh(geo, steel))
    // Just clear of the bar's end, so the two faces never flicker in one plane.
    const body = D * 0.45
    add(new THREE.CylinderGeometry(D * 0.8, D * 0.8, body, 64).rotateZ(-Math.PI / 2).translate(-body / 2 - 0.05, 0, 0))
    const cone = D * 0.35
    if (bar.tailstock) add(new THREE.ConeGeometry(D * 0.18, cone, 48).rotateZ(Math.PI / 2).translate(L + cone / 2 + 0.05, 0, 0))
    if (bar.tailstock) add(new THREE.CylinderGeometry(D * 0.18, D * 0.18, cone, 48).rotateZ(-Math.PI / 2).translate(L + cone * 1.5 + 0.05, 0, 0))
    const past = D * 1.2
    this.line = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-past, 0, 0), new THREE.Vector3(L + past, 0, 0)]),
      new THREE.LineBasicMaterial({ color: look.lineColor, depthTest: false, transparent: true, opacity: 0.6 }))
    this.line.renderOrder = 5
    this.group.add(this.line)
  }

  /** Where a ray in the scene meets the wood as it is cut now. */
  woodAt(ray: THREE.Ray): THREE.Vector3 | null {
    this.group.updateMatrixWorld()
    const t = rayToBar(ray.clone().applyMatrix4(this.group.matrixWorld.clone().invert()), this.field, this.bar.lengthMM, this.frame.sweptMM)
    return t === null ? null : ray.at(t, new THREE.Vector3())
  }

  /** Seen through while the models inside it are what there is to look at. */
  setGhost(on: boolean, opacity: number): void {
    for (const m of this.mats) { m.transparent = on || opacity < 1; m.opacity = on ? 0.3 : opacity; m.depthWrite = !on; m.needsUpdate = true }
  }

  private woodMaterial(look: RotaryLook, shade: number): THREE.MeshLambertMaterial {
    const m = new THREE.MeshLambertMaterial({ map: look.map, color: new THREE.Color(shade, shade, shade), side: THREE.DoubleSide, transparent: look.opacity < 1, opacity: look.opacity })
    this.mats.push(m)
    return m
  }

  private endGeometry(tail: boolean, tile: [number, number]): THREE.BufferGeometry {
    const s = barSurface(this.bar.shape, this.bar.sizeMM), n = 180, x = tail ? this.bar.lengthMM : 0
    const pos = [x, 0, 0], uv = [0, 0], nor = [tail ? 1 : -1, 0, 0], idx: number[] = []
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * 2 * Math.PI, y = s(a) * Math.cos(a), z = s(a) * Math.sin(a)
      pos.push(x, y, z); uv.push(y / tile[0], z / tile[1]); nor.push(tail ? 1 : -1, 0, 0)
      if (k > 0) idx.push(0, k, k + 1)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    g.setIndex(idx)
    return g
  }

  /** A vertex per cell, at (u, angle): the shader reads its radius. One column more than the field
   *  has, so the seam closes. */
  private surfaceGeometry(): THREE.BufferGeometry {
    const { nu, na, du, dth } = this.field, w = na + 1
    const pos = new Float32Array(nu * w * 3), cell = new Float32Array(nu * w * 2)
    for (let i = 0; i < nu; i++) for (let k = 0; k < w; k++) {
      const at = i * w + k
      pos[at * 3] = i * du; pos[at * 3 + 1] = k * dth
      cell[at * 2] = (k + 0.5) / na; cell[at * 2 + 1] = (i + 0.5) / nu
    }
    const idx = new Uint32Array((nu - 1) * na * 6)
    let o = 0
    for (let i = 0; i < nu - 1; i++) for (let k = 0; k < na; k++) {
      const a = i * w + k, b = a + 1, c = a + w, d = c + 1
      idx[o++] = a; idx[o++] = b; idx[o++] = c; idx[o++] = b; idx[o++] = d; idx[o++] = c
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('aCell', new THREE.BufferAttribute(cell, 2))
    g.setIndex(new THREE.BufferAttribute(idx, 1))
    const R = this.frame.sweptMM
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(this.bar.lengthMM / 2, 0, 0), Math.hypot(this.bar.lengthMM / 2, R))
    return g
  }

  private surfaceMaterial(look: RotaryLook): THREE.MeshLambertMaterial {
    const { field, bar, frame } = this
    const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, transparent: look.opacity < 1, opacity: look.opacity })
    this.mats.push(m)
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, {
        uR: { value: this.tex }, uMark: { value: this.markTex }, uWood: { value: look.map },
        uTexel: { value: new THREE.Vector2(1 / field.na, 1 / field.nu) },
        uStep: { value: new THREE.Vector2(field.dth, field.du) },
        uTile: { value: new THREE.Vector2(1 / look.tileMM[0], 1 / look.tileMM[1]) },
        uBar: { value: new THREE.Vector4(bar.sizeMM / 2, bar.shape === 'round' ? 1 : 0, bar.chuckMM, bar.lengthMM - heldTailMM(bar)) },
        uSwept: { value: frame.sweptMM },
      })
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', /* glsl */ `#include <common>
          uniform sampler2D uR; uniform sampler2D uMark; uniform vec2 uTexel; uniform vec2 uStep; uniform vec4 uBar; uniform float uSwept;
          attribute vec2 aCell;
          varying vec2 vGrain; varying float vCut; varying float vMark; varying float vU; varying float vR;`)
        // The normal of the surface itself, from the cells on either side.
        .replace('#include <beginnormal_vertex>', /* glsl */ `
          float _r = texture2D(uR, aCell).r;
          float _c = cos(position.y), _s = sin(position.y);
          float _dt = texture2D(uR, aCell + vec2(uTexel.x, 0.0)).r - texture2D(uR, aCell - vec2(uTexel.x, 0.0)).r;
          vec2 _hi = vec2(aCell.x, min(aCell.y + uTexel.y, 1.0 - 0.5 * uTexel.y)), _lo = vec2(aCell.x, max(aCell.y - uTexel.y, 0.5 * uTexel.y));
          float _dl = texture2D(uR, _hi).r - texture2D(uR, _lo).r;
          vec3 _pt = vec3(0.0, _dt * _c - _r * _s * 2.0 * uStep.x, _dt * _s + _r * _c * 2.0 * uStep.x);
          vec3 _pu = vec3(2.0 * uStep.y, _dl * _c, _dl * _s);
          vec3 objectNormal = normalize(cross(_pt, _pu));`)
        .replace('#include <begin_vertex>', /* glsl */ `
          vec3 transformed = vec3(position.x, _r * _c, _r * _s);
          float _bare = uBar.y > 0.5 ? uBar.x : uBar.x / max(abs(_c), abs(_s));
          vCut = _bare - _r;
          vMark = texture2D(uMark, aCell).r;
          vU = position.x;
          vR = _r;
          vGrain = vec2(position.x, position.y * uSwept);`)
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', /* glsl */ `#include <common>
          uniform sampler2D uWood; uniform vec2 uTile; uniform vec4 uBar;
          varying vec2 vGrain; varying float vCut; varying float vMark; varying float vU; varying float vR;`)
        // Fresh cuts are lifted as a board's are (HeightfieldMaterial), the held ends are darker,
        // and what a rapid cut into is the same magenta.
        .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
          if (vR < ${GONE_MM.toFixed(2)}) discard;
          vec3 _wood = texture2D(uWood, vGrain * uTile).rgb;
          if (vCut > 0.03) _wood = pow(mix(_wood, vec3(dot(_wood, vec3(0.299, 0.587, 0.114))), 0.2), vec3(0.5));
          else if (vU < uBar.z || vU > uBar.w) _wood *= 0.55;
          diffuseColor.rgb = mix(_wood, vec3(0.85, 0.05, 0.6), clamp(vMark * 255.0, 0.0, 1.0) * 0.85);`)
    }
    return m
  }

  get carved(): boolean { return this.next > 0 || this.part > 0 }

  reset(): void {
    if (!this.carved) return
    this.field.reset(); this.next = 0; this.part = 0
  }

  /** Bring the bar to where `t` of move `idx` has been made, for as long as the frame allows. */
  applyUpTo(idx: number, t: number, budgetMs = 24): void {
    const { segments: segs, field } = this
    if (idx < this.next || (idx === this.next && t < this.part - 1e-6)) {
      // A carve cannot be undone: from the last state saved before it, or the bare bar.
      const from = [...this.saved].reverse().find((s) => s.next <= idx)
      if (from) { field.r.set(from.r); field.mark.set(from.mark); field.dirty = true; this.next = from.next } else { field.reset(); this.next = 0 }
      this.part = 0
    }
    const until = performance.now() + budgetMs, every = Math.ceil(segs.length / CHECKPOINTS)
    this.catchingUp = false
    for (let n = 0; this.next < idx; n++) {
      if ((n & 15) === 15 && performance.now() > until) { this.catchingUp = true; return }
      const s = segs[this.next]
      carveMove(field, s, this.frame, this.tools[s.toolStateIdx], this.part, 1)
      this.part = 0
      this.next++
      if (this.next % every === 0 && !this.saved.some((c) => c.next === this.next)) {
        this.saved.push({ next: this.next, r: field.r.slice(), mark: field.mark.slice() })
        this.saved.sort((a, b) => a.next - b.next)
      }
    }
    const s = segs[idx]
    if (s && t > this.part) { carveMove(field, s, this.frame, this.tools[s.toolStateIdx], this.part, t); this.part = t }
  }

  /** The far face to the radius the bar has there now. */
  private fitTailEnd(): void {
    const { r, nu, na } = this.field, pos = this.tailEnd.geometry.attributes.position, n = pos.count - 2
    let most = 0
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * 2 * Math.PI, v = r[(nu - 1) * na + Math.round((k / n) * na) % na]
      most = Math.max(most, v)
      pos.setXYZ(k + 1, this.bar.lengthMM, v * Math.cos(a), v * Math.sin(a))
    }
    pos.needsUpdate = true
    this.tailEnd.visible = most > GONE_MM
  }

  flushToGPU(): boolean {
    if (!this.field.dirty) return false
    if (!this.bar.tailstock) this.fitTailEnd()
    this.tex.needsUpdate = true; this.markTex.needsUpdate = true
    this.field.dirty = false
    return true
  }

  dispose(): void {
    this.group.traverse((o) => {
      const m = o as THREE.Mesh
      m.geometry?.dispose()
      // The wood texture is shared (woodTexture's cache); a material's dispose leaves it be.
      ;(m.material as THREE.Material | undefined)?.dispose()
    })
    this.tex.dispose(); this.markTex.dispose()
    this.saved = []
  }
}
