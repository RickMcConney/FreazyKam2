// WHAT HOLDS EACH PART that a cut sets free: the status list in Hold-down (design/HoldDown.tsx)
// and the preflight's "will come loose" warning (cam/exportPreflight). One rule for both, so
// the panel and the export check never disagree about a part.
//
// A part is CUT FREE when an outside or on-the-line profile or trochoidal cut goes right through
// the stock round it — the depth read off the stock's top, wherever the cut starts (cam/programOps). An onion
// skin is not: the skin holds it. A hidden operation is not cut, so it frees nothing. An INSIDE
// cut through the stock frees the piece inside the line — a hole's slug, or a part cut to the
// inside of its line — and that counts too once it is MIN_SLUG_MM across: as big as the
// smallest slug a strip is planned into (cam/bridges), and big enough to be thrown. A smaller
// one drops through the hole it leaves. It is HELD by tabs on its outline, or by a holding strip
// with an end on it (a slug's strip ends on the hole: holes are in the hold index); a piece
// with neither is thrown by the cutter on the last pass, or breaks the bit.
import { useToolpathStore, pathIdsOf, type AnyOperation } from '../store/toolpathStore'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useTabStore, type Tab } from '../store/tabStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { isOpenPath } from '../ops/containment'
import { sweptTabsNow } from './sweptTabs'
import { stripEnds } from '../cam/bridgePick'
import { reachesThrough } from '../cam/programOps'
import { holdIndexNow } from './bridgesRun'
import { MIN_SLUG_MM, type BridgeSet } from '../cam/bridges'
import { getBBox } from '../canvas/selectionUtils'

export type HeldBy = 'tabs' | 'strips' | 'none'
/** `tabs` are the ones that hold; `swept` the ones a neighbour's cut takes away (tools/sweptTabs). */
export interface PartHold { path: ImportedPath; heldBy: HeldBy; tabs: number; swept: number }

/** The ids of the paths a visible cut goes right through the stock round (see the top). */
export function cutFreeIds(ops: readonly AnyOperation[], thicknessMM: number): Set<string> {
  const ids = new Set<string>()
  for (const op of ops) {
    if (!op.visible || (op.type !== 'profile' && op.type !== 'trochoidal') || op.side === 'inside') continue
    if (!reachesThrough(op, thicknessMM)) continue
    for (const id of pathIdsOf(op)) ids.add(id)
  }
  return ids
}

/** The paths a visible INSIDE cut goes right through the stock round: the piece inside comes free. */
export function insideFreeIds(ops: readonly AnyOperation[], thicknessMM: number): Set<string> {
  const ids = new Set<string>()
  for (const op of ops) {
    if (!op.visible || (op.type !== 'profile' && op.type !== 'trochoidal') || op.side !== 'inside') continue
    if (!reachesThrough(op, thicknessMM)) continue
    for (const id of pathIdsOf(op)) ids.add(id)
  }
  return ids
}

/**
 * Every part a cut sets free, and what holds it — tabs first, since a part with tabs is held
 * whatever strips there are. In drawing order. `stripHeld` says which paths a strip has an end on,
 * `sweptTabs` which tabs hold nothing because a neighbour's cut goes through them.
 */
export function holdStatus(paths: readonly ImportedPath[], ops: readonly AnyOperation[], thicknessMM: number,
  tabs: readonly Tab[], stripHeld: ReadonlySet<string>, sweptTabs: ReadonlySet<string> = new Set()): PartHold[] {
  const free = cutFreeIds(ops, thicknessMM)
  const inside = insideFreeIds(ops, thicknessMM)
  for (const p of paths) {
    if (!inside.has(p.id) || free.has(p.id)) continue
    const b = getBBox(p.d)
    if (b && Math.min(b.width, b.height) >= MIN_SLUG_MM) free.add(p.id)
  }
  if (free.size === 0) return []
  const tabCount = new Map<string, number>()
  const sweptCount = new Map<string, number>()
  for (const t of tabs) {
    const into = sweptTabs.has(t.id) ? sweptCount : tabCount
    into.set(t.pathId, (into.get(t.pathId) ?? 0) + 1)
  }
  return paths.filter((p) => free.has(p.id) && !isOpenPath(p)).map((path) => {
    const n = tabCount.get(path.id) ?? 0
    return { path, tabs: n, swept: sweptCount.get(path.id) ?? 0, heldBy: n > 0 ? 'tabs' : stripHeld.has(path.id) ? 'strips' : 'none' }
  })
}

/** The paths a holding strip has an end on — among hidden paths too, as stripsOf reads them. */
export function stripHeldIds(bridges: BridgeSet | null): Set<string> {
  const out = new Set<string>()
  if (!bridges || bridges.lines.length === 0) return out
  const ix = holdIndexNow(true)
  for (const l of bridges.lines) {
    const e = stripEnds(ix, l)
    if (!e) continue
    out.add(e.a)
    if (e.b !== 'frame') out.add(e.b)
  }
  return out
}

/** `holdStatus` of the document as it stands; `counts` leaves out operations the asker knows
 *  will not be cut (the export check, a failed one). */
export function holdStatusNow(counts: (op: AnyOperation) => boolean = () => true): PartHold[] {
  const wp = useWorkpieceStore.getState()
  return holdStatus(usePathsStore.getState().paths, useToolpathStore.getState().operations.filter(counts), wp.thicknessMM,
    useTabStore.getState().tabs, stripHeldIds(wp.bridges), sweptTabsNow(counts))
}
