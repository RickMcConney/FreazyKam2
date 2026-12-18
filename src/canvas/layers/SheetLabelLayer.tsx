import { memo } from 'react'
import { Label, Tag, Text } from 'react-konva'
import type { Viewport } from '../viewport'
import { useWorkpieceStore, lenValue } from '../../store/workpieceStore'
import { canvasTheme } from '../../theme'
import { token } from '../../tokens'
import { useUIStore } from '../../store/uiStore'
import { cellKey, cellOffset } from '../../cam/sheets'
import { sheetName, useActiveSheet } from '../useSheets'
import { materialInfo, useMaterialLibrary } from '../../store/materialStore'

const FONT_PX = 12
const LIFT_PX = 4

/**
 * "Sheet 1", "Sheet 2"… above each sheet's top-left corner, when a nest spread the parts
 * over several (cam/sheets). In the SCREEN-space layer, over the drawing: inside the sheet
 * they were drawn under the parts nested into that corner, and at a fixed pixel size they
 * stay readable however far out the view is zoomed. Zoomed right out, the gap between rows
 * is narrower than a line of text, so a label can sit on the bottom edge of the sheet
 * above it — the tag behind the text keeps it legible there.
 */
export const SheetLabelLayer = memo(function SheetLabelLayer({ viewport }: { viewport: Viewport }) {
  const { cells, index: active } = useActiveSheet()
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  const dark = useUIStore((s) => s.darkMode)
  const ds = useWorkpieceStore((s) => s.doubleSided)
  const material = useWorkpieceStore((s) => s.material)
  useMaterialLibrary()
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const units = useWorkpieceStore((s) => s.units)
  // One sheet: the stock's own label over its corner, "Pine · 100 × 100 × 3 mm".
  if (cells.length < 2) {
    if (!cells.length) return null
    const o = cellOffset(cells[0], { widthMM, heightMM })
    const n = (mm: number) => String(Number(lenValue(mm, units, 2)))
    const text = `${materialInfo(material).label} · ${n(widthMM)} × ${n(heightMM)} × ${n(thicknessMM)} ${units}`
    return (
      <Text x={viewport.x + o.x * viewport.scale} y={viewport.y - (o.y + heightMM) * viewport.scale - 18}
        text={text} fontSize={11} fontFamily="Inter, system-ui, sans-serif" fill={canvasTheme(dark).workpiece.label} listening={false} />
    )
  }
  const theme = dark ? 'dark' : 'light'
  return (
    <>
      {cells.map((cell, k) => {
        const o = cellOffset(cell, { widthMM, heightMM })
        // CNC → screen: the sheet's top-left corner, then up by the label's height.
        const sx = viewport.x + o.x * viewport.scale
        const sy = viewport.y - (o.y + heightMM) * viewport.scale
        return (
          <Label key={cellKey(cell)} x={sx} y={sy - LIFT_PX - FONT_PX - 4}>
            <Tag fill={token('bg/raised', theme)} opacity={0.9} cornerRadius={3} />
            <Text text={sheetName(cell, k, ds)} fontSize={FONT_PX} padding={2}
              fontStyle={k === active ? 'bold' : 'normal'}
              fill={token(k === active ? 'text/primary' : 'text/secondary', theme)} />
          </Label>
        )
      })}
    </>
  )
})
