// A DEPTH GIVEN AS A PERCENTAGE OF THE STOCK (issue #49). The percentage is the setting
// (`BaseOperation.depthPercent`); the depth in mm is worked out from it and stored beside it,
// because everything that cuts, checks or draws a depth reads mm. So a project made before the
// board is measured needs only its thickness typed: `followStockThickness` (toolpathStore)
// rewrites the mm of every such operation and App regenerates them.
//
// Free of store imports, so the store itself can use it.
import type { AnyOperation } from '../store/toolpathStore'

/** The field holding an operation's whole depth, for the kinds that take a percentage. An inlay
 *  is left out (its two halves are cut to fit each other, not the board), and so is a photo
 *  V-carve, whose depth sets its line spacing. */
export function depthFieldOf(type: AnyOperation['type']): 'depthMM' | 'maxDepthMM' | null {
  switch (type) {
    case 'profile': case 'trochoidal': case 'pocket': case 'drill': case 'surface': case 'fluting': return 'depthMM'
    case 'vcarve': case 'profile3d': return 'maxDepthMM'
    default: return null
  }
}

/** 100 % is the thickness itself, to the last digit: "right through" is tested against it. */
export const depthFromPercent = (percent: number, thicknessMM: number): number =>
  percent === 100 ? thicknessMM : Math.round(thicknessMM * percent * 1e4) / 1e6

/**
 * `updates` for `op` with its depth and its percentage agreeing, whoever wrote them: a
 * percentage sets the mm, and a new depth in mm alone ends the percentage — or the next change
 * of stock would put the old depth back over it.
 */
export function settleDepth<T extends object>(op: { type: AnyOperation['type']; depthPercent?: number }, updates: T, thicknessMM: number): T {
  const key = depthFieldOf(op.type)
  if (!key) return updates
  const u = updates as Record<string, unknown>
  if (typeof u.depthPercent === 'number') return thicknessMM > 0 ? { ...updates, [key]: depthFromPercent(u.depthPercent, thicknessMM) } : updates
  if (key in u && !('depthPercent' in u) && op.depthPercent !== undefined && u[key] !== (op as Record<string, unknown>)[key]) {
    return { ...updates, depthPercent: undefined }
  }
  return updates
}

/** A number typed with its unit: `50%`, `6 mm`, `1/4"`. Null when there is no unit on it. */
export function splitUnit(raw: string): { text: string; unit: '%' | 'mm' | 'in' } | null {
  const m = /^(.*?)\s*(%|mm|in|")\s*$/i.exec(raw)
  return m ? { text: m[1], unit: m[2] === '"' ? 'in' : m[2].toLowerCase() as '%' | 'mm' | 'in' } : null
}
