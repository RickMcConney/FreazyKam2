import type { ImportedPath } from '../importers/svgImporter'
import { ANNOTATION_SWITCH, type ShapeParams } from '../shapes/shapeGenerators'

// The parts of one multi-part shape (a gear's teeth, bore and spokes), as what follows
// an original has to see them: together. They share one set of parameters, so a change to
// it is a change to the whole shape, and it can add a part or take one away.

/** The multi-part shape `p` is a piece of, or null for a path that stands alone. */
export const partGroupOf = (p: ImportedPath): string | null =>
  p.shapePart !== undefined && p.groupId ? p.groupId : null

export const sameParams = (a: ImportedPath, b: ImportedPath): boolean =>
  a.shapeParams === b.shapeParams || JSON.stringify(a.shapeParams) === JSON.stringify(b.shapeParams)

/** A marking or a pitch circle: drawn, never cut, and its owner's to switch off. */
export const isAnnotationPart = (p: ImportedPath): boolean =>
  !!p.shapeParams && p.shapePart !== undefined && !!ANNOTATION_SWITCH[p.shapeParams.type]?.[p.shapePart]

/**
 * The DEFINITION of the shape changed between `before` and `after` (two states of one
 * group), rather than a part of it being deleted by hand: some part that is in both has
 * new parameters. Only then does a part that came or went speak for the copies too.
 */
export function definitionChanged(before: readonly ImportedPath[], after: readonly ImportedPath[]): boolean {
  const was = new Map(before.map((p) => [p.id, p]))
  return after.some((p) => { const b = was.get(p.id); return !!b && !sameParams(b, p) })
}

/**
 * The original's new parameters as a copy takes them: its own annotation switches stay
 * as they are — deleting a copy's marking switches it off on that copy — unless this
 * edit is what changed the original's.
 */
export function paramsForCopy(
  was: ShapeParams | undefined, now: ShapeParams | undefined, own: ShapeParams | undefined,
): ShapeParams | undefined {
  if (!now || !own || own.type !== now.type) return now
  const w = was as unknown as Record<string, unknown> | undefined
  const o = own as unknown as Record<string, unknown>
  const out: Record<string, unknown> = { ...now }
  for (const patch of Object.values(ANNOTATION_SWITCH[now.type] ?? {})) {
    for (const f of Object.keys(patch)) if (f in o && w && w[f] === out[f]) out[f] = o[f]
  }
  return out as unknown as ShapeParams
}

/** Paths by the shape they are a piece of; a path that stands alone is not in it. */
export function byPartGroup(paths: readonly ImportedPath[]): Map<string, ImportedPath[]> {
  const out = new Map<string, ImportedPath[]>()
  for (const p of paths) {
    const g = partGroupOf(p)
    if (!g) continue
    const list = out.get(g)
    if (list) list.push(p); else out.set(g, [p])
  }
  return out
}
