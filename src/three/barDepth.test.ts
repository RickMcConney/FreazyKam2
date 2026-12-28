// Pan and zoom in the 3D view of a turned bar are measured to the wood that is seen.
import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RotaryField } from '../sim/rotaryField'
import { rayToBar } from './barDepth'
import { installTrackpadGestures } from './trackpadGestures'

// A Ø40 bar, 100 long, turned down to a Ø12 neck between 40 and 60.
const L = 100, R = 20, NECK = 6
const field = new RotaryField({ shape: 'round', lengthMM: L, sizeMM: 2 * R }, 0.5)
for (let i = 0; i < field.nu; i++) if (i * field.du > 40 && i * field.du < 60) field.r.fill(NECK, i * field.na, (i + 1) * field.na)

const ray = (o: [number, number, number], d: [number, number, number]) => new THREE.Ray(new THREE.Vector3(...o), new THREE.Vector3(...d).normalize())
const cast = (r: THREE.Ray) => rayToBar(r, field, L, R)

describe('where a ray meets the bar', () => {
  it('is the wood as it is cut, not the bare bar', () => {
    expect(cast(ray([50, 100, 0], [0, -1, 0]))).toBeCloseTo(100 - NECK, 1)
    expect(cast(ray([20, 100, 0], [0, -1, 0]))).toBeCloseTo(100 - R, 1)
  })
  it('is nothing beside the neck, though the bare bar stood there', () => {
    expect(cast(ray([50, 100, 10], [0, -1, 0]))).toBeNull()
  })
  it('is an end face, seen from the end', () => {
    expect(cast(ray([-30, 5, 5], [1, 0, 0]))).toBeCloseTo(30, 1)
  })
  it('from inside the bare bar but outside the neck, is the neck still ahead', () => {
    expect(cast(ray([50, 10, 0], [0, -1, 0]))).toBeCloseTo(10 - NECK, 1)
  })
})

/** The view as ThreeView sets it up, looking straight down on the neck from `height` over the bar's centreline. */
function view(height: number, onBar = true) {
  const W = 800, H = 600
  const el = Object.assign(new EventTarget(), { clientHeight: H, getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }) }) as unknown as HTMLElement
  const camera = new THREE.PerspectiveCamera(45, W / H, 0.1, 5000)
  const controls = new OrbitControls(camera, null)
  controls.domElement = el   // for its size alone: no listeners of the controls' own
  // The bar lies with its centreline R up, as in the scene.
  const bar = new THREE.Group(); bar.position.set(0, R, 0); bar.updateMatrixWorld()
  const woodAt = (r: THREE.Ray) => { const t = cast(r.clone().applyMatrix4(bar.matrixWorld.clone().invert())); return t === null ? null : r.at(t, new THREE.Vector3()) }
  controls.target.set(50, R, 0)
  camera.position.set(50, R + height, 0.001)
  controls.update()
  const off = installTrackpadGestures(el, camera, controls, () => 2 * R, () => (onBar ? woodAt : null))
  let now = 0
  const send = (type: string, over: Record<string, unknown>) => {
    const e = new Event(type, { cancelable: true })
    now += 1000
    for (const [k, v] of Object.entries({ clientX: W / 2, clientY: H / 2, timeStamp: now, ...over })) Object.defineProperty(e, k, { value: v })
    el.dispatchEvent(e)
  }
  const drag = (button: number) => send('pointerdown', { button, pointerType: 'mouse', isPrimary: true })
  const zoom = () => send('wheel', { deltaX: 0, deltaY: 100, deltaMode: 1, ctrlKey: false })
  const onScreen = (x: number, y: number, z: number) => { camera.updateMatrixWorld(); const p = new THREE.Vector3(x, y, z).project(camera); return { x: (p.x + 1) / 2 * W, y: (1 - p.y) / 2 * H } }
  return { camera, controls, drag, zoom, send, onScreen, off, pivot: () => camera.position.distanceTo(controls.target) }
}

describe('panning over a turned neck', () => {
  it('starts from the distance to the neck, whatever the last zoom left', () => {
    const v = view(30)
    v.controls.target.copy(v.camera.position).add(new THREE.Vector3(0, -0.5, 0)) // a target left just in front of the camera
    v.drag(1)
    expect(v.pivot()).toBeCloseTo(30 - NECK, 1)
  })
  it('moves the wood with the pointer, pixel for pixel, closer than the bare bar stood as well as farther', () => {
    for (const height of [60, 21, 19, 12]) {
      const v = view(height)
      v.zoom(); v.drag(2)
      const was = v.onScreen(50, R + NECK, 0)
      v.controls.enableDamping = false
      v.controls.pan(40, 0)
      expect(v.onScreen(50, R + NECK, 0).x - was.x, `from ${height} mm`).toBeCloseTo(40, 0)
    }
  })
  it('is measured to the wood nearest the pointer when that is on the background', () => {
    const v = view(30)
    v.controls.target.copy(v.camera.position).add(new THREE.Vector3(0, -0.5, 0))
    v.send('pointerdown', { button: 1, pointerType: 'mouse', isPrimary: true, clientX: 400, clientY: 5 })
    expect(v.pivot()).toBeGreaterThan(5)
    expect(v.pivot()).toBeLessThan(31)
  })
  it('leaves the pivot alone for a turn of the view, and for a pan over a flat board', () => {
    const v = view(30), was = v.pivot()
    v.drag(0)
    expect(v.pivot()).toBe(was)
    const board = view(30, false), then = board.pivot()
    board.drag(1)
    expect(board.pivot()).toBe(then)
  })
})

describe('zooming on a turned neck', () => {
  it('is a share of the distance to the neck on both sides of where the bare bar stood', () => {
    for (const height of [21, 19]) { const v = view(height); v.zoom(); expect(v.pivot()).toBeCloseTo(height - NECK, 1) }
  })
  it('over a flat board is still measured to its top face', () => {
    const v = view(30, false)
    v.zoom()
    expect(v.pivot()).toBeCloseTo(30 - R, 3)
  })
})
