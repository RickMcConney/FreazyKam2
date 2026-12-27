// An operation's own feeds and speeds: percentages over its tool's (BaseOperation, applied in
// feedsForTool). Written to the operation at once and regenerating nothing, since only the G-code
// writer reads them. One copy, for the readout's sliders (design/OpReadouts) and for Claude.
import { batchOf, isSecondHalf, useToolpathStore, type AnyOperation } from '../store/toolpathStore'
import type { FeedOverride } from '../cam/feeds'
import { roughsAndFinishes } from '../cam/programOps'

/** The override one bit runs at: a 3D Profile's roughing bit has one of its own. */
export const overrideIn = (op: AnyOperation, roughing?: boolean): FeedOverride => (roughing && roughsAndFinishes(op) ? op.roughingFeeds ?? {} : op)

/** The operations an override set on `op` is written to: those its Generate made that cut the
 *  same half with the same tool. By half too: both halves of a pocket or an inlay may be cut
 *  with one bit, and slowing the finish must not slow the clearing. */
export function overrideReaches(op: AnyOperation, operations: AnyOperation[]): AnyOperation[] {
  return batchOf(op, operations).filter((o) => o.toolId === op.toolId && halfOf(o) === halfOf(op))
}
const halfOf = (o: AnyOperation) => (o.type === 'inlay' ? o.phase : isSecondHalf(o))

/** Set the percentages `given` (undefined: back to none) on everything the override of `opId` reaches.
 *  100 is stored as nothing, no override — except a plunge kept at 100 while the feed is overridden,
 *  which is not the same as going with it. */
export function setFeedOverride(opId: string, given: FeedOverride, roughing?: boolean) {
  const { operations, updateOperations } = useToolpathStore.getState()
  const live = operations.find((o) => o.id === opId)
  if (!live) return
  const feed = ('feedPercent' in given ? given.feedPercent : overrideIn(live, roughing).feedPercent) ?? 100
  const next = Object.fromEntries((Object.entries(given) as [keyof FeedOverride, number | undefined][])
    .map(([k, pct]) => [k, pct === 100 && (k !== 'plungePercent' || feed === 100) ? undefined : pct])) as FeedOverride
  const same = overrideReaches(live, operations)
  const keys = Object.keys(next) as (keyof FeedOverride)[]
  if (same.every((o) => keys.every((k) => overrideIn(o, roughing)[k] === next[k]))) return
  updateOperations(same.map((o) => ({ id: o.id, updates: (roughing
    ? { roughingFeeds: { ...overrideIn(o, true), ...next } } : next) as Partial<AnyOperation> })))
}
