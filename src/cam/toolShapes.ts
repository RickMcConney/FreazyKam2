import type { AnyOperation } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'

/**
 * The SHAPE of every cutter an operation names, as one comparable string — stamped on its
 * toolpath when it is generated (`GeneratedWith.toolShapes`). Editing a bit in the Tool
 * Library flags nothing, so this is how a form can tell that a toolpath was cut for a bit
 * that has since changed. Shape only: the feed, rpm, flutes and chip rating are read by the
 * G-code writer, and changing them leaves a toolpath as good as it was.
 */
export function toolShapesOf(op: AnyOperation, toolsById: ReadonlyMap<string, Tool>): string {
  const o = op as unknown as Record<string, unknown>
  const nested = (k: string) => (o[k] ?? {}) as Record<string, unknown>
  const ids = [
    o.toolId, o.roughingToolId, o.vbitToolId, o.pocketToolId,
    nested('finishing').toolId, nested('finishing').clearToolId, nested('clearing').toolId, nested('clearing').vbitToolId,
  ].filter((id): id is string => typeof id === 'string')
  return [...new Set(ids)].map((id) => {
    const t = toolsById.get(id)
    return t ? [id, t.type, t.diameterMM, t.vbitAngleDeg ?? '', t.cornerRadiusMM ?? '', t.maxDepthMM].join(':') : `${id}:none`
  }).join('|')
}
