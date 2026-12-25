// THE STOCK and THE JOB as the app shows them in short: the stock's swatch and the two or three
// facts about each that decide the cut. The project's button in the top bar shows the stock's
// swatch, its material and size in the tooltip (components/ProjectSettings).
import { useWorkpieceStore, lenValue, ORIGIN_NAME } from '../store/workpieceStore'
import { useTabStore } from '../store/tabStore'
import { materialInfo, materialColors, swatchFill, useMaterialLibrary } from '../store/materialStore'

/** A length without its unit and without trailing zeros: 100, 3.5, 0.25. */
const num = (mm: number, u: 'mm' | 'in') => String(Number(lenValue(mm, u, 2)))

export function useSetupFacts() {
  const wp = useWorkpieceStore()
  useMaterialLibrary()
  const tabbed = useTabStore((s) => s.tabs.length > 0)
  const u = wp.units
  const unit = u === 'in' ? 'in' : 'mm'
  const size = `${num(wp.widthMM, u)} × ${num(wp.heightMM, u)} × ${num(wp.thicknessMM, u)} ${unit}`
  const z0 = `Z0 ${wp.zOrigin === 'top' ? 'top' : 'bottom'}`
  const held = [tabbed && 'tabs', wp.bridges && 'holding strips', wp.doubleSided && 'two-sided', wp.tiling && 'tiled'].filter(Boolean).join(', ')
  return {
    stock: {
      tile: <span className="w-5 h-5 rounded flex-shrink-0" style={{ background: swatchFill(materialColors(wp.material).light) }} />,
      lines: [materialInfo(wp.material).label, size, `Origin ${ORIGIN_NAME[wp.origin].toLowerCase()} · ${z0}`],
    },
    job: {
      lines: [`Safe Z ${num(wp.safeHeightMM, u)} ${unit}`, `Auto Feeds ${wp.autoFeedEnabled ? 'on' : 'off'}`,
        held ? `Held by ${held}` : 'No hold-down set'],
    },
  }
}
