import { memo } from 'react'
import type { Viewport } from '../viewport'
import { useWorkpieceStore, lenValue, stockSizeText } from '../../store/workpieceStore'
import { canvasTheme } from '../../theme'
import { openProjectSettings } from '../../design/openProjectSettings'
import { token } from '../../tokens'
import { useUIStore } from '../../store/uiStore'
import { cellKey, cellOffset } from '../../cam/sheets'
import { selectAllOnSheet, sheetName, useActiveSheet } from '../useSheets'
import { cx } from '../../ui'
import { materialInfo, useMaterialLibrary } from '../../store/materialStore'

/**
 * "Sheet 1", "Sheet 2"… above each sheet's top-left corner, when a nest spread the parts
 * over several (cam/sheets). Over the canvas at a fixed pixel size, so they stay readable
 * however far out the view is zoomed. Zoomed right out, the gap between rows is narrower
 * than a line of text, so a label can sit on the bottom edge of the sheet above it — the
 * tag behind the text keeps it legible there.
 *
 * Each is a button, as the stock's label is: a click makes that sheet the current one (the
 * canvas bar's) and selects everything on it, as Select all then does. In the DOM over the
 * canvas rather than in it, so the click never reaches the canvas's own pointer handling.
 * Only with Select in hand: with a drawing tool a label is only a label.
 */
export const SheetLabels = memo(function SheetLabels({ viewport }: { viewport: Viewport }) {
  const { cells, index: active } = useActiveSheet()
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  const dark = useUIStore((s) => s.darkMode)
  const ds = useWorkpieceStore((s) => s.doubleSided)
  const live = useUIStore((s) => s.activeTool === 'select' && !s.nodeEditPathId)
  // One sheet: the stock's own label (StockLabel below).
  if (cells.length < 2) return null
  const theme = dark ? 'dark' : 'light'
  return (
    <>
      {cells.map((cell, k) => {
        const o = cellOffset(cell, { widthMM, heightMM })
        const name = sheetName(cell, k, ds)
        return (
          <button key={cellKey(cell)} type="button" tabIndex={live ? 0 : -1}
            onClick={() => { useUIStore.getState().setActiveSheet(cell); selectAllOnSheet() }}
            title={live ? `${name}: make it the current sheet and select everything on it` : undefined}
            className={cx('absolute whitespace-nowrap px-0.5 py-0.5 rounded-[3px] text-[12px] leading-none',
              live ? 'cursor-pointer hover:underline' : 'pointer-events-none', k === active && 'font-semibold')}
            style={{
              // CNC → screen: the sheet's top-left corner, then up by the label's height.
              left: viewport.x + o.x * viewport.scale, top: viewport.y - (o.y + heightMM) * viewport.scale - 20,
              fontFamily: 'Inter, system-ui, sans-serif',
              background: `color-mix(in srgb, ${token('bg/raised', theme)} 90%, transparent)`,
              color: token(k === active ? 'text/primary' : 'text/secondary', theme),
            }}>
            {name}
          </button>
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
  const rotary = useWorkpieceStore((s) => s.rotary)
  const material = useWorkpieceStore((s) => s.material)
  const units = useWorkpieceStore((s) => s.units)
  const dark = useUIStore((s) => s.darkMode)
  const live = useUIStore((s) => s.activeTool === 'select' && !s.nodeEditPathId)
  useMaterialLibrary()
  if (cells.length !== 1) return null
  const o = cellOffset(cells[0], { widthMM, heightMM })
  const n = (mm: number) => String(Number(lenValue(mm, units, 2)))
  const text = `${materialInfo(material).label} · ${stockSizeText({ widthMM, heightMM, thicknessMM, rotary }, n)} ${units}`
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
