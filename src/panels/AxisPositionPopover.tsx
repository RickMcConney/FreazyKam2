// TYPE A POSITION for one axis, on its card at the top of the Machine step. Set says where the
// tool is now; Go moves it there. Enter does neither: one moves the zero and the other the
// machine, so each takes a click of its own.
import { useState } from 'react'
import { useMachineStore, goAxisLifts } from '../machine/machineStore'
import { useWorkpieceStore, fromMM, toMM, lenValue, stockZOffsetMM } from '../store/workpieceStore'
import { NumericInput } from '../components/NumericInput'
import { NUMERIC_HINT } from '../components/parseNumeric'
import type { Axis } from '../machine/fluidnc/jog'
import { Button, cx } from '../ui'
import { useLayer } from '../ui/layers'

export default function AxisPositionPopover({ axis, onClose }: { axis: Axis; onClose: () => void }) {
  const m = useMachineStore()
  const units = useWorkpieceStore((s) => s.units)
  const zOrigin = useWorkpieceStore((s) => s.zOrigin)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const rotary = useWorkpieceStore((s) => s.rotary)
  const i = axis === 'x' ? 0 : axis === 'y' ? 1 : 2
  // Where it stands as the box opens, and still the number if nothing is typed.
  const [mm, setMM] = useState(() => m.position.wpos[i])
  useLayer(true, 'popover', onClose)
  const A = axis.toUpperCase()
  const idle = m.link === 'connected' && m.position.state === 'Idle'
  const zeroed = m.zeroed[axis]
  const cuts = axis === 'z' && zeroed && mm < stockZOffsetMM({ zOrigin, thicknessMM, rotary }) - 1e-3
  const at = `${A}${+lenValue(mm, units, 3)}`
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div role="dialog" aria-label={`${A} position`} className={cx('absolute top-full mt-1 z-50 w-[232px] rounded-lg border border-default bg-raised shadow-lg p-3 space-y-2.5',
        // Z's card can be the last: to the left, or the column's edge cuts it off.
        axis === 'z' ? 'right-0' : 'left-0')}>
        <NumericInput value={fromMM(mm, units)} unit={units} step={units === 'in' ? 0.01 : 1} onChange={(v) => setMM(toMM(v, units))} title={NUMERIC_HINT}
          className="min-w-0 flex-1 h-8 px-2.5 rounded-md border border-default bg-app text-primary font-mono text-[13px] focus:outline-none focus:border-strong" />
        <div className="grid grid-cols-2 gap-2">
          <Button disabled={!idle} onClick={() => { m.setWork(axis, mm); onClose() }}
            title={`Nothing moves: the place it stands at now becomes work ${at}`}>Set</Button>
          <Button disabled={!idle || !zeroed} className={cx(cuts && '!border-warn')} onClick={() => { void m.goToAxis(axis, mm); onClose() }}
            title={!zeroed ? `Zero ${A} or Set it first` : `Move to work ${at}${goAxisLifts(axis) ? ', up to the safe height first' : ''}`}>Go</Button>
        </div>
        <p className={cx('text-label', cuts ? 'text-warn' : 'text-tertiary')}>
          {cuts ? 'Go ends below the stock surface.'
            : !zeroed ? `Set makes this spot ${at}. Go needs ${A} zeroed.`
            : `Set makes this spot ${at}. Go moves there.`}
        </p>
      </div>
    </>
  )
}
