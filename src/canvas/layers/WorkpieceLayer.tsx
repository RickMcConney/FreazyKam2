import { memo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Group, Rect } from 'react-konva'
import type { Viewport } from '../viewport'
import { useWorkpieceStore } from '../../store/workpieceStore'
import { useUIStore } from '../../store/uiStore'
import { canvasTheme } from '../../theme'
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
          </Group>
        )
      })}
    </Group>
  )
}
)
