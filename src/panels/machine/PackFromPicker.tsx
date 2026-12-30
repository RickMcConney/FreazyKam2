// WHERE A NEST STARTS AND WHICH WAY IT FILLS, on a picture of the stock: a corner, an edge the
// parts stand centred on, or the middle, and a direction. The picture shows the choice: the parts, the first
// one lit when it has a corner of its own, and the offcut that is left. A place is picked by
// clicking that part of the board.

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, MoveHorizontal, MoveVertical } from 'lucide-react'
import type { PackStart } from '../../importers/svgImporter'

/** 'bottom' fills in rows, 'left' in columns (NestStamp packFrom). */
type PackFrom = 'left' | 'bottom'

// The board in thirds, row by row from the top.
const PLACES: readonly PackStart[] = [
  'top-left', 'top', 'top-right', 'left', 'centre', 'right', 'bottom-left', 'bottom', 'bottom-right',
]
const isRight = (s: PackStart) => s.endsWith('right')
const isTop = (s: PackStart) => s.startsWith('top')
/** Centred from side to side, or up and down. */
const midX = (s: PackStart) => s === 'top' || s === 'bottom' || s === 'centre'
const midY = (s: PackStart) => s === 'left' || s === 'right' || s === 'centre'

const placeName = (s: PackStart) => s === 'centre' ? 'In the middle' : midX(s) || midY(s) ? `Centred on the ${s}` : `Start ${s.replace('-', ' ')}`

/** What the choice does and leaves over, in a sentence each. */
export function packFromText(from: PackFrom, start: PackStart): string {
  if (start === 'centre') return `${from === 'left' ? 'Columns' : 'Rows'} in the middle of the stock. The offcut is a border all round.`
  const x = isRight(start) ? 'right' : 'left', y = isTop(start) ? 'top' : 'bottom'
  if (from === 'left') {
    return midX(start) ? `Columns from the ${y}, centred. The offcut is a strip on either side.`
      : `Columns along the ${x}, ${midY(start) ? 'centred' : `from the ${y}`}. The offcut is a strip on the ${isRight(start) ? 'left' : 'right'}.`
  }
  return midY(start) ? `Rows from the ${x}, centred. The offcut is a band above and below.`
    : `Rows along the ${y}, ${midX(start) ? 'centred' : `from the ${x}`}. The offcut is a band at the ${isTop(start) ? 'bottom' : 'top'}.`
}

// The parts of the picture as fractions of the board, packed in rows from the bottom left, in
// the order they are placed: along the row, across it, and their size both ways. Centred, the
// one that would fill the row to the end is left out, or there would be nothing to centre.
const PARTS = [
  [0, 0, 0.3, 0.27], [0.3, 0, 0.42, 0.27], [0, 0.27, 0.46, 0.24], [0.46, 0.27, 0.26, 0.24], [0.72, 0, 0.28, 0.27],
] as const
const CENTRED_LENGTH = 0.72, DEPTH = 0.51

const BOX = 102

export function PackFromPicker({ from, start, widthMM, heightMM, onChange }: {
  from: PackFrom
  start: PackStart
  widthMM: number
  heightMM: number
  onChange: (from: PackFrom, start: PackStart) => void
}) {
  // The stock's own proportions, kept from getting too thin to click a third of.
  const ratio = Math.min(1.4, Math.max(0.7, widthMM > 0 && heightMM > 0 ? widthMM / heightMM : 1))
  const w = Math.round(Math.min(BOX, BOX * ratio)), h = Math.round(w / ratio)
  const right = isRight(start), top = isTop(start), columns = from === 'left'
  const centred = midX(start) || midY(start)
  const parts = centred ? PARTS.slice(0, 4) : PARTS
  // How far the parts stand from the side they are packed from.
  const offX = midX(start) ? (1 - (columns ? DEPTH : CENTRED_LENGTH)) / 2 : 0
  const offY = midY(start) ? (1 - (columns ? CENTRED_LENGTH : DEPTH)) / 2 : 0
  const directions = [
    { value: 'bottom' as const, label: 'Horizontal', Arrow: midX(start) ? MoveHorizontal : right ? ArrowLeft : ArrowRight },
    { value: 'left' as const, label: 'Vertical', Arrow: midY(start) ? MoveVertical : top ? ArrowDown : ArrowUp },
  ]
  return (
    <div>
      <div className="block text-section uppercase text-tertiary mb-1">Pack From</div>
      <div className="flex items-center gap-3">
        <div role="group" aria-label="Where to start" className="flex-shrink-0 flex items-center" style={{ width: BOX + 2 }}>
          <div className="relative flex-shrink-0 rounded-[3px] bg-app border border-strong box-content overflow-hidden" style={{ width: w, height: h }}>
            {parts.map(([along, across, size, depth], i) => {
              const [x, y, pw, ph] = columns ? [across, along, depth, size] : [along, across, size, depth]
              return (
                <span key={i} aria-hidden className={`absolute rounded-[2px] transition-all duration-200 motion-reduce:transition-none ${i === 0 && !centred ? 'bg-tint-select-fg' : 'bg-tint-select-fg/30'}`}
                  style={{
                    left: (right ? 1 - offX - x - pw : offX + x) * w + 1.5, top: (top ? offY + y : 1 - offY - y - ph) * h + 1.5,
                    width: pw * w - 3, height: ph * h - 3,
                  }} />
              )
            })}
            <div className="absolute inset-0 grid grid-cols-3 grid-rows-3">
              {PLACES.map((s) => (
                <button key={s} type="button" aria-pressed={s === start} aria-label={placeName(s)} title={placeName(s)}
                  onClick={() => onChange(from, s)}
                  className="group relative focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-tint-select-fg">
                  {/* A mark at every place that can be picked. A picked corner has the first part. */}
                  {(s !== start || centred) && (
                    <span aria-hidden className={['absolute w-1.5 h-1.5 rounded-full transition-all',
                      s === start ? 'bg-tint-select-fg scale-150' : 'bg-tertiary group-hover:bg-tint-select-fg group-hover:scale-150',
                      midY(s) ? 'top-1/2 -translate-y-1/2' : isTop(s) ? 'top-1.5' : 'bottom-1.5',
                      midX(s) ? 'left-1/2 -translate-x-1/2' : isRight(s) ? 'right-1.5' : 'left-1.5'].join(' ')} />
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div role="group" aria-label="Fill direction" className="flex-1 min-w-0 flex flex-col gap-0.5 p-0.5 rounded-md bg-app border border-default">
          {directions.map(({ value, label, Arrow }) => (
            <button key={value} type="button" aria-pressed={from === value} onClick={() => onChange(value, start)}
              className={`flex items-center gap-1.5 px-2 h-[28px] text-label rounded-[5px] transition-colors ${from === value
                ? 'bg-hover text-primary font-semibold shadow-sm' : 'text-secondary hover:text-primary'}`}>
              <Arrow size={14} aria-hidden className="flex-shrink-0" />{label}
            </button>
          ))}
        </div>
      </div>
      <p className="text-label text-secondary normal-case mt-1.5">{packFromText(from, start)}</p>
    </div>
  )
}
