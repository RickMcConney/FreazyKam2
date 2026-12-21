// THE SIMULATE PANEL (03 Simulate › right): what the simulation is doing and what it found.
// The operation at the playhead (its feeds as the machine runs them, and the chip load),
// the program as a list to jump through, the checks, and on to the machine.
import { useMemo } from 'react'
import { Wrench, ArrowLeft, CircleCheck, Circle, CirclePlay, Loader2, TriangleAlert, X, Play } from 'lucide-react'
import { useSimStore } from '../store/simStore'
import { useUIStore } from '../store/uiStore'
import { useToolStore } from '../store/toolStore'
import { useTabStore } from '../store/tabStore'
import { useWorkpieceStore, feedValue, feedUnit, lenValue } from '../store/workpieceStore'
import { usePathsStore } from '../store/pathsStore'
import { useToolpathStore } from '../store/toolpathStore'
import { holdStatus, stripHeldIds } from '../tools/holdStatus'
import { findOffStock } from '../sim/offStock'
import { originWorldXY } from '../canvas/layers/WorkpieceLayer'
import { spindleDialLabel } from '../store/spindle'
import { useMachineStore } from '../machine/machineStore'
import { closeSimulation } from '../sim/closeSimulation'
import { hasSimulatableToolpaths, startSimulation } from '../sim/startSimulation'
import { useSimInstant, progFz, type CHIP_STATUS } from '../sim/simInstant'
import { useSimOps, opAt, type SimOp } from '../sim/simOps'
import { opColor } from '../colors'
import { compactOpName, fmtMinSec } from './format'
import { opSummary, toolChangeHow, type ProgramCtx } from './programChecks'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { helpAttr } from '../help/helpTopics'
import { Button, IconButton, Menu, cx } from '../ui'
import { floatCls } from './CanvasBars'
import type { Sim3dView } from '../store/uiStore'
import { Ellipsis } from 'lucide-react'

/** m:ss, or h:mm:ss past the hour. */
function clockOf(s: number): string {
  const t = Math.max(0, Math.floor(s))
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

const thousands = (n: number) => Math.round(n).toLocaleString('en-US').replace(/,/g, ' ')

function Badge({ tone, children }: { tone: 'ok' | 'live' | 'idle'; children: React.ReactNode }) {
  return (
    <span className={cx('flex items-center gap-1.5 h-6 px-2 rounded-full text-label font-medium',
      tone === 'ok' ? 'bg-tint-ok-bg text-tint-ok-text' : tone === 'live' ? 'bg-tint-select-bg text-tint-select-fg' : 'bg-hover text-secondary')}>
      <span className={cx('w-1.5 h-1.5 rounded-full', tone === 'ok' ? 'bg-ok' : tone === 'live' ? 'bg-tint-select-fg' : 'bg-tertiary')} />
      {children}
    </span>
  )
}

// The chip verdict in the card's one-line box: a word each.
const CHIP_WORD: Record<keyof typeof CHIP_STATUS, string> = { rubbing: 'rubbing', good: 'sweet spot', heavy: 'too large', none: 'not cutting' }

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-label text-tertiary">{label}</div>
      <div className="font-mono text-[12px] text-primary truncate">{children}</div>
    </div>
  )
}

/** The operation at the playhead: how far through, and how it is cutting right now. */
function OperationCard({ sim, finished }: { sim: SimOp; finished: boolean }) {
  const now = useSimInstant()
  const elapsed = useSimStore((s) => s.elapsedTimeS)
  const segments = useSimStore((s) => s.segments)
  const tools = useToolStore((s) => s.tools)
  const tabs = useTabStore((s) => s.tabs)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const spindleType = useWorkpieceStore((s) => s.spindleType)
  const customDialRpm = useWorkpieceStore((s) => s.customDialRpm)
  const ft = useWorkpieceStore((s) => s.feedTime)
  const op = sim.op
  const tool = op ? tools.find((t) => t.id === op.toolId) : undefined
  const color = op ? opColor(op) : 'rgb(var(--text-secondary))'
  const ctx: ProgramCtx = { thicknessMM, units: now.units, tabsOn: (id) => tabs.reduce((n, t) => n + (t.pathId === id ? 1 : 0), 0) }
  // The deepest the operation goes, from its own moves.
  const maxDepth = useMemo(() => {
    let z = 0
    for (const s of segments) if (s.startTimeS >= sim.startS && s.startTimeS < sim.endS && s.z < z) z = s.z
    return -z
  }, [segments, sim.startS, sim.endS])
  const dur = sim.endS - sim.startS
  const through = dur > 0 ? Math.max(0, Math.min(1, (elapsed - sim.startS) / dur)) : 1
  const depthNow = now.pos ? Math.max(0, -now.pos.z) : 0
  const len = (mm: number) => (now.inch ? (mm / 25.4).toFixed(3) : mm.toFixed(2))
  const dial = spindleDialLabel(spindleType, now.spindleRpm, customDialRpm)
  const feed = now.curSeg && !now.curSeg.rapid ? now.curSeg.feedRateMmMin : 0

  return (
    <section className="px-4 py-3.5 border-b border-subtle">
      <div className="text-section uppercase text-tertiary mb-2">{finished ? 'Last operation' : 'Operation'}</div>
      <div className="rounded-lg bg-raised border border-subtle p-3 space-y-3">
        <div className="flex items-start gap-2">
          <span className="w-2 h-2 rounded-full flex-shrink-0 mt-1.5" style={{ background: color }} />
          <div className="flex-1 min-w-0">
            <div className="truncate text-body font-semibold text-primary">{op ? compactOpName(op, tool) : 'Program'}</div>
            {op && <div className="truncate text-label text-tertiary">{opSummary(op, ctx)}</div>}
          </div>
        </div>
        <div className="h-1 rounded-full overflow-hidden" style={{ background: `color-mix(in srgb, ${color} 25%, transparent)` }}>
          <div className="h-full rounded-full" style={{ width: `${through * 100}%`, background: color }} />
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
          <Stat label="Spindle">{now.spindleRpm > 0 ? `${thousands(now.spindleRpm)} rpm${dial ? ` · ${dial}` : ''}` : '—'}</Stat>
          <Stat label="Feed">{feed > 0 ? `${thousands(Number(feedValue(feed, now.units, ft)))} ${feedUnit(now.units, ft)}` : now.curSeg?.rapid ? 'rapid' : '—'}</Stat>
          <Stat label="Depth">{len(depthNow)} / {len(maxDepth)} {now.units}</Stat>
          <Stat label="Tool">{tool?.name ?? '—'}</Stat>
        </div>
        {/* Judged only on steady side-cutting; '—' between cuts rather than a stale verdict.
            ONE LINE, ALWAYS: every part keeps to its own line and the verdict is a short word
            (the full one in the tooltip). The long verdict ("rubbing · too hot") wrapped the
            label and the number onto two lines inside the fixed-height box, and the row
            jumped each time playback went between cutting and not. */}
        <div className="flex items-center gap-2 h-8 px-2.5 rounded-md bg-app border border-subtle font-mono text-[12px] whitespace-nowrap overflow-hidden"
          title={[now.chip.label, now.targetFz > 0 ? `aim ${progFz(now.targetFz, now.inch)} ${now.units} per tooth` : ''].filter(Boolean).join(' — ') || undefined}>
          <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: now.chip.color }} />
          <span className="text-secondary flex-shrink-0">Chip load</span>
          <span className="text-primary tabular-nums flex-shrink-0">{now.actualFz !== null ? `${progFz(now.actualFz, now.inch)} ${now.units}` : '—'}</span>
          <span className="flex-1" />
          <span className="font-sans text-label truncate min-w-0" style={{ color: now.chip.color }}>{CHIP_WORD[now.status]}</span>
        </div>
      </div>
    </section>
  )
}

function ProgramList({ ops, cur, finished }: { ops: SimOp[]; cur: number; finished: boolean }) {
  const tools = useToolStore((s) => s.tools)
  const seek = useSimStore((s) => s.seekToTime)
  const done = finished ? ops.length : Math.max(0, cur)
  return (
    <section className="px-4 py-3.5 border-b border-subtle">
      <div className="flex items-center mb-1.5">
        <span className="flex-1 text-section uppercase text-tertiary">Program</span>
        <span className="font-mono text-label text-tertiary">{done} of {ops.length}</span>
      </div>
      {ops.map((o, i) => {
        const state = finished || i < cur ? 'done' : i === cur ? 'now' : 'next'
        const color = o.op ? opColor(o.op) : 'rgb(var(--text-secondary))'
        return (
          <button key={o.opId + i} onClick={() => seek(o.startS)} title="Go to the start of this operation"
            className={cx('w-full flex items-center gap-2.5 h-8 px-1.5 -mx-1.5 rounded-md text-left hover:bg-hover',
              state === 'now' && 'bg-hover')}>
            {state === 'done' ? <CircleCheck size={15} className="text-icon flex-shrink-0" />
              : state === 'now' ? <CirclePlay size={15} className="flex-shrink-0" style={{ color }} />
              : <Circle size={15} className="text-tertiary flex-shrink-0" />}
            <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: color }} />
            <span className={cx('flex-1 min-w-0 truncate text-body', state === 'next' ? 'text-secondary' : 'text-primary')}>
              {o.op ? compactOpName(o.op, tools.find((t) => t.id === o.op!.toolId)) : 'Removed operation'}
            </span>
            <span className="font-mono text-[12px] text-tertiary tabular">{fmtMinSec(o.endS - o.startS)}</span>
          </button>
        )
      })}
    </section>
  )
}

function Checks() {
  const elapsed = useSimStore((s) => s.elapsedTimeS)
  const segments = useSimStore((s) => s.segments)
  const how = toolChangeHow(usePostProcessorStore((s) => s.profiles.find((p) => p.id === s.activeId)?.toolChangeGcode ?? ''))
  const checked = useSimStore((s) => s.rapidChecked)
  const gouges = useSimStore((s) => s.rapidGouges)
  const toolStarts = useSimStore((s) => s.toolStarts)
  const changes = Math.max(0, toolStarts.length - 1)
  const changeText = `${changes} tool change${changes === 1 ? '' : 's'}`
  // The next tool change ahead of the playhead: what the operator will have to do, and when.
  const next = toolStarts.slice(1).map((t) => ({ ...t, at: segments[t.segIdx]?.startTimeS ?? 0 })).find((t) => t.at > elapsed + 1e-6)
  const offStock = useOffStock()
  const loose = useLooseParts()
  const units = useWorkpieceStore((s) => s.units)
  const len = (mm: number) => `${lenValue(mm, units)} ${units}`
  const problems = offStock.length + loose.length + (checked ? gouges.length : 0)
  return (
    <section className="px-4 py-3.5">
      <div className="text-section uppercase text-tertiary mb-2">Checks</div>
      {next && (
        <button onClick={() => useSimStore.getState().seekToTime(next.at)} title="Go to this tool change"
          className="w-full mb-2 flex items-start gap-2.5 rounded-lg border border-subtle bg-raised p-3 text-left hover:bg-hover">
          <Wrench size={15} className="text-warn flex-shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="text-body font-semibold text-primary">Tool change at {clockOf(next.at)}</div>
            <div className="text-label text-secondary">
              {how.manual ? `Swap to the ${next.name}: ${how.short}.` : `The machine changes to the ${next.name} itself.`}
            </div>
          </div>
        </button>
      )}
      {offStock.length > 0 && (
        <div className="mb-2 flex items-start gap-2.5 rounded-lg border border-warn/40 bg-warn/10 p-3">
          <TriangleAlert size={15} className="text-warn flex-shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="text-body font-semibold text-primary">
              Cuts past the stock edge {offStock.length === 1 ? 'in 1 place' : `in ${offStock.length} places`}
            </div>
            <div className="text-label text-secondary">The whole bit leaves the stock, so that part of the cut is in air: a part off the stock, or stock set too small.</div>
            <div className="mt-1.5 flex flex-col gap-0.5">
              {[...offStock].sort((a, b) => b.overMM - a.overMM).slice(0, 3).map((r) => (
                <button key={r.segIdx} type="button" title="Go to this cut"
                  onClick={() => useSimStore.getState().seekToTime(segments[r.segIdx]?.startTimeS ?? 0)}
                  className="text-left text-label text-primary hover:underline tabular-nums">
                  Line {r.lineIdx + 1} · {len(r.overMM)} past the edge
                </button>
              ))}
              {offStock.length > 3 && <span className="text-label text-tertiary">+{offStock.length - 3} more</span>}
            </div>
          </div>
        </div>
      )}
      {loose.length > 0 && (
        <div className="mb-2 flex items-start gap-2.5 rounded-lg border border-warn/40 bg-warn/10 p-3">
          <TriangleAlert size={15} className="text-warn flex-shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="text-body font-semibold text-primary">
              {loose.length} part{loose.length === 1 ? '' : 's'} cut free with no tabs or strips
            </div>
            <div className="text-label text-secondary">
              {loose.slice(0, 3).map((h) => h.path.name || 'Unnamed').join(', ')}{loose.length > 3 ? ` and ${loose.length - 3} more` : ''}
               will come loose. Add tabs or holding strips in Hold-down.
            </div>
          </div>
        </div>
      )}
      {!checked ? (
        <div className="flex items-start gap-2.5 rounded-lg border border-subtle bg-raised p-3">
          <Loader2 size={15} className="animate-spin text-icon flex-shrink-0 mt-0.5" />
          <div>
            <div className="text-body text-primary">Checking the rapids…</div>
            <div className="text-label text-tertiary">Carving the whole program to see whether any G0 runs into stock.</div>
          </div>
        </div>
      ) : gouges.length > 0 ? (
        <div className="flex items-start gap-2.5 rounded-lg border border-danger/40 bg-danger/10 p-3">
          <TriangleAlert size={15} className="text-danger flex-shrink-0 mt-0.5" />
          <div>
            <div className="text-body font-semibold text-danger">{gouges.length} rapid move{gouges.length === 1 ? '' : 's'} into stock</div>
            <div className="text-label text-secondary">Listed above the player; click one to go to it. {changeText}.</div>
          </div>
        </div>
      ) : problems > 0 ? (
        <div className="flex items-start gap-2.5 rounded-lg border border-subtle bg-raised p-3">
          <CircleCheck size={15} className="text-ok flex-shrink-0 mt-0.5" />
          <div className="text-label text-secondary">No rapids through the stock, {changeText}.</div>
        </div>
      ) : (
        <div className="flex items-start gap-2.5 rounded-lg border border-ok/40 bg-tint-ok-bg p-3">
          <CircleCheck size={15} className="text-ok flex-shrink-0 mt-0.5" />
          <div>
            <div className="text-body font-semibold text-tint-ok-text">No problems found</div>
            <div className="text-label text-secondary">No rapids through the stock, no cuts past its edge, no loose parts, {changeText}.</div>
          </div>
        </div>
      )}
    </section>
  )
}

/** Stretches of the loaded program cutting with the whole bit past the stock (sim/offStock). */
function useOffStock() {
  const segments = useSimStore((s) => s.segments)
  const toolStates = useSimStore((s) => s.toolStates)
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  const origin = useWorkpieceStore((s) => s.origin)
  return useMemo(() => {
    const org = originWorldXY(origin, widthMM, heightMM)
    return findOffStock(segments, toolStates, { widthMM, heightMM, orgX: org.x, orgY: org.y })
  }, [segments, toolStates, widthMM, heightMM, origin])
}

/** The parts a generated program cuts free with nothing holding them — the rule Hold-down
 *  and the export check use (tools/holdStatus). None for an imported program, which the
 *  drawing's tabs and strips know nothing about. */
function useLooseParts() {
  const generated = useSimStore((s) => s.opStarts.length > 0)
  const paths = usePathsStore((s) => s.paths)
  const operations = useToolpathStore((s) => s.operations)
  const tabs = useTabStore((s) => s.tabs)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const bridges = useWorkpieceStore((s) => s.bridges)
  return useMemo(() => generated
    ? holdStatus(paths, operations, thicknessMM, tabs, stripHeldIds(bridges)).filter((h) => h.heldBy === 'none')
    : [], [generated, paths, operations, thicknessMM, tabs, bridges])
}

function Footer() {
  const connected = useMachineStore((s) => s.link === 'connected')
  const send = () => {
    const ui = useUIStore.getState()
    ui.setStep('machine')
    // Connected: straight onto the controller's card. Otherwise the Machine step is where
    // the connection is made, and its file panel sends it from there.
    if (connected) void useMachineStore.getState().sendDesignToCard()
    else ui.showStatus('Connect to the machine, then send the program from its files', 'info')
  }
  return (
    <div className="mt-auto flex items-center gap-2 px-4 py-3 border-t border-subtle flex-shrink-0">
      <Button className="flex-1 h-10" icon={<ArrowLeft size={16} />} onClick={() => useUIStore.getState().setStep('design')}>Design</Button>
      <Button variant="primary" className="flex-1 h-10" onClick={send}
        title={connected ? 'Generate the program and put it on the machine\'s SD card' : 'Go to the Machine step to connect and send'}>
        Send to machine
      </Button>
    </div>
  )
}

export default function SimulatePanel() {
  const gcode = useSimStore((s) => s.gcode)
  const autoReload = useSimStore((s) => s.autoReload)
  const playing = useSimStore((s) => s.playing)
  const elapsed = useSimStore((s) => s.elapsedTimeS)
  const total = useSimStore((s) => s.totalTimeS)
  const simView = useUIStore((s) => s.simView)
  const ops = useSimOps()
  const finished = !playing && total > 0 && elapsed >= total
  const cur = opAt(ops, elapsed)

  return (
    <aside className="w-[304px] flex-shrink-0 flex flex-col bg-panel border-l border-subtle overflow-hidden" aria-label="Simulation">
      <header className="flex items-start gap-2 px-4 pt-3.5 pb-3 border-b border-subtle flex-shrink-0">
        <div className="flex-1 min-w-0">
          <h2 className="text-title text-primary">Simulation</h2>
          <p className="text-label text-tertiary truncate">{simView === '3d' ? 'Material removal, in 3D' : 'Cut trail, chip load as heat'}</p>
        </div>
        {gcode && (finished ? <Badge tone="ok">Done</Badge> : playing ? <Badge tone="live">Playing</Badge> : <Badge tone="idle">{elapsed > 0 ? 'Paused' : 'Ready'}</Badge>)}
        {!gcode && autoReload && <Badge tone="idle">Updating</Badge>}
        {gcode && <IconButton label="Close the simulation" size={24} onClick={closeSimulation}><X size={14} /></IconButton>}
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
        {gcode ? (
          <>
            {cur >= 0 && <OperationCard sim={ops[cur]} finished={finished} />}
            {ops.length > 0 && <ProgramList ops={ops} cur={cur} finished={finished} />}
            <Checks />
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 px-8 text-center">
            <p className="text-body text-secondary">{autoReload ? 'Rebuilding the program…' : 'Nothing simulated yet'}</p>
            {!autoReload && (hasSimulatableToolpaths()
              ? <Button icon={<Play size={14} />} onClick={() => void startSimulation()}>Simulate the program</Button>
              : <p className="text-label text-tertiary">Make a toolpath in Design or Toolpaths first.</p>)}
          </div>
        )}
      </div>
      <Footer />
    </aside>
  )
}

// ─── The view bar, top centre ────────────────────────────────────────────────

const SHOW: [keyof Sim3dView, string, string][] = [
  ['toolpaths', 'Toolpaths', 'The toolpaths over the carve'],
  ['tool', 'Tool', 'The tool and its holder'],
  ['stock', 'Stock', 'The stock being carved'],
  ['heat', 'Chip load', 'Colour the cut by its chip load against the aim, as the 2D trail is'],
]
const MORE: [keyof Sim3dView, string][] = [['axes', 'Axes'], ['shapes', 'Drawn shapes'], ['readout', 'Player and read-out']]

/** 2D / 3D, and in 3D what to show and whether the camera follows the tool. */
export function SimViewBar() {
  const simView = useUIStore((s) => s.simView)
  const setSimView = useUIStore((s) => s.setSimView)
  const v = useUIStore((s) => s.sim3d)
  const set = useUIStore((s) => s.setSim3d)
  const seg = (on: boolean) => cx('h-[26px] px-2.5 rounded-md text-label transition-colors',
    on ? 'bg-hover text-primary font-semibold' : 'text-secondary hover:text-primary hover:bg-hover')
  const tog = (on: boolean) => cx('h-[26px] px-2.5 rounded-md text-label transition-colors',
    on ? 'bg-tint-select-bg text-tint-select-fg font-medium' : 'text-secondary hover:text-primary hover:bg-hover')
  return (
    <div className="absolute top-3 inset-x-0 z-20 flex justify-center pointer-events-none">
      <div className={cx(floatCls, 'pointer-events-auto')} role="toolbar" aria-label="Simulation view">
        <span className="contents" {...helpAttr('view-2d')}>
          <button type="button" className={seg(simView === '2d')} aria-pressed={simView === '2d'} onClick={() => setSimView('2d')} title="The cut drawn on the canvas">2D</button>
        </span>
        <span className="contents" {...helpAttr('view-3d')}>
          <button type="button" className={seg(simView === '3d')} aria-pressed={simView === '3d'} onClick={() => setSimView('3d')} title="The carved stock in 3D">3D</button>
        </span>
        {simView === '3d' && (
          <>
            <span className="w-px h-4 bg-default mx-1" />
            {SHOW.map(([k, l, t]) => (
              <button key={k} type="button" className={tog(v[k])} aria-pressed={v[k]} title={t} onClick={() => set({ [k]: !v[k] })}>{l}</button>
            ))}
            <button type="button" className={tog(v.follow)} aria-pressed={v.follow} title="The camera follows the tool" onClick={() => set({ follow: !v.follow })}>Follow tool</button>
            <Menu title="More to show" align="right" buttonClassName="h-[26px] w-[26px] justify-center text-icon"
              trigger={<Ellipsis size={16} />}
              items={MORE.map(([k, l]) => ({
                label: l, icon: v[k] ? <CircleCheck size={14} /> : <Circle size={14} />, onSelect: () => set({ [k]: !v[k] }),
              }))} />
          </>
        )}
      </div>
    </div>
  )
}
