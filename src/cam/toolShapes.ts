import type { AnyOperation } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'

/** Every cutter an operation names, its second one included, once each. */
function toolIds(op: AnyOperation): string[] {
  const o = op as unknown as Record<string, unknown>
  const nested = (k: string) => (o[k] ?? {}) as Record<string, unknown>
  return [...new Set([
    o.toolId, o.roughingToolId, o.vbitToolId, o.pocketToolId,
    nested('finishing').toolId, nested('finishing').clearToolId, nested('clearing').toolId, nested('clearing').vbitToolId,
  ].filter((id): id is string => typeof id === 'string'))]
}

const shapeOf = (t: Tool): string => [t.id, t.type, t.diameterMM, t.vbitAngleDeg ?? '', t.cornerRadiusMM ?? '', t.maxDepthMM].join(':')

/**
 * The SHAPE of every cutter an operation names, as one comparable string — stamped on its
 * toolpath when it is generated (`GeneratedWith.toolShapes`), so a toolpath cut for a bit that
 * has since changed can be told (a form's Regenerate, `opsWithOldToolShape`). Shape only: the
 * feed, rpm, flutes and chip rating are read by the G-code writer, and changing them leaves a
 * toolpath as good as it was.
 */
export function toolShapesOf(op: AnyOperation, toolsById: ReadonlyMap<string, Tool>): string {
  return toolIds(op).map((id) => {
    const t = toolsById.get(id)
    return t ? shapeOf(t) : `${id}:none`
  }).join('|')
}

/** The bits whose shape differs between two states of the library. Added and deleted ones are
 *  not changes: nothing was cut for the first, and there is nothing to cut with for the second. */
export function reshapedTools(before: readonly Tool[], after: readonly Tool[]): string[] {
  const was = new Map(before.map((t) => [t.id, t]))
  return after.filter((t) => { const b = was.get(t.id); return !!b && b !== t && shapeOf(b) !== shapeOf(t) }).map((t) => t.id)
}

/** Of the finished toolpaths that cut with one of `reshaped`, those made for its old shape. One
 *  whose other bit is gone is left alone: it could only fail. */
export function opsWithOldToolShape(ops: readonly AnyOperation[], tools: readonly Tool[], reshaped: ReadonlySet<string>): AnyOperation[] {
  const byId = new Map(tools.map((t) => [t.id, t]))
  return ops.filter((op) => {
    if (op.status !== 'done' || op.type === 'gcode') return false
    const ids = toolIds(op)
    return ids.some((id) => reshaped.has(id)) && ids.every((id) => byId.has(id) || id === 'none')
      && op.generatedWith?.toolShapes !== toolShapesOf(op, byId)
  })
}
