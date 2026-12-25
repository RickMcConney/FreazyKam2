import { memo, useMemo, useSyncExternalStore } from 'react'
import { Path } from 'react-konva'
import { originShape } from '../originShape'
import { useCanvasStore } from '../../store/canvasStore'
import { useUIStore } from '../../store/uiStore'
import { canvasTheme } from '../../theme'
import { fontsVersion, onFontsLanded } from '../../shapes/textGenerator'
import type { Viewport } from '../viewport'

// WHAT A CLICK WOULD PLACE, following the cursor while a shape tool is on and no
// press is in progress — so a shape can be put where it belongs before clicking,
// rather than placed and then dragged there. It is exactly the click's shape: the
// defaults (which follow the selected shape), centred on the SNAPPED cursor, as
// shapeParamsFromConfig centres a click — and object-snapped like a drag of a placed
// shape, guides and all (useShapeDraw's placeAt), so it lines up before it lands.
//
// Generated ONCE per tool/config at the origin and moved with the node's x/y, so a
// mouse move costs a translate, not a regeneration (a gear or a maze is not cheap).
// Drawn in the simulation's layer, which exists for things that change as fast as
// the pointer: on the drawing's layer every move would repaint every path.
export const ShapeHoverPreview = memo(function ShapeHoverPreview({ viewport }: { viewport: Viewport }) {
  const at = useCanvasStore((s) => s.shapeHoverAt)
  const activeTool = useUIStore((s) => s.activeTool)
  const config = useUIStore((s) => s.shapeToolConfig)
  const colors = canvasTheme(useUIStore((s) => s.darkMode)).shapePreview
  const fonts = useSyncExternalStore(onFontsLanded, fontsVersion)
  const d = useMemo(() => originShape(activeTool, config)?.d ?? null, [activeTool, config, fonts])
  if (!at || !d) return null
  return (
    <Path
      x={at.x} y={at.y} data={d}
      stroke={colors.stroke} strokeWidth={1.5 / viewport.scale} fill={colors.fill}
      dash={[6 / viewport.scale, 4 / viewport.scale]}
      listening={false} perfectDrawEnabled={false} shadowForStrokeEnabled={false}
    />
  )
})
