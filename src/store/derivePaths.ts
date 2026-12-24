import type { ImportedPath } from '../importers/svgImporter'
import { applyTransformSteps, type TransformStep } from '../canvas/selectionUtils'
import { followDuplicates } from '../tools/duplicateFollow'
import { followPatternSources } from '../tools/patternFollow'
import {
  constraintsTouching, solveConstraints, solveInnerConstraints, type Constraint, type ConstraintSolution,
} from './constraints'
import { applyUpdateToPath, transformPathBy, type PathUpdate } from './pathUpdate'

// ─── What one edit does to the rest of the drawing ────────────────────────────
//
// Pure: the constraints and the stock are handed in, and what else has to change
// (constraints dropped, messages) is handed back. pathsStore's `derive` is the
// wrapper that writes it.

export interface DeriveContext {
  constraints: Constraint[]
  stock: { widthMM: number; heightMM: number }
}

export interface Derived {
  paths: ImportedPath[]
  movedIds: string[]
  /** Parts of copies whose original no longer has them. The caller owes them what any
   *  delete is owed: their operations, tabs and place in the selection. */
  deletedIds: string[]
  /** The constraints left once those naming a deleted path are dropped — the very
   *  array handed in when none was. */
  constraints: Constraint[]
  /** Why the constraints were refused; null when they solved, undefined when there
   *  were none to solve. */
  constraintError: string | null | undefined
  /** Patterns that could not follow their original (definition ids). */
  skippedPatterns: string[]
  /** Patterns rebuilt. */
  reranPatterns: string[]
}

/**
 * Drop the constraints a delete has orphaned, then move whatever the surviving
 * ones say has to move.
 *
 * Runs inside the caller's atomic edit, on the paths as they will BE, and
 * returns the paths as they will FINALLY be. Both halves matter: dropping the
 * constraints here means the snapshot taken by the caller's `record` already has
 * them gone, so one undo brings back the path AND the constraints that named it;
 * and applying the moves here means the constrained part moves in the same
 * timeline entry as the part that drove it, rather than appearing as a second
 * mysterious Move chip the user did not make.
 *
 * A solve is IDEMPOTENT (see solveConstraints), so running it on every edit —
 * including the edits it itself caused, on the next gesture — costs nothing and
 * changes nothing once everything sits where it belongs.
 */
function enforceConstraints(
  paths: ImportedPath[],
  deleteIds: string[],
  anchorIds: string[],
  ctx: DeriveContext,
): { paths: ImportedPath[]; movedIds: string[]; constraints: Constraint[]; error: string | null | undefined } {
  let constraints = ctx.constraints
  if (constraints.length > 0 && deleteIds.length > 0) {
    const doomed = new Set(constraintsTouching(constraints, deleteIds))
    if (doomed.size > 0) constraints = constraints.filter((c) => !doomed.has(c))
  }
  if (constraints.length === 0) return { paths, movedIds: [], constraints, error: undefined }
  // THE PARTS THIS EDIT TOUCHED ARE THE ANCHORS. There is no root in the
  // constraint graph — the walk starts from whatever the user just moved and
  // everything else follows it — so a chain can be dragged by any of its parts.
  const sol = solveConstraints(paths, constraints, ctx.stock, anchorIds)
  // Refused, not half-applied: a loop or a contradiction has no answer, and
  // moving the parts anyway would be worse than leaving them where they are.
  if (sol.error) return { paths, movedIds: [], constraints, error: sol.error }
  // A SECOND PASS FOR THE CONSTRAINTS THAT LIVE INSIDE ONE BODY — a pair of
  // shapes the user has since grouped. The first pass could not move them (a
  // body is rigid), and its moves and this one's name overlapping paths, so
  // this runs over the geometry the first pass leaves behind rather than being
  // merged into its list: going through the paths composes the two exactly,
  // rotations included. See `solveInnerConstraints`.
  const first = applyMoves(paths, sol)
  const inner = solveInnerConstraints(first.paths, constraints, ctx.stock, anchorIds)
  if (inner.error) return { ...first, constraints, error: inner.error }
  if (inner.moves.length === 0) return { ...first, constraints, error: null }
  const second = applyMoves(first.paths, inner)
  return {
    paths: second.paths,
    movedIds: [...new Set([...first.movedIds, ...second.movedIds])],
    constraints, error: null,
  }
}

/** Rewrite the paths one solve's moves name, leaving the rest untouched. */
function applyMoves(
  paths: ImportedPath[],
  sol: ConstraintSolution,
): { paths: ImportedPath[]; movedIds: string[] } {
  if (sol.moves.length === 0) return { paths, movedIds: [] }
  const byId = new Map<string, PathUpdate>()
  for (const mv of sol.moves) {
    // A TURN FIRST, THEN THE SLIDE, and the turn is about the very point the
    // constraint measures to — so the slide is the same number whether or not
    // the body also turned, which is what lets `runPlan` work them out
    // independently. A constraint that holds no angle between the parts emits
    // the pure translate it always did, and the geometry is byte-identical.
    const steps: TransformStep[] = []
    if (mv.rotDeg !== undefined && mv.pivot) {
      steps.push({ kind: 'rotate', angle: mv.rotDeg, cx: mv.pivot.x, cy: mv.pivot.y })
    }
    if (mv.dx !== 0 || mv.dy !== 0) steps.push({ kind: 'translate', dx: mv.dx, dy: mv.dy })
    if (steps.length === 0) continue
    for (const id of mv.pathIds) {
      const p = paths.find((q) => q.id === id)
      if (!p) continue
      const r = applyTransformSteps(p, steps)
      byId.set(id, { id, d: r.d, shapeParams: r.shapeParams, transforms: steps })
    }
  }
  if (byId.size === 0) return { paths, movedIds: [] }
  return {
    paths: paths.map((p) => { const u = byId.get(p.id); return u ? applyUpdateToPath(p, u) : p }),
    movedIds: [...byId.keys()],
  }
}

/**
 * THE PRE-PASS EVERY GEOMETRY EDIT RUNS, over the paths as they will be: linked
 * copies and patterns follow what the edit reshaped, then the constraints are solved
 * over the result — in that order, so the solve sees the pattern as it now stands.
 * `edited` is what the edit itself wrote; `anchors` is what the solve holds still,
 * which is usually the same and is not for a pattern re-run (see `holdOthers`).
 */
export function derivePaths(
  before: ImportedPath[],
  paths: ImportedPath[],
  deleteIds: string[],
  edited: string[],
  anchors: string[],
  ctx: DeriveContext,
): Derived {
  const hold = new Set(edited)
  const followed = followAll(before, paths, edited, { hold })
  const solved = enforceConstraints(followed.paths, [...deleteIds, ...followed.deletedIds], anchors, ctx)
  // …and again from what the SOLVE moved: a pattern made of several bodies (a
  // plate and the bolt circle held to it) has its sources moved by its own inner
  // constraints, and its copies are copies of that assembly. A pattern whose copies
  // the solve moved with it (they are one body) is left alone, as an edit that
  // writes the copies always is.
  const after = solved.movedIds.length > 0
    ? followAll(followed.paths, solved.paths, solved.movedIds, { hold, solved: true })
    : null
  return {
    paths: after?.paths ?? solved.paths,
    movedIds: [...new Set([...followed.movedIds, ...solved.movedIds, ...after?.movedIds ?? []])],
    deletedIds: [...followed.deletedIds, ...after?.deletedIds ?? []],
    constraints: solved.constraints,
    constraintError: solved.error,
    skippedPatterns: followed.skipped,
    reranPatterns: [...followed.reran, ...after?.reran ?? []],
  }
}

/**
 * Linked copies and patterns, each after the other until neither has anything to say.
 *
 * Copies first: a duplicate of a reshaped original takes the new shape (and a copy the
 * user reshaped is unlinked), and a pattern built on either then follows it. But a copy
 * can itself be OF a pattern's output, which only stands as it should once the pattern
 * has been re-run — so what a re-run rewrote goes round again. Each round is one more
 * pattern down a chain, which bounds them.
 */
function followAll(
  before: ImportedPath[],
  paths: ImportedPath[],
  edited: string[],
  opts: { hold: ReadonlySet<string>; solved?: boolean },
): { paths: ImportedPath[]; movedIds: string[]; deletedIds: string[]; skipped: string[]; reran: string[] } {
  const moved: string[] = [], deleted: string[] = [], skipped: string[] = [], reran: string[] = []
  const rounds = 1 + new Set(paths.flatMap((p) => p.definition?.kind === 'pattern' ? [p.definition.id] : [])).size
  let was = before, now = paths, ids = edited
  for (let i = 0; i < rounds; i++) {
    const first = i === 0
    const dups = followDuplicates(was, now, ids, transformPathBy, first && !opts.solved ? {} : { derived: true, hold: opts.hold })
    // Later rounds re-run only what a copy's change reaches: the round before has
    // already carried its own patterns' changes on to the patterns built on them.
    const pats = followPatternSources(was, dups.paths, [...(first ? ids : []), ...dups.rewrittenIds],
      first ? { anyChange: opts.solved } : { hold: opts.hold })
    moved.push(...dups.refreshedIds, ...dups.unlinkedIds, ...pats.refreshedIds)
    deleted.push(...dups.deletedIds, ...pats.deletedIds)
    skipped.push(...pats.skipped)
    reran.push(...pats.reran)
    was = dups.paths
    now = pats.paths
    ids = pats.rewrittenIds
    if (ids.length === 0) break
  }
  return { paths: now, movedIds: moved, deletedIds: deleted, skipped, reran }
}
