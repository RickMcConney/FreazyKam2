import { useState } from 'react'
import { Group, Line, Circle } from 'react-konva'
import type Konva from 'konva'
import type { Viewport } from '../viewport'
import type { HandleType, LiveTransform } from '../types'
import { transformPoint } from '../selectionUtils'
import type { BBox } from '../selectionUtils'
import { useUIStore } from '../../store/uiStore'
import { canvasTheme } from '../../theme'
import { useHoverCursor } from '../useHoverCursor'
import { RESIZE_CURSOR, ROTATE_CURSOR } from '../cursors'

const HANDLE_R = 8
const ROT_OFFSET_PX = 22

function applyLT(x: number, y: number, lt: LiveTransform | null): { x: number; y: number } {
  if (!lt) return { x, y }
  return transformPoint(x, y, lt as Parameters<typeof transformPoint>[2])
}

interface SharedProps {
  viewport: Viewport
  // Selection bbox, computed ONCE in CanvasStage (memoized on the selected
  // paths). Both selection layers re-render every mousemove during a live
  // transform — computing the bbox here re-flattened every selected path twice
  // per frame (tofix.md H1).
  bbox: BBox
  liveTransform: LiveTransform | null
}

function handlePositions(viewport: Viewport, bbox: BBox, liveTransform: LiveTransform | null) {
  const { x: vx, y: vy, scale } = viewport
  const { minX, minY, maxX, maxY, cx, cy } = bbox

  function lt(px: number, py: number) { return applyLT(px, py, liveTransform) }
  function toS(p: { x: number; y: number }) { return { x: vx + p.x * scale, y: vy - p.y * scale } }

  const corners = {
    tl: toS(lt(minX, maxY)), tr: toS(lt(maxX, maxY)),
    bl: toS(lt(minX, minY)), br: toS(lt(maxX, minY)),
    t:  toS(lt(cx,   maxY)), b:  toS(lt(cx,   minY)),
    l:  toS(lt(minX, cy)),   r:  toS(lt(maxX, cy)),
  }

  const topEdgeCNC = lt(cx, maxY)
  const rotOffsetCNC = ROT_OFFSET_PX / scale
  const rotHandle = toS({ x: topEdgeCNC.x, y: topEdgeCNC.y + rotOffsetCNC })
  const rotBase = toS(lt(cx, maxY))

  return { corners, rotHandle, rotBase }
}

// How far outside the box the corner brackets stand, and how long their legs are (screen px).
const BRACKET_GAP_PX = 8
const BRACKET_LEG_PX = 18

// Decorative layer: bounding box outline + rotation handle line (non-interactive).
// `noHandles`: no handles are drawn (dragging is locked, as it always is in CAM mode; the
// Tabs form; a shape tool). The stem goes with the handle it leads to — a stem with
// nothing on the end of it reads as a rotate handle that will not grab. In its place,
// solid brackets just OUTSIDE the corners: without handles, the dashed box alone lies on
// the part's own outline (a rectangle's exactly) and under the toolpath drawn along it,
// so nothing showed which part was the selected one.
export function SelectionLayer({ viewport, bbox, liveTransform, noHandles = false }: SharedProps & { noHandles?: boolean }) {
  const { corners: c, rotHandle, rotBase } = handlePositions(viewport, bbox, liveTransform)

  const outline = [c.tl.x, c.tl.y, c.tr.x, c.tr.y, c.br.x, c.br.y, c.bl.x, c.bl.y, c.tl.x, c.tl.y]

  return (
    <Group listening={false}>
      <Line points={outline} stroke="#60a5fa" strokeWidth={1} dash={[4, 3]} />
      {noHandles
        ? bracketLines(c).map((pts, i) => (
          <Group key={i}>
            {/* A dark edge under each bracket, so it shows over an orange toolpath and on any material. */}
            <Line points={pts} stroke="#000" opacity={0.5} strokeWidth={4} lineCap="round" lineJoin="round" />
            <Line points={pts} stroke="#60a5fa" strokeWidth={2} lineCap="round" lineJoin="round" />
          </Group>
        ))
        : <Line points={[rotBase.x, rotBase.y, rotHandle.x, rotHandle.y]} stroke="#60a5fa" strokeWidth={1} />}
    </Group>
  )
}

// One L per corner, BRACKET_GAP_PX outside the box, each leg at most a third of its side so
// the four never meet on a small part. Off the screen corners, which a live rotation turns
// with the box: each leg runs along the box's own edge, toward its neighbouring corner.
function bracketLines(c: ReturnType<typeof handlePositions>['corners']): number[][] {
  const ring = [c.tl, c.tr, c.br, c.bl]
  const cx = (c.tl.x + c.br.x) / 2, cy = (c.tl.y + c.br.y) / 2
  return ring.map((p, i) => {
    const prev = ring[(i + 3) % 4], next = ring[(i + 1) % 4]
    const unit = (q: { x: number; y: number }) => {
      const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy)
      return len > 0 ? { x: dx / len, y: dy / len, len } : { x: 0, y: 0, len: 0 }
    }
    const a = unit(prev), b = unit(next)
    // Out from the box along both edges' outward directions (away from the other leg).
    const o = { x: p.x - (a.x + b.x) * BRACKET_GAP_PX, y: p.y - (a.y + b.y) * BRACKET_GAP_PX }
    // A box with no width or height (a straight line) has no outward side: centre-based.
    if (a.len === 0 || b.len === 0) {
      const dx = p.x - cx, dy = p.y - cy, len = Math.hypot(dx, dy) || 1
      o.x = p.x + (dx / len) * BRACKET_GAP_PX; o.y = p.y + (dy / len) * BRACKET_GAP_PX
    }
    const la = Math.min(BRACKET_LEG_PX, a.len / 3), lb = Math.min(BRACKET_LEG_PX, b.len / 3)
    return [o.x + a.x * la, o.y + a.y * la, o.x, o.y, o.x + b.x * lb, o.y + b.y * lb]
  })
}

interface HandleLayerProps extends SharedProps {
  onResizeHandleDown: (handle: HandleType, e: Konva.KonvaEventObject<MouseEvent>) => void
  onRotateHandleDown: (e: Konva.KonvaEventObject<MouseEvent>) => void
  // A mechanism whose size comes from its own parameters (see
  // SCALE_LOCKED_SHAPES) draws no resize handles — its module or its rate is
  // not something to arrive at by dragging a corner. Rotation stays: turning a
  // gear on the stock changes nothing about the gear.
  scaleLocked?: boolean
}

export function SelectionHandleLayer({ viewport, bbox, liveTransform, onResizeHandleDown, onRotateHandleDown, scaleLocked }: HandleLayerProps) {
  const [hoveredId, setHoveredIdState] = useState<HandleType | 'rot' | null>(null)
  // The hovered handle sets the canvas cursor too: a resize arrow along the handle's
  // axis, or the rotate arrow.
  const setHoverCursor = useHoverCursor()
  const setHoveredId = (id: HandleType | 'rot' | null) => {
    setHoveredIdState(id)
    setHoverCursor(id === null ? null : id === 'rot' ? ROTATE_CURSOR : RESIZE_CURSOR[id])
  }
  // Hollow at rest, like the point-edit handles: canvas-coloured fill inside the ring.
  const rest = canvasTheme(useUIStore((st) => st.darkMode)).bg
  const { corners: c, rotHandle } = handlePositions(viewport, bbox, liveTransform)

  const handles: { id: HandleType; pos: { x: number; y: number } }[] = scaleLocked ? [] : [
    { id: 'tl', pos: c.tl }, { id: 'tr', pos: c.tr },
    { id: 'bl', pos: c.bl }, { id: 'br', pos: c.br },
    { id: 't',  pos: c.t  }, { id: 'b',  pos: c.b  },
    { id: 'l',  pos: c.l  }, { id: 'r',  pos: c.r  },
  ]

  return (
    <Group>
      {handles.map(({ id, pos: p }) => (
        <Circle
          key={id}
          x={p.x} y={p.y}
          radius={HANDLE_R}
          fill={hoveredId === id ? '#60a5fa' : rest}
          stroke="#60a5fa" strokeWidth={1.5}
          onPointerEnter={() => setHoveredId(id)}
          onPointerLeave={() => setHoveredId(null)}
          onPointerDown={(e) => { e.cancelBubble = true; onResizeHandleDown(id, e) }}
        />
      ))}
      <Circle
        x={rotHandle.x} y={rotHandle.y}
        radius={HANDLE_R}
        fill={hoveredId === 'rot' ? '#a78bfa' : rest}
        stroke="#a78bfa" strokeWidth={1.5}
        onPointerEnter={() => setHoveredId('rot')}
        onPointerLeave={() => setHoveredId(null)}
        onPointerDown={(e) => { e.cancelBubble = true; onRotateHandleDown(e) }}
      />
    </Group>
  )
}
