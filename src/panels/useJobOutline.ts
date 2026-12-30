// The outline of the part the loaded rotary job makes, for the go-to map: along the bar its X and Y
// are one line down the middle, whatever the part. Worked out in a worker (sim/barCut).
import { useEffect, useMemo, useState } from 'react'
import { rotaryFrame, type RotaryStock } from '../cam/rotary'
import type { JobPreview } from '../machine/jobPreview'
import type { Rect } from '../machine/stockMap'
import type { BarOutline } from '../sim/barCut'
import { stockZOffsetMM, useWorkpieceStore } from '../store/workpieceStore'
import { runInBackground } from '../workers/workerClient'

/** As an SVG path in work coordinates: the top edge from the chuck to the tail, and back along the bottom. */
export function outlinePath({ duMM, hi, lo }: BarOutline, stock: Rect, across: boolean): string {
  const mid = across ? (stock.minY + stock.maxY) / 2 : (stock.minX + stock.maxX) / 2
  const at = (i: number, v: number) => (across ? [stock.minX + i * duMM, mid + v] : [mid - v, stock.minY + i * duMM])
    .map((n) => n.toFixed(2)).join(',')
  const top = Array.from(hi, (v, i) => at(i, v)), bottom = Array.from(lo, (v, i) => at(i, v)).reverse()
  return `M${[...top, ...bottom].join('L')}Z`
}

export function useJobOutline(preview: JobPreview | undefined, stock: Rect): string | null {
  const rotary = useWorkpieceStore((s) => s.rotary)
  const xDir = useWorkpieceStore((s) => s.machineXDir)
  const gcode = preview?.gcode ?? null
  const [made, setMade] = useState<{ gcode: string; rotary: RotaryStock; outline: BarOutline } | null>(null)
  useEffect(() => {
    if (!gcode || !rotary) return
    let gone = false
    runInBackground('programBarOutline', { gcode, zOffMM: stockZOffsetMM(useWorkpieceStore.getState()), xDir, rotary: rotaryFrame(rotary, xDir) })
      .then((outline) => { if (!gone) setMade({ gcode, rotary, outline }) })
      .catch(() => { /* the map then shows the job's line, as before */ })
    return () => { gone = true }
  }, [gcode, rotary, xDir])
  const { minX, minY, maxX, maxY } = stock
  return useMemo(() => (made && rotary && made.gcode === gcode && made.rotary === rotary
    ? outlinePath(made.outline, { minX, minY, maxX, maxY }, rotaryFrame(rotary, xDir).across) : null),
  [made, gcode, rotary, xDir, minX, minY, maxX, maxY])
}
