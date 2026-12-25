import { memo, useMemo } from 'react'
import { Group, Shape } from 'react-konva'
import type Konva from 'konva'
import { useCanvasStore } from '../../store/canvasStore'
import { usePathsStore } from '../../store/pathsStore'
import { useUIStore } from '../../store/uiStore'
import { canvasTheme } from '../../theme'
import { stampSource } from '../useStampTool'
import { drawFrame, makeBatch, nativeCtx, overlaps, strokeBatches } from '../batchDraw'
import { pathItem } from '../pathItem'

// The stamp tool's copy, following the cursor: the originals' outlines moved by the
// offset a click would give them (useStampTool). One Group translated per mouse move,
// so a move costs a translate and not a rebuild; in the simulation's layer, like the
// shape hover, so it does not repaint the drawing. ONE Shape however many outlines are
// copied (canvas/batchDraw): each fills itself, since overlapping ones show it, and the
// dashes are one stroke.
export const StampPreview = memo(function StampPreview() {
  const offset = useCanvasStore((s) => s.stampOffset)
  const on = useUIStore((s) => s.activeTool === 'stamp')
  const paths = usePathsStore((s) => s.paths)   // re-read the source when the paths change (undo)
  const stampIds = useUIStore((s) => s.stampIds)
  const colors = canvasTheme(useUIStore((s) => s.darkMode)).shapePreview
  const sceneFunc = useMemo(() => {
    const src = on ? stampSource() : null
    if (!src) return null
    const batch = makeBatch(src.paths.flatMap((p) => pathItem(p) ?? []))
    return (ctx: Konva.Context, shape: Konva.Shape) => {
      const c = nativeCtx(ctx), { view } = drawFrame(shape)
      c.save()
      c.fillStyle = colors.fill
      for (const it of batch.items) if (overlaps(it, view)) c.fill(it.path)
      c.restore()
      strokeBatches(ctx, shape, [{ batch, color: colors.stroke, widthPx: 1.5, dashPx: [6, 4] }])
    }
  }, [on, paths, stampIds, colors])
  if (!offset || !sceneFunc) return null
  return (
    <Group x={offset.x} y={offset.y} listening={false}>
      <Shape sceneFunc={sceneFunc} listening={false} perfectDrawEnabled={false} />
    </Group>
  )
})
