import type { ImportedPath } from '../store/pathsStore'
import { getBBox } from './selectionUtils'
import type { BatchItem } from './batchDraw'

const itemCache = new WeakMap<ImportedPath, BatchItem | null>()

/** A path's outline ready to be drawn in a batch: parsed once per path OBJECT, which is replaced and
 *  never mutated. Null for one with no geometry. */
export function pathItem(p: ImportedPath): BatchItem | null {
  if (itemCache.has(p)) return itemCache.get(p)!
  const b = getBBox(p.d)
  const it = b ? { path: new Path2D(p.d), minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY } : null
  itemCache.set(p, it)
  return it
}
