import { generateShapeD, shapeParamsFromConfig, type ShapeToolConfig, type ShapeType } from '../shapes/shapeGenerators'
import { fontsVersion } from '../shapes/textGenerator'
import { getBBox, type BBox } from './selectionUtils'
import { pathVertices } from './objectSnap'

/** The tools that are not a shape (or text). */
export const NON_SHAPE_TOOLS: ReadonlySet<string> = new Set(['select', 'drill', 'pen', 'constrain', 'region', 'measure', 'stamp'])

/** What a click of `tool` would place, generated at the ORIGIN, and its box — shared
 *  by the preview (which moves it by x/y) and the placement snap (which aligns its
 *  box), so the shape is generated once per tool/config, not once per mouse move.
 *  A single-entry cache: the config object is replaced on every change, and a font that has
 *  arrived since makes text (or a gear's tooth count) that could not be drawn before. */
let originCache: { tool: string; config: ShapeToolConfig; fonts: number; value: { d: string; bbox: BBox; vertices: { x: number; y: number }[] } | null } | null = null
export function originShape(tool: string, config: ShapeToolConfig): { d: string; bbox: BBox; vertices: { x: number; y: number }[] } | null {
  if (NON_SHAPE_TOOLS.has(tool)) return null
  const fonts = fontsVersion()
  if (originCache && originCache.tool === tool && originCache.config === config && originCache.fonts === fonts) return originCache.value
  let value: { d: string; bbox: BBox; vertices: { x: number; y: number }[] } | null = null
  try {
    const d = generateShapeD(shapeParamsFromConfig(tool as ShapeType, 0, 0, config))
    const bbox = d ? getBBox(d) : null
    value = d && bbox ? { d, bbox, vertices: pathVertices(d) } : null
  } catch { value = null }
  originCache = { tool, config, fonts, value }
  return value
}
