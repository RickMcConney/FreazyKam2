// The outline of the part the loaded rotary job makes, for the go-to map: along the bar its X and Y
// are one line down the middle, whatever the part. Worked out in a worker (sim/barCut).
import { useEffect, useMemo, useState } from 'react'
import { barFrame, barOf } from '../cam/barComment'
import { rotaryZOffsetMM } from '../cam/rotary'
import type { JobPreview } from '../machine/jobPreview'
import type { Rect } from '../machine/stockMap'
import type { BarOutline } from '../sim/barCut'
import { useWorkpieceStore } from '../store/workpieceStore'
import { runInBackground } from '../workers/workerClient'

/** As an SVG path in work coordinates: the top edge from the chuck to the tail, and back along the bottom. */
export function outlinePath({ duMM, hi, lo }: BarOutline, stock: Rect, across: boolean): string {
  const mid = across ? (stock.minY + stock.maxY) / 2 : (stock.minX + stock.maxX) / 2
  const at = (i: number, v: number) => (across ? [stock.minX + i * duMM, mid + v] : [mid - v, stock.minY + i * duMM])
    .map((n) => n.toFixed(2)).join(',')
  const top = Array.from(hi, (v, i) => at(i, v)), bottom = Array.from(lo, (v, i) => at(i, v)).reverse()
  return `M${[...top, ...bottom].join('L')}Z`
}

/** On the job's own bar when it names one, else on the open project's. */
export function useJobOutline(preview: JobPreview | undefined, stock: Rect): string | null {
  const rotary = useWorkpieceStore((s) => s.rotary)
  const xDir = useWorkpieceStore((s) => s.machineXDir)
  const gcode = preview?.gcode ?? null
  const bar = useMemo(() => preview?.bar ?? (rotary ? barOf(rotary) : null), [preview, rotary])
  const [made, setMade] = useState<{ gcode: string; bar: typeof bar; xDir: typeof xDir; outline: BarOutline } | null>(null)
  useEffect(() => {
    if (!gcode || !bar) return
    let gone = false
    runInBackground('programBarOutline', { gcode, zOffMM: rotaryZOffsetMM(bar), xDir, rotary: barFrame(bar, xDir) })
      .then((outline) => { if (!gone) setMade({ gcode, bar, xDir, outline }) })
      .catch(() => { /* the map then shows the job's line, as before */ })
    return () => { gone = true }
  }, [gcode, bar, xDir])
  const { minX, minY, maxX, maxY } = stock
  return useMemo(() => (made && bar && made.gcode === gcode && made.bar === bar && made.xDir === xDir
    ? outlinePath(made.outline, { minX, minY, maxX, maxY }, barFrame(bar, xDir).across) : null),
  [made, gcode, bar, xDir, minX, minY, maxX, maxY])
}
