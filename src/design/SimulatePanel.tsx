// THE SIMULATE PANEL (03 Simulate › right): what the simulation is doing and what it found.
// The operation at the playhead (its feeds as the machine runs them, and the chip load),
// the program as a list to jump through, the checks, and on to the machine.
import { thousands } from '../thousands'
import { FLOAT_INSET } from '../canvas/types'
import { memo, useCallback, useEffect, useMemo } from 'react'
import { shortcutLabel, withShortcut } from '../shortcuts'
import { ChevronLeft, ChevronRight, Wrench, ArrowLeft, CircleCheck, Loader2, TriangleAlert, X, Play, PanelRightClose, PanelRightOpen, SlidersHorizontal } from 'lucide-react'
import { usePreflightLine } from './LeftPanel'
import { usePanelFold, useTakePanelRoom } from './panelRoom'
import { OP_ICONS, OpGlyph } from '../icons/registry'
import { useSimStore } from '../store/simStore'
import { useUIStore } from '../store/uiStore'
import { useToolStore } from '../store/toolStore'
import { useTabStore } from '../store/tabStore'
import { useWorkpieceStore, feedValue, feedUnit } from '../store/workpieceStore'
import { spindleDialLabel } from '../store/spindle'
import { useMachineStore } from '../machine/machineStore'
import { closeSimulation } from '../sim/closeSimulation'
import { hasSimulatableToolpaths, startSimulation } from '../sim/startSimulation'
import { useSimInstant, progFz, type CHIP_STATUS } from '../sim/simInstant'
import { useSimOps, opAt, type SimOp } from '../sim/simOps'
import { opColor } from '../colors'
import ToolpathsPanel, { type ProgramPlay } from '../panels/ToolpathsPanel'
import MachinePanel from '../panels/MachinePanel'
import { openOperation } from './OpTags'
import type { AnyOperation } from '../store/toolpathStore'
import { compactOpName } from './format'
import { opSummary, toolChangeHow, type ProgramCtx } from './programChecks'
import { usePreflight } from './usePreflight'
import { PreflightList } from './PreflightList'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { helpAttr } from '../help/helpTopics'
import { Button, IconButton, Segmented, cx } from '../ui'
import { sheetName, useActiveSheet } from '../canvas/useSheets'
import { tileCount } from '../cam/tiling'
import { opCell, sameCell, type Cell } from '../cam/sheets'
import { useToolpathStore } from '../store/toolpathStore'
import { openedGcode, reachesProgram } from '../cam/programOps'
import { fmtClock } from '../util/time'
import { floatCls } from './CanvasBars'
import type { Sim2dView, Sim3dView } from '../store/uiStore'

/** Open an operation's form in this panel's place, as in Design: change it with the carve in
 *  view; regenerating reloads the simulation. Imported G-code has no form. */
function EditOpButton({ op, className }: { op: AnyOperation | null | undefined; className?: string }) {
  if (!op || op.type === 'gcode') return null
  return (
    <IconButton label={`Edit ${op.name}`} size={24} className={className} onClick={() => openOperation(op)}>
      <SlidersHorizontal size={14} />
    </IconButton>
  )
}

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
          <EditOpButton op={op} className="-mt-0.5 -mr-1" />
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

// The program, as in Design (panels/ToolpathsPanel): sorted, folded, hidden and deleted the
// same way, and the simulation reloads itself after (sim/simAutoReload). Each row shows where
// the playback is, and a click goes to the operation. Memoised on the run's sections: the
// panel around it re-renders every frame of the playback, this only when the playhead moves
// to another operation.
const SimProgram = memo(function SimProgram({ ops }: { ops: SimOp[] }) {
  const cur = useSimStore((s) => opAt(ops, s.elapsedTimeS))
  const finished = useSimStore((s) => !s.playing && s.totalTimeS > 0 && s.elapsedTimeS >= s.totalTimeS)
  const open = useUIStore((s) => s.programOpen)
  const onToggle = useCallback(() => useUIStore.getState().setProgramOpen(!useUIStore.getState().programOpen), [])
  const play = useMemo<ProgramPlay>(() => {
    // An operation can run in more than one section (a sheet, a tile): it is playing while
    // any of them is, and done once all are.
    const at = new Map<string, number[]>()
    ops.forEach((o, i) => at.set(o.opId, [...(at.get(o.opId) ?? []), i]))
    return {
      stateOf: (id) => {
        const is = at.get(id)
        if (!is) return undefined
        if (finished || is.every((i) => i < cur)) return 'done'
        return is.includes(cur) ? 'now' : 'next'
      },
      seek: (id) => {
        const i = at.get(id)?.[0]
        if (i !== undefined) useSimStore.getState().seekToTime(ops[i].startS)
      },
    }
  }, [ops, cur, finished])
  return (
    // As tall as its rows: the panel around it is what scrolls. A list scrolling inside a
    // scrolling panel was two scrollbars for one column.
    <div className="flex flex-col border-b border-subtle flex-shrink-0">
      <ToolpathsPanel open={open} onToggle={onToggle} play={play} />
    </div>
  )
})

/** The sheets that have a program: the indices (into the layout) of those with an operation
 *  that reaches the G-code. A sheet of parts with no toolpath yet has nothing to play. */
function useProgramSheets(cells: Cell[]): number[] {
  const ops = useToolpathStore((s) => s.operations)
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  return useMemo(() => {
    const stock = { widthMM, heightMM }
    const on = ops.filter(reachesProgram).map((op) => opCell(op, stock))
    return cells.flatMap((c, k) => (on.some((o) => sameCell(o, c)) ? [k] : []))
  }, [ops, cells, widthMM, heightMM])
}

/** Which sheet (or tile) is simulated, when a nest spread the parts over several: one button
 *  each, the same choice as the canvas bar's (components/SheetPicker). A sheet whose parts
 *  have no toolpath yet is faded, and the panel says so when it is the one picked (NoProgram).
 *  The 3D view shows every other sheet beside it, faded. Past a handful, arrows. */
function SheetSwitch() {
  const { cells, index } = useActiveSheet()
  const ds = useWorkpieceStore((s) => s.doubleSided)
  const tiling = useWorkpieceStore((s) => s.tiling)
  const activeTile = useUIStore((s) => s.activeTile)
  const programSheets = useProgramSheets(cells)
  const tiles = tiling ? tileCount(tiling) : 0
  const count = tiling ? tiles : cells.length
  if (count < 2) return null
  const active = tiling ? Math.max(0, Math.min(tiles - 1, activeTile)) : index
  const name = (k: number) => tiling ? `Tile ${k + 1}` : sheetName(cells[k], k, ds)
  const empty = (k: number) => !tiling && !programSheets.includes(k)
  const what = tiling ? 'tile' : 'sheet'
  const pick = (k: number) => tiling ? useUIStore.getState().setActiveTile(k) : useUIStore.getState().setActiveSheet(cells[k])
  const btn = 'w-8 self-stretch flex items-center justify-center rounded text-secondary hover:bg-hover hover:text-primary disabled:opacity-30 disabled:hover:bg-transparent'
  return (
    <div className="flex items-center gap-2 px-4 py-2 border-b border-subtle flex-shrink-0" {...helpAttr('sheets')}
      title={`The ${what} Simulate plays and the machine runs. Export writes every ${what} with toolpaths.`}>
      {count <= 4 ? (
        <Segmented size="sm" className="flex-1 [&>button]:flex-1" value={String(active)}
          options={Array.from({ length: count }, (_, k) => ({
            value: String(k),
            label: <span className={empty(k) ? 'opacity-50' : undefined}>{name(k)}</span>,
            title: empty(k) ? `${name(k)} — no toolpaths yet, nothing to play` : name(k),
          }))}
          onChange={(v) => pick(+v)} />
      ) : (
        // Past four: arrows at the ends, the sheet in the middle, and a dot per sheet under it
        // (filled: it has toolpaths; ringed: none yet) that goes to it on a click.
        <div className="flex-1 flex items-center gap-1 p-0.5 rounded-md bg-raised border border-subtle">
          <button className={btn} disabled={active <= 0} onClick={() => pick(active - 1)} aria-label={`Previous ${what}`}><ChevronLeft size={16} /></button>
          <div className="flex-1 min-w-0 flex flex-col items-center gap-2 py-1.5">
            <span className="text-body font-semibold text-primary tabular-nums whitespace-nowrap">
              {name(active)} <span className="font-normal text-tertiary">of {count}</span>
              {empty(active) && <span className="font-normal text-warn"> · no toolpaths</span>}
            </span>
            <span className="flex items-center gap-1.5">
              {Array.from({ length: count }, (_, k) => (
                <button key={k} type="button" onClick={() => pick(k)}
                  title={empty(k) ? `${name(k)} — no toolpaths yet` : name(k)} aria-label={name(k)} aria-current={k === active || undefined}
                  className={cx('w-2 h-2 rounded-full border',
                    k === active ? 'bg-tint-select-fg border-tint-select-fg'
                      : empty(k) ? 'border-icon bg-transparent hover:border-primary' : 'bg-icon border-icon hover:bg-primary hover:border-primary')} />
              ))}
            </span>
          </div>
          <button className={btn} disabled={active >= count - 1} onClick={() => pick(active + 1)} aria-label={`Next ${what}`}><ChevronRight size={16} /></button>
        </div>
      )}
    </div>
  )
}

/** On a sheet whose parts have no toolpath yet: what there is not, and the way to it. */
function NoProgram() {
  const { cells, index } = useActiveSheet()
  const ds = useWorkpieceStore((s) => s.doubleSided)
  const tiling = useWorkpieceStore((s) => s.tiling)
  const programSheets = useProgramSheets(cells)
  if (tiling || cells.length < 2 || programSheets.includes(index)) return null
  const name = sheetName(cells[index], index, ds)
  return (
    <div className="mx-4 my-3 flex items-start gap-2.5 rounded-md px-3 py-2.5 bg-tint-warn-bg border border-warn/30 text-warn" role="status">
      <TriangleAlert size={16} className="mt-0.5 flex-shrink-0" />
      <div className="text-body leading-relaxed">
        <p className="font-semibold">No toolpaths on {name}</p>
        <p className="text-secondary">Its parts have no toolpath yet, so there is nothing to play.
          {programSheets.length > 0 && <> Pick a sheet with toolpaths above, or </>}
          {programSheets.length === 0 && <> </>}
          <button type="button" className="underline hover:text-primary" onClick={() => useUIStore.getState().setStep('design')}>add them in Design</button>.</p>
      </div>
    </div>
  )
}

function Checks() {
  const elapsed = useSimStore((s) => s.elapsedTimeS)
  const segments = useSimStore((s) => s.segments)
  const how = toolChangeHow(usePostProcessorStore((s) => s.profiles.find((p) => p.id === s.activeId)?.toolChangeGcode ?? ''))
  const checked = useSimStore((s) => s.rapidChecked)
  const gouges = useSimStore((s) => s.rapidGouges)
  const toolStarts = useSimStore((s) => s.toolStarts)
  const pre = usePreflight()
  const changes = Math.max(0, toolStarts.length - 1)
  const changeText = `${changes} tool change${changes === 1 ? '' : 's'}`
  // The next tool change ahead of the playhead: what the operator will have to do, and when.
  const next = toolStarts.slice(1).map((t) => ({ ...t, at: segments[t.segIdx]?.startTimeS ?? 0 })).find((t) => t.at > elapsed + 1e-6)
  return (
    <section className="px-4 py-3.5">
      <div className="text-section uppercase text-tertiary mb-2">Checks</div>
      {next && (
        <button onClick={() => useSimStore.getState().seekToTime(next.at)} title="Go to this tool change"
          className="w-full mb-2 flex items-start gap-2.5 rounded-lg border border-subtle bg-raised p-3 text-left hover:bg-hover">
          <Wrench size={15} className="text-warn flex-shrink-0 mt-0.5" />
          <div className="min-w-0">
            <div className="text-body font-semibold text-primary">Tool change at {fmtClock(next.at)}</div>
            <div className="text-label text-secondary">
              {how.manual ? `Swap to the ${next.name}: ${how.short}.` : `The machine changes to the ${next.name} itself.`}
            </div>
          </div>
        </button>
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
      ) : (
        <div className="flex items-start gap-2.5 rounded-lg border border-ok/40 bg-tint-ok-bg p-3">
          <CircleCheck size={15} className="text-ok flex-shrink-0 mt-0.5" />
          <div>
            <div className="text-body font-semibold text-tint-ok-text">No rapids into the stock</div>
            <div className="text-label text-secondary">Carved the whole program: every G0 stays clear. {changeText[0].toUpperCase() + changeText.slice(1)}.</div>
          </div>
        </div>
      )}
      {/* The rest of the checks: the same list Design's panel and the export check show. */}
      <div className="mt-3"><PreflightList pre={pre} /></div>
    </section>
  )
}

function Footer() {
  const connected = useMachineStore((s) => s.link === 'connected')
  const send = () => {
    const ui = useUIStore.getState()
    ui.setStep('machine')
    // Connected: straight onto the controller's card. Otherwise the Machine step is where
    // the connection is made, and its file panel sends it from there.
    // Opened G-code files are what was simulated, not the design. Of several, the user says which.
    const opened = openedGcode(useToolpathStore.getState().operations), { sendFileToCard, sendDesignToCard } = useMachineStore.getState()
    if (connected && opened.length > 1) ui.showStatus(`${opened.length} G-code files are open: send the one to run from the SD card list`, 'info')
    else if (connected) void (opened.length ? sendFileToCard(opened[0].filename) : sendDesignToCard())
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

// The form host, as in Design's panel (design/LeftPanel): always mounted in one place, so it
// takes the requests that open a form (and moving it would close the form it holds); it shows
// nothing until one is open. Memoised with no props: the panel around it re-renders on every
// frame of the playback, and a form need not.
const FormHost = memo(function FormHost() {
  return <MachinePanel />
})

/** The panel folded, as Design's is: its way back in the corner, the operations as icons in the order
 *  they run, the one at the playhead marked and a click going to it, and the checks' dot. */
function FoldedSim({ ops, cur }: { ops: SimOp[]; cur: number }) {
  const { setFolded } = usePanelFold('right')
  const ui = () => useUIStore.getState()
  const pre = usePreflightLine()
  const tools = useToolStore((s) => s.tools)
  return (
    <>
      <IconButton label="Show the panel" size={28} onClick={() => setFolded(false)}><PanelRightOpen size={16} /></IconButton>
      <span className="w-6 h-px bg-default my-1 flex-shrink-0" />
      <div className="flex-1 min-h-0 w-full overflow-y-auto overflow-x-hidden flex flex-col items-center gap-0.5 pb-1 pt-0.5">
        {ops.map((o, i) => {
          if (!o.op) return null
          const Icon = OP_ICONS[o.op.type], color = opColor(o.op)
          const name = compactOpName(o.op, tools.find((t) => t.id === o.op!.toolId))
          return (
            <button key={`${o.opId}-${i}`} type="button" title={`Go to ${name}`} aria-label={`Go to ${name}`} aria-current={i === cur || undefined}
              onClick={() => useSimStore.getState().seekToTime(o.startS)}
              className={cx('w-8 h-8 flex items-center justify-center rounded-md hover:bg-hover flex-shrink-0', i === cur && 'bg-hover ring-1 ring-tint-select-fg')}
              style={{ color }}>
              {Icon ? <Icon size={16} /> : <OpGlyph type={o.op.type} color={color} />}
            </button>
          )
        })}
      </div>
      <span className="w-6 h-px bg-default my-1 flex-shrink-0" />
      <button type="button" title={pre.text} aria-label={`Export check: ${pre.text}`} disabled={pre.empty} onClick={() => ui().setExportOpen(true)}
        className="w-9 h-9 flex items-center justify-center rounded-md hover:bg-hover flex-shrink-0 disabled:cursor-default">
        <span className={cx('w-2.5 h-2.5 rounded-full', pre.dot)} />
      </button>
    </>
  )
}

export default function SimulatePanel() {
  const formActive = useUIStore((s) => s.machineFormActive)
  const gcode = useSimStore((s) => s.gcode)
  const autoReload = useSimStore((s) => s.autoReload)
  const playing = useSimStore((s) => s.playing)
  const elapsed = useSimStore((s) => s.elapsedTimeS)
  const total = useSimStore((s) => s.totalTimeS)
  const simView = useUIStore((s) => s.simView)
  const ops = useSimOps()
  const finished = !playing && total > 0 && elapsed >= total
  const cur = opAt(ops, elapsed)
  // A form opens the panel by itself: it was asked for and has nowhere else to show. The form host
  // keeps its place either way, as unmounting it closes the form.
  // On a narrow window it takes the one unfolded place, and can still be folded, form and all.
  useTakePanelRoom('right', formActive)
  const { folded, narrow, setFolded } = usePanelFold('right')
  const collapsed = folded && (narrow || !formActive)

  return (
    <aside className={cx('flex-shrink-0 flex flex-col bg-panel border-l border-subtle overflow-hidden', collapsed ? 'w-12 items-center pt-3.5 pb-0.5' : 'w-[384px]')}
      aria-label={collapsed ? 'Simulation (folded)' : formActive ? 'Form' : 'Simulation'}>
      <div className={formActive && collapsed ? 'hidden' : formActive ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'contents'}>
        <FormHost />
      </div>
      {collapsed && <FoldedSim ops={gcode ? ops : []} cur={cur} />}
      {!formActive && !collapsed && <>
        <header className="flex items-start gap-2 pl-4 pr-2.5 pt-3.5 pb-3 border-b border-subtle flex-shrink-0">
          <div className="flex-1 min-w-0">
            <h2 className="text-title text-primary">Simulation</h2>
            <p className="text-label text-tertiary truncate">{simView === '3d' ? 'Material removal, in 3D' : 'Cut trail, chip load as heat'}</p>
          </div>
          {gcode && (finished ? <Badge tone="ok">Done</Badge> : playing ? <Badge tone="live">Playing</Badge> : <Badge tone="idle">{elapsed > 0 ? 'Paused' : 'Ready'}</Badge>)}
          {!gcode && autoReload && <Badge tone="idle">Updating</Badge>}
          {gcode && <IconButton label="Close the simulation" size={24} onClick={closeSimulation}><X size={14} /></IconButton>}
          <IconButton label="Fold the panel" size={28} onClick={() => setFolded(true)}><PanelRightClose size={16} /></IconButton>
        </header>
        <SheetSwitch />
        <div className="flex-1 min-h-0 overflow-y-auto flex flex-col">
          <NoProgram />
          {gcode ? (
            <>
              {cur >= 0 && <OperationCard sim={ops[cur]} finished={finished} />}
              <SimProgram ops={ops} />
              <Checks />
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 px-8 text-center">
              <p className="text-body text-secondary">{autoReload ? 'Rebuilding the program…' : 'Nothing simulated yet'}</p>
              {!autoReload && (hasSimulatableToolpaths()
                ? <Button icon={<Play size={14} />} onClick={() => void startSimulation()}>Simulate the program</Button>
                : <p className="text-label text-tertiary">Make a toolpath in Design first.</p>)}
            </div>
          )}
        </div>
        <Footer />
      </>}
    </aside>
  )
}

// ─── The view bar, top centre ────────────────────────────────────────────────

const SHOW: [keyof Sim3dView, string, string][] = [
  ['toolpaths', 'Toolpaths', 'The toolpaths over the carve'],
  ['tool', 'Tool', 'The tool and its holder'],
  ['stock', 'Stock', 'The stock being carved'],
  ['heat', 'Chip load', 'Colour the cut by its chip load against the aim, as the 2D trail is'],
  ['shapes', 'Shapes', 'The drawn outlines on the stock, and the other sheets faded beside it'],
  ['axes', 'Axes', 'The machine axes at the work origin'],
]
// The player and readouts have a button of their own (Controls), which hides this bar too.

const SHOW_2D: [Exclude<keyof Sim2dView, 'follow'>, string, string][] = [
  ['toolpaths', 'Toolpaths', 'The toolpaths as planned, under the trail'],
  ['shapes', 'Shapes', 'The drawing, its tabs and holding strips'],
  ['heat', 'Chip load', 'Colour the trail by its chip load against the aim; off, one colour'],
]

/** Hide or show everything that lies over the picture, saying how to get it back. */
export function showSimControls(on: boolean): void {
  const ui = useUIStore.getState()
  ui.setSimControls(on)
  if (on) ui.clearStatus()
  else ui.showStatus(`Controls hidden for a clean picture. Press ${shortcutLabel('sim-controls')}, or point at the top of the picture, to bring them back`)
}

/** 2D / 3D, and in 3D what to show and whether the camera follows the tool. */
export function SimViewBar() {
  const simView = useUIStore((s) => s.simView)
  const setSimView = useUIStore((s) => s.setSimView)
  const controls = useUIStore((s) => s.simControls)
  // Leaving Simulate brings them back (uiStore simControls).
  useEffect(() => () => useUIStore.getState().setSimControls(true), [])
  const v = useUIStore((s) => s.sim3d)
  const set = useUIStore((s) => s.setSim3d)
  const v2 = useUIStore((s) => s.sim2d)
  const set2 = useUIStore((s) => s.setSim2d)
  const seg = (on: boolean) => cx('h-[1.625rem] px-2.5 rounded-md text-label transition-colors',
    on ? 'bg-hover text-primary font-semibold' : 'text-secondary hover:text-primary hover:bg-hover')
  const tog = (on: boolean) => cx('h-[1.625rem] px-2.5 rounded-md text-label transition-colors',
    on ? 'bg-tint-select-bg text-tint-select-fg font-medium' : 'text-secondary hover:text-primary hover:bg-hover')
  return (
    // With the controls hidden the bar is too, until the pointer comes to where it is.
    <div className="absolute inset-x-0 z-20 flex justify-center pointer-events-none" style={{ top: FLOAT_INSET }}>
      <div className={cx(floatCls, 'pointer-events-auto transition-opacity', !controls && 'opacity-0 hover:opacity-100 focus-within:opacity-100')} role="toolbar" aria-label="Simulation view">
        <span className="contents" {...helpAttr('view-2d')}>
          <button type="button" className={seg(simView === '2d')} aria-pressed={simView === '2d'} onClick={() => setSimView('2d')} title="The cut drawn on the canvas">2D</button>
        </span>
        <span className="contents" {...helpAttr('view-3d')}>
          <button type="button" className={seg(simView === '3d')} aria-pressed={simView === '3d'} onClick={() => setSimView('3d')} title="The carved stock in 3D">3D</button>
        </span>
        {simView === '2d' && (
          <>
            <span className="w-px h-4 bg-default mx-1" />
            {SHOW_2D.map(([k, l, t]) => (
              <button key={k} type="button" className={tog(v2[k])} aria-pressed={v2[k]} title={t} onClick={() => set2({ [k]: !v2[k] })}>{l}</button>
            ))}
            <span className="w-px h-4 bg-default mx-1" />
            <button type="button" className={tog(v2.follow)} aria-pressed={v2.follow} title="The view pans to keep the tool in sight" onClick={() => set2({ follow: !v2.follow })}>Follow tool</button>
          </>
        )}
        {simView === '3d' && (
          <>
            <span className="w-px h-4 bg-default mx-1" />
            {SHOW.map(([k, l, t]) => (
              <button key={k} type="button" className={tog(v[k])} aria-pressed={v[k]} title={t} onClick={() => set({ [k]: !v[k] })}>{l}</button>
            ))}
            <span className="w-px h-4 bg-default mx-1" />
            <button type="button" className={tog(v.follow)} aria-pressed={v.follow} title="The camera follows the tool" onClick={() => set({ follow: !v.follow })}>Follow tool</button>
          </>
        )}
        <span className="w-px h-4 bg-default mx-1" />
        <button type="button" className={tog(controls)} aria-pressed={controls} title={withShortcut('The player and the readouts. Off for a clean screenshot', 'sim-controls')}
          onClick={(e) => { e.currentTarget.blur(); showSimControls(!controls) }}>Controls</button>
      </div>
    </div>
  )
}
