// Where the stock lies in WORK coordinates, for the go-to map on the Machine tab.
//
// The work zero is set by the user at the stock's origin point (the same corner,
// edge midpoint or centre the toolpaths are posted from — workpieceStore.origin),
// so the stock spans from −origin to size − origin on each axis.

import type { OriginPosition } from '../store/workpieceStore'
import { workOriginXY, type RotaryStock } from '../cam/rotary'
import { barFrame, type JobBar } from '../cam/barComment'
import type { MachineXDir } from '../cam/machineFrame'

export interface Rect { minX: number; minY: number; maxX: number; maxY: number }

export function stockRectInWork(origin: OriginPosition, widthMM: number, heightMM: number, rotary: RotaryStock | null = null): Rect {
  const o = workOriginXY(origin, widthMM, heightMM, rotary)
  return { minX: 0 - o.x, minY: 0 - o.y, maxX: widthMM - o.x, maxY: heightMM - o.y }
}

/** The bar a job names, about its own work zero. */
export function barRectInWork(bar: JobBar, dir: MachineXDir): Rect {
  const from = -bar.zeroMM, to = bar.lengthMM - bar.zeroMM, half = bar.sizeMM / 2
  return barFrame(bar, dir).across ? { minX: from, maxX: to, minY: -half, maxY: half } : { minX: -half, maxX: half, minY: from, maxY: to }
}
