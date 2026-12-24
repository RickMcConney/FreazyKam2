// ONE COPY OF A SET OF PATHS — shared by Duplicate (Ctrl+D) and Paste (Ctrl+V).
//
// These were two hand-kept copies of the same remap, one in pathsStore.duplicateSelected
// and one in pathClipboard.remapForPaste, whose comments said "same rule, same words" three
// times over — and they had already drifted: Duplicate left a path's holding tabs behind
// where Paste carried them, and Copy put a boolean on the clipboard without the hidden
// operands it is made from, so a pasted boolean arrived as dead outline where a duplicated
// one reopened in its form.
//
// The work is the ID REMAP, not the transfer. Every id is reissued, and reissued
// CONSISTENTLY through one map keyed by the old id — a gear's parts share a `groupId`, a
// clock's a `clockId`, a user group is a chain, a generator call's outputs share a
// `definition.id` — so what was shared goes on being shared and nothing joins the thing it
// was copied from. Path ids are reserved FIRST, because a definition's sources are path ids
// and must come out as the same new ids as the paths they name.
//
// Pure: no stores, so both callers and the tests hand it exactly what it works on.
// (tools/pathCopy.ts is a different job — a copy moved by a transform recipe for the pattern
// tool and the nest's fill — and shares `ownIdentity`.)

import { uid } from '../uid'
import { isRegistrationPath, translateD } from '../canvas/selectionUtils'
import { translateShapeParams } from '../shapes/shapeGenerators'
import type { ImportedPath, PathDefinition } from '../importers/svgImporter'
import type { Tab } from './tabStore'
import type { Constraint } from './constraints'

/**
 * The paths a generator recipe is MADE FROM — the ones it has to have with it to be
 * regenerated. A `duplicate` names where a copy came from, which is history rather than an
 * ingredient: nothing regenerates a duplicate, so it never pulls its source along.
 */
export function ingredientsOf(def: PathDefinition | undefined): string[] {
  if (!def || def.kind === 'duplicate') return []
  if (def.kind === 'along') return [def.sourceId, def.guideId]
  return def.kind === 'pattern' || def.kind === 'boolean' || def.kind === 'fill' ? def.sourceIds : [def.sourceId]
}

/**
 * The selection plus the HIDDEN paths it is generated from, transitively, in document
 * order (so the copies keep the originals' z-order among themselves).
 *
 * A generator does not consume its sources — BooleanForm soft-hides its operands and offset
 * and pattern keep theirs — so they are still there to copy, and copying them is what makes
 * a copy of a boolean a real one: its own operands, and a definition pointing at those.
 * Only HIDDEN sources come along: a hidden one is the generator's own machinery, while a
 * source the user has made visible is an object they manage themselves, and copying one
 * shape must not put two more on the canvas. Transitive because an operand can itself be a
 * boolean result with operands of its own.
 */
export function withHiddenSources(selectedIds: readonly string[], paths: readonly ImportedPath[]): ImportedPath[] {
  const byId = new Map(paths.map((p) => [p.id, p]))
  const picked = new Set(selectedIds)
  const queue = [...selectedIds]
  while (queue.length > 0) {
    const p = byId.get(queue.pop()!)
    if (!p) continue
    for (const id of ingredientsOf(p.definition)) {
      const src = byId.get(id)
      if (!src || picked.has(id) || !src.hidden) continue
      picked.add(id)
      queue.push(id)
    }
  }
  return paths.filter((p) => picked.has(p.id))
}

/** Which constraints travel with a set of paths: both ends copied, or it stays behind. A
 *  stock edge counts as copied — it is ground, and every project has one. A constraint with
 *  one end left behind is not a copy of anything selected, and re-pointing it at what stayed
 *  would drag the ORIGINAL about when the copy is moved. */
export function constraintsWithin(constraints: readonly Constraint[], ids: ReadonlySet<string>): Constraint[] {
  const inSet = (r: Constraint['from']) => r.kind === 'stock' || ids.has(r.id)
  return constraints.filter((c) => inSet(c.from) && inSet(c.to))
}

/** One new id per old id, whatever kind of id it is — issued once and reused, which is
 *  what keeps a group a group. One reissuer per copy made. */
export type Reissue = <T extends string | undefined>(old: T, prefix: string) => T
export function reissuer(): Reissue {
  const fresh = new Map<string, string>()
  return ((old: string | undefined, prefix: string) => {
    if (!old) return undefined
    let made = fresh.get(old)
    if (!made) { made = uid(prefix); fresh.set(old, made) }
    return made
  }) as Reissue
}

/**
 * Every id a path shares with others that say what it belongs TO, reissued for a copy.
 * The one list, for Duplicate, Paste, the pattern tool and the nest's fill alike: the
 * pattern's own had drifted, and its copies lost their layer and their group's name.
 */
export function ownIdentity(p: ImportedPath, reissue: Reissue) {
  return {
    groupId: reissue(p.groupId, 'shape-group'),
    clockId: reissue(p.clockId, 'clock'),
    // Every level is remapped, so copies come out nested exactly as the originals are —
    // and as their OWN groups, or copying a group grew the thing being copied.
    userGroups: p.userGroups?.map((g) => reissue(g, 'ugroup')),
    // A group's name rides on its members, keyed by the group's id — so it is re-keyed
    // with the id, or a copied "Bracket" comes out as a nameless group.
    groupLabels: p.groupLabels && Object.fromEntries(
      Object.entries(p.groupLabels).map(([g, label]) => [reissue(g, 'ugroup'), label])),
    // The same for the drawing's own grouping: a copy is its own part, or the nest would
    // tie it to the original it was copied from.
    sourceGroups: p.sourceGroups?.map((g) => reissue(g, 'srcg')),
    sourceElement: reissue(p.sourceElement, 'srcel'),
  }
}

export interface CopyPathsOptions {
  /** How far every copy is nudged, in mm — one number for the same step on both axes, or a
   *  vector (Paste moving a copy that would land off screen into view). 0 leaves the
   *  geometry untouched. */
  offsetMM: number | { dx: number; dy: number }
  /** Stamped on every copy (ImportedPath.copyBatch); absent clears any the originals had. */
  copyBatch?: string
  /** Id prefix for the new paths: `path-dup`, `path-paste`. */
  pathIdPrefix: string
  /**
   * What a copy whose recipe could NOT come with it records.
   *
   * `copied-from`: that it is a duplicate OF THE PATH IT WAS COPIED FROM — right for
   * Duplicate, where that path is in this document. `drop`: nothing — right for Paste, whose
   * source may be in another project entirely; there a `duplicate` definition survives only
   * when the path it names was pasted too.
   */
  lostRecipe: 'copied-from' | 'drop'
}

export interface CopyPathsResult {
  paths: ImportedPath[]
  tabs: Tab[]
  constraints: Constraint[]
  /** Old path id → new path id. */
  newIdOf: Map<string, string>
}

/**
 * Copies of `paths`, with every id reissued consistently, nudged by `offsetMM`, plus the
 * holding tabs and constraints that belong to them. `tabs` and `constraints` may be the
 * whole document's; only those tied to the copied paths are carried.
 */
export function copyPaths(
  paths: readonly ImportedPath[],
  tabs: readonly Tab[],
  constraints: readonly Constraint[],
  opts: CopyPathsOptions,
): CopyPathsResult {
  const reissue = reissuer()

  // Reserved first: a definition's sources are path ids.
  const newIdOf = new Map(paths.map((p) => [p.id, reissue(p.id, opts.pathIdPrefix)]))
  // Every recipe-less copy of one Copy/Duplicate records the same "copied from" definition
  // id — they were one gesture.
  const copiedFromDefId = uid('def')
  const { dx, dy } = typeof opts.offsetMM === 'number'
    ? { dx: opts.offsetMM, dy: opts.offsetMM }
    : opts.offsetMM

  const out = paths.map((p) => {
    const copy: ImportedPath = {
      ...p,
      id: newIdOf.get(p.id)!,
      // A copy keeps its original's name: it reads as what it is a copy OF, in the
      // paths list as on its chip — no " copy" suffix. Except a job's registration holes,
      // whose copy is plain holes: the setting owns every path so marked OR so named, and
      // the next seam moved deleted the copy as a stray of its own.
      name: isRegistrationPath(p) ? `${p.name} copy` : p.name,
      registration: undefined,
      ...ownIdentity(p, reissue),
      // A nest is found through its parts' stamp, so copies keep the settings under a nest
      // id of their OWN — shared, they joined the original's run, and re-running or
      // forgetting that Nest chip reached the copies too.
      nest: p.nest && { ...p.nest, id: reissue(p.nest.id, 'nest') },
      // One click's copies are one chip; a copy never joins the click that made its original.
      copyBatch: opts.copyBatch,
      weldBatch: undefined,
      definition: undefined,
      // A DUPLICATE follows its original (tools/duplicateFollow) — every path the click
      // copies, a boolean's hidden operands included, so the link does not depend on
      // what the copy is made of. A paste is independent: it may not even be in the
      // document its original is.
      copyOf: opts.lostRecipe === 'copied-from' ? { sourceId: p.id } : undefined,
    }

    // WHETHER THE COPY KEEPS ITS RECIPE is one question: did everything it is made of come
    // too? If so it is genuinely that generator run over ITS OWN operands — definition id
    // reissued, sources pointed at the copies. If not, the geometry is still perfectly good;
    // it just stops claiming it can be regenerated.
    const def = p.definition
    const ingredients = ingredientsOf(def)
    if (def && ingredients.length > 0 && ingredients.every((id) => newIdOf.has(id))) {
      copy.definition = {
        ...def,
        id: reissue(def.id, 'def'),
        ...(def.kind === 'pattern' || def.kind === 'boolean' || def.kind === 'fill'
          ? { sourceIds: def.sourceIds.map((id) => newIdOf.get(id)!) }
          : { sourceId: newIdOf.get((def as { sourceId: string }).sourceId)! }),
        ...(def.kind === 'along' ? { guideId: newIdOf.get(def.guideId)! } : {}),
      } as PathDefinition
    } else if (opts.lostRecipe === 'copied-from') {
      copy.definition = { id: copiedFromDefId, kind: 'duplicate', sourceId: p.id, offsetMM: dx }
    } else if (def?.kind === 'duplicate' && newIdOf.has(def.sourceId)) {
      copy.definition = {
        ...def, id: reissue(def.id, 'def'), sourceId: newIdOf.get(def.sourceId)!,
        // Unlinking is recorded in `copyOf`, which a paste drops: without this the pasted
        // pair was linked again.
        ...(p.copyOf?.unlinked ? { unlinked: true } : {}),
      }
    }

    if (dx !== 0 || dy !== 0) {
      copy.d = translateD(p.d, dx, dy)
      // WHERE THE NUDGE GOES DEPENDS ON WHAT DRAWS `d`. A shape with a PLACEMENT has `d` =
      // its definition put through that recipe, so the nudge belongs at the END of the
      // recipe; moving the definition instead comes back out through a rotation as a shift
      // in some other direction entirely. Without a placement the parameters ARE the
      // position, and they have to move or the copy's next spinner step puts it back on top
      // of the original.
      if (p.placement?.length) {
        copy.placement = [...p.placement, { kind: 'translate', dx, dy }]
      } else if (p.shapeParams) {
        copy.shapeParams = translateShapeParams(p.shapeParams, dx, dy)
      }
      // The corner recipe is stated against its own base outline, so that moves with the
      // path too, or reopening the form re-cuts the corners where the original stands.
      if (p.corners) copy.corners = { ...p.corners, baseD: translateD(p.corners.baseD, dx, dy) }
    }
    return copy
  })

  // Holding tabs belong TO a path and reference nothing else, so they travel with it —
  // repointed at the copy, with ids of their own.
  const outTabs = rebatchTabs(tabs
    .filter((t) => newIdOf.has(t.pathId))
    .map((t) => ({ ...t, id: uid('tab'), pathId: newIdOf.get(t.pathId)! })))

  const ids = new Set(newIdOf.keys())
  const outConstraints = constraintsWithin(constraints, ids).map((c) => {
    const end = (r: Constraint['from']) => (r.kind === 'stock' ? r : { ...r, id: newIdOf.get(r.id)! })
    return { ...c, id: uid('con'), from: end(c.from), to: end(c.to) }
  })

  return { paths: out, tabs: outTabs, constraints: outConstraints, newIdOf }
}

/**
 * Tabs copied onto copies of their paths get batch ids of their own, one per batch copied:
 * the copies' tabs are a set like the originals', and sharing the id would put a pasted
 * part's tabs on the ORIGINAL's chip — where deleting the chip took both.
 */
export function rebatchTabs(tabs: Tab[]): Tab[] {
  const fresh = new Map<string, string>()
  return tabs.map((t) => {
    if (!t.batchId) return t
    let id = fresh.get(t.batchId)
    if (!id) { id = uid('tabs'); fresh.set(t.batchId, id) }
    return { ...t, batchId: id }
  })
}
