import type { ImportedPath } from '../importers/svgImporter'
import type { TransformStep } from '../canvas/selectionUtils'
import { pathSimilarityTransform } from './cornerTreatment'
import { getBBox } from '../canvas/selectionUtils'
import { byPartGroup, definitionChanged, isAnnotationPart, paramsForCopy, partGroupOf, sameParams } from './shapeGroup'
import { uid } from '../uid'

// ─── A duplicate follows its original ─────────────────────────────────────────
//
// A LINKED COPY IS ITS ORIGINAL, MOVED AND TURNED. Nothing more is known or needed.
// When the original changes SHAPE, the copy becomes the original's new state carried
// by the same rigid motion — R, found by matching the two OUTLINES point for point
// (`pathSimilarityTransform`), and applied through the very code a drag or a rotate
// uses (`transformPath`, supplied by the store), which already knows every way a
// shape can be stored: parameters, placement, corner recipes, a boolean's flattened
// result, a pen path, a gear's parts.
//
// That is the whole design, and it is deliberately REPRESENTATION-BLIND. An earlier
// version reproduced a change per kind of shape — parameters one way, corners another
// — and each kind it did not know about (a boolean result, then the next) was a gap
// found by a user. Here a kind of shape needs nothing: every shape has an outline,
// and every shape can be moved.
//
// What counts:
//  - The ORIGINAL changed shape when its new outline is not a rigid image of its old
//    one. A move or a turn of the original moves no copy.
//  - A copy is LINKED while it was never unlinked (`copyOf.unlinked`, set by the
//    Unlink button) AND its outline is a rigid image of the original's (before this
//    edit). The second is what keeps old projects safe — a copy edited long ago no
//    longer matches — and point-for-point matching is what makes it exact: a turned
//    copy of a square reads as turned, not as an unturned square.
//  - The user RESHAPING a copy unlinks it (`copyOf.unlinked`), unless the copy still
//    matches the original as the original now stands (the two resized together). A
//    move, a turn or a mirror of the copy is not a reshape.
//
// The link: `copyOf`, stamped by Duplicate and the stamp tool on every path a click
// copies — a copied boolean's hidden operands too, so a copy is linked whatever it is
// made of. Older documents recorded it as `definition: { kind: 'duplicate' }`, which
// is still read. Paste records nothing: the clipboard crosses documents.

/** Applies steps to a path the way a gesture does — params, placement, corners and all. */
export type TransformPath = (p: ImportedPath, steps: TransformStep[]) => ImportedPath

/** What a path carries as its SHAPE — taken from the original when a copy follows it.
 *  Everything else (id, name, colour, groups, its own recipe and link) is the copy's.
 *  A NEW FIELD THAT DESCRIBES A SHAPE BELONGS HERE, and it is the only place it has to go. */
const SHAPE_FIELDS = ['d', 'shapeParams', 'placement', 'corners', 'scalePct', 'fromCenter', 'modelUp'] as const

/** Two models the same way up. Turned over, a model has the outline it had. */
const sameUp = (a: ImportedPath, b: ImportedPath) => (a.modelUp ?? 'z+') === (b.modelUp ?? 'z+')
/** `p` is `orig`'s shape, wherever it stands. */
const matches = (orig: ImportedPath, p: ImportedPath) => sameUp(orig, p) && isRigidImage(orig.d, p.d)

/** The original `p` was copied from, and whether it has been unlinked. */
export function linkOf(p: ImportedPath): { sourceId: string; unlinked: boolean } | null {
  if (p.copyOf) return { sourceId: p.copyOf.sourceId, unlinked: !!p.copyOf.unlinked }
  const def = p.definition
  return def?.kind === 'duplicate' ? { sourceId: def.sourceId, unlinked: !!def.unlinked } : null
}

/** `p` with its link marked unlinked. */
export function unlinked(p: ImportedPath): ImportedPath {
  const l = linkOf(p)
  if (!l) return p
  return { ...p, copyOf: { sourceId: l.sourceId, unlinked: true } }
}

/**
 * Is this a size change, or only the 0.0001 mm grid a `d` string is rounded to? A
 * turn re-rounds every coordinate, which reads back as a scale a millionth off 1; what
 * counts is how far that scale moves the shape's far side, in mm — the same 0.001 mm
 * the outline matcher allows each point.
 */
function sameSize(scale: number, d: string): boolean {
  const b = getBBox(d)
  const reach = b ? Math.hypot(b.width, b.height) : 0
  return Math.abs(scale - 1) * Math.max(reach, 1) <= 1e-3
}

/** The rigid motion carrying `a` onto `b` as transform steps, or null when `b` is not
 *  `a` moved, turned or mirrored (a different shape, or a different size). */
export function rigidSteps(a: string, b: string): TransformStep[] | null {
  const sim = pathSimilarityTransform(a, b)
  if (!sim || !sameSize(sim.scale, a)) return null
  const [ma, mb, mc, md, me, mf] = sim.mat
  const det = ma * md - mb * mc
  const steps: TransformStep[] = []
  let deg: number
  if (det < 0) {
    // A mirror: x → −x about the origin first, then the turn.
    steps.push({ kind: 'mirror', axis: 'x', cx: 0, cy: 0 })
    deg = Math.atan2(-mb, -ma) * 180 / Math.PI
  } else {
    deg = Math.atan2(mb, ma) * 180 / Math.PI
  }
  if (Math.abs(deg) > 1e-9) steps.push({ kind: 'rotate', angle: deg, cx: 0, cy: 0 })
  if (me !== 0 || mf !== 0) steps.push({ kind: 'translate', dx: me, dy: mf })
  return steps
}

/** `b` is `a` moved, turned or mirrored, at the same size. */
export const isRigidImage = (a: string, b: string) => {
  const sim = pathSimilarityTransform(a, b)
  return !!sim && sameSize(sim.scale, a)
}

/** The original `p` follows right now, or null — never unlinked, still here, and `p`
 *  still its shape. */
export function linkedOriginalOf(paths: readonly ImportedPath[], p: ImportedPath): ImportedPath | null {
  const l = linkOf(p)
  if (!l || l.unlinked) return null
  const orig = paths.find((q) => q.id === l.sourceId)
  return orig && matches(orig, p) ? orig : null
}

/** The copies that follow `originalId` right now — directly, not through a copy. */
export function linkedCopiesOf(paths: readonly ImportedPath[], originalId: string): ImportedPath[] {
  const orig = paths.find((p) => p.id === originalId)
  if (!orig) return []
  return paths.filter((p) => {
    const l = linkOf(p)
    return !!l && !l.unlinked && l.sourceId === originalId && matches(orig, p)
  })
}

/**
 * WHAT A SELECTION IS TIED TO, for the canvas to show (DesignLayer). Two answers, one
 * per direction a change travels:
 *  - `originals`: the shape each selected linked copy follows — the one to edit to
 *    change them all. Drawn green (ORIGINAL_COLOR), as a pattern's original is.
 *  - `copies`: every linked copy a change to the selection would reshape, through
 *    copies of copies too, since a change travels down the whole chain. Drawn dashed.
 * Only while something linked is selected; a copy that no longer matches is in neither,
 * because it will not change.
 */
export function linkHighlights(
  paths: readonly ImportedPath[],
  selectedIds: readonly string[],
): { originals: string[]; copies: string[] } {
  if (selectedIds.length === 0 || !paths.some((p) => linkOf(p))) return { originals: [], copies: [] }
  const byId = new Map(paths.map((p) => [p.id, p]))
  const originals = new Set<string>()
  for (const id of selectedIds) {
    const p = byId.get(id)
    const o = p ? linkedOriginalOf(paths, p) : null
    if (o) originals.add(o.id)
  }
  const copies = new Set<string>()
  const queue = [...selectedIds]
  const seen = new Set(queue)
  while (queue.length > 0) {
    for (const c of linkedCopiesOf(paths, queue.shift()!)) {
      if (seen.has(c.id)) continue
      seen.add(c.id)
      // Never a selected path: the walk starts with all of them already seen.
      copies.add(c.id)
      queue.push(c.id)
    }
  }
  return { originals: [...originals], copies: [...copies] }
}

export interface FollowResult {
  paths: ImportedPath[]
  /** Copies whose outline changed. */
  refreshedIds: string[]
  /** Every copy rewritten or made, those that only took new parameters included. */
  rewrittenIds: string[]
  /** Copies of parts the original's definition no longer has. */
  deletedIds: string[]
}

/** One thing that can be an original: a path, or every part of a multi-part shape. */
interface Unit { before: ImportedPath[]; after: ImportedPath[] }

/**
 * Bring every linked copy of a reshaped original into line, and unlink a copy the user
 * has reshaped. A copy of a copy follows in turn. Pure but for `transformPath`.
 *
 * A MULTI-PART SHAPE FOLLOWS AS ONE SHAPE. Its parts share one set of parameters, and a
 * change to it can leave a part's outline alone, take a part away or add one. Followed
 * path by path, a copied gear kept spokes its original had lost, and parts that disagreed
 * about the bore — so the next edit of the copy put the old bore back.
 *
 * `derived`: `editedIds` were rewritten by a pattern's re-run, not by the user, so no
 * copy among them is unlinked. `hold` are paths the user's own edit wrote, never followed.
 */
export function followDuplicates(
  before: readonly ImportedPath[],
  after: ImportedPath[],
  editedIds: readonly string[],
  transformPath: TransformPath,
  opts: { derived?: boolean; hold?: ReadonlySet<string> } = {},
): FollowResult & { unlinkedIds: string[] } {
  const none = { paths: after, refreshedIds: [] as string[], rewrittenIds: [] as string[], deletedIds: [] as string[], unlinkedIds: [] as string[] }
  if (editedIds.length === 0 || !after.some((p) => linkOf(p))) return none
  const prev = new Map(before.map((p) => [p.id, p]))
  const now = new Map(after.map((p) => [p.id, p]))
  const edited = new Set([...editedIds, ...(opts.hold ?? [])])
  const groupsBefore = byPartGroup(before)
  const groupsAfter = byPartGroup(after)
  const replace = new Map<string, ImportedPath>()
  const added: ImportedPath[] = []
  const deleted = new Set<string>()

  const reshaped = (b: ImportedPath, a: ImportedPath) => !sameUp(a, b) || (a.d !== b.d && !isRigidImage(b.d, a.d))

  // A copy the user reshaped stops following — unless it still matches its original
  // as the original now stands (the two were resized together).
  const unlinkedIds: string[] = []
  const unlink = (p: ImportedPath) => {
    const l = linkOf(p)
    if (!l || l.unlinked || replace.has(p.id)) return
    replace.set(p.id, unlinked(p))
    unlinkedIds.push(p.id)
  }
  if (!opts.derived) {
    for (const id of editedIds) {
      const p = now.get(id), was = prev.get(id)
      const l = p && linkOf(p)
      if (!p || !was || !l || l.unlinked || !reshaped(was, p)) continue
      const orig = now.get(l.sourceId)
      if (orig && matches(orig, p)) continue
      unlink(p)
    }
    // A copied gear given parameters of its own is unlinked WHOLE: the bore a new tooth
    // count left alone would otherwise go on following, and drag the old numbers back in.
    const groups = new Set(editedIds.flatMap((id) => { const p = now.get(id), g = p && linkOf(p) && partGroupOf(p); return g ? [g] : [] }))
    for (const g of groups) {
      const was = groupsBefore.get(g) ?? [], is = groupsAfter.get(g)!
      if (!definitionChanged(was, is)) continue
      const cut = (ps: ImportedPath[]) => ps.filter((p) => !isAnnotationPart(p))
      const kept = new Set(is.map((p) => p.id)), had = new Set(was.map((p) => p.id))
      const own = is.some((p) => { const b = prev.get(p.id); return !!b && reshaped(b, p) })
        || cut(was).some((p) => !kept.has(p.id)) || cut(is).some((p) => !had.has(p.id))
      if (!own) continue
      // Resized together with its original — part for part, or spokes taken off the copy
      // alone would leave a teeth and a bore that still match.
      const origs = cut(is).map((p) => {
        const l = linkOf(p), orig = l && !l.unlinked ? now.get(l.sourceId) : undefined
        return orig && isRigidImage(orig.d, p.d) ? orig : null
      })
      const og = origs[0] && partGroupOf(origs[0])
      const together = !!og && origs.every((o) => o) && cut(groupsAfter.get(og)!).length === origs.length
      if (!together) is.forEach(unlink)
    }
  }

  // Copies by original, once.
  const copiesOf = new Map<string, ImportedPath[]>()
  for (const p of after) {
    const l = linkOf(p)
    if (!l || l.unlinked) continue
    const list = copiesOf.get(l.sourceId)
    if (list) list.push(p); else copiesOf.set(l.sourceId, [p])
  }

  // The originals this edit reshaped, then whatever their copies' reshaping reaches.
  const refreshed: string[] = []
  const queue: Unit[] = []
  const seen = new Set<string>()
  const keyOf = (p: ImportedPath) => partGroupOf(p) ?? p.id
  for (const id of editedIds) {
    const a = now.get(id)
    if (!a || seen.has(keyOf(a))) continue
    seen.add(keyOf(a))
    const g = partGroupOf(a), b = prev.get(id)
    if (g) queue.push({ before: groupsBefore.get(g) ?? [], after: groupsAfter.get(g)! })
    else if (b) queue.push({ before: [b], after: [a] })
  }
  while (queue.length > 0) {
    const unit = queue.shift()!
    const was = new Map(unit.before.map((p) => [p.id, p]))
    const is = new Map(unit.after.map((p) => [p.id, p]))
    const redefined = definitionChanged(unit.before, unit.after) && unit.after.some((p) => partGroupOf(p))
    const born = redefined ? unit.after.filter((p) => !was.has(p.id)) : []
    const gone = redefined ? unit.before.filter((p) => !is.has(p.id)) : []
    const both = unit.after.flatMap((a) => { const b = was.get(a.id); return b ? [{ a, b }] : [] })
    // New parameters that only put the shape somewhere else are a move, and a move of
    // the original moves no copy.
    const fresh = new Set(both.flatMap(({ a, b }) => reshaped(b, a) ? [a.id] : []))
    if (fresh.size === 0 && born.length === 0 && gone.length === 0
      && !(redefined && both.every(({ a, b }) => a.d === b.d))) continue

    // Its copies, each a unit of its own.
    const copyUnits = new Map<string, ImportedPath[]>()
    for (const id of new Set([...was.keys(), ...is.keys()])) {
      for (const c of copiesOf.get(id) ?? []) {
        const list = copyUnits.get(keyOf(c))
        if (list) list.push(c); else copyUnits.set(keyOf(c), [c])
      }
    }
    for (const [key, copies] of copyUnits) {
      if (seen.has(key)) continue
      const g = partGroupOf(copies[0])
      const members = g ? groupsAfter.get(g)! : copies
      if (members.some((m) => edited.has(m.id))) continue
      // Parted from its original while keeping parameters of its own (a project saved
      // before the whole shape was unlinked): what still matches is not to be redefined.
      if (g && members.some((m) => linkOf(m)?.unlinked && m.shapeParams)) continue
      seen.add(key)

      // R, per part: how the copy stood relative to the original before this edit — or
      // not linked at all, if it was not the original's shape.
      const stood = copies.flatMap((c) => {
        const o = was.get(linkOf(c)!.sourceId)
        const steps = o && sameUp(o, c) && rigidSteps(o.d, (prev.get(c.id) ?? c).d)
        return o && steps ? [{ c, o, steps }] : []
      })
      const carried = (o: ImportedPath, steps: TransformStep[], like: ImportedPath, base: ImportedPath, wasParams = o.shapeParams) => {
        const shape: Partial<ImportedPath> = {}
        for (const k of SHAPE_FIELDS) (shape as Record<string, unknown>)[k] = o[k]
        if (redefined) shape.shapeParams = paramsForCopy(wasParams, o.shapeParams, like.shapeParams)
        const next = { ...base, ...shape } as ImportedPath
        return steps.length > 0 ? transformPath(next, steps) : next
      }
      let changed = false
      for (const { c, o, steps } of stood) {
        const a = is.get(o.id)
        if (!a) {
          if (redefined) { deleted.add(c.id); changed = true }
          continue
        }
        if (!fresh.has(a.id) && !(redefined && !sameParams(o, a))) continue
        // An outline the edit left alone stays exactly as it was drawn, and a copy already
        // stated in its original's parameters only takes the new ones.
        const next = a.d !== o.d || !sameUp(a, o) ? carried(a, steps, c, c, o.shapeParams)
          : sameParams(o, c) ? { ...c, shapeParams: paramsForCopy(o.shapeParams, a.shapeParams, c.shapeParams) }
          : { ...carried(a, steps, c, c, o.shapeParams), d: c.d }
        if (next.d === c.d && sameUp(next, c) && (!redefined || sameParams(next, c))) continue
        replace.set(c.id, next)
        changed = true
        if (next.d !== c.d || !sameUp(next, c)) refreshed.push(c.id)
      }
      // A part the original gained — for a copy of the whole shape, not of one part of it.
      const linkedTo = new Set(stood.map((s) => s.o.id))
      const whole = g !== null && unit.before.every((p) => linkedTo.has(p.id) || isAnnotationPart(p))
      if (whole) {
        for (const o of born) {
          if (members.some((m) => m.shapePart === o.shapePart && !deleted.has(m.id))) continue
          const by = bodyUnder(o, stood.filter((s) => is.has(s.o.id)).map((s) => ({ ...s, now: is.get(s.o.id)! })))
          if (!by) continue
          const { c } = by
          const made: ImportedPath = {
            ...carried(o, by.steps, c, o, by.o.shapeParams),
            // Everything that says WHOSE part it is comes from the copy it joins.
            id: uid('shape'), color: c.color, visible: c.visible, hidden: c.hidden,
            groupId: c.groupId, groupName: c.groupName, userGroups: c.userGroups, groupLabels: c.groupLabels,
            clockId: c.clockId, clockPart: c.clockPart, clockSpec: c.clockSpec,
            copyBatch: c.copyBatch, nest: c.nest, weldBatch: undefined,
            sourceGroups: c.sourceGroups, sourceGroupNames: c.sourceGroupNames, layer: c.layer,
            copyOf: { sourceId: o.id },
            definition: c.definition?.kind === 'duplicate' ? { ...c.definition, sourceId: o.id } : undefined,
          }
          added.push(made)
          refreshed.push(made.id)
          changed = true
        }
      }
      if (!changed) continue
      const own = new Set(added.filter((p) => g !== null && partGroupOf(p) === g))
      queue.push({
        before: g ? groupsBefore.get(g) ?? [] : copies.map((c) => prev.get(c.id) ?? c),
        after: [...members.filter((m) => !deleted.has(m.id)).map((m) => replace.get(m.id) ?? m), ...own],
      })
    }
  }
  if (replace.size === 0 && added.length === 0 && deleted.size === 0) return none
  const gone = new Set(unlinkedIds)
  return {
    paths: [...after.filter((p) => !deleted.has(p.id)).map((p) => replace.get(p.id) ?? p), ...added],
    refreshedIds: refreshed,
    rewrittenIds: [...[...replace.keys()].filter((id) => !gone.has(id)), ...added.map((p) => p.id)],
    deletedIds: [...deleted],
    unlinkedIds,
  }
}

/**
 * The part a new one is drawn ON, whose copy says where the copy of the new one goes: the
 * largest whose box holds the new part's centre (a gear's teeth, under its spokes), else
 * the nearest. A clock wheel's group is a wheel and a pinion apart, each moved on its own.
 */
function bodyUnder<T extends { now: ImportedPath }>(part: ImportedPath, others: T[]): T | null {
  const b = getBBox(part.d)
  if (!b) return others[0] ?? null
  let best: T | null = null
  let score = -Infinity
  for (const o of others) {
    const q = getBBox(o.now.d)
    if (!q) continue
    const holds = b.cx >= q.minX && b.cx <= q.maxX && b.cy >= q.minY && b.cy <= q.maxY
    const s = holds ? q.width * q.height : -Math.hypot(q.cx - b.cx, q.cy - b.cy) - 1
    if (s > score) { score = s; best = o }
  }
  return best
}
