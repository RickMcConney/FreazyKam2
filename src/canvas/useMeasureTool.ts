import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import type Konva from 'konva'
import { cellOffset, cellOfPoint } from '../cam/sheets'
import { pointInPolygon } from '../cam/geom'
import { nearestCandidate, type AnchorCandidate } from '../store/constraints'
import { groupKeyOf } from '../store/pathGroups'
import { usePathsStore } from '../store/pathsStore'
import { useUIStore } from '../store/uiStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import type { SnapGuides } from './layers/SnapGuideLayer'
import { measureGaps, snapAngle } from './measure'
import type { Box } from './objectSnap'
import { closestVisiblePath, onCanvas, type FlatOf } from './pathHit'
import { getBBox, getMultiBBox, type BBox } from './selectionUtils'
import type { Gesture } from './useGesture'
import type { CanvasView } from './useCanvasView'
import { PICK_HOT_PX } from './useConstrainTool'
import { useRefState } from './useRefState'
import { buildVertexIndex, pathVertices } from './objectSnap'
import { measureSnap, nearestVertex, type MeasureSnap } from './measureSnap'

// How finely an outline is flattened to find the point on it nearest the cursor: well under
// anything a CNC cuts to, and cached per path by getFlat.
const OUTLINE_TOL_MM = 0.01
import { screenToCNC, type Viewport } from './viewport'

/** The Measure tool: lines between two points, and the gaps from the selection to a hovered part. */
export function useMeasureTool(
  g: Gesture,
  { stageRef, viewportRef }: CanvasView,
  getFlat: FlatOf,
  activeTool: string,
  allCandidatesRef: MutableRefObject<AnchorCandidate[]>,
  selectionBBoxRef: MutableRefObject<BBox | null>,
) {
  const { modeRef } = g
  // The Measure tool (canvas/measure): the first click, the second (or the cursor while it
  // is pending), whether the second is down, and the point a click would take now.
  const [measureA, measureARef, setMeasureA] = useRefState<{ x: number; y: number } | null>(null)
  const [measureB, , setMeasureB] = useRefState<{ x: number; y: number } | null>(null)
  const measureDoneRef = useRef(false)
  const [measureHot, measureHotRef, setMeasureHot] = useRefState<MeasureSnap | null>(null)
  // The Measure tool over a part, with something selected: the gaps between them (canvas/measure).
  const [gapMeasure, setGapMeasure] = useState<SnapGuides | null>(null)

  // Leaving the Measure tool drops its line; Escape inside it drops the line first.
  useEffect(() => {
    if (activeTool === 'measure') return
    setMeasureA(null); setMeasureB(null); setMeasureHot(null)
    measureDoneRef.current = false
  }, [activeTool, setMeasureA, setMeasureB, setMeasureHot])

  // Measure tool hover: the point a click would take — a part's corner, edge middle or
  // centre within reach, else the cursor itself — and, while the second point is pending,
  // the line follows it (Shift holds it to 15° steps).
  //
  // What a click takes (canvas/measureSnap): a part's box anchors, its REAL points (every
  // segment end in its outline), or the nearest point on the outline itself, so a curve can
  // be measured from anywhere along it. The shapes' points are indexed once per drawing.
  const paths = usePathsStore((s) => s.paths)
  const vertexIndex = useMemo(() => (activeTool === 'measure'
    ? buildVertexIndex(paths.filter((p) => onCanvas(p) && !p.imageSrc).flatMap((p) => pathVertices(p.d)), 10)
    : null), [activeTool, paths])
  const vertexIndexRef = useRef(vertexIndex)
  vertexIndexRef.current = vertexIndex
  const onMoveMeasureHover = useCallback((cnc: { x: number; y: number }, vp: Viewport, shift: boolean) => {
    const tol = PICK_HOT_PX / vp.scale
    const anchor = nearestCandidate(allCandidatesRef.current, cnc.x, cnc.y, tol)
    const vertex = vertexIndexRef.current ? nearestVertex(vertexIndexRef.current, cnc.x, cnc.y, tol) : null
    const onIt = closestVisiblePath(cnc.x, cnc.y, usePathsStore.getState().paths.filter((p) => onCanvas(p) && !p.imageSrc),
      tol, (p) => getFlat(p, OUTLINE_TOL_MM))
    const near = measureSnap(cnc.x, cnc.y, tol, anchor, vertex, onIt ? getFlat(onIt, OUTLINE_TOL_MM) : [])
    const a = measureARef.current
    let pt = near ? { x: near.x, y: near.y } : cnc
    if (a && !measureDoneRef.current && shift && !near) pt = snapAngle(a, pt, 15)
    setMeasureHot(near)
    if (a && !measureDoneRef.current) setMeasureB(pt)
  }, [setMeasureHot, setMeasureB, measureARef, getFlat])

  // HOVER MEASURES WITH THE MEASURE TOOL (issue #19). With the tool on, something selected and
  // no line being measured, the gaps between the selection and the part under the cursor are
  // drawn (canvas/measure measureGaps). It was Alt-hover, then Shift-hover: Alt is taken by some
  // window managers, and Shift is the add-to-selection key, so holding it to extend a selection
  // drew gaps over it. The tool needs no key. The
  // part is found by its outline first, then as the smallest closed part around the cursor —
  // so hovering anywhere inside a plate measures to the plate — and with nothing there,
  // against the stock sheet the selection is on. A group or multi-part shape is measured as a
  // whole. Only while nothing is being dragged: a Shift-drag moves, and its own guides show.
  // The part under the cursor, as one thing (a group or multi-part shape whole): its outline
  // within reach first, else the smallest closed part around the cursor. Null over nothing.
  const partUnder = useCallback((cnc: { x: number; y: number }, vp: Viewport, exclude: Set<string>) => {
    const { paths } = usePathsStore.getState()
    const others = paths.filter((p) => onCanvas(p) && !exclude.has(p.id) && !p.imageSrc)
    let hit = closestVisiblePath(cnc.x, cnc.y, others, 8 / vp.scale, (p) => getFlat(p, 0.05))
    if (!hit) {
      let bestArea = Infinity
      for (const p of others) {
        const b = getBBox(p.d)
        if (!b || cnc.x < b.minX || cnc.x > b.maxX || cnc.y < b.minY || cnc.y > b.maxY) continue
        const area = b.width * b.height
        if (area < bestArea && getFlat(p, 0.05).some((poly) => pointInPolygon(cnc.x, cnc.y, poly))) { bestArea = area; hit = p }
      }
    }
    if (!hit) return null
    const key = groupKeyOf(hit)
    return key ? others.filter((q) => groupKeyOf(q) === key) : [hit]
  }, [getFlat])

  const updateGapMeasure = useCallback((cnc: { x: number; y: number } | null, vp: Viewport) => {
    const ui = useUIStore.getState()
    const sb = selectionBBoxRef.current
    if (!cnc || ui.activeTool !== 'measure' || measureARef.current || ui.nodeEditPathId
      || modeRef.current.type !== 'idle' || !sb) {
      setGapMeasure(null)
      return
    }
    const { selectedIds } = usePathsStore.getState()
    const members = partUnder(cnc, vp, new Set(selectedIds))
    let target: Box
    if (members) {
      const b = getMultiBBox(members.map((q) => q.d))
      if (!b) { setGapMeasure(null); return }
      target = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY }
    } else {
      const { widthMM, heightMM } = useWorkpieceStore.getState()
      const stock = { widthMM, heightMM }
      const o = cellOffset(cellOfPoint(sb.cx, sb.cy, stock), stock)
      target = { minX: o.x, minY: o.y, maxX: o.x + widthMM, maxY: o.y + heightMM }
    }
    const gaps = measureGaps({ minX: sb.minX, minY: sb.minY, maxX: sb.maxX, maxY: sb.maxY }, target)
    setGapMeasure({ gaps, boxes: [target] })
  }, [partUnder, modeRef, selectionBBoxRef, measureARef])
  // Leaving the tool, or starting a line, puts the gaps away at once.
  useEffect(() => {
    if (activeTool !== 'measure' || measureA) setGapMeasure(null)
  }, [activeTool, measureA])

  // The first click starts a measurement, the second ends it, and a click after that starts
  // the next. The tool owns the click — no selection, no drag.
  const onMeasurePress = useCallback((e: Konva.KonvaEventObject<MouseEvent>) => {
    const stagePointer = stageRef.current?.getPointerPosition()
    if (!stagePointer) return
    const cnc = screenToCNC(stagePointer.x, stagePointer.y, viewportRef.current)
    const a = measureARef.current
    // PICKING WHAT TO MEASURE FROM, inside the tool: a click on a part's body — not on one of
    // its snap points (corner, edge middle, centre), which start a line — selects it, so the
    // gaps are measured from it. Only between lines: a pending line's second click always ends it.
    if ((!a || measureDoneRef.current) && !measureHotRef.current) {
      const part = partUnder(cnc, viewportRef.current, new Set())
      if (part) {
        usePathsStore.getState().setSelectedIds(part.map((p) => p.id))
        setMeasureA(null); setMeasureB(null); measureDoneRef.current = false
        return
      }
    }
    const hot = measureHotRef.current
    let pt = hot ? { x: hot.x, y: hot.y } : cnc
    if (a && !measureDoneRef.current) {
      if (!measureHotRef.current && e.evt.shiftKey) pt = snapAngle(a, pt, 15)
      setMeasureB(pt)
      measureDoneRef.current = true
    } else {
      setMeasureA(pt)
      setMeasureB(pt)
      measureDoneRef.current = false
    }
  }, [stageRef, viewportRef, measureARef, measureHotRef, setMeasureA, setMeasureB, partUnder])

  /** Drop the line in progress. False when there was none, so Escape can leave the tool. */
  const clearMeasure = useCallback((): boolean => {
    if (!measureARef.current) return false
    setMeasureA(null)
    setMeasureB(null)
    measureDoneRef.current = false
    return true
  }, [measureARef, setMeasureA, setMeasureB])

  return {
    measureA, measureB, measureHot, gapMeasure, setGapMeasure,
    onMoveMeasureHover, updateGapMeasure, onMeasurePress, clearMeasure,
  }
}
