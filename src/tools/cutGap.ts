// THE GAP THE TOOLPATHS NEED: how far apart two parts must stand so that neither one's cut
// touches the other's finished wall — read off the operations the parts already have, for
// Nest (Part Gap: From toolpaths) and Distribute (Toolpaths).
//
//     gap = the widest REACH + the most stock KEPT on a wall
//
// REACH is how far past its line a cut takes material: for an outside profile the cutter's
// diameter, plus its stock allowance and finishing pass (cam/startHeight `profileCutMarginMM`).
// KEEP is the stock its depth passes leave on the wall, allowance and finishing pass together.
// The neighbour's cut has to stay off that too, or it takes the finishing stock away and the
// finishing pass finds nothing. For one end mill that comes to D + 2 × (allowance + finish),
// which is also exactly where the two parts' depth passes run down the SAME line.
//
// ONE GAP FOR ALL THE PARTS, set by the one that needs most: the nest and Distribute both
// space by a single number, and a wider gap than a pair needs costs stock, never a part.

import type { ImportedPath } from '../importers/svgImporter'
import { pathIdsOf, type AnyOperation } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'
import { flattenPath, type Pt2 } from '../cam/pathFlattener'
import { interiorPoint, maxCutRadiusMM, pointInPolygon } from '../cam/geom'
import { startInputForOp } from '../cam/startHeight'

export interface CutGap {
  gapMM: number
  /** Parts with no cut round their outside. They stand at the same gap as the rest. */
  uncut: number
}

/** The paths of a part that are its outside: those that lie inside no other path of it. */
function outlineIds(part: ImportedPath[]): Set<string> {
  if (part.length === 1) return new Set([part[0].id])
  const rings = part.map((p) => flattenPath(p.d, 0.1).filter((r) => r.length >= 3) as Pt2[][])
  const ids = part.filter((_, i) => {
    const q = interiorPoint(rings[i])
    return !q || !rings.some((rs, j) => j !== i && rs.some((r) => pointInPolygon(q[0], q[1], r)))
  }).map((p) => p.id)
  return new Set(ids)
}

/** How far `op` cuts past the line, and how much stock its depth passes leave on the wall. */
export function reachOf(op: AnyOperation, paths: ImportedPath[], tools: Tool[]): { reach: number; keep: number } | null {
  if (op.type === 'profile') {
    const reach = startInputForOp(op, paths, tools)?.cutMarginMM ?? 0
    const finish = op.sharedLines ? 0 : Math.max(0, op.finishPassMM ?? 0)
    return { reach, keep: op.side === 'outside' ? (op.allowanceMM ?? 0) + finish : 0 }
  }
  if (op.type === 'trochoidal') {
    // The loops swing 0 → 2 × radius out from the wall, or that much about a centre line
    // (cam/trochoidal `offsetOf`).
    const tool = tools.find((t) => t.id === op.toolId)
    if (!tool || op.side === 'inside') return null
    const width = 2 * maxCutRadiusMM(tool) + 2 * op.trochRadiusMM
    return { reach: op.side === 'outside' ? width : width / 2, keep: 0 }
  }
  return null
}

/**
 * The gap `parts` need between them for the operations they have, or null when none of them
 * is cut round its outside. `others` are parts that stay where they are but will be
 * neighbours: their cuts count, but they are not in `uncut`.
 */
export function cutGapMM(
  parts: ImportedPath[][], operations: AnyOperation[], paths: ImportedPath[], tools: Tool[], others: ImportedPath[][] = [],
): CutGap | null {
  const byPath = new Map<string, { reach: number; keep: number }[]>()
  for (const op of operations) {
    const r = reachOf(op, paths, tools)
    if (!r || r.reach <= 0) continue
    for (const id of pathIdsOf(op)) byPath.set(id, [...(byPath.get(id) ?? []), r])
  }
  if (byPath.size === 0) return null
  const cutsOf = (part: ImportedPath[]) => {
    if (!part.some((p) => byPath.has(p.id))) return []
    return [...outlineIds(part)].flatMap((id) => byPath.get(id) ?? [])
  }
  const own = parts.map(cutsOf)
  const uncut = own.filter((c) => c.length === 0).length
  if (uncut === parts.length) return null
  const all = [...own, ...others.map(cutsOf)].flat()
  const gapMM = Math.max(0, Math.max(...all.map((c) => c.reach)) + Math.max(...all.map((c) => c.keep)))
  return { gapMM, uncut }
}
