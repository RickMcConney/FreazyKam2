// TRACKPAD GESTURES IN THE 3D VIEW, as on the 2D canvas (canvas/wheelGesture.ts):
//   • two fingers pan the view;
//   • Shift + two fingers orbit it (left-drag still does too);
//   • a pinch, and a mouse wheel, zoom towards the cursor.
//
// OrbitControls reads every wheel event as zoom, so a two-finger scroll zoomed in and
// out instead of moving. This listens on the view's container in the CAPTURE phase —
// before the controls' own listener on the canvas — and takes the pans and orbits for
// itself; a pinch and a mouse wheel go on to the controls, which zoom well. Safari's
// pinch arrives as GestureEvents, which the controls do not know: it is dollied here.
//
// A ZOOM STEP IS A SHARE OF THE DISTANCE TO THE ORBIT TARGET (OrbitControls dollies by it).
// After a pan or a zoom towards the cursor that target can sit just in front of the camera
// while the stock under the cursor is still far off, and every step then shrank with it: the
// zoom crawled before it reached the detail. So before each zoom the target is put, straight
// ahead as it was, at the depth of the stock under the cursor — its top face, or its bottom
// from below it — and a step is a share of the real distance. The view does not move; the
// orbit then turns about what was zoomed into.
//
// ON A BAR the top face is no measure: a turned neck lies far under it, so the target closed on that
// plane while the wood was still well off, and pan and zoom both crawled; a step further and the camera
// was through the plane, the bottom counted instead, and the same view panned fast again. `bar` gives
// the wood itself (three/barDepth), and a PAN is measured from it too, not from wherever the last zoom
// left the target. A board has none of this and keeps its plane.

import * as THREE from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { panDelta, wheelClassifier } from '../canvas/wheelGesture'

// How far an orbit turns per pixel of scroll — about what a mouse drag over the same
// distance turns.
const ORBIT_RAD_PER_PX = 0.006
/** Scroll events further apart than this are two gestures. */
const SCROLL_GAP_MS = 200

export function installTrackpadGestures(el: HTMLElement, camera: THREE.PerspectiveCamera, controls: OrbitControls,
  stockTopY: () => number, bar: () => ((ray: THREE.Ray) => THREE.Vector3 | null) | null = () => null): () => void {
  const classify = wheelClassifier()
  const offset = new THREE.Vector3()
  const move = new THREE.Vector3()
  const spherical = new THREE.Spherical()
  // The controls orbit about the scene's +Y; turn into that frame and back.
  const toYUp = new THREE.Quaternion().setFromUnitVectors(camera.up, new THREE.Vector3(0, 1, 0))
  const fromYUp = toYUp.clone().invert()

  /** Slide the camera and its target together, the drawing following the fingers. */
  const pan = (dx: number, dy: number) => {
    offset.copy(camera.position).sub(controls.target)
    const perPx = 2 * offset.length() * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.max(1, el.clientHeight)
    camera.updateMatrix()
    move.setFromMatrixColumn(camera.matrix, 0).multiplyScalar(dx * perPx)
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1).multiplyScalar(-dy * perPx)
    move.add(up)
    camera.position.add(move)
    controls.target.add(move)
    controls.update()
  }

  /** Turn the camera about its target, within the angles the controls allow. */
  const orbit = (dx: number, dy: number) => {
    offset.copy(camera.position).sub(controls.target).applyQuaternion(toYUp)
    spherical.setFromVector3(offset)
    // A scroll moves the content with the fingers, as a drag the other way would.
    spherical.theta += dx * ORBIT_RAD_PER_PX
    spherical.phi = THREE.MathUtils.clamp(spherical.phi + dy * ORBIT_RAD_PER_PX,
      Math.max(1e-4, controls.minPolarAngle), Math.min(Math.PI - 1e-4, controls.maxPolarAngle))
    offset.setFromSpherical(spherical).applyQuaternion(fromYUp)
    camera.position.copy(controls.target).add(offset)
    controls.update()
  }

  const ray = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
  const hit = new THREE.Vector3()
  const ahead = new THREE.Vector3()
  /** The wood of a bar under a point of the view, or nearest to it on screen where that is off the bar.
   *  Null: no wood in view. */
  const barWood = (woodAt: (ray: THREE.Ray) => THREE.Vector3 | null, x: number, y: number): THREE.Vector3 | null => {
    const under = woodAt(ray.ray)
    if (under) return under
    const N = 9, spots: { x: number; y: number; d: number }[] = []
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const sx = (2 * i + 1) / N - 1, sy = (2 * j + 1) / N - 1
      spots.push({ x: sx, y: sy, d: Math.hypot((sx - x) * camera.aspect, sy - y) })
    }
    for (const s of spots.sort((a, b) => a.d - b.d)) {
      ray.setFromCamera(ndc.set(s.x, s.y), camera)
      const p = woodAt(ray.ray)
      if (p) return p
    }
    return null
  }
  /** The orbit target, still straight ahead, at the depth of the stock under (x, y). */
  let held: { wood: THREE.Vector3; x: number; y: number; at: number } | null = null
  const retarget = (clientX: number, clientY: number, zooming = false, now = 0) => {
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)
    camera.updateMatrixWorld()
    ray.setFromCamera(ndc, camera)
    camera.getWorldDirection(ahead)
    const woodAt = bar()
    if (woodAt) {
      // Zooming on one spot keeps the point it began on: the zoom holds that point under the cursor anyway.
      const same = zooming && held && now - held.at < SCROLL_GAP_MS && Math.hypot(clientX - held.x, clientY - held.y) < 3
      const wood = same ? held!.wood : barWood(woodAt, ndc.x, ndc.y)
      held = zooming && wood ? { wood, x: clientX, y: clientY, at: now } : null
      const depth = wood ? hit.copy(wood).sub(camera.position).dot(ahead) : 0
      if (depth > camera.near) controls.target.copy(camera.position).addScaledVector(ahead, depth)
      return
    }
    for (const y of [stockTopY(), 0]) {
      plane.constant = -y
      if (!ray.ray.intersectPlane(plane, hit)) continue
      const depth = hit.sub(camera.position).dot(ahead)
      if (depth <= camera.near) continue
      controls.target.copy(camera.position).addScaledVector(ahead, depth)
      return
    }
  }

  let lastScroll = -Infinity
  const onWheel = (e: WheelEvent) => {
    if (controls.enabled === false) return
    // Never the page: Ctrl + wheel (a pinch, on Windows and in Chrome) would zoom it.
    e.preventDefault()
    const kind = classify(e as WheelEvent & { wheelDeltaY?: number })
    if (kind !== 'pan') { retarget(e.clientX, e.clientY, true, e.timeStamp); return }   // a pinch or a mouse wheel: the controls zoom
    e.stopPropagation()
    const { dx, dy } = panDelta(e, el.clientHeight)
    // Measured once, as the fingers start: over relief it would change speed under them.
    const began = e.timeStamp - lastScroll > SCROLL_GAP_MS
    lastScroll = e.timeStamp
    if (e.shiftKey) { orbit(dx, dy); return }
    if (began && bar()) retarget(e.clientX, e.clientY)
    pan(dx, dy)
  }

  // A drag the controls take for a pan: the middle or right button, the left with a modifier, or a second finger.
  const onDown = (e: PointerEvent) => {
    if (controls.enabled === false || !bar()) return
    const pans = e.pointerType === 'touch' ? !e.isPrimary : e.button === 1 || e.button === 2 || (e.button === 0 && (e.ctrlKey || e.metaKey || e.shiftKey))
    if (pans) retarget(e.clientX, e.clientY)
  }

  // Safari: each change carries the scale since the pinch began.
  let last = 1
  const gStart = (e: Event) => {
    e.preventDefault(); last = 1
    const g = e as Event & { clientX?: number; clientY?: number }
    if (e.type === 'gesturestart' && g.clientX !== undefined && g.clientY !== undefined) retarget(g.clientX, g.clientY)
  }
  const gChange = (e: Event) => {
    e.preventDefault()
    const scale = (e as Event & { scale: number }).scale
    if (!(scale > 0)) return
    offset.copy(camera.position).sub(controls.target)
    const len = THREE.MathUtils.clamp(offset.length() * last / scale, controls.minDistance, controls.maxDistance)
    camera.position.copy(controls.target).add(offset.setLength(len))
    controls.update()
    last = scale
  }

  const opts = { passive: false, capture: true } as AddEventListenerOptions
  el.addEventListener('wheel', onWheel, opts)
  el.addEventListener('pointerdown', onDown, { capture: true })
  el.addEventListener('gesturestart', gStart, opts)
  el.addEventListener('gesturechange', gChange, opts)
  el.addEventListener('gestureend', gStart, opts)
  return () => {
    el.removeEventListener('wheel', onWheel, opts)
    el.removeEventListener('pointerdown', onDown, { capture: true })
    el.removeEventListener('gesturestart', gStart, opts)
    el.removeEventListener('gesturechange', gChange, opts)
    el.removeEventListener('gestureend', gStart, opts)
  }
}
