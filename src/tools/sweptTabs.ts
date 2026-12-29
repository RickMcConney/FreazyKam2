// TABS A NEIGHBOUR CUTS AWAY. A profile lifts over the tabs of its OWN path only, so on a tight
// nest the part next door runs straight through this one's: the tab is drawn, and holds
// nothing. Hold-down's list and the export check (tools/holdStatus) do not count these, and the
// Nest form offers holding strips, which every cut lifts over.
//
// A tab is a web from the part's wall across its own cut to the waste beyond. It is lost when
// another path's cut passes through that web below the tab's top. It is judged at the tab's
// middle: one that is only nibbled at an end still holds.
//
// TWO CUTS THAT DO LIFT THERE, and leave it standing:
//  - Optimize Path, where both parts' cuts are one line: any tab on that line holds it up;
//  - a neighbour with a tab of its own at the same place, as rows of equal parts have.

import type { ImportedPath } from '../importers/svgImporter'
import { pathIdsOf, useToolpathStore, type AnyOperation } from '../store/toolpathStore'
import { useToolStore, type Tool } from '../store/toolStore'
import { usePathsStore } from '../store/pathsStore'
import { useTabStore, type Tab } from '../store/tabStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { flattenPath, isOpenSubpath, type Pt2 } from '../cam/pathFlattener'
import { pointInPolygon } from '../cam/geom'
import { cutBottomMM } from '../cam/programOps'
import { designPathAtT } from '../cam/profile'
import { getBBox } from '../canvas/selectionUtils'
import { reachOf } from './cutGap'

/** How near two cut paths must run to be one line (cam/sharedLineProfile matches at 0.01). */
const SAME_LINE_MM = 0.02
/** A cut that only touches the web's far end has not cut it. */
const TOUCH_MM = 0.01

interface Cut { op: AnyOperation; outside: boolean; reach: number; keep: number; bottomMM: number }

/** The point of `rings` nearest `q`, how far off it is, and the direction of its edge. */
function nearestOn(rings: Pt2[][], q: Pt2): { p: Pt2; d: number; dir: Pt2 } | null {
  let best: { p: Pt2; d: number; dir: Pt2 } | null = null
  for (const r of rings) {
    for (let i = 1; i < r.length; i++) {
      const [ax, ay] = r[i - 1]
      const dx = r[i][0] - ax, dy = r[i][1] - ay
      const l = Math.hypot(dx, dy)
      if (l < 1e-9) continue
      const s = Math.max(0, Math.min(1, ((q[0] - ax) * dx + (q[1] - ay) * dy) / (l * l)))
      const p: Pt2 = [ax + s * dx, ay + s * dy]
      const d = Math.hypot(q[0] - p[0], q[1] - p[1])
      if (!best || d < best.d) best = { p, d, dir: [dx / l, dy / l] }
    }
  }
  return best
}

const inMaterial = (q: Pt2, rings: Pt2[][]) => rings.filter((r) => pointInPolygon(q[0], q[1], r)).length % 2 === 1

/** The ids of the tabs that another path's cut goes through. */
export function sweptTabIds(
  tabs: readonly Tab[], paths: ImportedPath[], ops: readonly AnyOperation[], tools: Tool[], thicknessMM: number,
): Set<string> {
  const lost = new Set<string>()
  if (tabs.length === 0) return lost
  const cutsOf = new Map<string, Cut[]>()
  for (const op of ops) {
    if (!op.visible || (op.type !== 'profile' && op.type !== 'trochoidal') || op.side === 'inside') continue
    const r = reachOf(op, paths, tools)
    const bottomMM = cutBottomMM(op)
    if (!r || r.reach <= 0 || bottomMM === undefined) continue
    for (const id of pathIdsOf(op)) cutsOf.set(id, [...(cutsOf.get(id) ?? []), { op, outside: op.side === 'outside', ...r, bottomMM }])
  }
  if (cutsOf.size < 2) return lost
  const byId = new Map(paths.map((p) => [p.id, p]))
  const shapes = new Map<string, { rings: Pt2[][]; box: ReturnType<typeof getBBox> }>()
  const shapeOf = (id: string) => {
    let s = shapes.get(id)
    if (!s) {
      const d = byId.get(id)?.d ?? ''
      shapes.set(id, s = { rings: flattenPath(d, 0.05) as Pt2[][], box: getBBox(d) })
    }
    return s
  }
  const pointOf = (t: Tab) => designPathAtT(shapeOf(t.pathId).rings, t.t) as Pt2 | null

  for (const tab of tabs) {
    const own = (cutsOf.get(tab.pathId) ?? []).filter((c) => c.outside)
    if (own.length === 0 || !byId.has(tab.pathId)) continue
    const { rings } = shapeOf(tab.pathId)
    const q = pointOf(tab)
    const edge = q && nearestOn(rings, q)
    if (!q || !edge) continue
    // Straight out from the wall: the side that is not the part.
    let n: Pt2 = [-edge.dir[1], edge.dir[0]]
    if (inMaterial([q[0] + n[0] * 0.05, q[1] + n[1] * 0.05], rings)) n = [-n[0], -n[1]]
    const webMM = Math.max(...own.map((c) => c.reach))
    const out = (s: number): Pt2 => [q[0] + n[0] * s, q[1] + n[1] * s]
    const topMM = thicknessMM - tab.heightMM   // the tab's top, below the stock's top

    const cutBy = (id: string, c: Cut): boolean => {
      if (c.bottomMM <= topMM + 1e-6) return false
      const other = shapeOf(id)
      const b = other.box
      const m = c.reach + webMM
      if (!b || q[0] < b.minX - m || q[0] > b.maxX + m || q[1] < b.minY - m || q[1] > b.maxY + m) return false
      if (own.some((o) => o.op === c.op)) {
        const mine = nearestOn(other.rings, out((c.reach + c.keep) / 2))
        if (mine && Math.abs(mine.d - (c.reach + c.keep) / 2) <= SAME_LINE_MM) return false
      }
      const closed = other.rings.filter((r) => !isOpenSubpath(r))
      const steps = Math.max(4, Math.ceil(webMM / 0.5))
      let at: Pt2 | null = null
      for (let i = 0; i <= steps && !at; i++) {
        const w = out((webMM * i) / steps)
        const near = nearestOn(other.rings, w)
        if (near && near.d < c.reach - TOUCH_MM && !(c.outside && inMaterial(w, closed))) at = near.p
      }
      if (!at) return false
      // Lifted there for a tab of its own.
      const [x, y] = at
      return !tabs.some((t) => {
        if (t.pathId !== id) return false
        const p = pointOf(t)
        return !!p && Math.hypot(p[0] - x, p[1] - y) <= t.lengthMM / 2
      })
    }
    for (const [id, cuts] of cutsOf) {
      if (id !== tab.pathId && cuts.some((c) => cutBy(id, c))) { lost.add(tab.id); break }
    }
  }
  return lost
}

/** `sweptTabIds` of the document as it stands; `counts` as in tools/holdStatus. */
export function sweptTabsNow(counts: (op: AnyOperation) => boolean = () => true): Set<string> {
  return sweptTabIds(useTabStore.getState().tabs, usePathsStore.getState().paths,
    useToolpathStore.getState().operations.filter(counts), useToolStore.getState().tools, useWorkpieceStore.getState().thicknessMM)
}
