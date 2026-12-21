// What the Program panel (02 Toolpaths) says about each operation and about the order they
// run in. Pure, so the judgements can be tested without React.
import { pathIdsOf, type AnyOperation } from '../store/toolpathStore'
import { lenValue, type Units } from '../store/workpieceStore'

export interface ProgramCtx {
  thicknessMM: number
  units: Units
  /** Holding tabs per path id. */
  tabsOn: (pathId: string) => number
  /** Whether a cut sets the path's piece free with nothing holding it (tools/holdStatus):
   *  the rule Hold-down and the export preflight use. Absent: a path without tabs is loose. */
  loose?: (pathId: string) => boolean
}

const SIDE: Record<string, string> = { outside: 'outside', inside: 'inside', centerline: 'on line' }
// Within this of the stock's thickness, a cut is a cut THROUGH it.
const THROUGH_TOL_MM = 0.01

const depthOf = (op: AnyOperation): number | undefined =>
  'depthMM' in op && typeof op.depthMM === 'number' ? op.depthMM
    : 'maxDepthMM' in op && typeof op.maxDepthMM === 'number' ? op.maxDepthMM : undefined

/** A profile (or trochoidal) cut deep enough to free what it goes round. */
export function isThroughCut(op: AnyOperation, thicknessMM: number): boolean {
  if (op.type !== 'profile' && op.type !== 'trochoidal') return false
  if ('side' in op && op.side === 'inside') return false
  const d = depthOf(op)
  return d !== undefined && d >= thicknessMM - THROUGH_TOL_MM
}

const tabCount = (op: AnyOperation, ctx: ProgramCtx) => pathIdsOf(op).reduce((n, id) => n + ctx.tabsOn(id), 0)
// A cut right through the stock, on either side of its line: what it frees comes loose unless
// tabs or a holding strip hold it. Which pieces that is, is holdStatus's to say (ctx.loose), so
// this check cannot disagree with Hold-down or the export preflight.
const fullDepth = (op: AnyOperation, thicknessMM: number) =>
  (op.type === 'profile' || op.type === 'trochoidal') && (depthOf(op) ?? 0) >= thicknessMM - THROUGH_TOL_MM
const leavesLoose = (op: AnyOperation, ctx: ProgramCtx) =>
  pathIdsOf(op).some((id) => ctx.loose ? ctx.loose(id) : ctx.tabsOn(id) === 0)

/** One grey line under an operation's name: how it cuts and how deep. */
export function opSummary(op: AnyOperation, ctx: ProgramCtx): string {
  const mm = (v: number) => `${lenValue(v, ctx.units)} ${ctx.units}`
  const d = depthOf(op)
  const parts: string[] = []
  switch (op.type) {
    case 'profile':
    case 'trochoidal': {
      if ('side' in op) parts.push(SIDE[op.side] ?? op.side)
      if (d !== undefined) parts.push(isThroughCut(op, ctx.thicknessMM) ? `${mm(d)} through` : mm(d))
      const tabs = tabCount(op, ctx)
      if (tabs > 0) parts.push(`${tabs} tab${tabs === 1 ? '' : 's'}`)
      break
    }
    case 'pocket':
      parts.push(op.strategy)
      if (d !== undefined) parts.push(mm(d))
      break
    case 'drill': {
      const n = op.drillMode === 'helical' ? (op.helicalHoles?.length ?? 1) : op.points.length
      parts.push(op.drillMode, mm(op.depthMM), `${n} hole${n === 1 ? '' : 's'}`)
      break
    }
    case 'vcarve':
      parts.push('medial axis')
      if (d !== undefined) parts.push(`max ${mm(d)}`)
      break
    case 'gcode':
      parts.push('imported', op.filename)
      break
    default:
      if (d !== undefined) parts.push('maxDepthMM' in op ? `max ${mm(d)}` : mm(d))
  }
  return parts.join(' · ')
}

export type CheckLevel = 'ok' | 'warn'
export interface OrderCheck { level: CheckLevel; text: string }

/**
 * What the order of the program means for the part: whether it is still held when the
 * cut that frees it runs, and how often the machine stops for a tool.
 * `ops` in program order, the hidden ones left out (they are not cut).
 */
export function orderChecks(ops: AnyOperation[], ctx: ProgramCtx, toolChanges: number, stale: number): OrderCheck[] {
  const out: OrderCheck[] = []
  const live = ops.filter((o) => o.visible)
  const through = live.map((o, i) => [o, i] as const).filter(([o]) => isThroughCut(o, ctx.thicknessMM))
  if (through.length > 0) {
    // A through-cut frees its part: anything cut after it that is not itself a through-cut
    // is cut in a part that may have moved.
    const firstThrough = through[0][1]
    const after = live.slice(firstThrough + 1).filter((o) => !isThroughCut(o, ctx.thicknessMM))
    out.push(after.length === 0
      ? { level: 'ok', text: 'Through-cuts run last, so the part stays held' }
      : { level: 'warn', text: `${after.length} operation${after.length === 1 ? ' runs' : 's run'} after a through-cut — the part may have moved` })
  }
  const freeing = live.filter((o) => fullDepth(o, ctx.thicknessMM))
  if (freeing.length > 0) {
    const loose = freeing.filter((o) => leavesLoose(o, ctx)).length
    out.push(loose === 0
      ? { level: 'ok', text: 'Every part cut free is held by tabs or strips' }
      : { level: 'warn', text: `${loose} through-cut${loose === 1 ? ' frees a part' : 's free parts'} with no tabs or strips — ${loose === 1 ? 'it' : 'they'} will come loose` })
  }
  if (toolChanges === 0) out.push({ level: 'ok', text: 'One tool: no tool changes' })
  else out.push({ level: 'warn', text: `${toolChanges} tool change${toolChanges === 1 ? '' : 's'}: the machine pauses ${toolChanges === 1 ? 'once' : toolChanges === 2 ? 'twice' : `${toolChanges} times`}` })
  if (stale > 0) out.push({ level: 'warn', text: `${stale} operation${stale === 1 ? ' needs' : 's need'} regenerating — left out of the export until then` })
  return out
}

/** What the post does at a tool change, from its tool-change G-code. */
export function toolChangeHow(toolChangeGcode: string): { short: string; manual: boolean } {
  const g = toolChangeGcode.toUpperCase()
  if (/\bM0?6\b/.test(g)) return { short: 'M6 automatic change', manual: false }
  if (/\bG38\.\d/.test(g)) return { short: 'pause, change, probe Z', manual: true }
  if (/\bM0?0\b|\bM0?1\b/.test(g)) return { short: 'M0 pause, then re-zero Z', manual: true }
  return { short: 'the post’s tool-change code', manual: true }
}
