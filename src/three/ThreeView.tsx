import { cellOffset, opCell, sameCell, type Cell } from '../cam/sheets'
import type { ImportedPath } from '../importers/svgImporter'
import { currentSheet, pathCell, simProgramIsStaleNow } from '../canvas/useSheets'
import { useUIStore } from '../store/uiStore'
import { useEffect, useRef } from 'react'
import { perfLog } from '../debug'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { installTrackpadGestures } from './trackpadGestures'
import { registerCameraAim } from './cameraAim'
import { useSimStore } from '../store/simStore'
import { useToolpathStore, type MotionSegment } from '../store/toolpathStore'
import { useWorkpieceStore, zDatumOffsetMM } from '../store/workpieceStore'
import { useToolStore } from '../store/toolStore'
import { usePathsStore } from '../store/pathsStore'
import { getCurrentSegIdx, interpolatePos, segFraction, segTool, type SimSegment } from '../sim/gcodeParser'
import { flattenPath } from '../cam/pathFlattener'
import { modelPreviewTrim } from '../cam/profile3d'
import { arcAngles, cornerRadiusMM, fluteHelixFromName, includedAngleDeg, isVCutter, maxCutRadiusMM, type FluteHelix } from '../cam/geom'
import { getBBox } from '../canvas/selectionUtils'
import { opColor, threeColors } from '../colors'
import { HeightfieldMaterial } from './HeightfieldMaterial'
import { buildToolMesh } from './toolMesh'
import { poseBar, rotaryToolpathPositions, RotaryStockView } from './rotaryStock'
import { rotaryFrame, rotaryRunsAcross, rotarySweptRadiusMM, workOriginXY } from '../cam/rotary'
import { barVertices, type ModelUp, type RotaryPlace } from '../cam/rotaryModel'
import { getWoodTexture, setWoodTextureListener, woodTileMM } from './woodTexture'
import SimulationPlayer from '../sim/SimulationPlayer'
// M3 (clockwise viewed from above) is negative rotation about three's +Y.
import { SPINDLE_VIS_RPS } from '../sim/spindleVis'
import { otherSideKey, otherSideProgram } from '../sim/otherSide'
import { decodeStlMesh, type StlMesh } from '../importers/stlImporter'
import { placeStlModel } from '../cam/stlPlacement'
import type { StlModelBounds } from '../importers/stlImporter'
import { toolMeshParams } from './toolMeshParams'
import { token } from '../tokens'
import { materialLook, materialInfo, materialColors, useMaterialStore } from '../store/materialStore'

// Time constant of the Follow Tool camera low-pass, in ms — the time the target
// takes to close ~63% of its distance to the tool. Larger is calmer and laggier.
const FOLLOW_TAU_MS = 450

// ─── coordinate mapping ──────────────────────────────────────────────────────
//
// CNC space: X right, Y away-from-viewer (up in 2D canvas), Z up (into material = negative)
// Three.js:  X right, Y up, Z toward viewer
//
// Mapping: threeX = cncX,  threeY = thicknessMM + cncZ,  threeZ = -cncY

function cncToThree(x: number, y: number, z: number, T: number): [number, number, number] {
  return [x, T + z, -y]
}


// ─── helpers ────────────────────────────────────────────────────────────────

function buildCNCAxes(size: number): THREE.LineSegments {
  const pos = new Float32Array([
    0, 0, 0,   size, 0,    0,
    0, 0, 0,   0,    0,   -size,
    0, 0, 0,   0,    size,  0,
  ])
  const col = new Float32Array([
    1, 0, 0,   1, 0, 0,
    0, 1, 0,   0, 1, 0,
    0, 0, 1,   0, 0, 1,
  ])
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('color',    new THREE.BufferAttribute(col, 3))
  return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true }))
}

function disposeObject3D(obj: THREE.Object3D) {
  obj.traverse(child => {
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose()
      const disposeMat = (m: THREE.Material) => {
        ;(m as THREE.MeshPhongMaterial).map?.dispose()
        m.dispose()
      }
      if (Array.isArray(child.material)) child.material.forEach(disposeMat)
      else disposeMat(child.material as THREE.Material)
    }
  })
}

// ─── scene refs ──────────────────────────────────────────────────────────────

interface StlGeoCacheEntry {
  mesh: StlMesh                          // the shared decoded model (decodeStlMesh) — read only
  stlSrc: string                         // the model it was decoded from, compared by identity
  bakedGeo: THREE.BufferGeometry | null  // vertex-transformed geometry, keyed by bakedKey
  bakedKey: string                       // `${path.d}|${T}` — invalidate on placement or thickness change
}

// A toolpath line built for exactly this segments array at this stock thickness — see
// rebuildToolpaths.
interface ToolpathLineEntry {
  segments: MotionSegment[]
  T: number
  color: string
  line: THREE.LineSegments
}

interface SceneRefs {
  toolpathLines: Map<string, ToolpathLineEntry>  // op.id → its cached line
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
  workpieceGroup: THREE.Group
  toolpathGroup: THREE.Group
  shapesGroup: THREE.Group
  toolMesh: THREE.Object3D | null
  axesHelper: THREE.Object3D
  gridHelper: THREE.LineSegments
  heightfield: HeightfieldMaterial | null    // alternate GPU heightfield strategy
  bar: RotaryStockView | null                // rotary stock, in the heightfield's place
  barModels: THREE.Group                     // the models on it, in the bar's own frame
  barA: number                               // the A it stands turned to
  barGhost: boolean | null                   // whether it is drawn see-through (null: a new one)
  simSegments: SimSegment[]                  // the store's (top-referenced) segments the carve was built from
  // What the other side of a double-sided job was built from (sim/otherSide.ts) — [] when
  // there is none — so a change to THAT side's toolpaths rebuilds the carve underneath.
  underKey: unknown[]
  // The loaded program belongs to another sheet than the one on show (simProgramIsStale):
  // the loop then draws neither carve nor tool until the active sheet's program arrives.
  // Kept here, refreshed by the subscriptions that can change it, so the frame loop does
  // not re-derive the sheet layout sixty times a second.
  simStale: boolean
  stlGeoCache: Map<string, StlGeoCacheEntry>  // path.id → parsed raw geometry
  outlineCache: Map<string, OutlineEntry>       // path.id → its drawn outline
  ghostCache: Map<string, OutlineEntry>         // path.id → its faded outline, on another sheet
  rafId: number
  running: boolean            // is the rAF loop currently scheduled?
  fpsSamples: number[]
  lastFrameTs: number
  renderNeeded: boolean
  activeToolKey: string  // encodes type+diam+angle; rebuild mesh when it changes
}

// ─── component ───────────────────────────────────────────────────────────────

export default function ThreeView() {
  const containerRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<SceneRefs | null>(null)
  const fpsRef = useRef<HTMLSpanElement>(null)

  // What to show: the Simulate step's top bar sets these (uiStore.sim3d).
  const showAxes = useUIStore((s) => s.sim3d.axes)
  const showToolpaths = useUIStore((s) => s.sim3d.toolpaths)
  const showWorkpiece = useUIStore((s) => s.sim3d.stock)
  const showTool = useUIStore((s) => s.sim3d.tool)
  const showShapes = useUIStore((s) => s.sim3d.shapes)
  const followTool = useUIStore((s) => s.sim3d.follow)
  const showHeat = useUIStore((s) => s.sim3d.heat)
  // The simulator's readout and controls, hidden for a clean screenshot of the carve.
  const simControls = useUIStore((s) => s.simControls)

  const showAxesRef      = useRef(showAxes)
  const showToolpathsRef = useRef(showToolpaths)
  const showWorkpieceRef = useRef(showWorkpiece)
  const showToolRef      = useRef(showTool)
  const showShapesRef    = useRef(showShapes)
  const followToolRef    = useRef(followTool)
  showAxesRef.current      = showAxes
  showToolpathsRef.current = showToolpaths
  showWorkpieceRef.current = showWorkpiece
  showToolRef.current      = showTool
  showShapesRef.current    = showShapes
  followToolRef.current    = followTool

  // Restarts the suspended rAF loop; assigned once the scene is built. The
  // visibility toggles above are plain refs the loop polls, so flipping one
  // while the loop is parked has to wake it explicitly — nothing else would.
  const wakeRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    wakeRef.current?.()
  }, [showAxes, showToolpaths, showWorkpiece, showTool, showShapes, followTool, simControls])
  // The chip-load colour is a uniform on the carve: flipped in place, nothing re-carved.
  useEffect(() => {
    const hf = sceneRef.current?.heightfield
    if (hf) hf.heatVisible = showHeat
    wakeRef.current?.()
  }, [showHeat])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
    renderer.setSize(container.clientWidth, container.clientHeight)
    renderer.setClearColor(threeColors().edge)
    container.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    scene.background = backdrop()

    scene.add(new THREE.AmbientLight(0xffffff, 0.6))
    const sun = new THREE.DirectionalLight(0xffffff, 1.0)
    sun.position.set(1, 2, 1)
    scene.add(sun)
    // A weaker light from BELOW, for the underside: a double-sided board is carved there too
    // (sim/otherSide), and lit by the ambient alone every face pointing down came out one flat
    // shade — the relief cut into it could not be seen. A surface facing up gets nothing from
    // it, so the top of the stock looks exactly as it did.
    const fill = new THREE.DirectionalLight(0xffffff, 0.55)
    fill.position.set(-1, -2, -0.5)
    scene.add(fill)

    const camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 5000)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.1
    controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.PAN,   // matches the 2D canvas; the wheel still zooms
      RIGHT: THREE.MOUSE.PAN,
    }
    // Zoom towards what is under the cursor, as the 2D canvas does.
    controls.zoomToCursor = true
    // Trackpad: two fingers pan, Shift + two fingers orbit, a pinch zooms (trackpadGestures.ts).
    const removeTrackpadGestures = installTrackpadGestures(container, camera, controls, () => useWorkpieceStore.getState().thicknessMM, () => {
      const r = sceneRef.current, view = r?.bar
      if (!r || !view) return null
      return (ray) => {
        // With no program loaded the models are looked at, through the bar they lie in.
        const model = r.barModels.visible && r.barModels.children.length > 0
          ? new THREE.Raycaster(ray.origin, ray.direction).intersectObject(r.barModels, true)[0] : undefined
        return model?.point ?? view.woodAt(ray)
      }
    })

    const workpieceGroup = new THREE.Group()
    const toolpathGroup  = new THREE.Group()
    const shapesGroup    = new THREE.Group()
    scene.add(workpieceGroup)
    scene.add(toolpathGroup)
    scene.add(shapesGroup)

    const axesHelper = buildCNCAxes(40)
    scene.add(axesHelper)

    const gridHelper = buildRectGrid(200, 200, 20)
    gridHelper.position.y = -0.5
    scene.add(gridHelper)

    const refs: SceneRefs = {
      scene, camera, controls,
      workpieceGroup, toolpathGroup, shapesGroup,
      toolMesh: null,
      axesHelper,
      gridHelper,
      heightfield: null,
      bar: null, barModels: new THREE.Group(), barA: 0, barGhost: null,
      simSegments: [],
      underKey: [],
      simStale: simProgramIsStaleNow(),
      stlGeoCache: new Map(),
      outlineCache: new Map(),
      ghostCache: new Map(),
      toolpathLines: new Map(),
      rafId: 0,
      running: false,
      fpsSamples: [],
      lastFrameTs: 0,
      renderNeeded: true,
      activeToolKey: '',
    }
    sceneRef.current = refs

    // Render-on-demand AND loop-on-demand: the rAF loop suspends itself once
    // there is nothing left to animate, so an idle 3D tab costs nothing at all
    // (it previously kept ticking — sampling FPS, polling four stores, running
    // controls damping — just to decide not to draw). Anything that changes the
    // scene from OUTSIDE a frame must call wake() rather than setting
    // renderNeeded directly, or the change would sit unpainted until something
    // else happened to restart the loop.
    const wake = () => {
      refs.renderNeeded = true
      if (refs.running) return
      refs.running = true
      // Reset the frame clock so the first frame back doesn't see a dt covering
      // the whole idle period (which would spin the tool by that entire span).
      refs.lastFrameTs = performance.now()
      refs.rafId = requestAnimationFrame(animate)
    }
    wakeRef.current = wake

    controls.addEventListener('change', wake)

    // ─── Coming back from sleep ──────────────────────────────────────────────
    //
    // This view renders ON DEMAND, so anything that blanks it without changing
    // the scene leaves it blank for good: nothing asks for the frame that would
    // put it back. Two such things, and both happen when the machine sleeps.
    //
    // The GPU context can be TAKEN AWAY (`webglcontextlost`), and the browser
    // will only try to give it back if the default is prevented — otherwise the
    // loss is permanent and the view is black until the tab is reloaded. three
    // re-uploads its buffers and textures on the next render after a restore, so
    // asking for that frame is the whole of the recovery.
    //
    // And the canvas's pixels can simply be dropped while the page is hidden,
    // context intact, which shows as the same black rectangle. A frame on
    // becoming visible again covers that one, and costs a single render.
    const canvas = renderer.domElement
    const onContextLost = (e: Event) => {
      e.preventDefault()
      console.warn('[3d] WebGL context lost — waiting for the browser to restore it')
    }
    const onContextRestored = () => { wake() }
    const onVisible = () => { if (document.visibilityState === 'visible') wake() }
    canvas.addEventListener('webglcontextlost', onContextLost)
    canvas.addEventListener('webglcontextrestored', onContextRestored)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)

    rebuildWorkpiece(refs)
    rebuildToolpaths(refs)
    rebuildShapes(refs)
    fitCamera(refs)

    const ro = new ResizeObserver(() => {
      const w = container.clientWidth, h = container.clientHeight
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      wake()
    })
    ro.observe(container)

    function animate(now: number) {
      const dt = now - refs.lastFrameTs
      refs.lastFrameTs = now
      if (dt > 0 && dt < 500) {
        refs.fpsSamples.push(1000 / dt)
        if (refs.fpsSamples.length > 30) refs.fpsSamples.shift()
        if (refs.fpsSamples.length === 30 && fpsRef.current) {
          const avg = refs.fpsSamples.reduce((a, b) => a + b, 0) / 30
          fpsRef.current.textContent = `${Math.round(avg)} fps`
        }
      }

      const axVis = showAxesRef.current
      const tpVis = showToolpathsRef.current
      const wpVis = showWorkpieceRef.current
      const shVis = showShapesRef.current
      if (refs.axesHelper.visible     !== axVis) { refs.axesHelper.visible     = axVis; refs.renderNeeded = true }
      if (refs.toolpathGroup.visible  !== tpVis) { refs.toolpathGroup.visible  = tpVis; refs.renderNeeded = true }
      if (refs.workpieceGroup.visible !== wpVis) { refs.workpieceGroup.visible = wpVis; refs.renderNeeded = true }
      if (refs.heightfield   && refs.heightfield.group.visible !== wpVis) { refs.heightfield.group.visible = wpVis; refs.renderNeeded = true }
      if (refs.shapesGroup.visible    !== shVis) { refs.shapesGroup.visible    = shVis; refs.renderNeeded = true }

      const sim = useSimStore.getState()

      if (sim.gcode && sim.segments.length > 0 && !refs.simStale) {
        const segIdx = getCurrentSegIdx(sim.segments, sim.elapsedTimeS)
        const pos    = interpolatePos(sim.segments, sim.elapsedTimeS)
        const wp     = useWorkpieceStore.getState()
        const T      = wp.thicknessMM
        const org    = programOrigin()
        // sim.segments are already top-referenced (simStore.loadGcode), so pos.z is too.

        // Rebuild tool mesh if the current segment uses a different tool type/size
        const activeSeg = sim.segments[segIdx]
        if (activeSeg) {
          const tp = toolMeshParams(segTool(activeSeg, sim.toolStates))
          if (tp.key !== refs.activeToolKey) {
            buildToolIndicatorForParams(refs, tp.type, tp.diamMM, tp.angleDeg, tp.fluteCount, tp.tipDiaMM, tp.cornerMM, tp.helix)
            refs.activeToolKey = tp.key
          }
        }

        if (refs.toolMesh) {
          const toolVis = showToolRef.current
          if (refs.toolMesh.visible !== toolVis) { refs.toolMesh.visible = toolVis; refs.renderNeeded = true }
          if (pos && toolVis) {
            // Over a bar Z counts from the radius the bare stock sweeps, not from a board's top.
            const top = wp.rotary ? T / 2 + rotarySweptRadiusMM(wp.rotary) : T
            const [tx, ty, tz] = cncToThree(pos.x + org.x, pos.y + org.y, pos.z, top)
            refs.toolMesh.position.set(tx, ty, tz)
            refs.renderNeeded = true
          }
          if (toolVis && sim.playing && dt > 0 && dt < 500) {
            refs.toolMesh.rotation.y -= 2 * Math.PI * SPINDLE_VIS_RPS * (dt / 1000)
            refs.renderNeeded = true
          }
        }

        if (followToolRef.current && pos) {
          // Follow the tool in the XY plane ONLY. Three's Y is the vertical
          // (T + cncZ), and Z is the axis that moves fastest and least usefully:
          // a v-carve rides the Z up and down within a single stroke, and a
          // target that tracked it would swing the camera on every plunge. The
          // tool travels across the work slowly enough to watch; it plunges too
          // fast. So the target keeps whatever height it already has — the one
          // the user framed — and only slides along with the cut.
          const [tx, , tz] = cncToThree(pos.x + org.x, pos.y + org.y, pos.z, T)

          // …and it lags the tool through a first-order low-pass rather than
          // sitting on it. Lettering and detail work dart back and forth over a
          // few mm many times a second; a target pinned to the tip hands all of
          // that straight to the camera, which is what makes it sickening to
          // watch. The filter's gain falls off as 1/(2π·f·τ), so a 5 Hz, 2 mm
          // wiggle reaches the camera as ~0.15 mm — still — while a traverse,
          // which is a step and not an oscillation, is tracked with a steady
          // lag of feed·τ (~20 mm at 50 mm/s) that costs nothing to look at.
          // dt is clamped so a long frame (a carve catching up, a backgrounded
          // tab) can't overshoot, and skipped when the clock hasn't advanced.
          const step = dt > 0 ? Math.min(dt, 100) : 0
          const k    = 1 - Math.exp(-step / FOLLOW_TAU_MS)
          const tgt  = refs.controls.target
          tgt.x += (tx - tgt.x) * k
          tgt.z += (tz - tgt.z) * k
          // The glide outlives whatever woke the frame — a paused sim, the last
          // segment of a program — so it has to keep the loop alive itself
          // until it has actually arrived.
          if (Math.abs(tx - tgt.x) + Math.abs(tz - tgt.z) > 1e-3) refs.renderNeeded = true
        }

        if (refs.heightfield) {
          const seg = sim.segments[segIdx]
          // Along the move by DISTANCE, not time: with acceleration the two differ, and the
          // carve must end where the tool is drawn.
          const t = seg && seg.durationS > 1e-9 ? segFraction(seg, sim.elapsedTimeS) : 1
          refs.heightfield.applyUpTo(refs.simSegments, segIdx, t)
        }
      } else {
        if (refs.toolMesh && refs.toolMesh.visible) { refs.toolMesh.visible = false; refs.renderNeeded = true }

        if (refs.heightfield && refs.heightfield.anyCarved) refs.heightfield.reset()
      }

      if (refs.heightfield) {
        if (refs.heightfield.flushToGPU()) refs.renderNeeded = true
      }
      if (refs.bar) {
        const line = useUIStore.getState().simControls
        if (refs.bar.line.visible !== line) { refs.bar.line.visible = line; refs.renderNeeded = true }
        const live = sim.gcode !== '' && sim.segments.length > 0 && !refs.simStale && refs.simSegments === sim.segments
        const idx = live ? getCurrentSegIdx(sim.segments, sim.elapsedTimeS) : -1
        if (idx >= 0) refs.bar.applyUpTo(idx, segFraction(sim.segments[idx], sim.elapsedTimeS)); else refs.bar.reset()
        if (refs.bar.flushToGPU()) refs.renderNeeded = true
        // The stock turns under the tool, as on the machine.
        const a = (live && interpolatePos(sim.segments, sim.elapsedTimeS)?.a) || 0
        if (a !== refs.barA) { poseAll(refs, a); refs.renderNeeded = true }
        // The finished part is what a program is loaded for; without one, the models inside the bar.
        const models = !live && refs.barModels.children.length > 0
        if (refs.barModels.visible !== models) { refs.barModels.visible = models; refs.renderNeeded = true }
        const ghost = models && shVis
        if (refs.barGhost !== ghost) { refs.barGhost = ghost; refs.bar.setGhost(ghost, materialColors(useWorkpieceStore.getState().material).opacity ?? 1); refs.renderNeeded = true }
      }

      // Returns true while the camera is still moving (damping easing out).
      // That's the one continuous animation with no event to wake us — the
      // 'change' listener fires during it, but it can't distinguish "still
      // settling" from "settled", so the return value drives the loop instead.
      const controlsMoving = controls.update()

      if (refs.renderNeeded) {
        renderer.render(scene, camera)
        refs.renderNeeded = false
      }

      // Keep going only while something is actually animating. renderNeeded can
      // have been set again during this frame (a store subscription firing
      // mid-frame, or heightfield work that outlived the render).
      // …including a carve that ran out of its frame budget: a jump (a program opening on
      // its finished state, a rewind, a scrubber drag) is carved over several frames, and
      // a chunk that lowered nothing has no dirty texture to keep the loop awake for it.
      if (sim.playing || controlsMoving || refs.renderNeeded || refs.heightfield?.catchingUp || refs.bar?.catchingUp) {
        refs.rafId = requestAnimationFrame(animate)
      } else {
        refs.running = false
        // Don't leave the readout showing the last live number — nothing is
        // being drawn, and the samples either side of the gap aren't a rate.
        refs.fpsSamples = []
        if (fpsRef.current) fpsRef.current.textContent = 'idle'
      }
    }
    wake()

    // EACH SUBSCRIPTION COMPARES THE SLICE IT DRAWS. Unconditional, they rebuilt on every
    // write to their store: toggling mm/in, or nudging rigidity, max feed or safe height,
    // rebuilt the whole simulation heightfield (up to 4M samples, re-carved) and re-framed
    // the camera over the user's own orbit; every status or segments write during a Generate
    // rebuilt every op's toolpath; every selection click re-flattened every shape.
    const unsubWP = useWorkpieceStore.subscribe((s, p) => {
      if (s.doubleSided !== p.doubleSided) refreshUnder()
      const sized = s.widthMM !== p.widthMM || s.heightMM !== p.heightMM || s.thicknessMM !== p.thicknessMM
      // The rigidity is what the chip-load colours are judged against, so it re-carves too.
      if (!sized && s.rotary === p.rotary && s.origin === p.origin && s.zOrigin === p.zOrigin && s.material === p.material && s.machineRigidity === p.machineRigidity) return
      rebuildWorkpiece(refs)
      // Toolpaths and shape outlines are drawn on the stock top, so a new thickness moves
      // them too — they used to stay floating at the old height.
      // A new stock size moves every sheet after the first (cam/sheets) too.
      if (s.thicknessMM !== p.thicknessMM || s.heightMM !== p.heightMM || s.widthMM !== p.widthMM) { rebuildToolpaths(refs); rebuildShapes(refs) }
      // Only a new stock SIZE re-frames the view.
      if (sized) fitCamera(refs)
      wake()
    })
    // The stock's texture or colour edited in the material library: the same material, drawn anew.
    // Settled first: dragging through a colour picker writes on every step, and each rebuild
    // re-carves the whole heightfield.
    let lookTimer: ReturnType<typeof setTimeout> | null = null
    const unsubMat = useMaterialStore.subscribe((st, prev) => {
      const m = useWorkpieceStore.getState().material
      const lookIn = (x: typeof st) => `${materialLook(m, x)}|${materialInfo(m, x).color ?? ''}`
      if (lookIn(st) === lookIn(prev)) return
      if (lookTimer) clearTimeout(lookTimer)
      lookTimer = setTimeout(() => { lookTimer = null; rebuildWorkpiece(refs); wake() }, 200)
    })
    // The other side's toolpaths are not in the program being played, so nothing reloads
    // it when they change; the carve underneath is rebuilt here instead, once they settle.
    let underTimer: ReturnType<typeof setTimeout> | null = null
    const refreshUnder = () => {
      if (underTimer) clearTimeout(underTimer)
      underTimer = setTimeout(() => {
        underTimer = null
        if (useToolpathStore.getState().operations.some((o) => o.status === 'pending' || o.status === 'generating')) return
        const key = useSimStore.getState().segments.length > 0 ? otherSideKey() : []
        if (key.length === refs.underKey.length && key.every((v, i) => v === refs.underKey[i])) return
        rebuildSim(refs)
        wake()
      }, 300)
    }
    // The model previews are trimmed by their 3D Profiles (modelPreviewTrim): rebuilt when a
    // trim changes, not on every write a Generate makes to the operations.
    let trimKey = previewTrimKey()
    const unsubTP = useToolpathStore.subscribe((s, p) => {
      if (s.operations === p.operations) return
      const k = previewTrimKey()
      if (k !== trimKey) { trimKey = k; rebuildShapes(refs) }
      rebuildToolpaths(refs)   // cached per op: only ops whose segments changed are rebuilt
      refs.simStale = simProgramIsStaleNow()
      refreshUnder()
      wake()
    })
    // Wakes on ANY sim change, not just a new program: dragging the scrubber
    // moves elapsedTimeS with no other signal, and the loop is what advances the
    // tool position and heightfield carving to match.
    const unsubSim = useSimStore.subscribe((state, prev) => {
      if (state.gcode !== prev.gcode) {
        refs.fpsSamples = []
        rebuildSim(refs)
        buildToolIndicator(refs)
      }
      if (state.sheet !== prev.sheet || state.autoReload !== prev.autoReload || state.gcode !== prev.gcode) {
        refs.simStale = simProgramIsStaleNow()
      }
      wake()
    })
    const unsubPaths = usePathsStore.subscribe((s, p) => {
      if (s.paths === p.paths) return   // a selection change draws nothing here
      rebuildShapes(refs)
      // A part dragged onto another sheet takes its toolpath with it.
      rebuildToolpaths(refs)
      // …and can make or empty a sheet, which can move the one on show.
      refs.simStale = simProgramIsStaleNow()
      wake()
    })
    // A theme switch recolours the background, the floor grid and the toolpath lines in
    // place: the scene, the carve and the camera stay as they are.
    const unsubTheme = useUIStore.subscribe((s, p) => {
      if (s.darkMode === p.darkMode) return
      const theme = s.darkMode ? 'dark' : 'light'
      const { edge, grid } = threeColors(theme)
      renderer.setClearColor(edge)
      ;(scene.background as THREE.Texture | null)?.dispose()
      scene.background = backdrop(theme)
      ;(refs.gridHelper.material as THREE.LineBasicMaterial).color.set(grid)
      for (const op of useToolpathStore.getState().operations) {
        const entry = refs.toolpathLines.get(op.id)
        if (!entry) continue
        entry.color = opColor(op, theme)
        ;(entry.line.material as THREE.LineBasicMaterial).color.set(entry.color)
      }
      wake()
    })
    const unsubSheet = useUIStore.subscribe((s, p) => {
      if (sameCell(s.activeSheet, p.activeSheet) && s.activeTile === p.activeTile) return
      rebuildShapes(refs)
      rebuildToolpaths(refs)
      refs.simStale = simProgramIsStaleNow()
      wake()
    })

    // Repaint when an async wood photo texture finishes loading (render-on-demand).
    setWoodTextureListener(wake)

    // Down on a CNC point, tilted back towards the viewer (−CNC y). Scene x is CNC x and scene
    // z is −CNC y (fitCamera); straight down, a hair of tilt keeps the orbit controls off their
    // pole, so CNC +Y stays up the screen.
    registerCameraAim((x, y, spanMM, tiltDeg = 0) => {
      const T = useWorkpieceStore.getState().thicknessMM
      const dist = spanMM / 2 / Math.tan((camera.fov * Math.PI) / 360)
      camera.near = dist * 0.001
      camera.far = dist * 10
      camera.updateProjectionMatrix()
      const t = Math.max(1e-4, (tiltDeg * Math.PI) / 180)
      camera.position.set(x, T / 2 + dist * Math.cos(t), -y + dist * Math.sin(t))
      controls.target.set(x, T / 2, -y)
      controls.update()
      wake()
    })

    return () => {
      registerCameraAim(null)
      cancelAnimationFrame(refs.rafId)
      refs.running = false
      wakeRef.current = null
      canvas.removeEventListener('webglcontextlost', onContextLost)
      canvas.removeEventListener('webglcontextrestored', onContextRestored)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      ro.disconnect()
      setWoodTextureListener(null)
      unsubWP(); unsubMat(); if (lookTimer) clearTimeout(lookTimer); unsubTP(); unsubSim(); unsubPaths(); unsubSheet(); unsubTheme()
      if (underTimer) clearTimeout(underTimer)
      if (refs.heightfield) refs.heightfield.dispose()
      if (refs.bar) { refs.workpieceGroup.remove(refs.bar.group); refs.bar.dispose(); refs.bar = null }
      if (refs.toolMesh) disposeObject3D(refs.toolMesh)
      // The decoded model is shared (decodeStlMesh) and plain arrays; only the baked geometry is ours.
      for (const entry of refs.stlGeoCache.values()) entry.bakedGeo?.dispose()
      refs.stlGeoCache.clear()
      for (const entry of refs.outlineCache.values()) disposeOutline(entry.group)
      refs.outlineCache.clear()
      for (const entry of refs.ghostCache.values()) disposeOutline(entry.group)
      refs.ghostCache.clear()
      for (const entry of refs.toolpathLines.values()) disposeToolpathLine(entry.line)
      refs.toolpathLines.clear()
      // The scene's own pieces. The view is UNMOUNTED on every 2D/3D switch, so anything
      // left here is left once per switch.
      clearGroup(refs.workpieceGroup)
      clearGroup(refs.barModels)
      clearGroup(refs.shapesGroup)
      clearGroup(refs.toolpathGroup)
      disposeObject3D(refs.axesHelper)
      refs.gridHelper.geometry.dispose()
      ;(refs.gridHelper.material as THREE.Material).dispose()
      controls.removeEventListener('change', wake)
      removeTrackpadGestures()
      controls.dispose()
      // Give the GL context back NOW. dispose() frees what the renderer allocated but leaves
      // the context to the garbage collector, and a browser keeps only ~16 alive: past that
      // Chrome warns "Too many active WebGL contexts" and kills the oldest. Its context-lost
      // listener is already off (above), so nothing asks for this one back.
      ;(scene.background as THREE.Texture | null)?.dispose()
      renderer.forceContextLoss()
      renderer.dispose()
      if (container.contains(renderer.domElement)) container.removeChild(renderer.domElement)
    }
  }, [])

  return (
    <div ref={containerRef} className="w-full h-full relative overflow-hidden">
      {/* Always shown: the player is how a carve is played and scrubbed. */}
      <SimulationPlayer />
      <span ref={fpsRef} hidden={!simControls} className="absolute top-2 left-2 text-xs text-tertiary pointer-events-none select-none" />

    </div>
  )
}

// ─── scene builder helpers ───────────────────────────────────────────────────

// The backdrop: a soft glow behind the stock fading to the canvas colour at the edges, so
// the view is framed as the 2D canvas is and a dark tool or a dark wood still stands out.
// Drawn behind everything, stretched to the view.
function backdrop(theme?: 'dark' | 'light'): THREE.Texture {
  const { bg, edge } = threeColors(theme)
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(128, 112, 0, 128, 112, 190)
  grad.addColorStop(0, bg)
  grad.addColorStop(1, edge)
  g.fillStyle = grad
  g.fillRect(0, 0, 256, 256)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

// Rounds a raw step to the nearest human-readable value (1, 2, 5, 10, 20, 50…)
function niceStep(raw: number): number {
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / mag
  if (n < 1.5) return mag
  if (n < 3.5) return 2 * mag
  if (n < 7.5) return 5 * mag
  return 10 * mag
}

// Builds a rectangular grid (W×H workpiece, 1 step margin each side) as LineSegments.
// Unlike GridHelper, this is not square so it fits non-square workpieces without
// over-extending in the shorter dimension.
function buildRectGrid(W: number, H: number, step: number): THREE.LineSegments {
  const pts: number[] = []
  const x0 = -step,    x1 = W + step
  const z0 = -(H + step), z1 = step
  for (let z = z0; z <= z1 + step * 1e-6; z += step) {
    pts.push(x0, 0, z,  x1, 0, z)
  }
  for (let x = x0; x <= x1 + step * 1e-6; x += step) {
    pts.push(x, 0, z0,  x, 0, z1)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3))
  return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: threeColors().grid }))
}

function clearGroup(group: THREE.Group) {
  while (group.children.length) {
    const child = group.children[0] as THREE.Mesh
    if (!child.userData.cachedGeo) child.geometry?.dispose()
    if (Array.isArray(child.material)) child.material.forEach(m => m.dispose())
    else (child.material as THREE.Material)?.dispose()
    group.remove(child)
  }
}

function rebuildWorkpiece(refs: SceneRefs) {
  clearGroup(refs.workpieceGroup)

  const wp  = useWorkpieceStore.getState()
  const { widthMM: W, heightMM: H, thicknessMM: T, origin } = wp
  const org = workOriginXY(origin, W, H, wp.rotary)

  // Pin the origin gizmo at the chosen Z datum: top surface (Y=T) for top-of-stock,
  // stock bottom (Y=0) for bottom-of-stock.
  // A bar's is its centreline, or its surface (cam/rotary).
  const z0 = wp.rotary ? (wp.rotary.zZero === 'centre' ? T / 2 : T) : T - zDatumOffsetMM(wp.zOrigin, T)
  refs.axesHelper.position.set(org.x, z0, -org.y)

  refs.scene.remove(refs.gridHelper)
  refs.gridHelper.geometry.dispose()
  ;(refs.gridHelper.material as THREE.Material).dispose()
  const step = niceStep(Math.max(W, H) / 10)
  refs.gridHelper = buildRectGrid(W, H, step)
  refs.gridHelper.position.y = -0.5
  refs.scene.add(refs.gridHelper)

  rebuildSim(refs)
  buildToolIndicator(refs)
}

// Build the simulation material (GPU displaced-plane heightfield).
function rebuildSim(refs: SceneRefs) {
  rebuildHeightfield(refs)
}

/** Stand the bar, the toolpaths and the models on it where they are, turned to A (degrees). */
function poseAll(refs: SceneRefs, aDeg: number) {
  const { rotary, machineXDir } = useWorkpieceStore.getState()
  const across = !!rotary && rotaryRunsAcross(rotary.axis, machineXDir)
  refs.barA = aDeg
  if (refs.bar) poseBar(refs.bar.group, rotary, across, aDeg)
  poseBar(refs.toolpathGroup, rotary, across, aDeg)
  poseBar(refs.barModels, rotary, across, aDeg)
}

function disposeHeightfield(refs: SceneRefs) {
  if (refs.bar) {
    refs.workpieceGroup.remove(refs.bar.group)
    refs.bar.dispose()
    refs.bar = null
  }
  if (refs.heightfield) {
    refs.scene.remove(refs.heightfield.group)
    refs.heightfield.dispose()
    refs.heightfield = null
  }
}

/**
 * Where the loaded program's origin is on the stock: the job origin, plus — for a tile of
 * a tiled job — where that tile's window starts, since its program was moved back by that.
 */
function programOrigin(): { x: number; y: number } {
  const wp = useWorkpieceStore.getState()
  const org = workOriginXY(wp.origin, wp.widthMM, wp.heightMM, wp.rotary)
  const sim = useSimStore.getState()
  return sim.autoReload ? { x: org.x + sim.tileAt.x, y: org.y + sim.tileAt.y } : org
}

function rebuildHeightfield(refs: SceneRefs) {
  disposeHeightfield(refs)

  const wp  = useWorkpieceStore.getState()
  // A bar is no height map: it has a carve of its own (three/rotaryStock).
  if (wp.rotary) {
    const sim = useSimStore.getState(), look = materialLook(wp.material), colors = materialColors(wp.material)
    refs.simSegments = sim.segments
    refs.underKey = []
    refs.barGhost = null
    refs.bar = new RotaryStockView(wp.rotary, rotaryFrame(wp.rotary, wp.machineXDir), sim.segments, sim.toolStates, {
      map: getWoodTexture(look, materialInfo(wp.material).color ? colors.three : undefined),
      tileMM: woodTileMM(look), opacity: colors.opacity ?? 1,
      lineColor: token(wp.rotary.axis === 'x' ? 'axis/x' : 'axis/y', useUIStore.getState().darkMode ? 'dark' : 'light'),
    })
    refs.workpieceGroup.add(refs.bar.group)
  }
  poseAll(refs, 0)
  if (wp.rotary) return
  const { widthMM: W, heightMM: H, thicknessMM: T, material, zOrigin, machineRigidity } = wp
  // A tile's program goes back to where its window is on the board (cam/tiling).
  const org = programOrigin()
  const { segments, toolStates, toolStarts } = useSimStore.getState()
  refs.simSegments = segments

  // A photo v-carve is finished by painting the board and sanding the face back, so
  // the cuts end up DARK against bare wood — the opposite of the fresh-cut look, and
  // the only way to judge whether the carve reads as a picture. When the program
  // contains one, show the whole board that way: the paint doesn't stop at the photo's
  // edge, it fills every cut that was made before it.
  const paintedCuts = useToolpathStore.getState().operations
    .some((o) => o.type === 'photovcarve' && o.visible)
  // A double-sided job's other side, carved underneath (sim/otherSide.ts). Only under a
  // program that is playing: with nothing loaded the stock is shown bare, as before.
  const under = segments.length > 0 ? otherSideProgram() : null
  refs.underKey = under ? otherSideKey() : []
  const hf = new HeightfieldMaterial(W, H, T, segments, toolStates, org.x, org.y, getWoodTexture(materialLook(material), materialInfo(material).color ? materialColors(material).three : undefined), woodTileMM(materialLook(material)), zOrigin, paintedCuts, materialColors(material).opacity ?? 1, under, toolStarts.map((s) => s.segIdx),
    { material, rigidity: machineRigidity }, useUIStore.getState().sim3d.heat)
  refs.heightfield = hf
  refs.scene.add(hf.group)
  perfLog(`[heightfield] built ${hf.topZ.length.toLocaleString()} samples @ ${hf.cellMM.toFixed(3)}mm cell`)
}

function buildToolIndicatorForParams(refs: SceneRefs, toolType: string, diamMM: number, vbitAngleDeg: number, fluteCount = 2, tipDiaMM = 0, cornerMM = 0, helix: FluteHelix = 'up') {
  if (refs.toolMesh) {
    refs.scene.remove(refs.toolMesh)
    disposeObject3D(refs.toolMesh)
    refs.toolMesh = null
  }
  const mesh = buildToolMesh(toolType, diamMM, vbitAngleDeg, fluteCount, tipDiaMM, cornerMM, helix)
  mesh.visible = false
  refs.scene.add(mesh)
  refs.toolMesh = mesh
}

// Build the tool indicator from the first non-rapid sim segment, or fall back
// to the first tool in the library.
function buildToolIndicator(refs: SceneRefs) {
  refs.activeToolKey = ''

  const { segments, toolStates } = useSimStore.getState()
  let toolType = 'flat', diamMM = 3, vbitAngleDeg = 60, fluteCount = 2, tipDiaMM = 0, cornerMM = 0
  let helix: FluteHelix = 'up'

  for (const seg of segments) {
    if (!seg.rapid) {
      ;({ type: toolType, diamMM, angleDeg: vbitAngleDeg, fluteCount, tipDiaMM, cornerMM, helix } = toolMeshParams(segTool(seg, toolStates)))
      break
    }
  }

  if (!segments.length) {
    const t = useToolStore.getState().tools[0]
    if (!t) return
    toolType   = t.type
    diamMM     = t.diameterMM
    fluteCount = t.fluteCount
    if (isVCutter(t)) vbitAngleDeg = includedAngleDeg(t)
    // A library taper stores its TIP as its diameter; the mesh wants the widest.
    if (t.type === 'taper') { tipDiaMM = t.diameterMM; diamMM = 2 * maxCutRadiusMM(t) }
    cornerMM = cornerRadiusMM(t)
    helix = fluteHelixFromName(t.name)
  }

  buildToolIndicatorForParams(refs, toolType, diamMM, vbitAngleDeg, fluteCount, tipDiaMM, cornerMM, helix)
}

// The active sheet and how far it is from the stock. CNC (x, y) → three (x, −y), so moving
// the sheet's corner onto the stock's is a position of (−at.x, 0, at.y).
function activeSheetPlacement(): { stock: { widthMM: number; heightMM: number }; cell: Cell; at: { x: number; y: number } } {
  const stock = useWorkpieceStore.getState()
  const { cell } = currentSheet()
  return { stock, cell, at: cellOffset(cell, stock) }
}

// A path's outline as drawn on the stock: one Line per subpath in a Group, at the stock's
// own frame (the sheet offset goes on the group's position). Cached by path OBJECT —
// paths are replaced, never mutated — so an edit to one path re-flattens that path alone,
// where every write used to re-flatten and re-upload every outline in the drawing.
interface OutlineEntry { path: ImportedPath; surfaceY: number; group: THREE.Group }

function disposeOutline(group: THREE.Group) {
  for (const child of group.children) (child as THREE.Line).geometry.dispose()
  const mat = (group.children[0] as THREE.Line | undefined)?.material as THREE.Material | undefined
  mat?.dispose()
}

function buildOutline(path: ImportedPath, surfaceY: number): THREE.Group {
  const group = new THREE.Group()
  const lineMat = new THREE.LineBasicMaterial({ color: new THREE.Color(path.color) })
  for (const pts of flattenPath(path.d, 0.3)) {
    if (pts.length < 2) continue
    const positions = new Float32Array(pts.length * 3)
    for (let i = 0; i < pts.length; i++) {
      positions[i * 3]     = pts[i][0]
      positions[i * 3 + 1] = surfaceY
      positions[i * 3 + 2] = -pts[i][1]
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    group.add(new THREE.Line(geo, lineMat))
  }
  if (group.children.length === 0) lineMat.dispose()
  return group
}

// THE OTHER SHEETS, faded: where they lie beside the one being simulated (as the canvas lays
// them out), so what is on which sheet reads at a glance. A see-through block of stock with
// its edges, and its parts' outlines dimmed. Nothing on them is carved or played.
const GHOST_OPACITY = 0.3
function buildGhostOutline(path: ImportedPath, surfaceY: number): THREE.Group {
  const group = buildOutline(path, surfaceY)
  const mat = (group.children[0] as THREE.Line | undefined)?.material as THREE.LineBasicMaterial | undefined
  if (mat) { mat.transparent = true; mat.opacity = GHOST_OPACITY }
  return group
}

function addGhostSheet(group: THREE.Group, offset: { x: number; y: number }, W: number, H: number, T: number) {
  // CNC (x, y) → three (x, −y); the box's centre, at the sheet's place beside the active one.
  const geo = new THREE.BoxGeometry(W, T, H)
  const box = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x9aa3ad, transparent: true, opacity: 0.12, depthWrite: false }))
  box.position.set(offset.x + W / 2, T / 2, -(offset.y + H / 2))
  group.add(box)
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x9aa3ad, transparent: true, opacity: 0.45 }))
  edges.position.copy(box.position)
  group.add(edges)
}

function rebuildShapes(refs: SceneRefs) {
  // The outline groups have no geometry or material of their own, so this only detaches
  // them; their lines are disposed when the cache drops them below.
  clearGroup(refs.shapesGroup)
  clearGroup(refs.barModels)
  refs.shapesGroup.add(refs.barModels)

  const paths = usePathsStore.getState().paths
  const T = useWorkpieceStore.getState().thicknessMM
  // A bar is drawn from the side, so its lines lie in the plane through its centreline.
  const surfaceY = useWorkpieceStore.getState().rotary ? T / 2 : T + 0.15
  // ONE SHEET ON THE STOCK, like the program the simulator plays (cam/sheets): the active
  // sheet's shapes moved up onto it, every other sheet's left out. Drawn where they lie,
  // sheet 1's outlines stayed on the stock whichever sheet was being simulated.
  const { stock, cell, at } = activeSheetPlacement()
  const { cells } = currentSheet()
  const tiled = !!useWorkpieceStore.getState().tiling
  const ghosts = tiled ? [] : cells.filter((c) => !sameCell(c, cell))
  for (const c of ghosts) {
    const o = cellOffset(c, stock)
    addGhostSheet(refs.shapesGroup, { x: o.x - at.x, y: o.y - at.y }, stock.widthMM, stock.heightMM, T)
  }
  const ghostLive = new Set<ImportedPath>()

  // Prune deleted STL paths from the geometry cache
  const stlPathIds = new Set(paths.filter(p => p.stlSrc).map(p => p.id))
  for (const [id, entry] of refs.stlGeoCache) {
    if (!stlPathIds.has(id)) {
      entry.bakedGeo?.dispose()
      refs.stlGeoCache.delete(id)
    }
  }

  for (const path of paths) {
    if (!path.visible || path.hidden) continue
    if (!sameCell(pathCell(path, stock), cell)) {
      // On another sheet: its outline, faded, where it lies (an STL model shows by its outline).
      if (!ghosts.some((c) => sameCell(c, pathCell(path, stock)))) continue
      let g = refs.ghostCache.get(path.id)
      if (!g || g.path !== path || g.surfaceY !== surfaceY) {
        if (g) disposeOutline(g.group)
        g = { path, surfaceY, group: buildGhostOutline(path, surfaceY) }
        refs.ghostCache.set(path.id, g)
      }
      g.group.position.set(-at.x, 0, at.y)
      refs.shapesGroup.add(g.group)
      ghostLive.add(path)
      continue
    }

    if (path.stlSrc && path.stlModelBounds) {
      let cached = refs.stlGeoCache.get(path.id)
      if (!cached || cached.stlSrc !== path.stlSrc) {
        cached?.bakedGeo?.dispose()
        try {
          cached = { mesh: decodeStlMesh(path.stlSrc), stlSrc: path.stlSrc, bakedGeo: null, bakedKey: '' }
          refs.stlGeoCache.set(path.id, cached)
        } catch {
          continue
        }
      }
      // On a bar: as it is held there, in the bar's own frame (three/rotaryStock).
      if (path.rotaryPlace && useWorkpieceStore.getState().rotary) {
        const key = `bar|${JSON.stringify(path.rotaryPlace)}`
        if (!cached.bakedGeo || cached.bakedKey !== key) {
          cached.bakedGeo?.dispose()
          cached.bakedGeo = buildBarModelGeo(cached.mesh, path.stlModelBounds, path.rotaryPlace)
          cached.bakedKey = key
        }
        const mesh = new THREE.Mesh(cached.bakedGeo, new THREE.MeshLambertMaterial({ color: new THREE.Color(path.color), side: THREE.DoubleSide }))
        mesh.userData.cachedGeo = true
        refs.barModels.add(mesh)
        continue
      }
      // Shown as it is CUT: sunk and trimmed by the 3D Profile on it (modelPreviewTrim).
      const trim = modelPreviewTrim(useToolpathStore.getState().operations as never, path.id, T)
      const bakedKey = `${path.d}|${path.modelUp}|${T}|${trim?.topMM}|${trim?.depthMM}`
      if (!cached.bakedGeo || cached.bakedKey !== bakedKey) {
        cached.bakedGeo?.dispose()
        cached.bakedGeo = buildStlGeo(cached.mesh, path.stlModelBounds, path.d, path.modelUp, T, trim)
        cached.bakedKey = bakedKey
      }
      if (!cached.bakedGeo) continue
      const mesh = new THREE.Mesh(cached.bakedGeo, new THREE.MeshLambertMaterial({
        color: new THREE.Color(path.color),
        side: THREE.DoubleSide,
      }))
      mesh.userData.cachedGeo = true
      mesh.position.set(-at.x, 0, at.y)
      refs.shapesGroup.add(mesh)
      continue
    }

    let entry = refs.outlineCache.get(path.id)
    if (!entry || entry.path !== path || entry.surfaceY !== surfaceY) {
      if (entry) disposeOutline(entry.group)
      entry = { path, surfaceY, group: buildOutline(path, surfaceY) }
      refs.outlineCache.set(path.id, entry)
    }
    // CNC (x, y) → three (x − at.x, −(y − at.y)): the sheet offset is the group's position.
    entry.group.position.set(-at.x, 0, at.y)
    refs.shapesGroup.add(entry.group)
  }
  for (const [id, entry] of refs.ghostCache) {
    if (!ghostLive.has(entry.path)) { disposeOutline(entry.group); refs.ghostCache.delete(id) }
  }
  // Outlines of paths that are gone, or replaced (built above), are dropped.
  if (refs.outlineCache.size > 0) {
    const live = new Set(paths)
    for (const [id, entry] of refs.outlineCache) {
      if (!live.has(entry.path)) { disposeOutline(entry.group); refs.outlineCache.delete(id) }
    }
  }

  refs.renderNeeded = true
}

// Bake an STL's raw geometry into Three.js coordinates, scaled to match the
// 2D bounding rect (d string) in CNC space.  Result is cached; only rebuilt
// when path.d or workpiece thickness changes.
// Coordinate mapping: threeX = cncX, threeY = T + cncZ, threeZ = -cncY
/** Every STL model's preview trim, as one string — what says the previews need rebuilding. */
function previewTrimKey(): string {
  const T = useWorkpieceStore.getState().thicknessMM
  const ops = useToolpathStore.getState().operations as never
  return usePathsStore.getState().paths
    .filter((p) => p.stlSrc)
    .map((p) => { const t = modelPreviewTrim(ops, p.id, T); return `${p.id}:${t?.topMM}:${t?.depthMM}` })
    .join('|')
}

function buildBarModelGeo(mesh: StlMesh, bounds: StlModelBounds, place: RotaryPlace): THREE.BufferGeometry {
  const v = barVertices(mesh.positions, bounds, place)
  // (u, V, W) to three's bar frame: W is up, and the angle turns from it towards -V.
  for (let i = 0; i < v.length; i += 3) { const V = v[i + 1]; v[i + 1] = v[i + 2]; v[i + 2] = -V }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(v, 3))
  if (mesh.indices) geo.setIndex(new THREE.BufferAttribute(mesh.indices, 1))
  geo.computeVertexNormals()
  return geo
}

function buildStlGeo(
  mesh: StlMesh,
  bounds: StlModelBounds,
  d: string,
  up: ModelUp | undefined,
  T: number,
  trim: { topMM: number; depthMM: number } | null = null,
): THREE.BufferGeometry | null {
  const bbox = getBBox(d)
  if (!bbox) return null
  // Turned to stand as the outline does, as it is cut (cam/stlPlacement.ts).
  const placed = placeStlModel(mesh.positions, bounds, d, up)
  bounds = placed.bounds

  const modelW = bounds.maxX - bounds.minX
  const modelH = bounds.maxY - bounds.minY
  if (modelW < 0.001 || modelH < 0.001) return null

  const scaleX = bbox.width / modelW
  const scaleY = bbox.height / modelH
  const scaleZ = (scaleX + scaleY) / 2

  const modelCX = (bounds.minX + bounds.maxX) / 2
  const modelCY = (bounds.minY + bounds.maxY) / 2

  const positions = placed.positions
  const count = positions.length / 3
  const newPos = new Float32Array(count * 3)

  for (let i = 0; i < count; i++) {
    const stlX = positions[i * 3]
    const stlY = positions[i * 3 + 1]
    const stlZ = positions[i * 3 + 2]
    const cncX = (stlX - modelCX) * scaleX + bbox.cx
    const cncY = (stlY - modelCY) * scaleY + bbox.cy
    // Sunk as the cut sinks it, and flattened onto the cut's floor below that: what the
    // model looks like once it is carved, not the whole of it.
    const z = (stlZ - bounds.maxZ) * scaleZ - (trim?.topMM ?? 0)
    const cncZ = trim ? Math.max(z, -trim.depthMM) : z
    newPos[i * 3]     = cncX
    newPos[i * 3 + 1] = T + cncZ
    newPos[i * 3 + 2] = -cncY
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(newPos, 3))
  // A copy, as index.clone() was: the cached index is shared and three owns this one.
  if (mesh.indices) geo.setIndex(new THREE.BufferAttribute(mesh.indices.slice(), 1))
  geo.computeVertexNormals()
  return geo
}

// The sweep of an arc segment for display: 5° steps, at least 8. Null when the radius is
// degenerate, which draws as a straight chord to the end point.
function arcSweep3D(
  px: number, py: number, ex: number, ey: number,
  arcCx: number, arcCy: number, cw: boolean,
): { r: number; a0: number; a1: number; steps: number } | null {
  const r = Math.hypot(px - arcCx, py - arcCy)
  if (r < 0.001) return null
  const { a0, a1 } = arcAngles(px, py, ex, ey, arcCx, arcCy, cw)
  const steps = Math.max(8, Math.ceil(Math.abs(a1 - a0) / (5 * Math.PI / 180)))
  return { r, a0, a1, steps }
}

// One op's toolpath as line segments in Three space (x, T + z, −y — see cncToThree). The
// vertex count is taken first so the positions go straight into one Float32Array: the old
// build pushed through a tuple per vertex into a number[] and then copied it, about four
// times the final size, per op, on every rebuild. Z interpolates along an arc so helical
// descents show as helices.
function buildToolpathLine(segs: MotionSegment[], T: number, color: string): THREE.LineSegments | null {
  let pairs = 0
  for (let i = 1; i < segs.length; i++) {
    const p = segs[i - 1], c = segs[i]
    if (c.arc) {
      const sw = arcSweep3D(p.x, p.y, c.x, c.y, c.arc.cx, c.arc.cy, c.arc.cw)
      pairs += sw ? sw.steps : 1
    } else {
      pairs++
    }
  }
  if (pairs === 0) return null

  const { rotary, machineXDir } = useWorkpieceStore.getState()
  if (rotary && segs[0].a !== undefined) {
    // Round the bar, in its own frame: the group they are in is stood there (poseAll).
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(rotaryToolpathPositions(segs, rotaryRunsAcross(rotary.axis, machineXDir), rotarySweptRadiusMM(rotary)), 3))
    return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: new THREE.Color(color) }))
  }

  const pos = new Float32Array(pairs * 6)
  let o = 0
  const put = (x: number, y: number, z: number) => { pos[o++] = x; pos[o++] = T + z; pos[o++] = -y }
  for (let i = 1; i < segs.length; i++) {
    const p = segs[i - 1], c = segs[i]
    const sw = c.arc ? arcSweep3D(p.x, p.y, c.x, c.y, c.arc.cx, c.arc.cy, c.arc.cw) : null
    if (!c.arc || !sw) {
      put(p.x, p.y, p.z); put(c.x, c.y, c.z)
      continue
    }
    const { r, a0, a1, steps } = sw
    let lx = p.x, ly = p.y, lz = p.z
    for (let k = 1; k <= steps; k++) {
      const t = k / steps
      const a = a0 + (a1 - a0) * t
      const ax = c.arc.cx + r * Math.cos(a), ay = c.arc.cy + r * Math.sin(a), az = p.z + (c.z - p.z) * t
      put(lx, ly, lz); put(ax, ay, az)
      lx = ax; ly = ay; lz = az
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: new THREE.Color(color) }))
}

function disposeToolpathLine(line: THREE.LineSegments) {
  line.geometry.dispose()
  ;(line.material as THREE.Material).dispose()
}

// ONE CACHED LINE PER OPERATION. This used to throw every op's geometry away and rebuild all
// of it on every toolpath-store write — and a Generate writes the store constantly (each
// op's `generating`, its segments, its entry hint, a start-height revalidation), so a run
// over N ops rebuilt everything N times over. Segments arrays are replaced, never mutated,
// so an unchanged array IS an unchanged toolpath: only an op whose array (or the stock
// thickness it is drawn on) changed is rebuilt, a colour change is applied in place, and a
// hidden op keeps its line for when it is shown again. Keyed by op id rather than a WeakMap
// so a replaced line's GPU buffers are actually disposed.
function rebuildToolpaths(refs: SceneRefs) {
  const ops = useToolpathStore.getState().operations
  const T = useWorkpieceStore.getState().thicknessMM
  // The active sheet's toolpaths only, lifted onto the stock (see rebuildShapes). The cached
  // line keeps its geometry where the op lies; only its POSITION moves it.
  const { stock, cell, at } = activeSheetPlacement()
  const cache = refs.toolpathLines
  const keep = new Set<string>()
  const shown: THREE.LineSegments[] = []

  for (const op of ops) {
    if (op.segments.length < 2) continue
    let entry = cache.get(op.id)
    const valid = !!entry && entry.segments === op.segments && entry.T === T
    if (valid) keep.add(op.id)
    if (!op.visible || !sameCell(opCell(op, stock), cell)) continue
    if (!valid) {
      if (entry) disposeToolpathLine(entry.line)
      const line = buildToolpathLine(op.segments, T, opColor(op))
      if (!line) { cache.delete(op.id); continue }
      entry = { segments: op.segments, T, color: opColor(op), line }
      cache.set(op.id, entry)
      keep.add(op.id)
    } else if (entry!.color !== opColor(op)) {
      ;(entry!.line.material as THREE.LineBasicMaterial).color.set(opColor(op))
      entry!.color = opColor(op)
    }
    entry!.line.position.set(-at.x, 0, at.y)
    shown.push(entry!.line)
  }

  for (const [id, entry] of cache) {
    if (!keep.has(id)) { disposeToolpathLine(entry.line); cache.delete(id) }
  }

  // Re-parented in program order WITHOUT disposing — the cache owns these lines.
  if (refs.toolpathGroup.children.length) refs.toolpathGroup.remove(...refs.toolpathGroup.children)
  if (shown.length) refs.toolpathGroup.add(...shown)
}

function fitCamera(refs: SceneRefs) {
  const wp = useWorkpieceStore.getState()
  const { widthMM: W, heightMM: H, thicknessMM: T } = wp
  const cx   = W / 2
  const cz   = -H / 2
  const dist = Math.hypot(W, H) * 1.4
  refs.camera.near = dist * 0.001
  refs.camera.far  = dist * 10
  refs.camera.updateProjectionMatrix()
  // A bar lying away from the viewer is looked at from its side, or its chuck hides it.
  const bar = wp.rotary
  if (bar && !rotaryRunsAcross(bar.axis, wp.machineXDir)) refs.camera.position.set(cx + dist * 0.95, dist * 0.55, cz + dist * 0.45)
  else refs.camera.position.set(cx, dist * 0.55, dist * 0.85)
  refs.camera.lookAt(cx, T / 2, cz)
  refs.controls.target.set(cx, T / 2, cz)
  refs.controls.update()
}
