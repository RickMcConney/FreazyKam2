// What an operation will DO, under its form in the inspector (01 Design › Inspector): the
// tool, the feeds and speeds it will run at, the chip that makes, and how long and how deep
// the cut is. All read-only: the numbers come from the tool and the stock (cam/feeds), and
// change there — the Tool library, Setup — never here.
// TODO(redesign): feeds per operation (an override on one toolpath) is in the design but
// not in the app; see TODO-redesign.md.
import { useMemo } from 'react'
import { useToolpathStore, type AnyOperation, type MotionSegment } from '../store/toolpathStore'
import { useToolStore } from '../store/toolStore'
import { useWorkpieceStore, feedValue, feedUnit, lenValue } from '../store/workpieceStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useUIStore } from '../store/uiStore'
import { feedsForTool, aimChipLoad, toolChipCeilingMM, minChipLoad, CHIP_RUBBING_RATIO, CHIP_HEAVY_RATIO } from '../cam/feeds'
import { goSimulate } from '../sim/startSimulation'
import { useOpRunTimes } from './useOpRunTimes'
import { fmtMinSec } from './format'
import { Button, cx } from '../ui'
import { materialInfo, useMaterialLibrary } from '../store/materialStore'

const Section = ({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) => (
  <section className="px-4 py-3.5 border-t border-subtle flex flex-col gap-2.5">
    <div className="flex items-center gap-1.5">
      <h3 className="text-section uppercase text-tertiary">{title}</h3>
      <span className="flex-1" />{aside}
    </div>
    {children}
  </section>
)

// Setup lives in the Design step's right panel only, while this readout also shows in
// Toolpaths: from there, go to Design to open it. The inspector stays mounted across the two
// steps, so the operation's form stays open beside it.
function openSetup() {
  const ui = useUIStore.getState()
  if (ui.step !== 'design') ui.setStep('design')
  ui.setSetupPanelOpen(true)
}

function ReadField({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="flex-1 min-w-0 flex flex-col gap-1.5">
      <span className="text-[11px] text-secondary">{label}</span>
      <div className="h-[30px] flex items-center gap-1.5 px-2.5 rounded-md bg-app border border-default">
        <span className="font-mono text-[12px] text-primary tabular truncate">{value}</span>
        <span className="flex-1" />
        <span className="text-[11px] text-tertiary">{unit}</span>
      </div>
    </div>
  )
}

// The gauge's four bands, as the design draws them: a scale of its own, not status colours.
const GAUGE = { rubbing: '#7F1D1D', light: '#C2410C', sweet: '#16A34A', heavy: '#1D4ED8' }

/** Where the chip sits between rubbing and overloading the bit: four bands and a marker. */
function ChipGauge({ chipMM, aimMM, minMM, ratedMM, units }: { chipMM: number; aimMM: number; minMM: number; ratedMM?: number; units: 'mm' | 'in' }) {
  const lo = aimMM * CHIP_RUBBING_RATIO, hi = aimMM * CHIP_HEAVY_RATIO
  const top = Math.max(hi * 1.35, chipMM * 1.1)
  const at = (v: number) => `${Math.max(0, Math.min(100, (v / top) * 100))}%`
  const verdict = chipMM < lo ? ['rubbing', GAUGE.rubbing] : chipMM < aimMM * 0.9 ? ['light', GAUGE.light]
    : chipMM <= hi ? ['sweet spot', GAUGE.sweet] : ['heavy', GAUGE.heavy]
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

export default function OpReadouts({ opId }: { opId: string }) {
  useMaterialLibrary()   // the aim follows the material's numbers
  const op = useToolpathStore((s) => s.operations.find((o) => o.id === opId)) as AnyOperation | undefined
  const operations = useToolpathStore((s) => s.operations)
  const tools = useToolStore((s) => s.tools)
  const tool = tools.find((t) => t.id === op?.toolId)
  const wp = useWorkpieceStore()
  usePostProcessorStore((s) => s.activeId)   // feeds follow the machine's limits
  const times = useOpRunTimes(operations, tools)
  const geo = useMemo(() => measure(op?.segments ?? []), [op?.segments])
  if (!op || !tool) return null

  const feeds = feedsForTool(tool)
  const u = wp.units, ft = wp.feedTime
  const fu = feedUnit(u, ft)
  const isDrill = op.type === 'drill'
  const chip = feeds.rpm > 0 && tool.fluteCount > 0 ? feeds.xyFeedMmMin / (feeds.rpm * tool.fluteCount) : 0
  const ceiling = toolChipCeilingMM(tool)
  const aim = aimChipLoad(tool.type, tool.diameterMM, wp.material, wp.machineRigidity, ceiling)
  const minChip = minChipLoad(tool.type, tool.diameterMM, wp.material, ceiling)
  const stepDown = 'stepDownMM' in op ? (op as { stepDownMM: number }).stepDownMM : undefined
  const time = times.total.get(op.id)
  const badge = (
    <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-raised text-[11px] text-secondary">
      <span className={cx('w-1.5 h-1.5 rounded-full', wp.autoFeedEnabled ? 'bg-ok' : 'bg-tertiary')} />
      {wp.autoFeedEnabled ? `Auto · ${materialInfo(wp.material).label}` : 'From the tool'}
    </span>
  )

  return (
    <>
      <Section title="Feeds & speeds" aside={badge}>
        <div className="flex gap-2">
          <ReadField label="Feed" value={feedValue(feeds.xyFeedMmMin, u, ft)} unit={fu} />
          <ReadField label="Plunge" value={feedValue(feeds.plungeMmMin, u, ft)} unit={fu} />
        </div>
        <div className="flex gap-2">
          <ReadField label="Spindle" value={feeds.rpm.toLocaleString('en-US').replace(/,/g, ' ')} unit="rpm" />
          {stepDown !== undefined && !isDrill
            ? <ReadField label="Step down" value={lenValue(stepDown, u)} unit={u} />
            : <span className="flex-1" />}
        </div>
        {!isDrill && chip > 0 && <ChipGauge chipMM={chip} aimMM={aim} minMM={minChip} ratedMM={ceiling} units={u} />}
        <p className="text-[11px] text-tertiary">
          Worked out from the tool, the stock and the machine. Change them in the{' '}
          <button type="button" className="underline hover:text-primary" onClick={() => useUIStore.getState().openLibrary('tools')}>Tool library</button>{' '}or{' '}
          <button type="button" className="underline hover:text-primary" onClick={openSetup}>Setup</button>.
        </p>
      </Section>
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
      <div className="px-4 py-3 border-t border-subtle">
        <Button variant="secondary" className="w-full" onClick={goSimulate}
          title="Simulate the whole program">Simulate</Button>
        {/* TODO(redesign): "Simulate op" — simulate this operation alone — see TODO-redesign.md. */}
      </div>
    </>
  )
}
