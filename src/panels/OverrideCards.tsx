// Feed, spindle and rapid overrides — realtime, so they act mid-move on a running job.
// The percentages are the controller's own (the status report's `Ov:` field), not what was
// clicked, so a clamp at 10 % or 200 % reads true. The bar under each is an indicator of
// that reported value (10–200 %, a tick at 100 %), not a slider: the buttons set it.

import { useShallow } from 'zustand/react/shallow'
import { useMachineStore } from '../machine/machineStore'
import { useWorkpieceStore, fmtFeed, feedValue } from '../store/workpieceStore'
import { spindleInfo, spindleDialLabel, spindleHasDial, spindleSetByHand } from '../store/spindle'
import { cx } from '../ui'

const cardCls = 'flex-1 min-w-[220px] rounded-xl border border-subtle bg-raised px-4 py-3 flex flex-col gap-2'
const stepBtn = 'flex-1 h-7 rounded-md border border-default bg-app font-mono text-[11px] tabular-nums text-secondary hover:bg-hover hover:text-primary disabled:opacity-40 disabled:hover:bg-app disabled:hover:text-secondary'

/** 10–200 %, as the share of the bar it fills. */
const barShare = (pct: number) => Math.max(0, Math.min(1, (pct - 10) / 190))

export default function OverrideCards() {
  const m = useMachineStore(useShallow((s) => ({ link: s.link, position: s.position, job: s.job, overrideStep: s.overrideStep, override: s.override, rapidOverride: s.rapidOverride })))
  const units = useWorkpieceStore((s) => s.units)
  const ft = useWorkpieceStore((s) => s.feedTime)
  const spindleType = useWorkpieceStore((s) => s.spindleType)
  const customDialRpm = useWorkpieceStore((s) => s.customDialRpm)
  const connected = m.link === 'connected'
  const { ov, feed, spindle } = m.position

  // The status report's feed is the ACTUAL one, override included; what the program asked
  // for is that divided back out, shown beside it while the two differ.
  const feedLive = ov.feed !== 100 && feed > 0
    ? `${feedValue(feed / (ov.feed / 100), units, ft)} → ${fmtFeed(feed, units, ft)}`
    : fmtFeed(feed, units, ft)

  const head = (label: string, pct: number | null, live: string) => (
    <div className="flex items-baseline gap-2">
      <span className="text-section uppercase text-tertiary">{label}</span>
      <span className="flex-1 min-w-0 truncate text-right font-mono text-label text-tertiary tabular-nums" title={live}>{live}</span>
      {/* Changed reads in the selection tint, not amber: amber is Hold here, and 115 % is a
          choice, not a fault. */}
      {pct !== null && <span className={cx('text-[14px] leading-5 font-medium tabular-nums', pct !== 100 ? 'text-tint-select-fg' : 'text-primary')}>{pct}%</span>}
    </div>
  )

  const bar = (pct: number) => (
    <div className="relative h-1.5 rounded-full bg-app border border-subtle" aria-hidden>
      <div className="absolute inset-y-0 left-0 rounded-full bg-icon-strong/80" style={{ width: `${barShare(pct) * 100}%` }} />
      <div className="absolute -top-0.5 -bottom-0.5 w-px bg-strong" style={{ left: `${barShare(100) * 100}%` }} />
    </div>
  )

  const card = (kind: 'feed' | 'spindle', label: string, pct: number, live: string) => (
    <div className={cx(cardCls, !connected && 'opacity-50')}>
      {head(label, pct, live)}
      {bar(pct)}
      <div className="flex gap-1">
        {/* −10 and +10 go to the next multiple of 10; −1 and +1 fine-tune. */}
        <button className={stepBtn} disabled={!connected || pct <= 10} onClick={() => m.overrideStep(kind, -1)} title={`${label} down to the next 10 %`}>−10</button>
        <button className={stepBtn} disabled={!connected || pct <= 10} onClick={() => m.override(kind, 'minus1')} title={`${label} −1 %`}>−1</button>
        <button className={cx(stepBtn, 'font-sans')} disabled={!connected || pct === 100} onClick={() => m.override(kind, 'reset')} title="Back to 100 %">Reset</button>
        <button className={stepBtn} disabled={!connected || pct >= 200} onClick={() => m.override(kind, 'plus1')} title={`${label} +1 %`}>+1</button>
        <button className={stepBtn} disabled={!connected || pct >= 200} onClick={() => m.overrideStep(kind, 1)} title={`${label} up to the next 10 %`}>+10</button>
      </div>
    </div>
  )

  // A router set by its own dial ignores S, so a spindle override would change a number
  // nothing reads. Say instead what to turn the dial to for the speed the program asks
  // for — the thing an operator can act on mid-job.
  const byHand = spindleSetByHand(spindleType)
  // The reported speed includes any spindle override left over; the dial wants the program's S.
  const live = ov.spindle > 0 ? spindle / (ov.spindle / 100) : spindle
  // Before Start nothing has been asked for yet, but the loaded job says what it will ask:
  // its first speed shows, as the dial has to be set before the bit reaches the stock.
  const running = connected && (m.position.sd !== null || m.position.state === 'Hold')
  const upcoming = !running ? m.job?.preview.speeds[0]?.rpm ?? 0 : 0
  const asked = upcoming || live
  const dial = asked > 0 ? spindleDialLabel(spindleType, asked, customDialRpm) : null
  const spindleCard = byHand
    ? (
      <div className={cx(cardCls, !connected && 'opacity-50')}
        title={`${spindleInfo(spindleType).label}: its speed is set by hand, so a spindle override would do nothing. Change the spindle type in the machine profile if the controller drives it.`}>
        {head(spindleHasDial(spindleType) ? 'Router' : 'Spindle', null, upcoming ? 'set before Start' : 'set by hand')}
        <div className="flex-1 flex items-baseline gap-2">
          <span className="font-mono text-[20px] leading-6 font-semibold tabular-nums text-primary">
            {asked > 0 ? (dial ? `${dial[0].toUpperCase()}${dial.slice(1)}` : `${Math.round(asked)} rpm`) : '—'}
          </span>
          {asked > 0 && dial && <span className="font-mono text-label tabular-nums text-tertiary">{Math.round(asked).toLocaleString()} rpm</span>}
          {asked <= 0 && <span className="text-label text-tertiary">{running ? 'No speed asked for yet' : m.job ? 'The job names no speed' : 'Load a job to see its speed'}</span>}
        </div>
      </div>
    )
    : card('spindle', 'Spindle', ov.spindle, upcoming && !spindle ? `job starts at ${Math.round(upcoming).toLocaleString()} rpm` : `${Math.round(spindle).toLocaleString()} rpm`)

  return (
    <div className="flex flex-wrap gap-3 flex-shrink-0">
      {card('feed', 'Feed', ov.feed, feedLive)}
      {spindleCard}
      <div className={cx(cardCls, !connected && 'opacity-50')}>
        {head('Rapid', ov.rapid, '')}
        <div className="flex p-[3px] rounded-lg bg-app border border-subtle" role="radiogroup" aria-label="Rapid override">
          {([25, 50, 100] as const).map((pct) => (
            <button key={pct} role="radio" aria-checked={ov.rapid === pct} disabled={!connected} onClick={() => m.rapidOverride(pct)}
              className={cx('flex-1 h-6 rounded-md font-mono text-[11px] tabular-nums disabled:opacity-40',
                ov.rapid === pct ? 'bg-hover text-primary font-semibold' : 'text-tertiary hover:text-primary')}>
              {pct}%
            </button>
          ))}
        </div>
        <span className="text-label text-tertiary">Applies to G0 moves only</span>
      </div>
    </div>
  )
}
