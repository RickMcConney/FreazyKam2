// THE STOCK and THE JOB as the app shows them in short: a tile and the two or three facts
// about each that decide the cut. The project's button in the top bar shows the stock's
// swatch, its material and size in the tooltip (components/ProjectSettings).
import { ClipboardList } from 'lucide-react'
import { useWorkpieceStore, lenValue, type Material, type OriginPosition } from '../store/workpieceStore'
import { useTabStore } from '../store/tabStore'
import { materialInfo, materialColors, useMaterialLibrary } from '../store/materialStore'

const ORIGIN_LABEL: Record<OriginPosition, string> = {
  'top-left': 'top left', 'top-center': 'top centre', 'top-right': 'top right',
  'mid-left': 'left middle', center: 'centre', 'mid-right': 'right middle',
  'bottom-left': 'bottom left', 'bottom-center': 'bottom centre', 'bottom-right': 'bottom right',
}

// The material swatch: the colour the stock has elsewhere in the app (materialColors), as a
// two-stop gradient — a light face over a darker edge.
const swatchOf = (m: Material) => {
  const c = materialColors(m).light
  return `linear-gradient(${c}, color-mix(in srgb, ${c} 78%, black))`
}

// The origin as a picture: the stock as a small outline, a dot where its origin is.
function OriginGlyph({ origin }: { origin: OriginPosition }) {
  const [v, h] = origin === 'center' ? ['mid', 'center'] : origin.split('-')
  const left = h === 'left' ? '0%' : h === 'right' ? '100%' : '50%'
  const top = v === 'top' ? '0%' : v === 'bottom' ? '100%' : '50%'
  return (
    <span className="relative inline-block w-[14px] h-[10px] rounded-[2px] border border-strong" aria-label={`origin ${ORIGIN_LABEL[origin]}`}>
      <span className="absolute w-[5px] h-[5px] rounded-full bg-primary -translate-x-1/2 -translate-y-1/2" style={{ left, top }} />
    </span>
  )
}

/** A length without its unit and without trailing zeros: 100, 3.5, 0.25. */
const num = (mm: number, u: 'mm' | 'in') => String(Number(lenValue(mm, u, 2)))

/** A fact: plain text, or a picture with the text it stands for (the tooltip's). */
export type CardLine = string | { text: string; node: React.ReactNode }

// What is said about the Stock and the Job: a tile, and the two or three things about each
// that decide the cut.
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
      tile: <span className="w-5 h-5 rounded flex-shrink-0" style={{ background: swatchOf(wp.material) }} />,
      lines: [materialInfo(wp.material).label, size, {
        text: `Origin ${ORIGIN_LABEL[wp.origin]} · ${z0}`,
        node: <span className="inline-flex items-center gap-1.5">Origin <OriginGlyph origin={wp.origin} /> <span>· {z0}</span></span>,
      }] as CardLine[],
    },
    job: {
      tile: <span className="w-5 h-5 flex items-center justify-center flex-shrink-0 text-icon"><ClipboardList size={18} /></span>,
      lines: [`Safe Z ${num(wp.safeHeightMM, u)} ${unit}`, `Auto Feeds ${wp.autoFeedEnabled ? 'on' : 'off'}`,
        held ? `Held by ${held}` : 'No hold-down set'] as CardLine[],
    },
  }
}
