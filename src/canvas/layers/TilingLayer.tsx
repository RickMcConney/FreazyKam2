import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Group, Label, Line, Rect, Tag, Text } from 'react-konva'
import type Konva from 'konva'
import type { Viewport } from '../viewport'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { useToolpathStore, type AnyOperation } from '../../store/toolpathStore'
import { useToolStore } from '../../store/toolStore'
import { partsMayMove, useUIStore } from '../../store/uiStore'
import { useHoverCursor } from '../useHoverCursor'
import { opCell, sameCell, STOCK_CELL } from '../../cam/sheets'
import { maxCutRadiusMM } from '../../cam/geom'
import { cutSpans, normalizeTiling, seamLimits, spanAt, tileBounds, tileCount } from '../../cam/tiling'
import { applyTiling } from '../../tools/tilingRun'
import { OP_TYPE_COLORS } from '../../colors'

const HIT_PX = 12          // how thick a seam's grab strip is
const SNAP_PX = 12         // how near a clean break must be to pull a seam onto it
const FONT_PX = 12
const DRAG_PX = 3          // travel before a press on a seam is a drag of it

/**
 * A TILED job's seams (cam/tiling), in SCREEN space on the interactive layer: a line
 * across the board at each seam, each tile's number and length, the picked tile shaded,
 * and a grab strip per seam to drag it along the slide axis.
 *
 * A dragged seam SNAPS — to whole mm (whole inches in inch mode) of tile length, for
 * marking the spoilboard by hand, and, when the cursor is inside a stretch the toolpaths
 * cut, out to the nearest edge of it, where the seam crosses no cut and so leaves no
 * seam mark. Shift (or Alt) drags freely. It is held to `seamLimits`: no tile longer than the machine
 * can reach with its pins, none too short for them.
 */
export const TilingLayer = memo(function TilingLayer({ viewport }: { viewport: Viewport }) {
  const raw = useWorkpieceStore((s) => s.tiling)
  const t = useMemo(() => normalizeTiling(raw), [raw])
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  const units = useWorkpieceStore((s) => s.units)
  const dark = useUIStore((s) => s.darkMode)
  const activeTile = useUIStore((s) => s.activeTile)
  const canDrag = useUIStore(partsMayMove)
  const [drag, setDrag] = useState<{ i: number; u: number; clean: boolean } | null>(null)
  const spansRef = useRef<[number, number][]>([])
  // The viewport as it is NOW: the wheel zooms mid-drag (see TabLayer).
  const viewportRef = useRef(viewport)
  viewportRef.current = viewport
  // Drops a drag in progress when seams stop being draggable or the layer goes.
  const cancelDragRef = useRef<(() => void) | null>(null)
  useEffect(() => { if (!canDrag) cancelDragRef.current?.() }, [canDrag])
  useEffect(() => () => cancelDragRef.current?.(), [])
  const setHoverCursor = useHoverCursor()
  if (!t) return null

  const stock = { widthMM, heightMM }
  const { x: vx, y: vy, scale } = viewport
  const across = t.axis === 'y' ? widthMM : heightMM
  const seams = drag ? t.seamsMM.map((v, i) => (i === drag.i ? drag.u : v)) : t.seamsMM
  const b = tileBounds({ ...t, seamsMM: seams }, stock)
  const n = tileCount(t)
  const picked = Math.max(0, Math.min(n - 1, activeTile))
  const color = OP_TYPE_COLORS.tiling
  // (u along the axis, a across it) in CNC → screen.
  const sx = (u: number, a: number) => vx + (t.axis === 'y' ? a : u) * scale
  const sy = (u: number, a: number) => vy - (t.axis === 'y' ? u : a) * scale

  const readSpans = () => {
    const tools = new Map(useToolStore.getState().tools.map((x) => [x.id, x]))
    const ops = useToolpathStore.getState().operations.filter((op) => op.visible && sameCell(opCell(op, stock), STOCK_CELL))
    const radius = (op: AnyOperation) => { const tool = tools.get(op.toolId); return tool ? maxCutRadiusMM(tool) : 0 }
    spansRef.current = cutSpans(ops, t.axis, radius)
  }

  const snap = (i: number, rawU: number, free: boolean) => {
    const lim = seamLimits(t, stock, i)
    const spans = spansRef.current
    let u = rawU
    if (!free) {
      const unit = units === 'in' ? 25.4 : 1
      u = b[i] + Math.round((rawU - b[i]) / unit) * unit
      const j = spanAt(spans, rawU)
      if (j >= 0) {
        const [e0, e1] = spans[j]
        const near = Math.abs(rawU - e0) <= Math.abs(rawU - e1) ? e0 - 0.5 : e1 + 0.5
        if (Math.abs(near - rawU) * viewportRef.current.scale <= SNAP_PX) u = near
      }
    }
    u = Math.max(lim.min, Math.min(lim.max, u))
    return { u, clean: spanAt(spans, u) < 0 }
  }

  // Through the canvas's one cursor (canvasCursor), not the Konva container's style.
  const setCursor = (c: string) => setHoverCursor(c || null)

  // POINTER events of the stage and the window, as the tabs and strips are dragged, not Konva's
  // `draggable`: that starts from touchstart, which the touch shim (useTouchInput) does not hold
  // back, so a finger dragged the seam AND pressed the canvas where the seam had been, selecting a
  // part or closing the open form.
  const onDown = (i: number) => (e: Konva.KonvaEventObject<PointerEvent>) => {
    e.cancelBubble = true
    const stage = e.target.getStage()
    if (e.evt.button !== 0 || !stage) return
    const along = () => {
      const p = stage.getPointerPosition(), vp = viewportRef.current
      return p && (t.axis === 'y' ? { px: p.y, u: (vp.y - p.y) / vp.scale } : { px: p.x, u: (p.x - vp.x) / vp.scale })
    }
    const from = along()
    if (!from) return
    const grab = from.u - t.seamsMM[i]
    let u = t.seamsMM[i], moved = false
    const onMove = (ev: Konva.KonvaEventObject<PointerEvent>) => {
      const now = along()
      if (!now || (!moved && Math.abs(now.px - from.px) < DRAG_PX)) return
      if (!moved) { moved = true; readSpans() }
      const s = snap(i, now.u - grab, ev.evt.shiftKey || ev.evt.altKey)
      u = s.u
      setDrag({ i, u, clean: s.clean })
    }
    const end = () => {
      cancelDragRef.current = null
      stage.off('pointermove.seamdrag')
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', end, true)
      setCursor('')
      setDrag(null)
    }
    const onUp = () => {
      end()
      if (!moved || Math.abs(u - t.seamsMM[i]) <= 1e-6) return
      const next = [...t.seamsMM]
      next[i] = Math.round(u * 1000) / 1000
      applyTiling({ ...t, seamsMM: next })
    }
    cancelDragRef.current = end
    stage.on('pointermove.seamdrag', onMove)
    // In the capture phase, ahead of the touch shim, and wherever the release is.
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', end, true)
  }

  const fg = dark ? '#e5e5e5' : '#111827'
  const tagFill = dark ? '#262626' : '#f3f4f6'

  return (
    <Group>
      {/* The picked tile, shaded: what Simulate plays and the machine panel runs. */}
      {n > 1 && (() => {
        const x0 = sx(b[picked], 0), x1 = sx(b[picked + 1], across)
        const y0 = sy(b[picked], 0), y1 = sy(b[picked + 1], across)
        return <Rect x={Math.min(x0, x1)} y={Math.min(y0, y1)} width={Math.abs(x1 - x0)} height={Math.abs(y1 - y0)}
          fill={color} opacity={0.06} listening={false} />
      })()}

      {Array.from({ length: n }, (_, k) => {
        const mid = (b[k] + b[k + 1]) / 2
        const tx = t.axis === 'y' ? sx(mid, 0) + 6 : sx(mid, across) - 30
        const ty = t.axis === 'y' ? sy(mid, 0) - FONT_PX / 2 : sy(mid, across) + 6
        return (
          <Label key={`l${k}`} x={tx} y={ty} listening={false}>
            <Tag fill={tagFill} opacity={0.85} cornerRadius={3} />
            <Text text={`Tile ${k + 1} · ${fmtLen(b[k + 1] - b[k], units, 0)}`} fontSize={FONT_PX} padding={2}
              fontStyle={k === picked ? 'bold' : 'normal'} fill={fg} />
          </Label>
        )
      })}

      {seams.map((u, i) => {
        const pts = [sx(u, 0), sy(u, 0), sx(u, across), sy(u, across)]
        const dragging = drag?.i === i
        const lineColor = dragging && !drag.clean ? '#dc2626' : color
        // The grab strip, centred on the seam, as wide as the board.
        const strip = t.axis === 'y'
          ? { x: sx(u, 0), y: sy(u, 0) - HIT_PX / 2, width: across * scale, height: HIT_PX }
          : { x: sx(u, 0) - HIT_PX / 2, y: sy(u, across), width: HIT_PX, height: across * scale }
        return (
          <Group key={`s${i}`}>
            <Line points={pts} stroke={lineColor} strokeWidth={dragging ? 2 : 1.5} dash={[8, 5]} listening={false} />
            <Rect {...strip} fill="rgba(0,0,0,0)" listening={canDrag}
              onPointerEnter={() => setCursor(t.axis === 'y' ? 'ns-resize' : 'ew-resize')}
              onPointerLeave={() => { if (!drag) setCursor('') }}
              onPointerDown={onDown(i)}
              onPointerUp={(e) => { e.cancelBubble = true }}
            />
            {dragging && (
              <Label x={sx(u, across) + (t.axis === 'y' ? 8 : 6)} y={sy(u, across) - (t.axis === 'y' ? FONT_PX / 2 + 2 : -6)} listening={false}>
                <Tag fill={tagFill} opacity={0.95} cornerRadius={3} />
                <Text fontSize={FONT_PX} padding={3} fill={drag.clean ? fg : '#dc2626'}
                  text={`${fmtLen(u, units, 1)} · ${drag.clean ? 'clean break' : 'cuts through a toolpath'}`} />
              </Label>
            )}
          </Group>
        )
      })}
    </Group>
  )
})
