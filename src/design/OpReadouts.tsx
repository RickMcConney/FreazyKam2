// What an operation will DO, in its form above the path list (panels/machine OpSummary): the
// tool, the feeds and speeds it will run at, the chip that makes, and how long and how deep
// the cut is. The numbers come from the tool and the stock (cam/feeds) and change there; what
// is set HERE is this operation's override of them, dragged as a percentage or typed as the
// figure itself: one on the feed (the plunge goes with it), one on the spindle, and one on the
// plunge alone once a plunge has been typed. The step down is not repeated: the form's own field is where it is
// read and typed, and a second copy here showed the stored value, not the one being cut.
// A tool's feeds stand IN its box in the form (ToolSection `feedsOf`): one after the other at
// the foot, two tools' worth said nothing about which was which. The estimate is the foot's.
import { thousands } from '../thousands'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { batchOf, isSecondHalf, useToolpathStore, type AnyOperation, type MotionSegment } from '../store/toolpathStore'
import { useToolStore, type Tool } from '../store/toolStore'
import { NumericInput } from '../components/NumericInput'
import { useWorkpieceStore, feedValue, feedUnit, feedToMM, feedStep, lenValue } from '../store/workpieceStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useUIStore } from '../store/uiStore'
import { feedsForTool, percentFor, fmtPercent, spindlePercentRange, aimChipLoad, toolChipCeilingMM, minChipLoad, CHIP_RUBBING_RATIO, CHIP_HEAVY_RATIO } from '../cam/feeds'
import { useOpRunTimes } from './useOpRunTimes'
import { fmtMinSec } from './format'
import { cx } from '../ui'
import { materialInfo, useMaterialLibrary } from '../store/materialStore'

const Section = ({ title, aside, boxed, children }: { title: string; aside?: React.ReactNode; boxed?: boolean; children: React.ReactNode }) => (
  <section className={cx('border-t border-subtle flex flex-col gap-2.5', boxed ? '-mx-2 px-2 pt-2.5' : 'px-4 py-3.5')}>
    <div className="flex items-center gap-1.5">
      <h3 className="text-section uppercase text-tertiary">{title}</h3>
      <span className="flex-1" />{aside}
    </div>
    {children}
  </section>
)

// The feeds come from the machine profile (rigidity, max feed, spindle range): it is a sheet,
// so it opens over Design and Toolpaths alike, and the operation's form stays open under it.
const openMachineProfile = () => useUIStore.getState().setSheet('machine')

// The unit sits by the label, not in the box: three of these share one line of the sidebar.
/** A figure that can be typed over: what is typed becomes this operation's override, on Enter
 *  or on leaving the box. `80%` is taken as the override itself. */
function RateField({ label, value, unit, step, integer, title, onValue, onPercent }: {
  label: string; value: number; unit: string; step: number; integer?: boolean; title: string
  onValue: (v: number) => void
  onPercent: (pct: number) => void
}) {
  const id = useId()
  return (
    <div className="flex-1 min-w-0 flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[11px] text-secondary whitespace-nowrap">{label} <span className="text-[10px] text-tertiary">{unit}</span></label>
      <NumericInput id={id} value={value} onChange={(v) => { if (v > 0) onValue(v) }} step={step} integer={integer} live={false} steppers={false} title={title}
        onTypedUnit={(v, typed) => { if (typed !== '%') return false; if (v > 0) onPercent(v); return true }}
        className="w-full h-[30px] px-2 rounded-md bg-app border border-default focus:border-tint-select-fg font-mono text-[12px] text-primary tabular" />
    </div>
  )
}

// The gauge's four bands, as the design draws them: a scale of its own, not status colours.
const GAUGE = { rubbing: '#7F1D1D', light: '#C2410C', sweet: '#16A34A', heavy: '#1D4ED8' }

/** The gauge's word for a chip, and its band. */
function chipVerdict(chipMM: number, aimMM: number): [string, string] {
  return chipMM < aimMM * CHIP_RUBBING_RATIO ? ['rubbing', GAUGE.rubbing] : chipMM < aimMM * 0.9 ? ['light', GAUGE.light]
    : chipMM <= aimMM * CHIP_HEAVY_RATIO ? ['sweet spot', GAUGE.sweet] : ['heavy', GAUGE.heavy]
}

/** Where the chip sits between rubbing and overloading the bit: four bands and a marker. */
function ChipGauge({ chipMM, aimMM, minMM, ratedMM, units }: { chipMM: number; aimMM: number; minMM: number; ratedMM?: number; units: 'mm' | 'in' }) {
  const lo = aimMM * CHIP_RUBBING_RATIO, hi = aimMM * CHIP_HEAVY_RATIO
  const top = Math.max(hi * 1.35, chipMM * 1.1)
  const at = (v: number) => `${Math.max(0, Math.min(100, (v / top) * 100))}%`
  const verdict = chipVerdict(chipMM, aimMM)
  const fmt = (mm: number) => units === 'in' ? (mm / 25.4).toFixed(4) : mm.toFixed(3)
  return (
    <div className="flex flex-col gap-2 p-2.5 rounded-lg bg-raised">
      <div className="flex items-center gap-1.5">
        <span className="text-[11px] text-secondary">Chip load</span>
        <span className="flex-1" />
        <span className="font-mono text-[12px] text-primary tabular">{fmt(chipMM)} {units}</span>
        <span className="text-[11px] font-semibold" style={{ color: `color-mix(in srgb, ${verdict[1]} 70%, rgb(var(--text-primary)))` }}>{verdict[0]}</span>
      </div>
      <div className="relative h-2.5">
        <div className="absolute inset-x-0 top-[3px] h-1 flex rounded-sm overflow-hidden">
          <span style={{ width: at(lo), background: GAUGE.rubbing }} />
          <span className="ml-px" style={{ width: `calc(${at(aimMM * 0.9)} - ${at(lo)})`, background: GAUGE.light }} />
          <span className="ml-px" style={{ width: `calc(${at(hi)} - ${at(aimMM * 0.9)})`, background: GAUGE.sweet }} />
          <span className="ml-px flex-1" style={{ background: GAUGE.heavy }} />
        </div>
        <span className="absolute top-0 w-[3px] h-2.5 rounded-sm bg-primary -translate-x-1/2 ring-1 ring-panel" style={{ left: at(chipMM) }} />
      </div>
      <div className="flex font-mono text-[10px] text-tertiary">
        <span>{fmt(minMM)}</span><span className="flex-1" />
        {ratedMM !== undefined && <span>rated {fmt(ratedMM)} {units}</span>}
      </div>
    </div>
  )
}

/** Cutting length and the lowest point, from the generated moves. */
function measure(segments: MotionSegment[]): { lengthMM: number; deepestMM: number } {
  let length = 0, deepest = 0
  for (let i = 1; i < segments.length; i++) {
    const a = segments[i - 1], b = segments[i]
    if (b.toolChange) continue
    if (b.z < deepest) deepest = b.z
    if (b.rapid || b.travel) continue
    length += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)
  }
  return { lengthMM: length, deepestMM: -deepest }
}

const FEED_RANGE = { min: 50, max: 150 }

/** A percentage on what the tool would run at, catching at 100. The drag is
 *  shown live and written once, on release: one undo step, and one rebuild of the estimate. */
function OverrideSlider({ label, pct, range, onDraft, onCommit, onReset, resetTitle }: {
  label: string; pct: number; range: { min: number; max: number }
  onDraft: (pct: number) => void
  onCommit: (pct: number) => void
  /** What the arrow does, when it is not "back to 100". */
  onReset?: () => void
  resetTitle?: string
}) {
  const latest = useRef(pct)
  latest.current = pct
  return (
    <div className="flex items-center gap-2 h-6">
      <span className="w-[52px] flex-shrink-0 text-[11px] text-secondary">{label}</span>
      <input type="range" min={range.min} max={range.max} step={1} value={pct} disabled={range.min === range.max}
        aria-label={`${label} override`} aria-valuetext={fmtPercent(pct)} title={`${range.min} – ${range.max} %`}
        className="flex-1 min-w-0"
        onChange={(e) => {
          // A drag catches at 100; the arrow keys, a step at a time, do not.
          const v = Number(e.target.value)
          latest.current = Math.abs(v - 100) <= 2 && Math.abs(v - latest.current) > 1 ? 100 : v
          onDraft(latest.current)
        }}
        onPointerUp={() => onCommit(latest.current)}
        onKeyUp={() => onCommit(latest.current)}
        onBlur={() => onCommit(latest.current)} />
      <span className={cx('w-[52px] text-right whitespace-nowrap font-mono text-[12px] tabular', pct === 100 ? 'text-tertiary' : 'text-primary font-semibold')}>{fmtPercent(pct)}</span>
      <button type="button" onClick={onReset ?? (() => onCommit(100))} title={resetTitle ?? `Back to 100 % ${label.toLowerCase()}`} aria-label={`Reset ${label.toLowerCase()} override`}
        className={cx('flex-shrink-0 text-icon hover:text-primary', pct === 100 && !onReset && 'invisible')}>
        <RotateCcw size={12} />
      </button>
    </div>
  )
}

type Draft = { feedPercent?: number; spindlePercent?: number; plungePercent?: number }

/** The operations an override set on `op` is written to: those its Generate made that cut the
 *  same half with the same tool. By half too: both halves of a pocket or an inlay may be cut
 *  with one bit, and slowing the finish must not slow the clearing. */
export function overrideReaches(op: AnyOperation, operations: AnyOperation[]): AnyOperation[] {
  const half = (o: AnyOperation) => (o.type === 'inlay' ? o.phase : isSecondHalf(o))
  return batchOf(op, operations).filter((o) => o.toolId === op.toolId && half(o) === half(op))
}

/** What a tool runs at under an override, the chip that makes, and where a limit cuts it short. */
function feedsOf(tool: Tool, over: Draft, wp: ReturnType<typeof useWorkpieceStore.getState>) {
  const { feedPercent = 100, spindlePercent = 100, plungePercent } = over
  const plain = feedsForTool(tool)
  const feeds = feedsForTool(tool, { feedPercent, spindlePercent, plungePercent })
  const chip = feeds.rpm > 0 && tool.fluteCount > 0 ? feeds.xyFeedMmMin / (feeds.rpm * tool.fluteCount) : 0
  const ceiling = toolChipCeilingMM(tool)
  const aim = aimChipLoad(tool.type, tool.diameterMM, wp.material, wp.machineRigidity, ceiling)
  const overridden = feedPercent !== 100 || spindlePercent !== 100 || plungePercent !== undefined
  // Where the machine stops the factor short, say so: the slider alone would claim it. The
  // spindle's slider ends at its limits, so that one shows only for a speed typed past them, or
  // when they (or the speed 100 % stands for) have changed since the override was set.
  const askedRpm = plain.rpm * spindlePercent / 100
  const limits: string[] = []
  if (spindlePercent !== 100 && Math.abs(askedRpm - feeds.rpm) > 1) {
    limits.push(`Spindle held at the machine's ${askedRpm < feeds.rpm ? 'slowest' : 'fastest'}, ${thousands(feeds.rpm)} rpm.`)
  }
  if (plain.xyFeedMmMin * feedPercent / 100 - feeds.xyFeedMmMin > 1) limits.push("Feed held at the machine's max feed rate.")
  if (plain.plungeMmMin * (plungePercent ?? feedPercent) / 100 - feeds.plungeMmMin > 1) limits.push("Plunge held at the machine's Z max rate.")
  return { plain, feeds, chip, ceiling, aim, overridden, limits }
}

/** A closed tool box's line of them: the feed and the speed, blue when overridden, and a word
 *  when the chip rubs or overloads the bit or a limit holds them, which closing must not hide. */
export function FeedsLine({ op, tool, roughing }: { op: AnyOperation; tool: Tool; roughing?: boolean }) {
  useMaterialLibrary()
  usePostProcessorStore((s) => s.activeId)
  const wp = useWorkpieceStore()
  const { feeds, chip, aim, overridden, limits } = feedsOf(tool, overrideIn(op, roughing), wp)
  const word = chip > 0 && op.type !== 'drill' ? chipVerdict(chip, aim)[0] : ''
  const warn = [word === 'rubbing' || word === 'heavy' ? `${word} chip` : '', limits.length ? 'held by the machine' : ''].filter(Boolean).join(', ')
  return (
    <span className="block text-body leading-snug text-secondary" title={limits.join(' ') || undefined}>
      <span className={overridden ? 'text-tint-select-fg' : ''}>
        {feedValue(feeds.xyFeedMmMin, wp.units, wp.feedTime)} {feedUnit(wp.units, wp.feedTime)} · {thousands(feeds.rpm)} rpm
      </span>
      {warn && <span className="text-warn"> · {warn}</span>}
    </span>
  )
}

/** The override the box edits: a 3D Profile's roughing bit has one of its own. */
const overrideIn = (op: AnyOperation, roughing?: boolean): Draft => (roughing && op.type === 'profile3d' ? op.roughingFeeds ?? {} : op)

/** One tool's feeds, with this operation's override of them, inside that tool's box.
 *  `roughing`: a 3D Profile's roughing bit. `follows`: the box the override is set in, when the
 *  SAME bit does both passes: one override covers both, so here it is only shown. */
export function FeedsSection({ op, tool, roughing, follows }: { op: AnyOperation; tool: Tool; roughing?: boolean; follows?: string }) {
  useMaterialLibrary()   // the aim follows the material's numbers
  usePostProcessorStore((s) => s.activeId)   // feeds follow the machine's limits
  const wp = useWorkpieceStore()
  const [draft, setDraft] = useState<Draft>({})
  useEffect(() => setDraft({}), [op.id])
  const u = wp.units, ft = wp.feedTime
  const fu = feedUnit(u, ft)
  const set = overrideIn(op, roughing)
  const feedPercent = draft.feedPercent ?? set.feedPercent ?? 100
  const spindlePercent = draft.spindlePercent ?? set.spindlePercent ?? 100
  // Absent: the plunge goes with the feed.
  const plungePercent = draft.plungePercent ?? set.plungePercent
  const { plain, feeds, chip, ceiling, aim, overridden, limits } = feedsOf(tool, { feedPercent, spindlePercent, plungePercent }, wp)
  const isDrill = op.type === 'drill'
  const minChip = minChipLoad(tool.type, tool.diameterMM, wp.material, ceiling)

  // Written to every operation this Generate made that cuts with this half's tool, as the
  // form's own settings are. 100 is stored as nothing: no override.
  // (A plunge kept at 100 while the feed is overridden is not the same as going with it.)
  const commit = (key: keyof Draft, pct: number | undefined) => {
    setDraft((d) => ({ ...d, [key]: undefined }))
    const value = pct === 100 && (key !== 'plungePercent' || feedPercent === 100) ? undefined : pct
    const { operations, updateOperations } = useToolpathStore.getState()
    const live = operations.find((o) => o.id === op.id)
    if (!live) return
    const same = overrideReaches(live, operations)
    if (same.every((o) => overrideIn(o, roughing)[key] === value)) return
    updateOperations(same.map((o) => ({ id: o.id, updates: (roughing
      ? { roughingFeeds: { ...overrideIn(o, true), [key]: value } } : { [key]: value }) as Partial<AnyOperation> })))
  }

  // How far off the plain figure a typed one may be and still be the number that is on screen.
  const shownMM = (mm: number) => Math.abs(feedToMM(Number(feedValue(mm, u, ft)), u, ft) - mm) + 1e-6

  const badge = (
    <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-raised text-[11px] text-secondary">
      <span className={cx('w-1.5 h-1.5 rounded-full', overridden ? 'bg-warn' : wp.autoFeedEnabled ? 'bg-ok' : 'bg-tertiary')} />
      {overridden ? 'Overridden' : wp.autoFeedEnabled ? `Auto · ${materialInfo(wp.material).label}` : 'From the tool'}
    </span>
  )
  const gauge = !isDrill && chip > 0 && <ChipGauge chipMM={chip} aimMM={aim} minMM={minChip} ratedMM={ceiling} units={u} />
  if (follows) return (
    <Section title="Feeds & speeds" aside={badge} boxed>
      <div className="flex gap-2">
        {([['Feed', fu, feedValue(feeds.xyFeedMmMin, u, ft)], ['Plunge', fu, feedValue(feeds.plungeMmMin, u, ft)], ['Spindle', 'rpm', thousands(feeds.rpm)]]).map(([label, unit, v]) => (
          <div key={label} className="flex-1 min-w-0 flex flex-col gap-0.5">
            <span className="text-[11px] text-secondary whitespace-nowrap">{label} <span className="text-[10px] text-tertiary">{unit}</span></span>
            <span className="font-mono text-[12px] text-primary tabular">{v}</span>
          </div>
        ))}
      </div>
      {limits.map((l) => <p key={l} className="text-[11px] text-warn">{l}</p>)}
      {gauge}
      <p className="text-[11px] text-tertiary">
        The same bit cuts both passes, at one feed and speed. Change them under {follows}.
      </p>
    </Section>
  )
  return (
    <Section title="Feeds & speeds" aside={badge} boxed>
      <div className="flex gap-2">
        <RateField label="Feed" unit={fu} value={Number(feedValue(feeds.xyFeedMmMin, u, ft))} step={feedStep(50, u, ft)}
          title={`Type a feed for this toolpath. The plunge goes with it. Without an override: ${feedValue(plain.xyFeedMmMin, u, ft)} ${fu}`}
          onValue={(v) => commit('feedPercent', percentFor(feedToMM(v, u, ft), plain.xyFeedMmMin, shownMM(plain.xyFeedMmMin)))}
          onPercent={(p) => commit('feedPercent', p)} />
        <RateField label="Plunge" unit={fu} value={Number(feedValue(feeds.plungeMmMin, u, ft))} step={feedStep(20, u, ft)}
          title={`Type a plunge for this toolpath; the feed stays. Without an override: ${feedValue(plain.plungeMmMin, u, ft)} ${fu}`}
          onValue={(v) => commit('plungePercent', percentFor(feedToMM(v, u, ft), plain.plungeMmMin, shownMM(plain.plungeMmMin)))}
          onPercent={(p) => commit('plungePercent', p)} />
        <RateField label="Spindle" unit="rpm" value={feeds.rpm} step={100} integer
          title={`Type a speed for this toolpath. Without an override: ${thousands(plain.rpm)} rpm`}
          onValue={(v) => commit('spindlePercent', percentFor(v, plain.rpm))}
          onPercent={(p) => commit('spindlePercent', p)} />
      </div>
      <div className="flex flex-col">
        <OverrideSlider label="Feed" pct={feedPercent} range={FEED_RANGE}
          onDraft={(v) => setDraft((d) => ({ ...d, feedPercent: v }))} onCommit={(v) => commit('feedPercent', v)} />
        {plungePercent !== undefined && (
          <OverrideSlider label="Plunge" pct={plungePercent} range={FEED_RANGE}
            onDraft={(v) => setDraft((d) => ({ ...d, plungePercent: v }))} onCommit={(v) => commit('plungePercent', v)}
            onReset={() => commit('plungePercent', undefined)} resetTitle="Back to going with the feed" />
        )}
        <OverrideSlider label="Spindle" pct={spindlePercent} range={spindlePercentRange(tool)}
          onDraft={(v) => setDraft((d) => ({ ...d, spindlePercent: v }))} onCommit={(v) => commit('spindlePercent', v)} />
      </div>
      {limits.map((l) => <p key={l} className="text-[11px] text-warn">{l}</p>)}
      {gauge}
      <p className="text-[11px] text-tertiary">
        These change this toolpath only. 100 % is worked out from the{' '}
        <button type="button" className="underline hover:text-primary" onClick={() => useUIStore.getState().openLibrary('tools')}>tool</button>, the stock and the{' '}
        <button type="button" className="underline hover:text-primary" onClick={openMachineProfile}>machine</button>.
      </p>
    </Section>
  )
}

/** The foot of the form: how long and how deep the cut is. */
export default function OpReadouts({ opId }: { opId: string }) {
  const op = useToolpathStore((s) => s.operations.find((o) => o.id === opId)) as AnyOperation | undefined
  const operations = useToolpathStore((s) => s.operations)
  const tools = useToolStore((s) => s.tools)
  const tool = tools.find((t) => t.id === op?.toolId)
  const wp = useWorkpieceStore()
  const times = useOpRunTimes(operations, tools)
  const geo = useMemo(() => measure(op?.segments ?? []), [op?.segments])
  if (!op || !tool) return null

  const u = wp.units
  const time = times.total.get(op.id)

  return (
    <Section title="Estimate">
      {[
        ['Cut time', time !== undefined ? fmtMinSec(time) : '—'],
        ['Path length', geo.lengthMM >= 1000 ? `${(geo.lengthMM / 1000).toFixed(2)} m` : `${lenValue(geo.lengthMM, u, 0)} ${u}`],
        ['Deepest cut', `${lenValue(geo.deepestMM, u)} ${u}`],
      ].map(([k, v]) => (
        <div key={k} className="flex items-center">
          <span className="text-label text-secondary">{k}</span><span className="flex-1" />
          <span className="font-mono text-[12px] text-primary tabular">{v}</span>
        </div>
      ))}
    </Section>
  )
}
