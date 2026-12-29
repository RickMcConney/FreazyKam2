// Where an imported file lands: on the work zero, where a drawing made to size in CAD has its own
// corner, and the next one beside what is there already.

import { backCell } from '../cam/doubleSided'
import { originWorldXY, type OriginPosition } from '../cam/machineFrame'
import { cellOffset, cellKey, nestCell, sameCell, STOCK_CELL, type Cell, type Stock } from '../cam/sheets'
import { onCanvas } from '../canvas/pathHit'
import { getBBox, getMultiBBox, translateD } from '../canvas/selectionUtils'
import { pathCell } from '../canvas/useSheets'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useWorkpieceStore } from '../store/workpieceStore'

/** The space left between an import and what is beside it: room for a cutter. */
export const IMPORT_GAP_MM = 10

/** Far more sheets than any job has: stops the search when something covers them all. */
const MAX_SHEETS = 10_000
const EPS = 1e-3

export interface Box { minX: number; minY: number; maxX: number; maxY: number }
interface Size { width: number; height: number }

/**
 * The low-left corner for a drawing of `size`: against the origin when that is free, else the free
 * place nearest to it, along the origin's row first and then in the rows beyond. With no room on the
 * stock it goes on the next sheet, in the order a nest fills them, passing over `skip`. A drawing
 * larger than the stock only ever lies against a sheet's origin, sticking out at the far side.
 */
export function freeSpot(size: Size, taken: Box[], stock: Stock, origin: OriginPosition, skip?: Cell): { x: number; y: number; cell: Cell } {
  const { width: w, height: h } = size
  const { widthMM: W, heightMM: H } = stock
  // Against the origin: the drawing's own corner (or side, or middle) of that name on the stock's.
  const o = originWorldXY(origin, W, H), own = originWorldXY(origin, w, h)
  const home = { x: o.x - own.x, y: o.y - own.y }
  const fits = w <= W + EPS && h <= H + EPS

  for (let k = 0; k < MAX_SHEETS; k++) {
    const cell = nestCell(k, stock)
    if (skip && sameCell(cell, skip)) continue
    const off = cellOffset(cell, stock)
    const x0 = off.x + home.x, y0 = off.y + home.y
    const rows = [y0]
    if (fits) {
      for (const b of taken) {
        for (const y of [b.maxY + IMPORT_GAP_MM, b.minY - IMPORT_GAP_MM - h]) {
          if (y >= off.y - EPS && y + h <= off.y + H + EPS) rows.push(y)
        }
      }
      rows.sort((a, b) => Math.abs(a - y0) - Math.abs(b - y0))
    }
    for (const y of rows) {
      const x = freeX(x0, y, size, taken)
        .filter((v) => fits ? v >= off.x - EPS && v + w <= off.x + W + EPS : v === x0)
        .sort((a, b) => Math.abs(a - x0) - Math.abs(b - x0))[0]
      if (x !== undefined) return { x, y, cell }
    }
  }
  return { ...home, cell: STOCK_CELL }
}

/** The places nearest `x0` on either side where the drawing clears everything in the row at `y`:
 *  `x0` itself when it is free. */
function freeX(x0: number, y: number, { width: w, height: h }: Size, taken: Box[]): number[] {
  const blocked = taken
    .filter((b) => b.minY - IMPORT_GAP_MM < y + h - EPS && b.maxY + IMPORT_GAP_MM > y + EPS)
    .map((b) => ({ from: b.minX - IMPORT_GAP_MM - w, to: b.maxX + IMPORT_GAP_MM }))
    .sort((a, b) => a.from - b.from)
  // The run of overlapping stretches that x0 is in: its two ends are the answers.
  let from = 0, to = -Infinity
  for (const s of blocked) {
    if (s.from >= to - EPS) {
      if (x0 < to - EPS || s.from >= x0 - EPS) break
      from = s.from
    }
    to = Math.max(to, s.to)
  }
  return x0 < to - EPS ? [from, to] : [x0]
}

/** What lies on the canvas, a group as ONE box on each sheet it is on, so that nothing is put in
 *  the space between the parts of a drawing. */
function takenBoxes(paths: ImportedPath[], stock: Stock): Box[] {
  const boxes = new Map<string, Box>()
  for (const p of paths) {
    if (!onCanvas(p)) continue
    const b = getBBox(p.d)
    if (!b) continue
    const key = `${p.groupId ?? p.id}|${cellKey(pathCell(p, stock))}`
    const a = boxes.get(key)
    boxes.set(key, a
      ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }
      : { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY })
  }
  return [...boxes.values()]
}

/**
 * Move freshly read `paths`, as one, to where an import lands. Returns the sheet they are on. Call it
 * right before adding them, so that several files dropped at once each see the ones before.
 * On rotary stock an import is centred: a bar's zero is on its centreline by the chuck, not a corner.
 */
export function placeImported(paths: ImportedPath[]): Cell {
  const bbox = getMultiBBox(paths.map((p) => p.d))
  if (!bbox) return STOCK_CELL
  const wp = useWorkpieceStore.getState()
  const spot = wp.rotary
    ? { x: (wp.widthMM - bbox.width) / 2, y: (wp.heightMM - bbox.height) / 2, cell: STOCK_CELL }
    : freeSpot(bbox, takenBoxes(usePathsStore.getState().paths, wp), wp, wp.origin,
      wp.doubleSided ? backCell(wp.doubleSided.flip) : undefined)
  const dx = spot.x - bbox.minX, dy = spot.y - bbox.minY
  if (Math.abs(dx) > EPS || Math.abs(dy) > EPS) {
    for (const p of paths) p.d = translateD(p.d, dx, dy)
  }
  return spot.cell
}
