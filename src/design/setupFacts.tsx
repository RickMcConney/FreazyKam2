// THE STOCK and THE JOB as the app shows them in short: a tile, a name and the two or
// three facts about each that decide the cut. The project menu in the top bar shows them as
// two cards (components/ProjectMenu), each opening its settings.
import { ClipboardList, SlidersHorizontal } from 'lucide-react'
import { useWorkpieceStore, lenValue, type Material, type OriginPosition } from '../store/workpieceStore'
import { useTabStore } from '../store/tabStore'
import { materialInfo, materialColors, useMaterialLibrary } from '../store/materialStore'
import { helpAttr } from '../help/helpTopics'
import { cx } from '../ui'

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

// Two side by side: the tile, the name and the settings icon on one
// line, the facts under it, one short one per line. A fact too long for the card is cut off
// with an ellipsis; the tooltip has every line whole.
export type CardLine = string | { text: string; node: React.ReactNode }
export function SetupCard({ tile, title, lines, onClick, hint, help }: {
  tile: React.ReactNode; title: string; lines: CardLine[]; onClick: () => void; hint: string
  help: Parameters<typeof helpAttr>[0]
}) {
  return (
    <button type="button" onClick={onClick} title={[hint, ...lines.map((l) => typeof l === 'string' ? l : l.text)].join('\n')} {...helpAttr(help)}
      className="min-w-0 flex flex-col gap-0.5 p-2.5 rounded-lg bg-raised border border-subtle hover:border-default text-left">
      <span className="flex items-center gap-2 mb-0.5">
        {tile}
        <span className="flex-1 min-w-0 truncate text-body font-semibold text-primary">{title}</span>
        <SlidersHorizontal size={14} className="text-icon flex-shrink-0" />
      </span>
      {lines.map((l, i) => <span key={i} className={cx('text-label truncate', i === 0 ? 'text-secondary' : 'text-tertiary')}>{typeof l === 'string' ? l : l.node}</span>)}
    </button>
  )
}

// What the Stock and Job cards say, and the folded panel's hover cards with them: the name,
// a tile, and the two or three things about each that decide the cut.
export function useSetupFacts() {
  const wp = useWorkpieceStore()
  useMaterialLibrary()
  const tabbed = useTabStore((s) => s.tabs.length > 0)
  const u = wp.units
  const unit = u === 'in' ? 'in' : 'mm'
  const size = `${num(wp.widthMM, u)}×${num(wp.heightMM, u)}×${num(wp.thicknessMM, u)}${unit}`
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
