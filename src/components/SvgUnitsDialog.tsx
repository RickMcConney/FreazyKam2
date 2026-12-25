import { useUIStore } from '../store/uiStore'
import { useWorkpieceStore, fmtLen } from '../store/workpieceStore'
import { answerSvgUnits, unitsPerInch } from '../io/importFile'
import { DEFAULT_PPI } from '../importers/svgImporter'
import { Modal } from '../ui'

// How big is this drawing? An SVG in pixels or bare numbers does not say, and a wrong guess cuts the
// part at the wrong size. Each answer shows the size it gives, which is how anyone can tell which is
// right. Driven by uiStore.pendingSvgImports, so the button and a drop both reach it.
const CHOICES = [
  { ppi: DEFAULT_PPI, label: '96 to the inch', hint: 'Inkscape, Figma, web graphics' },
  { ppi: 72, label: '72 to the inch', hint: 'Adobe Illustrator' },
  { ppi: unitsPerInch.mm, label: '1 unit = 1 mm', hint: 'CAD exports' },
  { ppi: unitsPerInch.in, label: '1 unit = 1 inch', hint: 'CAD exports' },
]

export default function SvgUnitsDialog() {
  const pending = useUIStore((s) => s.pendingSvgImports)
  const units = useWorkpieceStore((s) => s.units)
  const first = pending[0]
  if (!first) return null
  const size = (ppi: number) => [first.widthMM, first.heightMM].map((mm) => fmtLen(mm * DEFAULT_PPI / ppi, units, 1)).join(' × ')
  return (
    <Modal label="SVG size" onClose={() => answerSvgUnits(null)} backdropCloses={false} className="p-6 w-[420px]">
      <h3 className="text-base font-semibold text-primary mb-1">How big is this drawing?</h3>
      <p className="text-body text-tertiary mb-4 break-words">
        {first.name} doesn&apos;t say. Pick the size that looks right:
      </p>
      <div className="flex flex-col gap-2 mb-4">
        {CHOICES.map(({ ppi, label, hint }) => (
          <button key={label} type="button" onClick={() => answerSvgUnits(ppi)}
            className="flex items-center gap-3 px-3 py-2 rounded bg-raised hover:bg-tint-select-bg text-left transition-colors">
            <span className="flex-1 min-w-0 flex flex-col">
              <span className="text-body font-medium text-primary">{label}</span>
              <span className="text-label text-tertiary">{hint}</span>
            </span>
            <span className="font-mono text-label text-primary whitespace-nowrap">{size(ppi)}</span>
          </button>
        ))}
      </div>
      <button type="button" onClick={() => answerSvgUnits(null)}
        className="w-full text-body text-secondary hover:text-primary transition-colors">
        {pending.length > 1 ? `Skip this file (${pending.length - 1} more)` : 'Cancel'}
      </button>
    </Modal>
  )
}
