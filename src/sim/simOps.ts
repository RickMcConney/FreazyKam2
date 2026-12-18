// The loaded program as OPERATIONS on the clock: where each one starts and ends in
// playback time, from the line its section starts on (simStore.opStarts). The player's
// coloured timeline and the Simulate step's program list both read it.
import { useMemo } from 'react'
import { useSimStore } from '../store/simStore'
import { useToolpathStore, type AnyOperation } from '../store/toolpathStore'
import type { OpStart } from '../cam/gcode'
import type { SimSegment } from './gcodeParser'

export interface SimOp {
  opId: string
  /** The operation, while it is still in the document. */
  op: AnyOperation | undefined
  startS: number
  endS: number
}

/** Pure, for testing: sections in time. A section with no moves is left out. */
export function opRanges(opStarts: OpStart[], segments: SimSegment[], totalTimeS: number): Omit<SimOp, 'op'>[] {
  const out: Omit<SimOp, 'op'>[] = []
  let k = 0
  const starts: number[] = []
  for (const st of opStarts) {
    while (k < segments.length && segments[k].lineIdx < st.line) k++
    starts.push(k < segments.length ? segments[k].startTimeS : totalTimeS)
  }
  for (let i = 0; i < opStarts.length; i++) {
    const startS = starts[i]
    const endS = i + 1 < starts.length ? starts[i + 1] : totalTimeS
    if (endS > startS) out.push({ opId: opStarts[i].opId, startS, endS })
  }
  return out
}

export function useSimOps(): SimOp[] {
  const opStarts = useSimStore((s) => s.opStarts)
  const segments = useSimStore((s) => s.segments)
  const totalTimeS = useSimStore((s) => s.totalTimeS)
  const operations = useToolpathStore((s) => s.operations)
  return useMemo(() => {
    const byId = new Map(operations.map((o) => [o.id, o]))
    return opRanges(opStarts, segments, totalTimeS).map((r) => ({ ...r, op: byId.get(r.opId) }))
  }, [opStarts, segments, totalTimeS, operations])
}

/** The operation running at time t (the last one, once the run has finished). */
export function opAt(ops: SimOp[], t: number): number {
  if (ops.length === 0) return -1
  for (let i = 0; i < ops.length; i++) if (t < ops[i].endS) return i
  return ops.length - 1
}
