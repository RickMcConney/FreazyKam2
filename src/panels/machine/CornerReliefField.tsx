import type { ReliefSetting } from '../../cam/cornerRelief'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { ToggleRow, StepoverField, noteCls } from './shared'

/** What the form holds: an operation's `cornerRelief`, with 'none' for absent. */
export type ReliefChoice = ReliefSetting

const LABELS: Record<ReliefChoice, string> = { none: 'None', dogbone: 'Dogbone', minimal: 'Minimal', tbone: 'T-bone' }

/**
 * CORNER RELIEF for a Pocket or a sided Profile: a dogbone, minimal dogbone or T-bone at every
 * corner the tool cannot reach (cam/cornerRelief). The drawing is not changed; the bones are
 * sized for the tool on every Generate.
 */
export function CornerReliefField({ id, value, shortPct, toolDiaMM, onChange, onShortPct }: {
  id: string
  value: ReliefChoice
  shortPct: number
  /** The tool that cuts the finished wall — the bones are its size. */
  toolDiaMM?: number
  onChange: (v: ReliefChoice) => void
  onShortPct: (v: number) => void
}) {
  const units = useWorkpieceStore((s) => s.units)
  const dia = toolDiaMM ?? 0
  return (
    <div>
      <ToggleRow label="Corner Relief" options={['none', 'dogbone', 'minimal', 'tbone'] as ReliefChoice[]}
        value={value} onChange={onChange} labels={LABELS} />
      {value === 'minimal' && (
        <div className="mt-1.5">
          <StepoverField id={id} label="Stop Short Of The Corner" percent={shortPct} onPercent={onShortPct}
            minPct={1} maxPct={25} step={1} toolDiaMM={dia} />
        </div>
      )}
      {value !== 'none' && (
        <p className={`${noteCls} mt-0.5`}>
          {value === 'dogbone' && <>A notch {dia > 0 ? `${fmtLen(dia, units, 2)} across ` : ''}at every corner the tool cannot reach, so a square-cornered part seats.</>}
          {value === 'minimal' && <>A smaller notch that stops {dia > 0 ? fmtLen((dia * shortPct) / 100, units, 2) : `${shortPct}% of the tool`} short of each corner. It shows less, but the part needs a slightly eased corner or a tap to seat.</>}
          {value === 'tbone' && <>The notch runs along the longer wall, past the end of the shorter one, so it stays out of the face of the joint.</>}
          {' '}Sized for the tool; the drawing does not change.
        </p>
      )}
    </div>
  )
}
