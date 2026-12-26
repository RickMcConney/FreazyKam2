// What the Program panel (02 Toolpaths) says about each operation, and what its post does
// at a tool change. Whether the order is safe is the export preflight's (cam/exportPreflight).
// Pure, so the judgements can be tested without React.
import { pathIdsOf, type AnyOperation } from '../store/toolpathStore'
import { lenValue, type Units } from '../store/workpieceStore'
import { isThroughCut, opDepthMM, roughsAndFinishes } from '../cam/programOps'
import { fmtPercent } from '../cam/feeds'

export interface ProgramCtx {
  thicknessMM: number
  units: Units
  /** Holding tabs per path id. */
  tabsOn: (pathId: string) => number
}

const SIDE: Record<string, string> = { outside: 'outside', inside: 'inside', centerline: 'on line' }

const tabCount = (op: AnyOperation, ctx: ProgramCtx) => pathIdsOf(op).reduce((n, id) => n + ctx.tabsOn(id), 0)

/** One grey line under an operation's name: how it cuts and how deep. */
export function opSummary(op: AnyOperation, ctx: ProgramCtx): string {
  const mm = (v: number) => `${lenValue(v, ctx.units)} ${ctx.units}`
  const d = opDepthMM(op)
  // A depth given as a share of the stock says so: it is the one that moves with it.
  const deep = (v: number) => mm(v) + (op.depthPercent !== undefined ? ` (${Number(op.depthPercent.toFixed(1))} %)` : '')
  const parts: string[] = []
  switch (op.type) {
    case 'profile':
    case 'trochoidal': {
      if ('side' in op) parts.push(SIDE[op.side] ?? op.side)
      if (d !== undefined) parts.push(isThroughCut(op, ctx.thicknessMM) ? `${deep(d)} through` : deep(d))
      const tabs = tabCount(op, ctx)
      if (tabs > 0) parts.push(`${tabs} tab${tabs === 1 ? '' : 's'}`)
      break
    }
    case 'pocket':
      parts.push(op.strategy)
      if (d !== undefined) parts.push(deep(d))
      break
    case 'drill': {
      const n = op.drillMode === 'helical' ? (op.helicalHoles?.length ?? 1) : op.points.length
      parts.push(op.drillMode, deep(op.depthMM), `${n} hole${n === 1 ? '' : 's'}`)
      break
    }
    case 'vcarve':
      parts.push('medial axis')
      if (d !== undefined) parts.push(`max ${deep(d)}`)
      break
    case 'gcode':
      parts.push('imported', op.filename)
      break
    default:
      if (d !== undefined) parts.push('maxDepthMM' in op ? `max ${deep(d)}` : deep(d))
  }
  if (op.feedPercent !== undefined) parts.push(`feed ${fmtPercent(op.feedPercent)}`)
  if (op.plungePercent !== undefined) parts.push(`plunge ${fmtPercent(op.plungePercent)}`)
  if (op.spindlePercent !== undefined) parts.push(`spindle ${fmtPercent(op.spindlePercent)}`)
  if (roughsAndFinishes(op) && op.roughingToolId && op.roughingToolId !== op.toolId) {
    const r = op.roughingFeeds
    if (r?.feedPercent !== undefined) parts.push(`roughing feed ${fmtPercent(r.feedPercent)}`)
    if (r?.plungePercent !== undefined) parts.push(`roughing plunge ${fmtPercent(r.plungePercent)}`)
    if (r?.spindlePercent !== undefined) parts.push(`roughing spindle ${fmtPercent(r.spindlePercent)}`)
  }
  return parts.join(' · ')
}

/** What the post does at a tool change, from its tool-change G-code. */
export function toolChangeHow(toolChangeGcode: string): { short: string; manual: boolean } {
  const g = toolChangeGcode.toUpperCase()
  if (/\bM0?6\b/.test(g)) return { short: 'M6 automatic change', manual: false }
  if (/\bG38\.\d/.test(g)) return { short: 'pause, change, probe Z', manual: true }
  if (/\bM0?0\b|\bM0?1\b/.test(g)) return { short: 'M0 pause, then re-zero Z', manual: true }
  return { short: 'the post’s tool-change code', manual: true }
}
