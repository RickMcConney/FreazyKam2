import { workOriginXY } from '../../cam/rotary'
import { memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Group, Shape } from 'react-konva'
import type { Viewport } from '../viewport'
import { useWorkpieceStore } from '../../store/workpieceStore'
import { useUIStore } from '../../store/uiStore'
import { gridSteps, labelEvery, formatRulerLabel } from '../gridUtils'
import { canvasTheme } from '../../theme'

interface Props {
  viewport: Viewport
  stageWidth: number
  stageHeight: number
}

const FONT = '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace'
const FONT_PX = 12

export const GridLayer = memo(function GridLayer({ viewport, stageWidth, stageHeight }: Props) {
  const { units, origin, widthMM, heightMM, rotary } = useWorkpieceStore(useShallow((s) => ({ units: s.units, origin: s.origin, widthMM: s.widthMM, heightMM: s.heightMM, rotary: s.rotary })))
  const darkMode = useUIStore((s) => s.darkMode)
  const gridLock = useUIStore((s) => s.gridLock)
  const C = canvasTheme(darkMode)
  const { x: vx, y: vy, scale } = viewport

  return (
    <Group listening={false}>
      <Shape
        sceneFunc={(ctx) => {
          // Lines closer than this are a wash of colour: zoomed far out, a locked grid is only its axes.
          const { majorMM: step, minorMM: minor } = gridSteps(scale, units, gridLock)
          const drawMajor = step * scale >= 3
          const drawMinor = minor * scale >= 3

          const { x: ox, y: oy } = workOriginXY(origin, widthMM, heightMM, rotary)

          // Visible CNC bounds with one-step margin so lines don't pop in
          const cncXMin = -vx / scale - step
          const cncXMax = (stageWidth - vx) / scale + step
          const cncYMin = (vy - stageHeight) / scale - step
          const cncYMax = vy / scale + step

          const c = ctx._context as CanvasRenderingContext2D
          c.save()

          // ── Minor lines ──────────────────────────────────────────────
          if (drawMinor) {
            c.strokeStyle = C.grid.axisMn
            c.lineWidth = 0.5 / scale
            c.beginPath()

            const xMin0 = ox + Math.floor((cncXMin - ox) / minor) * minor
            for (let wx = xMin0; wx <= cncXMax; wx += minor) {
              // skip positions that coincide with a major line
              if (Math.abs(Math.round((wx - ox) / step) * step - (wx - ox)) < step * 0.01) continue
              c.moveTo(wx, cncYMin)
              c.lineTo(wx, cncYMax)
            }

            const yMin0 = oy + Math.floor((cncYMin - oy) / minor) * minor
            for (let wy = yMin0; wy <= cncYMax; wy += minor) {
              if (Math.abs(Math.round((wy - oy) / step) * step - (wy - oy)) < step * 0.01) continue
              c.moveTo(cncXMin, wy)
              c.lineTo(cncXMax, wy)
            }

            c.stroke()
          }

          // ── Major lines ──────────────────────────────────────────────
          c.strokeStyle = C.grid.axisMj
          c.lineWidth = 0.5 / scale
          c.beginPath()

          const xMaj0 = ox + Math.floor((cncXMin - ox) / step) * step
          for (let wx = xMaj0; drawMajor && wx <= cncXMax; wx += step) {
            c.moveTo(wx, cncYMin)
            c.lineTo(wx, cncYMax)
          }

          const yMaj0 = oy + Math.floor((cncYMin - oy) / step) * step
          for (let wy = yMaj0; drawMajor && wy <= cncYMax; wy += step) {
            c.moveTo(cncXMin, wy)
            c.lineTo(cncXMax, wy)
          }

          c.stroke()

          // ── Origin axis lines (full-canvas): X in the canvas's muted red, Y in green ──
          c.lineWidth = 1 / scale
          c.strokeStyle = C.grid.originX
          c.beginPath()
          c.moveTo(cncXMin, oy)
          c.lineTo(cncXMax, oy)
          c.stroke()
          c.strokeStyle = C.grid.originY
          c.beginPath()
          c.moveTo(ox, cncYMin)
          c.lineTo(ox, cncYMax)
          c.stroke()

          // ── Labels along axes ─────────────────────────────────────────
          // Clamp the label row/column to the visible area so labels remain
          // readable even when the origin is scrolled off-screen.
          const margin = 24 / scale
          const labelRowY = Math.max(cncYMin + margin, Math.min(cncYMax - margin, oy))
          const labelColX = Math.max(cncXMin + margin, Math.min(cncXMax - margin, ox))

          const every = labelEvery(step * scale)
          const labelled = (off: number) => { const k = Math.round(off / step); return k !== 0 && k % every === 0 }

          c.fillStyle = C.grid.mmLabel
          c.font = `${FONT_PX}px ${FONT}`

          // X labels: one per major vertical line, positioned on the horizontal axis
          c.textAlign = 'center'
          c.textBaseline = 'top'
          for (let wx = xMaj0; drawMajor && wx <= cncXMax; wx += step) {
            if (!labelled(wx - ox)) continue // nor the origin
            const label = formatRulerLabel(wx - ox, units)
            c.save()
            // translate to CNC position, then undo layer scale so text is in screen px
            c.translate(wx, labelRowY)
            c.scale(1 / scale, -1 / scale)
            c.fillText(label, 0, 3)
            c.restore()
          }

          // Y labels: one per major horizontal line, positioned on the vertical axis
          c.textAlign = 'left'
          c.textBaseline = 'middle'
          for (let wy = yMaj0; drawMajor && wy <= cncYMax; wy += step) {
            if (!labelled(wy - oy)) continue
            const label = formatRulerLabel(wy - oy, units)
            c.save()
            c.translate(labelColX, wy)
            c.scale(1 / scale, -1 / scale)
            c.fillText(label, 4, 0)
            c.restore()
          }

          c.restore()
        }}
        listening={false}
      />
    </Group>
  )
})
