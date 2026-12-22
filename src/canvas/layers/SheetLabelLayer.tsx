import { memo } from 'react'
import { Label, Tag, Text } from 'react-konva'
import type { Viewport } from '../viewport'
import { useWorkpieceStore, lenValue } from '../../store/workpieceStore'
import { canvasTheme } from '../../theme'
import { openProjectSettings } from '../../design/openProjectSettings'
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
  // One sheet: the stock's own label, a button over the canvas (StockLabel below).
  if (cells.length < 2) return null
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

/**
 * THE STOCK'S LABEL over its top-left corner, "Pine · 100 × 100 × 3 mm", when the job is on
 * one sheet: a button that opens the project settings, where the stock is set. In the DOM
 * over the canvas rather than in it, so a click on it never reaches the canvas's own pointer
 * handling (a deselect, a pen point). Only with Select in hand: with a drawing tool the
 * label is only a label, and a click there is the tool's.
 */
export const StockLabel = memo(function StockLabel({ viewport }: { viewport: Viewport }) {
  const { cells } = useActiveSheet()
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const material = useWorkpieceStore((s) => s.material)
  const units = useWorkpieceStore((s) => s.units)
  const dark = useUIStore((s) => s.darkMode)
  const live = useUIStore((s) => s.activeTool === 'select' && !s.nodeEditPathId)
  useMaterialLibrary()
  if (cells.length !== 1) return null
  const o = cellOffset(cells[0], { widthMM, heightMM })
  const n = (mm: number) => String(Number(lenValue(mm, units, 2)))
  const text = `${materialInfo(material).label} · ${n(widthMM)} × ${n(heightMM)} × ${n(thicknessMM)} ${units}`
  return (
    <button type="button" onClick={openProjectSettings} tabIndex={live ? 0 : -1}
      title={live ? 'Project settings: stock and job' : undefined}
      className={live ? 'absolute whitespace-nowrap text-[11px] leading-none hover:underline cursor-pointer' : 'absolute whitespace-nowrap text-[11px] leading-none pointer-events-none'}
      style={{
        left: viewport.x + o.x * viewport.scale, top: viewport.y - (o.y + heightMM) * viewport.scale - 18,
        fontFamily: 'Inter, system-ui, sans-serif', color: canvasTheme(dark).workpiece.label,
      }}>
      {text}
    </button>
  )
})
