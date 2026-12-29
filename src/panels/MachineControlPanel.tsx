// The Machine step's main area (04 Machine): where the machine is (a card per axis, with
// its Zero), the bed to click on to send it there, and the feed, spindle and rapid
// overrides down the middle; jogging, STOP and the console down the right. Which
// controller, the job and the SD card are in the left column (SdCardPanel).

import { thousands } from '../thousands'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp, ArrowDown, ArrowLeft, ArrowRight, RotateCw, RotateCcw, ChevronDown, ChevronRight,
  ArrowUpLeft, ArrowUpRight, ArrowDownLeft, ArrowDownRight, OctagonX, Home, ArrowDownToLine, SquareTerminal, Play,
} from 'lucide-react'
import { ICON } from '../theme'
import { useMachineStore, ACTION_MARK, hasRotaryAxis, wholeTurns } from '../machine/machineStore'
import { useWorkpieceStore, lenValue, stockZOffsetMM, feedFromMM, feedToMM, feedUnit as feedUnitOf } from '../store/workpieceStore'
import { NumericInput } from '../components/NumericInput'
import { NUMERIC_HINT } from '../components/parseNumeric'
import { JOG_STEPS_MM, JOG_STEPS_Z_MM, JOG_STEPS_A_DEG, type JogMove, type Axis } from '../machine/fluidnc/jog'
import GoToMap, { type StockBox } from './GoToMap'
import ZBar from './ZBar'
import { screenDirToWork } from '../machine/mapRotation'
import HomeZeroSection from './HomeZeroSection'
import StopButton from './StopButton'
import { useMachineKeys } from '../machine/useMachineKeys'
import AxisPositionPopover from './AxisPositionPopover'
import ProbeLight from './ProbeLight'
import OverrideCards from './OverrideCards'
import { AXIS_A_COLOR, AXIS_COLORS } from '../colors'
import { rotaryFrame } from '../cam/rotary'
import { helpAttr } from '../help/helpTopics'
import { cx } from '../ui'

const AXES = ['X', 'Y', 'Z']

// Pad icons nearly fill the fixed 36 px (h-9) button: a lucide arrow only draws
// across the middle ~60 % of its box, so the glyph itself still has margin.
const JOG_ICON = 30
// Lucide's default 2 scales up with the size and reads heavy at 30 px.
const JOG_STROKE = 1.25
// The turning arrows fill their box, where a straight one leaves a margin.
const A_ICON = 22
const A_STROKE = 1.7

// The XY pad, by the direction each arrow POINTS on screen (dx right, dy up). What it sends
// follows the go-to map's turn (screenDirToWork): the arrow moves the tool the way it points
// on the map, so someone sitting beside the machine with the map turned to match never has
// to translate. Unturned that is the machine seen from the front: +Y away, +X right.
const XY_PAD: { dx: number; dy: number; icon: React.ReactNode }[] = [
  { dx: -1, dy: 1, icon: <ArrowUpLeft size={JOG_ICON} strokeWidth={JOG_STROKE} /> },
  { dx: 0, dy: 1, icon: <ArrowUp size={JOG_ICON} strokeWidth={JOG_STROKE} /> },
  { dx: 1, dy: 1, icon: <ArrowUpRight size={JOG_ICON} strokeWidth={JOG_STROKE} /> },
  { dx: -1, dy: 0, icon: <ArrowLeft size={JOG_ICON} strokeWidth={JOG_STROKE} /> },
  { dx: 0, dy: 0, icon: null },   // centre: jog cancel
  { dx: 1, dy: 0, icon: <ArrowRight size={JOG_ICON} strokeWidth={JOG_STROKE} /> },
  { dx: -1, dy: -1, icon: <ArrowDownLeft size={JOG_ICON} strokeWidth={JOG_STROKE} /> },
  { dx: 0, dy: -1, icon: <ArrowDown size={JOG_ICON} strokeWidth={JOG_STROKE} /> },
  { dx: 1, dy: -1, icon: <ArrowDownRight size={JOG_ICON} strokeWidth={JOG_STROKE} /> },
]

// Dropped where the three cards are narrow, so a position is not cut short.
const ROOMY = 'hidden min-[1180px]:inline'
const sectionCls = 'rounded-xl border border-subtle bg-raised'
const paneHeadCls = 'flex items-center gap-2 px-4 pt-4 pb-3 text-section uppercase text-tertiary'
const headCls = 'flex items-center gap-2 px-4 pt-3 pb-2 text-section uppercase text-tertiary'
const padBtnCls = 'flex flex-col items-center justify-center gap-0.5 h-14 rounded-lg border border-subtle bg-app text-icon-strong hover:bg-hover disabled:opacity-40 disabled:hover:bg-app'
const zStepBtnCls = 'flex-1 h-full flex items-center text-body text-secondary hover:bg-hover disabled:opacity-30 disabled:hover:bg-transparent'
const inputCls = 'min-w-0 flex-1 h-8 px-2.5 rounded-md border border-default bg-app text-primary font-mono text-[12px] focus:outline-none focus:border-strong disabled:opacity-50'
const btnCls = 'inline-flex items-center justify-center gap-2 h-9 px-3 rounded-md text-body font-medium border border-default bg-raised text-primary hover:bg-hover disabled:opacity-40 disabled:hover:bg-raised'

export default function MachineControlPanel() {
  const m = useMachineStore()
  useMachineKeys()
  const units = useWorkpieceStore((s) => s.units)
  const ft = useWorkpieceStore((s) => s.feedTime)
  const zOrigin = useWorkpieceStore((s) => s.zOrigin)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const rotary = useWorkpieceStore((s) => s.rotary)
  const machineXDir = useWorkpieceStore((s) => s.machineXDir)
  const stockW = useWorkpieceStore((s) => s.widthMM)
  const stockH = useWorkpieceStore((s) => s.heightMM)
  const [stepAIndex, setStepAIndex] = useState(2)
  const [cmd, setCmd] = useState('')
  // ↑ / ↓ walk the typed-command history, like a shell: `histAt` is the entry shown (null
  // while editing a new line), `draft` what was being typed before ↑ was first pressed.
  const [histAt, setHistAt] = useState<number | null>(null)
  const [draft, setDraft] = useState('')
  // Homing per axis, motors, the probe's settings, Safe Z and the jog feeds: one click away.
  const [moreOpen, setMoreOpen] = useState(false)
  // The axis whose position is being typed.
  const [typing, setTyping] = useState<Axis | null>(null)
  const [stockBox, setStockBox] = useState<StockBox | null>(null)
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [m.log])

  const connected = m.link === 'connected'
  const p = m.position
  const len = (mm: number | undefined) => lenValue(mm ?? 0, units, 3)
  // Jogs are refused by the controller outside Idle and Jog (a jog queues behind
  // a running one), so the pad is live only then.
  // A jog would queue behind a spinning rotary, which has no end.
  const canJog = connected && !m.spin && (p.state === 'Idle' || p.state === 'Jog')
  const steps = JOG_STEPS_MM[units]
  const stepMM = steps[Math.min(m.jogStepIndex, steps.length - 1)]
  const stepsZ = JOG_STEPS_Z_MM[units]
  const stepZIndex = Math.min(m.jogStepIndexZ, stepsZ.length - 1)
  const stepZMM = stepsZ[stepZIndex]
  const feedUnit = feedUnitOf(units, ft)
  const jog = (move: JogMove) => { if (canJog) m.jog(move) }
  // The tool tip is in the stock: an XY jog now drags it through the material. Not
  // blocked — jogging at the surface is normal (checking zero, touching off) — only
  // outlined, and only when Z is zeroed, since otherwise "the surface" is unknown.
  const stockTopZ = stockZOffsetMM({ zOrigin, thicknessMM, rotary })
  const inStock = connected && m.zeroed.z && p.wpos[2] < stockTopZ - 1e-3
  // Z− the same way, a step early: outlined whenever the next step down ends in the
  // stock, so at Z0 on the surface, and on the way down from just above it.
  const zDownCuts = connected && m.zeroed.z && p.wpos[2] - stepZMM < stockTopZ - 1e-3
  // Zeroing (G10) and go-to are refused mid-motion, so both wait for Idle.
  const idle = connected && p.state === 'Idle'
  useEffect(() => { if (!idle) setTyping(null) }, [idle])
  const held = connected && (p.state === 'Hold' || p.state === 'Door')
  // 0.01, not lenValue's fixed 0.010: these are labels on buttons.
  const stepLabel = (mm: number) => String(Number(lenValue(mm, units, 1)))
  const axisLabel = (axis: string, sign: number) => `${axis}${sign > 0 ? '+' : '−'} ${stepLabel(axis === 'Z' ? stepZMM : stepMM)} ${units}`

  // Homing is how a machine with switches leaves the startup Alarm, so Alarm allows it.
  const canHome = connected && (p.state === 'Idle' || p.state === 'Alarm')
  const canProbe = idle && !p.sd && !m.probing && m.macroRunning === null && !p.probe

  const submit = () => {
    const c = cmd.trim()
    if (!c) return
    m.command(c)
    m.rememberCommand(c)
    setCmd('')
    setHistAt(null)
    setDraft('')
  }

  const stockSize = `${+lenValue(stockW, units, 2)} × ${+lenValue(stockH, units, 2)} ${units}`

  // THE ROTARY'S A AXIS: a card and a jog column like the others', for every rotary project and any
  // controller that reports a fourth axis. Until it can be used it is greyed out, as they are.
  const hasA = hasRotaryAxis(p)
  const showA = !!rotary || hasA
  // Four cards in the room of three: a position is never cut short.
  const droSize = showA ? 'text-[20px] leading-[34px] xl:text-[26px] xl:leading-[42px]' : 'text-[26px] leading-[34px] lg:text-[20px] min-[1180px]:text-[26px] xl:text-[34px] xl:leading-[42px]'
  const droCard = (a: string, i: number) => {
    const axis = a.toLowerCase() as Axis
    const zeroed = m.zeroed[axis]
    return (
      <div key={a} className={cx(sectionCls, 'flex-1 min-w-0 px-4 pt-3.5 pb-4')}>
        <div className="flex items-center gap-2">
          <span className="text-body font-bold" style={{ color: AXIS_COLORS[axis] }}>{a}</span>
          <span className="flex-1 text-section uppercase text-tertiary"><span className="hidden xl:inline">Work</span></span>
          <button className="h-6 px-2 whitespace-nowrap rounded-md border border-default bg-hover text-label font-medium text-primary hover:bg-hover/70 disabled:opacity-40"
            onClick={() => m.zero([axis])} disabled={!idle} title={`Make the current ${a} position work ${a}0`}>
            Zero {a}
          </button>
        </div>
        {/* Not zeroed on this connection: the controller's stored offset, which may no longer
            be where the stock is — shown, but dimmed so it is not read as one. */}
        <div className="relative mt-2.5">
          <button type="button" disabled={!idle} onClick={() => setTyping(axis)} aria-haspopup="dialog" aria-expanded={typing === axis && idle}
            className={cx('block w-full text-left rounded font-mono tabular-nums truncate enabled:hover:bg-hover', droSize, connected ? (zeroed ? 'text-primary' : 'text-tertiary') : 'text-tertiary opacity-50')}
            title={`${zeroed ? '' : `${a} is not zeroed on this connection — the controller's stored work offset, not checked against the stock. Zero ${a} or home to trust it. `}${idle ? `Click to type a ${a} position` : ''}`.trim() || undefined}>
            {len(p.wpos[i])}
          </button>
          {/* Only while Idle: open, it lies over STOP. */}
          {typing === axis && idle && <AxisPositionPopover axis={axis} onClose={() => setTyping(null)} />}
        </div>
        <div className="mt-1.5 font-mono text-label text-tertiary tabular-nums truncate">Mach<span className={ROOMY}>ine&nbsp;</span>&nbsp;{len(p.mpos[i])}<span className={ROOMY}> {units}</span></div>
      </div>
    )
  }

  // Before its first report nothing is known of a controller's axes.
  const noA = connected && !hasA && p.state !== 'Unknown'
  const workA = hasA ? p.wpos[3] : 0, turns = wholeTurns(workA)
  const stepADeg = JOG_STEPS_A_DEG[stepAIndex]
  const canJogA = canJog && hasA
  // The arrows turn the way the bar does in the end view.
  const aClockwise = !rotary || rotaryFrame(rotary, machineXDir).aSign > 0
  const [APlus, AMinus] = aClockwise ? [RotateCw, RotateCcw] : [RotateCcw, RotateCw]
  // Turning the bar under a tool that stands in it cuts, as a jog across does.
  const turnCuts = hasA && inStock
  const aCard = (
    <div key="A" className={cx(sectionCls, 'flex-1 min-w-0 px-4 pt-3.5 pb-4')} {...helpAttr('rotary-axis')}>
      <div className="flex items-center gap-2">
        <span className="text-body font-bold" style={{ color: AXIS_A_COLOR }}>A</span>
        <span className="flex-1 text-section uppercase text-tertiary"><span className="hidden xl:inline">Work</span></span>
        <button className="h-6 px-2 whitespace-nowrap rounded-md border border-default bg-hover text-label font-medium text-primary hover:bg-hover/70 disabled:opacity-40"
          onClick={() => m.zero(['a'])} disabled={!idle || !hasA}
          title={rotary?.shape === 'square' ? 'Make the current angle work A0: turn the bar until a flat face is level on top first' : 'Make the current angle work A0'}>
          Zero A
        </button>
      </div>
      <div className={cx('mt-2.5 font-mono tabular-nums truncate', droSize, connected && hasA ? (m.zeroed.a ? 'text-primary' : 'text-tertiary') : 'text-tertiary opacity-50')}
        title={m.zeroed.a || !hasA ? undefined : "A is not zeroed on this connection — the controller's stored work offset. Zero A to trust it."}>
        {workA.toFixed(2)}
      </div>
      {noA ? (
        <div className="mt-1.5 text-label text-warn truncate" title="The controller reports no A axis. Add one to its config file, then restart it.">No A axis on controller</div>
      ) : turns !== 0 ? (
        // A job stopped part way: the next one would first unwind every turn.
        <button className="mt-1.5 block max-w-full text-left text-label text-warn underline truncate disabled:opacity-40" {...helpAttr('rotary-turns')} onClick={m.dropTurns} disabled={!idle}
          title={`A stands ${Math.abs(turns)} whole turns from zero, and the next rotary job would unwind them first. Click to forget them: nothing moves, and the angle and its zero stay`}>
          Drop {Math.abs(turns)} turn{Math.abs(turns) === 1 ? '' : 's'}
        </button>
      ) : (
        <div className="mt-1.5 font-mono text-label text-tertiary tabular-nums truncate">Machine&nbsp;&nbsp;{(hasA ? p.mpos[3] : 0).toFixed(2)}°</div>
      )}
    </div>
  )

  return (
    // Below 1024 px (a tablet upright) one column that scrolls: position, bed, jog, overrides,
    // console. The two panes are then no boxes of their own (`contents`), so jog comes before the
    // overrides and STOP sticks to the foot of the whole column.
    <div className="flex h-full min-h-0 text-body max-lg:flex-col max-lg:overflow-y-auto">
      {/* ── Centre: position, the bed, the overrides ───────────────────────── */}
      <div className="flex-1 min-w-0 flex flex-col gap-3 p-3 overflow-y-auto max-lg:contents">
        <div className="flex gap-3 flex-shrink-0 max-lg:px-3 max-lg:pt-3">{AXES.map(droCard)}{showA && aCard}</div>

        <section className={`${sectionCls} flex-1 min-h-[280px] max-lg:flex-none max-lg:m-3 max-lg:h-[270px] max-lg:min-h-0 flex flex-col`}>
          <div className={headCls}>
            <span>Bed</span>
            <span className="normal-case tracking-normal font-normal text-label text-tertiary">Click to move there</span>
            <span className="flex-1" />
            <span className="font-mono normal-case tracking-normal font-normal text-label" title="The stock, as the Stock panel has it">{stockSize}</span>
            {/* TODO(redesign): the bed to scale (the table, with the stock where it lies on it)
                needs the machine's travel and homing corner, which the app does not read yet. */}
            <button className="flex items-center gap-1 touch:h-8 touch:px-2 normal-case tracking-normal font-normal text-label hover:text-primary"
              onClick={m.rotateMap}
              title="Turn the map a quarter-turn clockwise, to match the table as you see it from where you sit. Positions and clicks are unchanged">
              <RotateCw size={ICON.xs} /> {m.mapRotation}°
            </button>
          </div>
          <div className="relative flex-1 min-h-0 flex gap-2 mx-3 mb-3 p-2 rounded-lg bg-app border border-subtle">
            <ZBar stockBox={stockBox} />
            <GoToMap enabled={idle && m.zeroed.x && m.zeroed.y} onStockBox={setStockBox} />
            {/* The probe light in the corner, big enough to read from the machine. */}
            <div className="absolute bottom-2 left-2 z-10"><ProbeLight /></div>
          </div>
        </section>

        <div className="flex-shrink-0 max-lg:order-1 max-lg:p-3"><OverrideCards /></div>
      </div>

      {/* ── Right: jog, STOP, console ──────────────────────────────────────── */}
      <div className="w-[300px] xl:w-[344px] flex-shrink-0 flex flex-col min-h-0 overflow-y-auto bg-panel border-l border-subtle max-lg:contents">
        <section className="flex-shrink-0 bg-panel border-b border-subtle max-lg:border-t">
          <div className={paneHeadCls}>
            <span className="flex-1">Jog</span>
            <span className="font-mono normal-case tracking-normal font-normal text-label" title={`Jog feeds, ${feedUnit} — change them under More`}>
              XY {thousands(feedFromMM(m.jogFeedXY, units, ft))} · Z {thousands(feedFromMM(m.jogFeedZ, units, ft))} {feedUnit}
            </span>
          </div>
          <div className="px-4 pb-4 space-y-3">
            {/* The XY step. Z has its own, in the Z column's middle slot. */}
            <div className="flex p-[3px] rounded-lg bg-app border border-subtle" role="radiogroup" aria-label="XY jog step">
              {steps.map((st, i) => (
                <button key={i} role="radio" aria-checked={i === m.jogStepIndex}
                  onClick={() => m.setJogStepIndex(i)}
                  className={cx('flex-1 h-7 rounded-md font-mono text-[12px] tabular-nums',
                    i === m.jogStepIndex ? 'bg-hover text-primary font-semibold' : 'text-tertiary hover:text-primary')}>
                  {stepLabel(st)} {units}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <div className="grid grid-cols-3 gap-1.5 flex-1">
                {XY_PAD.map(({ dx, dy, icon }) => {
                  if (dx === 0 && dy === 0) return (
                    <button key="cancel" className={`${padBtnCls} text-danger`}
                      onClick={m.jogCancel} disabled={!connected} title="Stop jogging">
                      <OctagonX size={20} strokeWidth={1.5} />
                    </button>
                  )
                  // The work direction this arrow means on the turned map.
                  const w = screenDirToWork(dx, dy, m.mapRotation)
                  const axisTag = dx === 0 || dy === 0
                    ? (w.x ? `X${w.x > 0 ? '+' : '−'}` : `Y${w.y > 0 ? '+' : '−'}`)
                    : null
                  return (
                    <button key={`${dx},${dy}`}
                      className={cx(padBtnCls, inStock && '!border-warn')}
                      onClick={() => jog({ x: w.x * stepMM, y: w.y * stepMM })} disabled={!canJog}
                      title={[w.x && axisLabel('X', w.x), w.y && axisLabel('Y', w.y)].filter(Boolean).join(', ')
                        + (inStock ? ' — the tool is below the stock surface, so this jog will cut' : '')}>
                      {icon}
                      {axisTag && <span className="font-mono text-[10px] leading-none text-tertiary">{axisTag}</span>}
                    </button>
                  )
                })}
              </div>
              <div className={cx('flex flex-col gap-1.5', showA ? 'w-[56px]' : 'w-[72px]')}>
                <button className={cx(padBtnCls, 'flex-1')} onClick={() => jog({ z: stepZMM })} disabled={!canJog} title={axisLabel('Z', 1)}>
                  <ArrowUp size={JOG_ICON} strokeWidth={JOG_STROKE} />
                  <span className="font-mono text-[10px] leading-none text-tertiary">Z+</span>
                </button>
                {/* Z's own step, so the big XY step that crosses the stock is never the one
                    Z− plunges by. Sideways on purpose: up/down marks here would read as jogs. */}
                <div className="relative flex w-full h-7 rounded-md border border-subtle bg-app overflow-hidden" role="group" aria-label="Z jog step"
                  title="Z jog step">
                  <button className={`${zStepBtnCls} justify-start pl-1.5`} onClick={() => m.setJogStepIndexZ(stepZIndex - 1)} disabled={stepZIndex === 0}
                    title={stepZIndex === 0 ? 'Smallest Z step' : `Smaller Z step (${stepLabel(stepsZ[stepZIndex - 1])} ${units})`}
                    aria-label="Smaller Z step">−</button>
                  <button className={`${zStepBtnCls} justify-end pr-1.5`} onClick={() => m.setJogStepIndexZ(stepZIndex + 1)} disabled={stepZIndex === stepsZ.length - 1}
                    title={stepZIndex === stepsZ.length - 1 ? 'Largest Z step' : `Larger Z step (${stepLabel(stepsZ[stepZIndex + 1])} ${units})`}
                    aria-label="Larger Z step">+</button>
                  <span className="absolute inset-0 flex items-center justify-center pointer-events-none font-mono text-[11px] tabular-nums text-primary">
                    {stepLabel(stepZMM)}
                  </span>
                </div>
                <button className={cx(padBtnCls, 'flex-1', zDownCuts && '!border-warn')}
                  onClick={() => jog({ z: -stepZMM })} disabled={!canJog}
                  title={axisLabel('Z', -1) + (zDownCuts ? ' — this step goes below the stock surface' : '')}>
                  <ArrowDown size={JOG_ICON} strokeWidth={JOG_STROKE} />
                  <span className="font-mono text-[10px] leading-none text-tertiary">Z−</span>
                </button>
              </div>
              {showA && (
                <div className="w-[56px] flex flex-col gap-1.5" {...helpAttr('rotary-axis')}>
                  <button className={cx(padBtnCls, 'flex-1', turnCuts && '!border-warn')} onClick={() => m.jog({ a: stepADeg })} disabled={!canJogA}
                    title={`A+ ${stepADeg}°${turnCuts ? ' — the tool is below the top of the bar, so turning it will cut' : ''}`}>
                    <APlus size={A_ICON} strokeWidth={A_STROKE} />
                    <span className="font-mono text-[10px] leading-none text-tertiary">A+</span>
                  </button>
                  <div className="relative flex w-full h-7 rounded-md border border-subtle bg-app overflow-hidden" role="group" aria-label="A jog step" title="A jog step">
                    <button className={`${zStepBtnCls} justify-start pl-1.5`} onClick={() => setStepAIndex(stepAIndex - 1)} disabled={stepAIndex === 0}
                      title={stepAIndex === 0 ? 'Smallest A step' : `Smaller A step (${JOG_STEPS_A_DEG[stepAIndex - 1]}°)`} aria-label="Smaller A step">−</button>
                    <button className={`${zStepBtnCls} justify-end pr-1.5`} onClick={() => setStepAIndex(stepAIndex + 1)} disabled={stepAIndex === JOG_STEPS_A_DEG.length - 1}
                      title={stepAIndex === JOG_STEPS_A_DEG.length - 1 ? 'Largest A step' : `Larger A step (${JOG_STEPS_A_DEG[stepAIndex + 1]}°)`} aria-label="Larger A step">+</button>
                    <span className="absolute inset-0 flex items-center justify-center pointer-events-none font-mono text-[11px] tabular-nums text-primary">{stepADeg}°</span>
                  </div>
                  <button className={cx(padBtnCls, 'flex-1', turnCuts && '!border-warn')} onClick={() => m.jog({ a: -stepADeg })} disabled={!canJogA}
                    title={`A− ${stepADeg}°${turnCuts ? ' — the tool is below the top of the bar, so turning it will cut' : ''}`}>
                    <AMinus size={A_ICON} strokeWidth={A_STROKE} />
                    <span className="font-mono text-[10px] leading-none text-tertiary">A−</span>
                  </button>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {m.hasHoming
                ? <button className={btnCls} onClick={() => m.home()} disabled={!canHome} title="Home all axes ($H)"><Home size={15} className="text-icon" />Home all</button>
                : <button className={btnCls} onClick={() => m.zero(['x', 'y', 'z'])} disabled={!idle} title="Make the current position work X0 Y0 Z0">Zero all</button>}
              <button className={btnCls} onClick={() => void m.probeZ()} disabled={!canProbe}
                title={p.probe ? 'The probe reads touching already — clear the plate from the bit, or check the clip and lead' : 'Probe Z with the touch plate (its settings under More)'}>
                <ArrowDownToLine size={15} className="text-icon" />{m.probing ? 'Probing…' : 'Probe Z'}
              </button>
            </div>
            {m.probeError && <p className="text-label text-danger">{m.probeError}</p>}
            <button className="w-full touch:h-8 flex items-center gap-1 text-label text-tertiary hover:text-primary" onClick={() => setMoreOpen(!moreOpen)}>
              {moreOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Homing, probe and motors
            </button>
            {moreOpen && (
              <div className="space-y-2">
                <div className="grid grid-cols-[auto_1fr_auto_1fr] items-center gap-x-1.5 text-label text-secondary"
                  title={`Jog feeds, ${feedUnit}`}>
                  <span>XY</span>
                  <NumericInput value={feedFromMM(m.jogFeedXY, units, ft)} min={0} unit={feedUnit} title={`XY jog feed (${feedUnit}). ${NUMERIC_HINT}`}
                    onChange={(v) => { if (v > 0) m.setJogFeedXY(feedToMM(v, units, ft)) }} className={inputCls} />
                  <span>Z</span>
                  <NumericInput value={feedFromMM(m.jogFeedZ, units, ft)} min={0} unit={feedUnit} title={`Z jog feed (${feedUnit}). ${NUMERIC_HINT}`}
                    onChange={(v) => { if (v > 0) m.setJogFeedZ(feedToMM(v, units, ft)) }} className={inputCls} />
                </div>
                <HomeZeroSection />
              </div>
            )}
          </div>
        </section>

        {/* ONE way to stop that always works, whatever is moving — and beside it one way to
            carry on that always works too: a hold can come from a STOP, a Pause, a program's
            M0 or the controller itself, and Resume was only on the Job card after a Pause, so
            any other hold left typing ~ in the console (issue #13). */}
        <div className="sticky bottom-0 z-20 max-lg:order-2 flex-shrink-0 bg-panel p-4 border-y -mt-px border-subtle flex gap-2">
          <StopButton className="flex-1 min-w-0" />
          <button type="button" onClick={(e) => { e.stopPropagation(); m.resume() }} disabled={!connected}
            title="Resume (~, cycle start): carry on after any hold — a STOP, a Pause or a program's M0. Harmless when nothing is held."
            className={cx('w-24 h-14 flex-shrink-0 flex flex-col items-center justify-center gap-0.5 rounded-xl border text-label font-semibold disabled:opacity-40',
              held ? 'bg-[rgb(22_163_74)] border-transparent text-white hover:brightness-110' : 'bg-hover border-default text-primary hover:bg-hover/70')}>
            <Play size={18} />Resume
          </button>
        </div>

        <section className="flex-1 min-h-[220px] max-lg:flex-none max-lg:h-[260px] max-lg:order-3 bg-panel flex flex-col">
          <div className={paneHeadCls}>
            <span className="flex-1">Console</span>
            <button className="touch:h-8 touch:px-2 normal-case tracking-normal font-normal text-label hover:text-primary" onClick={m.clearLog}>Clear</button>
          </div>
          <div
            ref={logRef}
            className="flex-1 min-h-0 overflow-y-auto mx-4 rounded-lg bg-app border border-subtle px-3 py-2 font-mono text-[12px] leading-[18px] text-secondary whitespace-pre-wrap"
          >
            {/* Button actions (realtime control bytes) are set apart from what was typed
                or sent as a line, so nobody tries to type "Feed override +10 %" back in. */}
            {m.log.map((l, i) => l.startsWith(ACTION_MARK)
              ? <div key={i} className="italic text-tint-select-fg" title="A button action, sent as a realtime control byte — not a command you can type">{l}</div>
              : <div key={i}>{l}</div>)}
          </div>
          <div className="flex items-center gap-2 mx-4 mt-3 mb-4 h-9 pl-2.5 pr-1 rounded-lg bg-app border border-subtle focus-within:border-strong">
            <SquareTerminal size={15} className="text-icon flex-shrink-0" />
            <input
              className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-primary placeholder:text-tertiary focus:outline-none disabled:opacity-50"
              value={cmd}
              onChange={(e) => { setCmd(e.target.value); setHistAt(null) }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { submit(); return }
                const hist = m.cmdHistory
                if (e.key === 'ArrowUp' && hist.length) {
                  e.preventDefault()
                  const at = histAt === null ? hist.length - 1 : Math.max(0, histAt - 1)
                  if (histAt === null) setDraft(cmd)
                  setHistAt(at)
                  setCmd(hist[at])
                } else if (e.key === 'ArrowDown' && histAt !== null) {
                  e.preventDefault()
                  // Past the newest entry is the line that was being typed, as in a shell.
                  if (histAt >= hist.length - 1) { setHistAt(null); setCmd(draft) }
                  else { setHistAt(histAt + 1); setCmd(hist[histAt + 1]) }
                }
              }}
              title="Enter sends · ↑ / ↓ bring back commands typed before"
              disabled={!connected}
              placeholder="G-code or $ command"
            />
            <button className="h-7 px-2.5 rounded-md bg-hover text-label font-medium text-primary hover:bg-hover/70 disabled:opacity-40" onClick={submit} disabled={!connected}>Send</button>
          </div>
        </section>
      </div>
    </div>
  )
}
