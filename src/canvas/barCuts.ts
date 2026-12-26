// The wood each rotary toolpath takes off, as paths on the drawing: the hover glow's and the Tool
// width view's answer on a bar (sim/barCut says why a band along the toolpath is not one). Carved
// once per toolpath, in slices, and only when a view asks; null until it is there.
import { useEffect, useMemo, useState } from 'react'
import { rotaryRunsAcross } from '../cam/rotary'
import { maxCutRadiusMM, toolProfileHeightMM } from '../cam/geom'
import { startToolOf } from '../ops/operationsOrder'
import { carveBarOutline, type BarOutline } from '../sim/barCut'
import type { ToolSurface } from '../sim/rotaryField'
import { useToolStore, type Tool } from '../store/toolStore'
import type { AnyOperation, MotionSegment } from '../store/toolpathStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { runInSlices } from '../util/slices'

export interface BarCut {
  /** What is cut away. */
  wood: Path2D
  /** The edge the cut leaves. */
  edge: Path2D
}

/** Less than this off the bar's side is not drawn as cut. */
const CUT_MIN_MM = 0.05
const LUT = 512

function surfaceOfTool(tool: Tool): ToolSurface {
  const R = maxCutRadiusMM(tool), f = new Float32Array(LUT + 2)
  for (let i = 0; i <= LUT + 1; i++) f[i] = toolProfileHeightMM(tool, Math.min(R, (i / LUT) * R))
  return { R, f }
}

export function barCutPaths({ duMM, halfMM, hi, lo }: BarOutline, across: boolean): BarCut {
  const wood = new Path2D(), edge = new Path2D()
  const at = (u: number, v: number): [number, number] => (across ? [u, halfMM + v] : [halfMM - v, u])
  for (const [side, line] of [[1, hi], [-1, lo]] as const) {
    const cut = (i: number) => halfMM - side * line[i] > CUT_MIN_MM
    for (let i = 0; i < line.length; i++) {
      if (!cut(i)) continue
      // From the last place still whole to the next one, so the edge meets the bar's side.
      const from = Math.max(0, i - 1)
      while (i < line.length - 1 && cut(i)) i++
      wood.moveTo(...at(from * duMM, side * halfMM))
      for (let j = from; j <= i; j++) {
        wood.lineTo(...at(j * duMM, line[j]))
        if (j === from) edge.moveTo(...at(j * duMM, line[j])); else edge.lineTo(...at(j * duMM, line[j]))
      }
      wood.lineTo(...at(i * duMM, side * halfMM))
      wood.closePath()
    }
  }
  return { wood, edge }
}

export const isBarCut = (op: AnyOperation): boolean => op.segments[0]?.a !== undefined

interface Entry { tools: readonly Tool[]; key: string; cut: BarCut }
const cache = new WeakMap<MotionSegment[], Entry>()

/** The cuts of those of `ops` that are made on the bar, by operation id. Give it the same array
 *  until they change: the answer is then the same map. */
export function useBarCuts(ops: AnyOperation[]): ReadonlyMap<string, BarCut> {
  const tools = useToolStore((s) => s.tools)
  const rotary = useWorkpieceStore((s) => s.rotary)
  const machineXDir = useWorkpieceStore((s) => s.machineXDir)
  const [made, redraw] = useState(0)
  const across = !!rotary && rotaryRunsAcross(rotary.axis, machineXDir)
  const keyOf = (op: AnyOperation) => `${startToolOf(op)}|${op.toolId}|${rotary?.shape}|${rotary?.lengthMM}|${rotary?.sizeMM}|${across}`
  const known = (op: AnyOperation) => {
    const e = cache.get(op.segments)
    return e && e.tools === tools && e.key === keyOf(op) ? e : undefined
  }
  const onBar = rotary ? ops.filter(isBarCut) : []
  const wanted = onBar.filter((op) => !known(op))

  useEffect(() => {
    if (!rotary || wanted.length === 0) return
    let gone = false
    void (async () => {
      for (const op of wanted) {
        const surfaces = new Map<string, ToolSurface | null>()
        const surfaceFor = (id: string | null) => {
          const toolId = id ?? startToolOf(op)
          if (!surfaces.has(toolId)) { const t = tools.find((x) => x.id === toolId); surfaces.set(toolId, t ? surfaceOfTool(t) : null) }
          return surfaces.get(toolId)!
        }
        const outline = await runInSlices(carveBarOutline(op.segments, surfaceFor, rotary, across), () => gone)
        if (gone || !outline) return
        cache.set(op.segments, { tools, key: keyOf(op), cut: barCutPaths(outline, across) })
        redraw((n) => n + 1)
      }
    })()
    return () => { gone = true }
  }, [wanted.map((op) => op.id).join(), wanted[0]?.segments, tools, rotary, across]) // eslint-disable-line react-hooks/exhaustive-deps

  return useMemo(() => new Map(onBar.flatMap((op) => { const e = known(op); return e ? [[op.id, e.cut] as const] : [] })),
    [ops, made, tools, rotary, across]) // eslint-disable-line react-hooks/exhaustive-deps
}
