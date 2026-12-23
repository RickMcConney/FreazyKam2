import { create } from 'zustand'

type LiveBBox = { minX: number; minY: number; width: number; height: number }

interface CanvasStore {
  cursorMM: { x: number; y: number } | null
  zoomPct: number
  liveRotationAngle: number | null
  liveBBox: LiveBBox | null
  fitRequest: number
  // Where the active shape tool would place a click — the snapped cursor while idle
  // (ShapeHoverPreview). A store field, not CanvasStage state, so only the preview
  // re-renders as the mouse moves.
  shapeHoverAt: { x: number; y: number } | null
  // The stamp tool's copy, as an OFFSET from the originals (StampPreview).
  stampOffset: { x: number; y: number } | null
  setStampOffset: (o: { x: number; y: number } | null) => void
  // The cursor a canvas layer asks for while the pointer is over something of its own (a
  // selection handle, a tab, a holding strip, a tiling seam). CanvasStage folds it into
  // the one cursor the canvas shows (see canvasCursor); null when nothing asks.
  hoverCursor: string | null
  setHoverCursor: (c: string | null) => void
  setShapeHoverAt: (at: { x: number; y: number } | null) => void
  setCursorMM: (pos: { x: number; y: number } | null) => void
  setZoomPct: (pct: number) => void
  setLiveRotationAngle: (angle: number | null) => void
  setLiveBBox: (bbox: LiveBBox | null) => void
  requestFit: () => void
}

export const useCanvasStore = create<CanvasStore>()((set) => ({
  cursorMM: null,
  zoomPct: 100,
  liveRotationAngle: null,
  liveBBox: null,
  fitRequest: 0,
  shapeHoverAt: null,
  stampOffset: null,
  hoverCursor: null,
  setHoverCursor: (c) => set((s) => (s.hoverCursor === c ? s : { hoverCursor: c })),
  setStampOffset: (o) => set((s) => (s.stampOffset === o || (o && s.stampOffset && o.x === s.stampOffset.x && o.y === s.stampOffset.y) ? s : { stampOffset: o })),
  setShapeHoverAt: (at) => set((s) => (s.shapeHoverAt === at || (at && s.shapeHoverAt && at.x === s.shapeHoverAt.x && at.y === s.shapeHoverAt.y) ? s : { shapeHoverAt: at })),
  setCursorMM: (pos) => set({ cursorMM: pos }),
  setZoomPct: (pct) => set({ zoomPct: pct }),
  setLiveRotationAngle: (angle) => set({ liveRotationAngle: angle }),
  setLiveBBox: (bbox) => set({ liveBBox: bbox }),
  requestFit: () => set((s) => ({ fitRequest: s.fitRequest + 1 })),
}))

/** What the canvas is showing, in CNC mm (Y-up). */
export type ViewRectMM = { minX: number; minY: number; maxX: number; maxY: number }

// The viewport lives in CanvasStage's local state, so the canvas registers a getter here for
// code outside it that needs to know what is on screen — Paste, which brings a copy into view
// when its own position would land it off screen. A getter rather than store state: it is
// read once per gesture, and publishing every pan and zoom would re-render subscribers.
let viewGetter: (() => ViewRectMM | null) | null = null
export function registerViewRect(get: (() => ViewRectMM | null) | null): void { viewGetter = get }
export function visibleRectMM(): ViewRectMM | null { return viewGetter ? viewGetter() : null }

// Where a CNC point is on screen (client px), for what opens beside a part from the keyboard
// — the A and E menus (design/toolMenus). Null while no canvas is shown.
let clientPointGetter: ((x: number, y: number) => { x: number; y: number } | null) | null = null
export function registerClientPoint(get: typeof clientPointGetter): void { clientPointGetter = get }
export function clientPointOf(x: number, y: number): { x: number; y: number } | null { return clientPointGetter ? clientPointGetter(x, y) : null }

// And the other way: frame a region, as Zoom to fit frames the stock — for a script that has
// to show the same part of the drawing every time (scripts/screenshots).
let viewFitter: ((box: ViewRectMM) => void) | null = null
export function registerViewFit(fit: ((box: ViewRectMM) => void) | null): void { viewFitter = fit }
export function fitViewTo(box: ViewRectMM): void { viewFitter?.(box) }

// The view kept while the canvas is away. The Machine step and Simulate's 3D view unmount it,
// and its viewport is local state: without this, coming back fitted the stock again and the
// user's pan and zoom were lost. `left` is the canvas's left edge on screen when it was
// kept, so the drawing comes back where it was on SCREEN if a column beside it changed;
// `fittedFor` is the fit request last carried out, so a project load's fit is not run twice.
export interface KeptView { x: number; y: number; scale: number; left: number | null; fittedFor: string }
let keptView: KeptView | null = null
export function keepView(v: KeptView | null): void { keptView = v }
export function keptCanvasView(): KeptView | null { return keptView }
