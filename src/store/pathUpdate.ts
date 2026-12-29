import type { ImportedPath, PathDefinition, NestStamp } from '../importers/svgImporter'
import { applyPlacementD, placementMat, foldPlacement, isPlacementOnly, applyTransformSteps, type TransformStep } from '../canvas/selectionUtils'
import type { ShapeParams } from '../shapes/shapeGenerators'
import type { CornerTreatmentType } from '../tools/cornerTreatment'

// ─── One path, with one update applied ────────────────────────────────────────
//
// Pure, and apart from pathsStore so that the pre-pass every edit runs
// (store/derivePaths) can go through the same rules without importing the store.

// `transforms`: the geometric-transform recipe that produced `d`/`shapeParams`
// (move/scale/rotate/skew/mirror only) — see selectionUtils.ts's
// applyTransformStep. `corner`: the per-corner treatment recipe (gesture
// 'corner' only) — see tools/cornerTreatment.ts's applyCornerTreatments.
// `d`/`shapeParams` remain the immediately-applied baked value for live
// editing and for gestures with no recipe concept (points/join/weld/trim/
// text/boolean); timeline replay prefers a recipe when present so it
// recomposes against the CURRENT geometry at that point in history instead
// of stamping back a stale absolute value.
export type PathUpdate = {
  id: string
  d: string
  shapeParams?: ShapeParams | null
  name?: string
  hidden?: boolean
  transforms?: TransformStep[]
  corner?: { idx: number; type: CornerTreatmentType; radiusMM: number }[]
  // The untreated outline `corner` was cut from. Stored with it so the
  // treatment stays a recipe rather than baked geometry — see
  // ImportedPath.corners.
  cornerBaseD?: string
  fromCenter?: boolean
  // Group membership, outermost first (see ImportedPath.userGroups). An empty
  // array clears it; `undefined` (omitted) leaves it alone, the same convention
  // shapeParams uses.
  userGroups?: string[]
  // Renames from the Paths list: an import folder's name, and the names given to user
  // groups (ImportedPath.groupLabels). Omitted leaves them alone.
  groupName?: string
  groupLabels?: Record<string, string>
  nameIsCustom?: boolean
  // The nest this part was arranged by (ImportedPath.nest); null takes it off.
  nest?: NestStamp | null
  // Provenance, replaced whole.
  definition?: PathDefinition
  // A duplicate's link to its original (tools/duplicateFollow) — the Unlink button.
  copyOf?: { sourceId: string; unlinked?: boolean }
  // How a model is held on rotary stock (cam/rotaryModel).
  rotaryPlace?: ImportedPath['rotaryPlace']
  // Which way of a model is up on a flat board (cam/stlPlacement).
  modelUp?: ImportedPath['modelUp']
}

// The factor the UNIFORM scales in `steps` multiply a size by. A stretch (sx ≠ sy)
// has no single percentage, so it leaves the record alone rather than inventing one.
export function uniformScaleOf(steps: TransformStep[]): number {
  let f = 1
  for (const s of steps) {
    if (s.kind === 'scale' && Math.abs(Math.abs(s.sx) - Math.abs(s.sy)) < 1e-9) f *= Math.abs(s.sx)
  }
  return f
}

/**
 * One path, with one update applied.
 *
 * Lifted out of `applyPathEdit`'s map so the CONSTRAINT SOLVE can go through it
 * too. A constraint moves a part by emitting a translate — and, when it holds
 * the angle between two parts, a rotate before it — exactly as a drag does, and
 * it must land the same way: folded into `placement` when the path has
 * parameters that cannot absorb it, absorbed into those parameters when they
 * can, carrying the corner recipe either way. A second copy of these rules would
 * be a second set of them to keep in step. It matters more for the rotate than
 * for the translate: `placement` is where a part's ANGLE is recorded, and the
 * angle is what the next solve reads back to work out the frame it measures in.
 */
export function applyUpdateToPath(p: ImportedPath, upd: PathUpdate): ImportedPath {
  const newPath = { ...p, d: upd.d }
  // Repositioning one part of a multi-part shape is recorded as that
  // part's PLACEMENT. Its params are the whole GROUP's definition, so
  // translating them here made the group's copies disagree and the next
  // parameter step regenerated everything from one of them, throwing the
  // arrangement away — and a rotate cleared them outright, which took the
  // part out of the group for good. Neither now happens: the definition
  // is untouched and the offset from it is remembered.
  //
  // A SINGLE parametric shape takes the same road, and the rule for it is
  // that PARAMETERS ARE NEVER LOST TO A GESTURE. `shapeParams: null` used
  // to mean "throw them away"; it now means only "the parameters could
  // not absorb this step" — a rotate, a skew, a mirror, or a stretch of
  // something with no aspect ratio to stretch — and the step SPILLS into
  // the placement recipe instead. The definition goes on regenerating
  // from the parameters and the recipe carries it back out to where the
  // shape actually sits, so a spirograph that has been turned, stretched
  // and dragged still opens with its loop count and still has it applied.
  //
  // Absorbing is preferred wherever it works, because it is what keeps
  // the panel's own fields live: a plain drag moves x/y, and a scale a
  // shape CAN express changes its size (a gear's module, a rectangle's
  // W/H). Once a placement exists, repositioning must fold into it rather
  // than splitting across the two — leaving the recipe's pivots in
  // coordinates the parameters had since moved out of would throw the
  // shape across the stock on the next parameter edit.
  //
  // A path with NO parameters — a pen path, an imported outline — records
  // its transforms here too, and that is the whole of what makes the
  // properties panel's Transform section work the same way for every
  // path. Nothing regenerates such a path (there is no definition to
  // regenerate FROM, so `d` stays baked and `applyPlacementD` is never
  // called on it), which makes this a RECORD rather than a recipe. It is
  // still the only place the answer to "how far is this turned?" exists:
  // without it a rotated pen path reports 0°, because a rotation baked
  // into a polyline is unrecoverable from the polyline.
  const spilled = upd.shapeParams === null && p.shapeParams !== undefined
  const reposition = (upd.transforms?.length ?? 0) > 0 && (
    spilled
    || p.shapeParams === undefined
    || (isPlacementOnly(upd.transforms) &&
        (p.shapePart !== undefined || (p.placement?.length ?? 0) > 0))
  )
  if (reposition) {
    newPath.placement = foldPlacement(p, upd.transforms!)
  } else if (upd.shapeParams !== undefined) {
    newPath.shapeParams = upd.shapeParams ?? undefined
    // The PLACEMENT IS NOT CLEARED WITH THEM. It was, on the reasoning
    // that a recipe with no definition left to carry is dead weight —
    // true while only a parametric shape had one, and wrong now that a
    // path without parameters keeps its placement as the RECORD of how far
    // it has been turned. Chamfering a rotated rectangle is exactly that
    // case: `d` is rewritten and the parameters go (a chamfered rectangle
    // is no longer {x,y,w,h}), but the rectangle is still standing at 37°
    // and the record is the only place that number exists — cleared, the
    // panel read 0° under a visibly rotated shape. Nothing re-applies it,
    // so a `d` rewrite cannot put it out of step with the geometry; only a
    // gesture that actually turns the path changes what it says.
  }
  // Corner treatments are a recipe over an untreated outline, so they
  // survive exactly as long as that outline still describes this path:
  //  - an edit carrying a `corner` recipe REPLACES them (the form always
  //    sends the full cumulative map, never a delta);
  //  - a pure transform CARRIES them, base outline and radii together, so
  //    moving a treated path does not cost it its chip;
  //  - anything else that rewrites `d` — node edits, weld, trim, boolean —
  //    DROPS them, because `treatments` is keyed by corner index into the
  //    base outline and those indices now point at different corners.
  if (upd.corner) {
    const baseD = upd.cornerBaseD ?? p.corners?.baseD
    newPath.corners = baseD && upd.corner.length > 0
      ? { baseD, treatments: upd.corner.map((c) => [c.idx, { type: c.type, radiusMM: c.radiusMM }]) }
      : undefined
  } else if (p.corners && upd.transforms?.length) {
    // Still moved with the path, even though the transform is now ALSO
    // recorded in the placement. Nothing applies a non-parametric path's
    // placement (see above — it is a record, not a recipe), so the corner
    // form re-cuts straight from this base and writes `d` itself; leaving
    // the base behind would put a re-chamfered rectangle back where it was
    // first drawn. Pinned by `a move carries the base outline with it` in
    // scripts/corner-recipe-check.mts.
    newPath.corners = transformCorners(p.corners, upd.transforms)
  } else if (p.corners && upd.d !== p.d) {
    newPath.corners = undefined
  }
  // Every gesture that scales comes through here — the Scale field, a typed W/H,
  // a corner drag — so the record of how big the object stands is kept here too.
  if (upd.transforms?.length) {
    const f = uniformScaleOf(upd.transforms)
    if (f !== 1) {
      const pct = (p.scalePct ?? 100) * f
      newPath.scalePct = Math.abs(pct - 100) < 1e-6 ? undefined : pct
    }
  }
  if (upd.name !== undefined) {
    newPath.name = upd.name
  }
  if (upd.groupName !== undefined) newPath.groupName = upd.groupName
  if (upd.nameIsCustom !== undefined) newPath.nameIsCustom = upd.nameIsCustom
  if (upd.nest !== undefined) newPath.nest = upd.nest ?? undefined
  if (upd.definition !== undefined) newPath.definition = upd.definition
  if (upd.copyOf !== undefined) newPath.copyOf = upd.copyOf
  if (upd.rotaryPlace !== undefined) newPath.rotaryPlace = upd.rotaryPlace
  if (upd.modelUp !== undefined) newPath.modelUp = upd.modelUp
  if (upd.groupLabels !== undefined) newPath.groupLabels = upd.groupLabels
  if (upd.hidden !== undefined) {
    newPath.hidden = upd.hidden
  }
  if (upd.fromCenter !== undefined) {
    newPath.fromCenter = upd.fromCenter
  }
  if (upd.userGroups !== undefined) {
    newPath.userGroups = upd.userGroups.length > 0 ? upd.userGroups : undefined
  }
  return newPath
}

/** A path put through transform steps exactly as a gesture puts it — `applyMoves`'s road. */
export function transformPathBy(p: ImportedPath, steps: TransformStep[]): ImportedPath {
  const r = applyTransformSteps(p, steps)
  return applyUpdateToPath(p, { id: p.id, d: r.d, shapeParams: r.shapeParams, transforms: steps })
}

// Carry a corner recipe through a transform: the base outline moves with the
// path and the radii scale with it. √|det| is the uniform scale factor — exact
// for move/rotate/mirror/uniform-scale, which is every transform that leaves a
// corner recognisably the same corner. Under skew or a non-uniform scale it is
// only the best available answer, and NodeEditForm's own validity check
// (does the recipe still reproduce `d`?) is the authority when the form reopens.
function transformCorners(
  corners: NonNullable<ImportedPath['corners']>,
  steps: TransformStep[],
): NonNullable<ImportedPath['corners']> {
  const m = placementMat(steps)
  const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1
  return {
    baseD: applyPlacementD(corners.baseD, steps),
    treatments: corners.treatments.map(([i, t]) => [i, { ...t, radiusMM: t.radiusMM * scale }]),
  }
}
