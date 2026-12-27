// FIT THE STOCK TO THE PARTS: a board just big enough for what is on the canvas, with a margin all
// round. The stock's corner is where the drawing's zero is and never moves, so the parts go to it:
// everything is moved together, and the size follows, as one undo step. The size is rounded UP to one
// a board is cut to, in the units on show: 10 mm, or half an inch.
import { getMultiBBox, isRegistrationPath } from '../canvas/selectionUtils'
import { regenerateMany } from '../cam/regenerate'
import { rotaryBox, type RotaryShape, type RotaryStock } from '../cam/rotary'
import { barVertices, modelOnBar } from '../cam/rotaryModel'
import { decodeStlMesh } from '../importers/stlImporter'
import { outlineOnBar, PIECE_GAP_MM } from '../store/rotarySeat'
import { useConstraintsStore } from '../store/constraintsStore'
import { bakePathsStep, usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useToolpathStore, type AnyOperation } from '../store/toolpathStore'
import { MM_PER_INCH, useWorkpieceStore, type Units } from '../store/workpieceStore'
import { useTimelineStore } from '../timeline/timelineStore'

export interface StockFit { widthMM: number; heightMM: number; dx: number; dy: number }

/** Up to the next 10 mm or half inch, so rounding never cuts into the margin. A size already on a step
 *  stays there: the micron let off is the rounding of a path as it is written, not a bigger board. */
const roundUp = (mm: number, units: Units) => {
  const step = units === 'in' ? MM_PER_INCH / 2 : 10
  return +(Math.ceil((mm - 1e-3) / step) * step).toFixed(4)
}

/** The stock that fits `paths` with at least `marginMM` round them, and how far they move to lie in the
 *  middle of it. Hidden ones do not count, but move along. Null with nothing to fit. */
export function stockFit(paths: ImportedPath[], marginMM: number, units: Units): StockFit | null {
  const b = getMultiBBox(paths.filter((p) => p.visible && !p.hidden && !isRegistrationPath(p)).map((p) => p.d))
  const m = Math.max(0, marginMM)
  if (!b || !(b.width + 2 * m > 0.1) || !(b.height + 2 * m > 0.1)) return null
  const widthMM = roundUp(b.width + 2 * m, units), heightMM = roundUp(b.height + 2 * m, units)
  return { widthMM, heightMM, dx: (widthMM - b.width) / 2 - b.minX, dy: (heightMM - b.height) / 2 - b.minY }
}

export interface BarFit { lengthMM: number; sizeMM: number; shiftMM: number }

type OnBar = ImportedPath & Required<Pick<ImportedPath, 'stlSrc' | 'stlModelBounds' | 'rotaryPlace'>>
const isOnBar = (p: ImportedPath): p is OnBar => !!p.stlSrc && !!p.stlModelBounds && !!p.rotaryPlace

// Every corner of the model is asked, so the answer is kept: by model and how it is held, unscaled.
const reaches = new Map<string, { src: string; up: string; turnDeg: number; round: number; square: number }>()
/** Half the smallest bar the model can be cut from as it is held: how far it reaches from the
 *  centreline, or towards a square bar's faces. */
function halfBarMM(p: OnBar, shape: RotaryShape): number {
  const { up, turnDeg, scale } = p.rotaryPlace
  let r = reaches.get(p.id)
  if (!r || r.src !== p.stlSrc || r.up !== up || r.turnDeg !== turnDeg) {
    const v = barVertices(decodeStlMesh(p.stlSrc).positions, p.stlModelBounds, { ...p.rotaryPlace, scale: 1 })
    let round = 0, square = 0
    for (let i = 0; i < v.length; i += 3) {
      round = Math.max(round, Math.hypot(v[i + 1], v[i + 2]))
      square = Math.max(square, Math.abs(v[i + 1]), Math.abs(v[i + 2]))
    }
    r = { src: p.stlSrc, up, turnDeg, round, square }
    reaches.set(p.id, r)
  }
  return r[shape] * scale
}

/** The bar that fits the models with at least `marginMM` of wood outside them, and how far along it they move.
 *  The held ends are added, and at each a piece's stem and the cutter have the room a new piece is
 *  given. A free end needs none: its top is carved right off. What rounding adds to the length is at
 *  the end away from the chuck. */
export function barFit(paths: ImportedPath[], rotary: RotaryStock, marginMM: number, units: Units): BarFit | null {
  const models = paths.filter((p) => p.visible && !p.hidden).filter(isOnBar)
  if (models.length === 0) return null
  const m = Math.max(0, marginMM), room = Math.max(m, PIECE_GAP_MM)
  let lo = Infinity, hi = -Infinity, half = 0
  for (const p of models) {
    const L = modelOnBar(p.stlModelBounds, p.rotaryPlace.up).lengthMM * p.rotaryPlace.scale / 2
    lo = Math.min(lo, p.rotaryPlace.atMM - L); hi = Math.max(hi, p.rotaryPlace.atMM + L)
    half = Math.max(half, halfBarMM(p, rotary.shape))
  }
  const start = rotary.chuckMM + room
  const lengthMM = start + hi - lo + (rotary.tailstock ? room + rotary.tailMM : m)
  // The ends that are held never take more of a bar than this (cam/rotary fitMargins).
  return { lengthMM: roundUp(Math.max(lengthMM, (rotary.chuckMM + rotary.tailMM) / 0.9), units), sizeMM: roundUp(2 * (half + m), units), shiftMM: start - lo }
}

export function fitBarToModels(marginMM: number): boolean {
  const w = useWorkpieceStore.getState(), was = w.rotary
  const { paths } = usePathsStore.getState()
  const { operations } = useToolpathStore.getState()
  const fit = was && barFit(paths, was, marginMM, w.units)
  if (!fit || fitBlocker(w, useConstraintsStore.getState().constraints, operations)) return false
  const rotary = { ...was, lengthMM: fit.lengthMM, sizeMM: fit.sizeMM }
  const resized = was.lengthMM !== fit.lengthMM || was.sizeMM !== fit.sizeMM
  if (Math.abs(fit.shiftMM) < 1e-3) {
    if (resized) w.setRotary(rotary)
    return resized
  }
  // As for a board: the move is the undo step, and the bar written after it is part of it. Nothing
  // is generated between the two, where a piece may hang over the end of the old bar.
  usePathsStore.getState().applyPathEdit({
    updates: paths.filter(isOnBar).map((p) => {
      const rotaryPlace = { ...p.rotaryPlace, atMM: p.rotaryPlace.atMM + fit.shiftMM }
      return { id: p.id, rotaryPlace, d: outlineOnBar(p.stlModelBounds, rotaryPlace, was) }
    }),
    gesture: 'move', regenerate: false,
  })
  if (resized) useWorkpieceStore.setState({ rotary, lastRotary: rotary, ...rotaryBox(rotary, w.machineXDir) })
  // A new size regenerates the carves by itself (App's useStockDependentSync).
  else void regenerateMany(useToolpathStore.getState().operations.filter((o) => o.type === 'rotary3d'))
  return true
}

/** What ties the drawing to the stock as it is, so that the parts cannot be moved to a new one. */
export function fitBlocker(s: { doubleSided: unknown; tiling: unknown }, constraints: { from: { kind: string }; to: { kind: string } }[], operations: AnyOperation[]): string | null {
  if (s.doubleSided) return 'Turn off the double-sided setup first: its pins are placed on this stock.'
  if (s.tiling) return 'Turn off tiling first: its tiles are laid out on this stock.'
  if (constraints.some((c) => c.from.kind === 'stock' || c.to.kind === 'stock')) return 'Some parts are constrained to the edges of the stock. Remove those constraints first.'
  if (operations.some((o) => o.type === 'gcode')) return 'Imported G-code cannot be moved with the parts. Remove it first.'
  return null
}

export function fitStockToParts(marginMM: number): boolean {
  const { paths } = usePathsStore.getState()
  const w = useWorkpieceStore.getState()
  const { operations, updateOperations } = useToolpathStore.getState()
  const fit = stockFit(paths, marginMM, w.units)
  if (!fit || w.rotary || fitBlocker(w, useConstraintsStore.getState().constraints, operations)) return false
  const { widthMM, heightMM } = fit
  // Less than the grid a path is written on is where it already lies.
  const dx = Math.abs(fit.dx) < 1e-3 ? 0 : fit.dx, dy = Math.abs(fit.dy) < 1e-3 ? 0 : fit.dy
  if (dx === 0 && dy === 0) {
    if (widthMM === w.widthMM && heightMM === w.heightMM) return false
    useWorkpieceStore.setState({ widthMM, heightMM })
    useTimelineStore.getState().record({ kind: 'workpiece.set', changes: { widthMM, heightMM } })
    return true
  }
  // The move is the undo step. What is written after it in the same turn, unrecorded, is part of it.
  bakePathsStep(paths.map((p) => p.id), { kind: 'translate', dx, dy }, 'move')
  // Hand-placed holes have no path to follow.
  const loose = operations.filter((o) => o.type === 'drill' && !o.pathId && o.points.length > 0)
  if (loose.length > 0) {
    updateOperations(loose.map((o) => ({ id: o.id, updates: { points: (o as Extract<AnyOperation, { type: 'drill' }>).points.map((q) => ({ ...q, x: q.x + dx, y: q.y + dy })) } as Partial<AnyOperation> })), { record: false })
  }
  const bridges = w.bridges && { ...w.bridges, lines: w.bridges.lines.map((l) => ({ ...l, x1: l.x1 + dx, y1: l.y1 + dy, x2: l.x2 + dx, y2: l.y2 + dy })) }
  useWorkpieceStore.setState({ widthMM, heightMM, bridges })
  if (loose.length > 0) {
    const ids = new Set(loose.map((o) => o.id))
    void regenerateMany(useToolpathStore.getState().operations.filter((o) => ids.has(o.id)))
  }
  return true
}
