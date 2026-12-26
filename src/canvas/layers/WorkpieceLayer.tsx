import { memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Group, Line, Rect } from 'react-konva'
import type { Viewport } from '../viewport'
import { useWorkpieceStore } from '../../store/workpieceStore'
import { heldTailMM, rotaryRunsAcross } from '../../cam/rotary'
import { useUIStore } from '../../store/uiStore'
import { canvasTheme } from '../../theme'
import { AXIS_COLORS } from '../../colors'
import { cellKey, cellOffset } from '../../cam/sheets'
import { useActiveSheet } from '../useSheets'

interface Props {
  viewport: Viewport
}

export const WorkpieceLayer = memo(function WorkpieceLayer({ viewport }: Props) {
  const { widthMM, heightMM } = useWorkpieceStore(useShallow((s) => ({ widthMM: s.widthMM, heightMM: s.heightMM })))
  const { scale } = viewport
  const darkMode = useUIStore((s) => s.darkMode)
  // The stock as the design draws it: a warm fill and a thin edge (material/stock-*), the
  // same for every material — the material is named in the label over it (SheetLabelLayer)
  // and coloured in the 3D view.
  const { fill, edge } = canvasTheme(darkMode).workpiece
  // MORE SHEETS, when a nest spread the parts over several (cam/sheets): each the stock's
  // size, in a grid beside and below it — numbered by SheetLabelLayer, above the drawing.
  // The one the simulator and machine panel are on is drawn like the stock; the others
  // thinner and fainter — NOT dashed: a dash
  // pattern is laid along the whole outline however little of it is on screen, and zoomed
  // in on a 4 × 8 ft sheet that is thousands of dashes per sheet on every pan and zoom
  // frame, which a single, undashed sheet never paid.
  const { cells, index: active } = useActiveSheet()

  return (
    <Group listening={false}>
      {cells.map((cell, k) => {
        const { x, y } = cellOffset(cell, { widthMM, heightMM })
        return (
          <Group key={cellKey(cell)}>
            <Rect
              x={x} y={y}
              width={widthMM} height={heightMM}
              stroke={edge}
              strokeWidth={(k === active ? 1.5 : 1) / scale}
              opacity={k === active ? 1 : 0.55}
              perfectDrawEnabled={false}
              fill={fill}
            />
            {k === active && <HeldEnds x={x} y={y} edge={edge} />}
          </Group>
        )
      })}
    </Group>
  )
}
)

/** ROTARY STOCK (cam/rotary): the ends the chuck and tailstock hold, shaded. The drawing is the
 *  bar seen from the side. */
function HeldEnds({ x, y, edge }: { x: number; y: number; edge: string }) {
  const { rotary: r, machineXDir } = useWorkpieceStore(useShallow((s) => ({ rotary: s.rotary, machineXDir: s.machineXDir })))
  if (!r) return null
  const across = rotaryRunsAcross(r.axis, machineXDir)
  const end = (from: number, len: number) => (across
    ? { x: x + from, y, width: len, height: r.sizeMM }
    : { x, y: y + from, width: r.sizeMM, height: len })
  return (
    <>
      <Rect {...end(0, r.chuckMM)} fill={edge} opacity={0.28} />
      <Rect {...end(r.lengthMM - heldTailMM(r), heldTailMM(r))} fill={edge} opacity={0.28} />
    </>
  )
}

/** The centreline a bar turns on, in its axis's colour. Over the grid, whose own line through the
 *  work origin lies along it. */
export const RotaryCentreline = memo(function RotaryCentreline({ viewport: { scale } }: Props) {
  const { rotary: r, machineXDir } = useWorkpieceStore(useShallow((s) => ({ rotary: s.rotary, machineXDir: s.machineXDir })))
  const { cells, index } = useActiveSheet()
  if (!r) return null
  const across = rotaryRunsAcross(r.axis, machineXDir)
  const L = r.lengthMM, D = r.sizeMM
  const { x, y } = cellOffset(cells[index] ?? cells[0], across ? { widthMM: L, heightMM: D } : { widthMM: D, heightMM: L })
  // It runs on past the ends, as a drawing's centreline does.
  const past = Math.min(L, D) * 0.12 + 6 / scale
  return (
    <Line listening={false} stroke={AXIS_COLORS[r.axis]} strokeWidth={1.25 / scale} opacity={0.85}
      points={across ? [x - past, y + D / 2, x + L + past, y + D / 2] : [x + D / 2, y - past, x + D / 2, y + L + past]}
      dash={[14 / scale, 4 / scale, 3 / scale, 4 / scale]} perfectDrawEnabled={false} />
  )
})
