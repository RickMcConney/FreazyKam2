// Operations and holding tabs follow their paths into the ONE path made of them: a Boolean, a
// text laid along a line. The sources are only hidden, so nothing deletes what cuts them, and
// what stayed behind went on cutting outlines nobody can see, "up to date" (issue #52).
//
// Pure: lists in, lists out. The caller (tools/pathToolActions) writes them and regenerates.

import { DERIVED_OP_KEYS } from '../timeline/events'
import type { AnyOperation, DrillOperation } from '../store/toolpathStore'
import type { Tab } from '../store/tabStore'
import { tabOutline } from '../cam/stlOutline'
import { tabPointAt, tabTNearest } from '../cam/tabPlacement'
import { sameValue } from './batchGenerate'

interface NamedPath { id: string; name: string }

export interface MergedOps {
  ops: AnyOperation[]
  /** How many operations now cut the result, and how many were the same cut as one of those. */
  moved: number
  duplicates: number
}

/** These cut the model or picture itself, which the result, an outline, does not have. */
const NEEDS_ITS_SOURCE = new Set<AnyOperation['type']>(['profile3d', 'rotary3d', 'photovcarve'])

// What two operations may differ in and still be the same cut. `points` are put together instead.
const NOT_COMPARED = new Set<string>(['id', 'batchId', 'linkedOpId', 'name', 'nameIsCustom', 'color', 'points', ...DERIVED_OP_KEYS])

function sameCut(a: AnyOperation, b: AnyOperation): boolean {
  const x = a as unknown as Record<string, unknown>, y = b as unknown as Record<string, unknown>
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => NOT_COMPARED.has(k) || sameValue(x[k], y[k]))
}

/** `op` with every reference to a source naming the result, or `op` itself when it has none. */
function onResult(op: AnyOperation, sources: Map<string, string>, result: NamedPath): AnyOperation {
  let hit = false
  const re = (id: string): string => {
    if (!sources.has(id)) return id
    hit = true
    return result.id
  }
  const list = (ids: string[], except?: string) => [...new Set(ids.map(re))].filter((id) => id !== except)
  const next: Record<string, unknown> = { ...op }
  const keepsSource = NEEDS_ITS_SOURCE.has(op.type)

  if ('pathId' in op && op.pathId && !keepsSource) next.pathId = re(op.pathId)
  const own = next.pathId as string | undefined
  if ('pathIds' in op && op.pathIds && !keepsSource) next.pathIds = list(op.pathIds, own)
  if ('islandIds' in op && op.islandIds) {
    // An island that is now the boundary itself goes: its outline is in the result.
    const islands = list(op.islandIds, own)
    next.islandIds = islands
    if (op.type === 'inlay' && op.islandPlugIds) {
      // Read beside `islandIds`, entry by entry: islands that became one share their plugs.
      const plugs = op.islandPlugIds
      next.islandPlugIds = islands.map((id) =>
        list(op.islandIds.flatMap((old, i) => (re(old) === id ? plugs[i] ?? [] : []))))
    }
  }
  if (op.type === 'inlay') {
    if (op.fieldId) next.fieldId = re(op.fieldId)
    if (op.fieldPlugIds) next.fieldPlugIds = list(op.fieldPlugIds, own)
    if (op.bandId) next.bandId = re(op.bandId)
  }
  if ((op.type === 'profile3d' || op.type === 'surface') && op.boundaryPathId) next.boundaryPathId = re(op.boundaryPathId)
  if (!hit) return op

  // The automatic name says which path it cuts, and heads its section of the G-code.
  const named = op.type === 'surface' ? op.boundaryPathId : 'pathId' in op ? op.pathId : undefined
  if (!op.nameIsCustom && named && (op.type === 'surface' ? next.boundaryPathId : own) !== named) {
    next.name = op.name.replace(`: ${sources.get(named)} (`, () => `: ${result.name} (`)
  }
  // Until it is generated again its toolpath is the source's.
  if (op.status === 'done') next.status = 'needs-update'
  return next as unknown as AnyOperation
}

/**
 * Point every operation on `sources` at `result`. Operations that were the same cut on two
 * sources become one, the first; different ones all stay.
 */
export function remapOpsForMerge(ops: AnyOperation[], sources: NamedPath[], result: NamedPath): MergedOps {
  const names = new Map(sources.map((p) => [p.id, p.name]))
  const kept: AnyOperation[] = []
  const out: AnyOperation[] = []
  const standsIn = new Map<string, string>()
  const relink = (op: AnyOperation): AnyOperation => {
    const start = op.startFrom?.mode === 'op' ? standsIn.get(op.startFrom.opId) : undefined
    const link = op.type === 'inlay' && op.linkedOpId ? standsIn.get(op.linkedOpId) : undefined
    return start || link
      ? { ...op, ...(start ? { startFrom: { mode: 'op', opId: start } } : {}), ...(link ? { linkedOpId: link } : {}) } as AnyOperation
      : op
  }
  for (const op of ops) {
    const next = relink(onResult(op, names, result))
    // Only what the merge brought together: two equal cuts of one path were the user's own.
    if (!refersTo(op, names)) { out.push(next); continue }
    const twin = kept.findIndex((k) => sameCut(k, next) && !sharesPath(ops, k.id, op))
    if (twin < 0) { kept.push(next); out.push(next); continue }
    standsIn.set(op.id, kept[twin].id)
    if (next.type === 'drill' && next.points?.length) {
      const was = kept[twin] as DrillOperation
      const more = next.points.filter((p) => !was.points?.some((q) => sameValue(p, q)))
      const both = { ...was, points: [...(was.points ?? []), ...more] }
      out[out.indexOf(was)] = both
      kept[twin] = both
    }
  }
  return { ops: kept.length > 0 ? out.map(relink) : ops, moved: kept.length, duplicates: standsIn.size }
}

const refersTo = (op: AnyOperation, names: Map<string, string>): boolean => onResult(op, names, { id: '', name: '' }) !== op

/** Did the operation `id` cut the same path as `op` before the merge? */
function sharesPath(ops: AnyOperation[], id: string, op: AnyOperation): boolean {
  const was = ops.find((o) => o.id === id)
  return !!was && 'pathId' in was && 'pathId' in op && was.pathId === op.pathId
}

/** How far a tab's place may be from the result's outline and still be on it (mm): the outlines
 *  are flattened, so a curve's is a hair off. */
const ON_OUTLINE_MM = 0.5

/** Carry the tabs on `sources` to the same places on `result`; one whose place was cut away goes. */
export function remapTabsForMerge(
  tabs: Tab[], sources: (Parameters<typeof tabOutline>[0] & { id: string })[], result: { id: string; d: string },
): { tabs: Tab[]; lost: number } {
  const from = new Map(sources.map((p) => [p.id, p]))
  if (!tabs.some((t) => from.has(t.pathId))) return { tabs, lost: 0 }
  const outline = tabOutline(result)
  const placed: { x: number; y: number }[] = []
  let lost = 0
  const next = tabs.flatMap((tab): Tab[] => {
    const src = from.get(tab.pathId)
    if (!src) return [tab]
    const at = tabPointAt(tabOutline(src), tab.t)
    const t = at && tabTNearest(outline, at.x, at.y)
    const on = t == null ? null : tabPointAt(outline, t)
    if (!at || t == null || !on || Math.hypot(on.x - at.x, on.y - at.y) > ON_OUTLINE_MM) { lost++; return [] }
    // Two sources with a tab at one spot of an edge they shared.
    if (placed.some((p) => Math.hypot(p.x - on.x, p.y - on.y) < ON_OUTLINE_MM)) return []
    placed.push(on)
    return [{ ...tab, pathId: result.id, t }]
  })
  return { tabs: next, lost }
}
