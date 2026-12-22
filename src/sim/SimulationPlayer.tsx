// THE PLAYER (03 Simulate): one bar along the bottom of the view — step back, play, step
// on, what is happening and when, the program as a coloured timeline to scrub, and the
// speed — with the read-out of the move above it. Warnings that need words (rapids into
// stock, a spindle too fast, chip-load advice, the program's own messages) stack above
// that. The chip load itself, and the operation it belongs to, are in the Simulate step's
// right-hand panel (design/SimulatePanel). The playback clock is App's (sim/useSimClock).
import { useMemo, useRef, type ReactNode } from 'react'
import { SIM_HEAT_COLORS, AXIS_COLORS, opColor } from '../colors'
import { Play, Pause, SkipBack, SkipForward } from 'lucide-react'
import { useSimStore, type SimSpeed } from '../store/simStore'
import { useUIStore } from '../store/uiStore'
import { formatSimTime, messagesReached, stepTime } from './gcodeParser'
import { useSimInstant, progLen } from './simInstant'
import { useSimOps, opAt } from './simOps'
import { compactOpName } from '../design/format'
import { useToolStore } from '../store/toolStore'
import { cx } from '../ui'

const SPEEDS: SimSpeed[] = [1, 5, 20, 100]

// How many of the latest operator messages the player shows; older ones are dimmed.
const MESSAGES_SHOWN = 3
const MESSAGE_LABEL = { msg: 'MSG', print: 'PRINT', debug: 'DEBUG' } as const
// How many rapids that cut the banner lists by line; the rest are counted.
const GOUGES_LISTED = 4
// Stepping back while playing: up to this many real seconds past a tool change still counts
// as being at it, so a second click goes on to the one before.
const STEP_BACK_GRACE_S = 1

// The heat map's bands, in the legend's words (sim/cutTrail.ts heatBand).
const HEAT_KEY: [number, string][] = [
  [1, '<35%'], [2, '<55%'], [3, '<75%'], [4, 'sweet spot'], [5, 'heavy'], [0, 'not judged'],
]

/** m:ss, or h:mm:ss past the hour — the design's clock. */
function clock(s: number): string {
  const t = Math.max(0, Math.floor(s))
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

/**
 * A value in a read-out: fixed width, so the label beside it never moves. Every field is
 * always rendered; nothing-to-say prints as '—'.
 */
function Slot({ ch, children, align = 'right', color }: { ch: number; children: ReactNode; align?: 'left' | 'right'; color?: string }) {
  return <span className="inline-block tabular-nums" style={{ width: `${ch}ch`, textAlign: align, color }}>{children}</span>
}

const thousands = (n: number) => Math.round(n).toLocaleString('en-US').replace(/,/g, ' ')

export default function SimulationPlayer() {
  const playing = useSimStore((s) => s.playing)
  const speed = useSimStore((s) => s.speed)
  const elapsedTimeS = useSimStore((s) => s.elapsedTimeS)
  const totalTimeS = useSimStore((s) => s.totalTimeS)
  const segments = useSimStore((s) => s.segments)
  const genZOff = useSimStore((s) => s.genZOff)
  const messages = useSimStore((s) => s.messages)
  const toolStarts = useSimStore((s) => s.toolStarts)
  const rapidGouges = useSimStore((s) => s.rapidGouges)
  const gcode = useSimStore((s) => s.gcode)
  const simView = useUIStore((s) => s.simView)
  const heat3d = useUIStore((s) => s.sim3d.heat)
  const heat2d = useUIStore((s) => s.sim2d.heat)
  const tools = useToolStore((s) => s.tools)
  const { play, pause, stop, seekToTime, setSpeed } = useSimStore()
  const now = useSimInstant()
  const ops = useSimOps()
  const barRef = useRef<HTMLDivElement>(null)

  // The tool CHANGES: every tool start but the first, which is the start of the run.
  const toolChanges = useMemo(() => toolStarts.slice(1).map((t, i) => (
    { ...t, n: i + 2, timeS: segments[t.segIdx]?.startTimeS ?? 0 })), [toolStarts, segments])

  if (!gcode) return null

  const { inch, units, curSeg, pos, currentLineNum, spindleRpm, actualFeed, progFeed, fUnit } = now
  const progress = totalTimeS > 0 ? elapsedTimeS / totalTimeS : 0
  // The step buttons: between tool changes, and to the two ends past the last of them.
  const changeTimes = toolChanges.map((c) => c.timeS)
  const backTo = stepTime(changeTimes, elapsedTimeS, -1, totalTimeS, playing ? STEP_BACK_GRACE_S * speed : 0)
  const onTo = stepTime(changeTimes, elapsedTimeS, 1, totalTimeS)
  const toolAt = (t: number) => toolChanges.find((c) => c.timeS === t)
  const prevTool = toolAt(backTo), nextTool = toolAt(onTo)
  // The start is a reset, as the button always was: it stops a running playback.
  const stepBack = () => (backTo > 0 ? seekToTime(backTo) : stop())
  const stepForward = () => seekToTime(onTo)

  // Positions as the design reads them: 2 decimals in mm, 3 in inches.
  const at = (mm: number) => (inch ? (mm / 25.4).toFixed(3) : mm.toFixed(2))
  const lastLineNum = segments.length > 0 ? segments[segments.length - 1].lineIdx + 1 : 0
  const wLine = Math.max(4, thousands(lastLineNum).length)
  const reached = messagesReached(messages, segments, elapsedTimeS, totalTimeS)
  const shownMessages = messages.slice(Math.max(0, reached - MESSAGES_SHOWN), reached)
  const worstGouges = [...rapidGouges].sort((a, b) => b.depthMM - a.depthMM).slice(0, GOUGES_LISTED)

  const cur = opAt(ops, elapsedTimeS)
  const curOp = cur >= 0 ? ops[cur].op : undefined
  const curName = curOp ? compactOpName(curOp, tools.find((t) => t.id === curOp.toolId)) : ''
  const finished = !playing && totalTimeS > 0 && elapsedTimeS >= totalTimeS
  const status = finished ? 'Finished'
    : playing ? (curSeg?.rapid ? `Rapid${curName ? ` · ${curName}` : ''}` : curName ? `Cutting · ${curName}` : 'Cutting')
    : elapsedTimeS <= 0 ? 'Ready' : `Paused${curName ? ` · ${curName}` : ''}`

  // Scrubbing: a press on the timeline seeks there, and dragging keeps seeking.
  const seekAt = (clientX: number) => {
    const el = barRef.current
    if (!el || totalTimeS <= 0) return
    const r = el.getBoundingClientRect()
    seekToTime(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * totalTimeS)
  }
  const bands = ops.length > 0 ? ops : [{ opId: 'all', op: undefined, startS: 0, endS: totalTimeS }]

  return (
    // Bottom-pinned column: the last child holds its place and the stack grows UPWARD, so
    // the rows that come and go (the warnings) live at the TOP. Its width keeps 54 px clear
    // on each side for the zoom bar in the bottom right corner (canvas/types ZOOM_BAR_ROOM).
    <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 select-none w-[min(720px,calc(100%-108px))]">
      {/* Rapids that cut into the stock (sim/rapidGouge.ts) — click a line to go to it */}
      {worstGouges.length > 0 && (
        <div className="max-w-md bg-raised/95 border border-danger/60 rounded-lg px-3 py-1.5 text-label text-danger text-center whitespace-normal">
          {rapidGouges.length} rapid (G0) move{rapidGouges.length === 1 ? '' : 's'} run{rapidGouges.length === 1 ? 's' : ''} into
          stock at full speed. Often it is stock a later pass clears anyway; in 3D, magenta marks
          any the finished part keeps.
          <div className="flex flex-wrap justify-center gap-x-3 mt-0.5 font-mono">
            {worstGouges.map((g) => (
              <button key={g.segIdx} title="Go to this move"
                onClick={() => seekToTime(segments[g.segIdx]?.startTimeS ?? 0)}
                className="underline decoration-dotted">
                line {g.lineIdx + 1} · {progLen(g.depthMM, inch)} {units}
              </button>
            ))}
            {rapidGouges.length > GOUGES_LISTED && <span>+{rapidGouges.length - GOUGES_LISTED} more</span>}
          </div>
        </div>
      )}

      {/* Surface-speed warning — explains the red spindle and how (or whether) to fix it */}
      {now.spindleTooFast && now.spindleHint && (
        <div className="max-w-md bg-raised/95 border border-danger/60 rounded-lg px-3 py-1.5 text-label text-danger text-center whitespace-normal pointer-events-none">
          Spindle too fast — {now.spindleHint}
        </div>
      )}

      {/* How to get the chip load back into the sweet spot */}
      {now.suggestion && (
        <div className="max-w-md bg-raised/95 border border-default rounded-lg px-3 py-1 text-label text-secondary text-center whitespace-normal pointer-events-none">
          Chip load: {now.suggestion}
        </div>
      )}

      {/* Operator messages, (MSG, …) and (PRINT, …): the latest few the run has reached. */}
      {shownMessages.length > 0 && (
        <div className="max-w-md bg-raised/95 border border-default rounded-lg px-2 py-1 text-label flex flex-col gap-0.5">
          {shownMessages.map((m, i) => (
            <button key={`${m.lineIdx}-${i}`} title={`Line ${m.lineIdx + 1} — click to go there`}
              onClick={() => seekToTime(m.segIdx < segments.length ? segments[m.segIdx].startTimeS : totalTimeS)}
              className={cx('flex items-baseline gap-2 text-left truncate hover:text-primary',
                i < shownMessages.length - 1 ? 'text-tertiary' : 'text-primary')}>
              <span className="font-mono text-tertiary shrink-0">{MESSAGE_LABEL[m.kind]}</span>
              <span className="truncate">{m.text}</span>
            </button>
          ))}
        </div>
      )}

      {/* Key to the heat map (sim/cutTrail.ts heatBand): the 2D trail, or the carve in 3D. */}
      {(simView === '2d' ? heat2d : heat3d) && (
        <div className="bg-raised/95 border border-default rounded-lg px-3 py-1 text-label text-secondary flex items-center gap-2.5 whitespace-nowrap pointer-events-none">
          <span className="text-tertiary">{simView === '2d' ? 'Trail' : 'Cut'} · chip vs aim</span>
          {HEAT_KEY.map(([band, label]) => (
            <span key={band} className="flex items-center gap-1">
              <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: SIM_HEAT_COLORS[band] }} />
              {label}
            </span>
          ))}
        </div>
      )}

      {/* The move at the playhead: X and Y from the work origin (the program's own frame,
          turned onto the drawing's axes), Z as the machine reads it. */}
      <div className="bg-raised/95 border border-default rounded-md px-3 h-7 flex items-center gap-3.5 font-mono text-[12px] text-secondary whitespace-nowrap pointer-events-none"
        title={curSeg && !curSeg.rapid ? `Programmed feed ${progFeed(curSeg.feedRateMmMin)} ${fUnit}; F is the speed the machine really reaches here` : undefined}>
        <span>Ln <Slot ch={wLine}>{currentLineNum ? thousands(currentLineNum) : '—'}</Slot></span>
        <span><span style={{ color: AXIS_COLORS.x }}>X</span> <Slot ch={8}>{pos ? at(pos.x) : '—'}</Slot></span>
        <span><span style={{ color: AXIS_COLORS.y }}>Y</span> <Slot ch={8}>{pos ? at(pos.y) : '—'}</Slot></span>
        <span><span style={{ color: AXIS_COLORS.z }}>Z</span> <Slot ch={8}>{pos ? at(pos.z + genZOff) : '—'}</Slot></span>
        <span>F <Slot ch={6}>{!curSeg ? '—' : curSeg.rapid ? 'rapid' : thousands(Number(progFeed(actualFeed)))}</Slot></span>
        <span>S <Slot ch={6}>{spindleRpm > 0 ? thousands(spindleRpm) : '—'}</Slot></span>
      </div>

      {/* The controls */}
      <div className="w-full h-14 flex items-center gap-3 pl-3 pr-2.5 rounded-xl bg-raised border border-default shadow-[0_8px_24px_rgb(0_0_0/0.4)]">
        <button title={prevTool ? `Back to tool: ${prevTool.name}` : 'Back to the start'} aria-label="Previous tool change"
          onClick={stepBack} className="w-8 h-8 flex items-center justify-center rounded-md text-icon hover:text-primary hover:bg-hover">
          <SkipBack size={16} />
        </button>
        <button title={playing ? 'Pause (Space)' : 'Play (Space)'} onClick={() => (playing ? pause() : play())}
          className="w-9 h-9 rounded-full border border-default bg-hover text-primary flex items-center justify-center hover:bg-hover/70">
          {playing ? <Pause size={16} /> : <Play size={16} className="ml-0.5" />}
        </button>
        <button title={nextTool ? `Next tool: ${nextTool.name}` : 'To the end'} aria-label="Next tool change"
          onClick={stepForward} className="w-8 h-8 flex items-center justify-center rounded-md text-icon hover:text-primary hover:bg-hover">
          <SkipForward size={16} />
        </button>

        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <div className="flex items-center gap-3 text-label">
            <span className="flex-1 min-w-0 truncate font-semibold text-primary">{status}</span>
            <span className="font-mono text-[12px] text-secondary tabular" title={`${formatSimTime(elapsedTimeS)} of ${formatSimTime(totalTimeS)}`}>
              {clock(elapsedTimeS)} / {clock(totalTimeS)}
            </span>
          </div>
          {/* The program, each operation as long as it runs. Press and drag to scrub. */}
          <div ref={barRef} className="relative h-2.5 flex items-center cursor-pointer touch-none"
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); seekAt(e.clientX) }}
            onPointerMove={(e) => { if (e.buttons & 1) seekAt(e.clientX) }}
            role="slider" aria-label="Playback position" aria-valuemin={0} aria-valuemax={Math.round(totalTimeS)} aria-valuenow={Math.round(elapsedTimeS)}>
            <div className="w-full h-1.5 flex gap-[2px]">
              {bands.map((b) => {
                const dur = b.endS - b.startS
                const done = dur > 0 ? Math.max(0, Math.min(1, (elapsedTimeS - b.startS) / dur)) : 0
                const color = b.op ? opColor(b.op) : 'rgb(var(--text-secondary))'
                return (
                  <span key={b.opId + b.startS} className="relative h-full rounded-[2px] overflow-hidden"
                    style={{ flexGrow: dur, flexBasis: 0, background: `color-mix(in srgb, ${color} 30%, transparent)` }}
                    title={b.op ? `${compactOpName(b.op, tools.find((t) => t.id === b.op!.toolId))} · ${clock(dur)}` : undefined}>
                    <span className="absolute inset-y-0 left-0" style={{ width: `${done * 100}%`, background: color }} />
                  </span>
                )
              })}
            </div>
            {/* Tool changes: a tick each, a click goes there. */}
            {toolChanges.map((c) => (
              <button key={c.segIdx} title={`Tool ${c.n}: ${c.name} — go to this tool change`}
                aria-label={`Go to tool ${c.n}, ${c.name}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => seekToTime(c.timeS)}
                style={{ left: `${totalTimeS > 0 ? (c.timeS / totalTimeS) * 100 : 0}%` }}
                className="absolute -top-1.5 -translate-x-1/2 w-2 h-1.5 flex justify-center">
                <span className="w-[2px] h-1.5 rounded-full bg-warn" />
              </button>
            ))}
            <span className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[3px] h-4 rounded-full bg-primary pointer-events-none"
              style={{ left: `${progress * 100}%` }} />
          </div>
        </div>

        <div className="flex items-center gap-0.5 p-[3px] rounded-lg bg-app border border-subtle">
          {SPEEDS.map((s) => (
            <button key={s} onClick={() => setSpeed(s)} aria-pressed={speed === s}
              className={cx('h-6 px-2 rounded-md font-mono text-[12px] transition-colors',
                speed === s ? 'bg-hover text-primary font-semibold' : 'text-tertiary hover:text-primary')}>
              {s}×
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
