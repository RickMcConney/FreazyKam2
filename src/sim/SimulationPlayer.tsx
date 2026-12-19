import CloseButton from '../components/CloseButton'
import { useEffect, useMemo, type ReactNode } from 'react'
import { ICON } from '../theme'
import { SIM_HEAT_COLORS } from '../colors'
import { Play, Pause, Rewind, FastForward, FileText } from 'lucide-react'
import { useSimStore, type SimSpeed } from '../store/simStore'
import { closeSimulation } from './closeSimulation'
import { useUIStore } from '../store/uiStore'
import { useWorkpieceStore, MATERIAL_INFO, MM_PER_INCH as MM_PER_IN, feedValue, feedUnit } from '../store/workpieceStore'
import { spindleDialLabel } from '../store/spindle'
import type { ToolType } from '../store/toolStore'
import { targetChipLoad, aimChipLoad, CHIP_RUBBING_RATIO, CHIP_HEAVY_RATIO } from '../cam/feeds'
import { getCurrentSegIdx, interpolatePos, segTool, segFeedAt, toolTypeOf, feedDiameterOf, formatSimTime, messagesReached, stepTime } from './gcodeParser'

const SPEEDS: SimSpeed[] = [1, 5, 20, 100]

const MESSAGE_LABEL = { msg: 'MSG', print: 'PRINT', debug: 'DEBUG' } as const
// How many rapids that cut the banner lists by line; the rest are counted.
const GOUGES_LISTED = 4

// The seek slider's thumb, as browsers draw a native range input.
const THUMB_PX = 16
// Stepping back while playing: up to this many real seconds past a tool change still counts
// as being at it, so a second click goes on to the one before.
const STEP_BACK_GRACE_S = 1

// The heat map's bands, in the legend's words (sim/cutTrail.ts heatBand).
const HEAT_KEY: [number, string][] = [
  [1, '<35%'], [2, '<55%'], [3, '<75%'], [4, 'sweet spot'], [5, 'heavy'], [0, 'not judged'],
]

// Chip-load bands: actual / target ratio → color + meaning.
const CHIP_STATUS = {
  rubbing: { color: '#ef4444', label: 'rubbing · too hot' },   // too low
  good:    { color: '#22c55e', label: 'sweet spot' },
  heavy:   { color: '#3b82f6', label: 'chips too large' },     // too high
  none:    { color: '#9ca3af', label: '' },
} as const

function chipStatus(actual: number | null, target: number): keyof typeof CHIP_STATUS {
  if (actual === null || target <= 0) return 'none'
  const r = actual / target
  if (r < CHIP_RUBBING_RATIO) return 'rubbing'
  if (r > CHIP_HEAVY_RATIO) return 'heavy'
  return 'good'
}

// Widest value each field ever holds, in monospace characters. The bars are centred
// overlays, so a field that grows by one character slides the whole row sideways — and a
// row of numbers that moves while it updates cannot be read at all.
const W_Z = 8            // -999.999 (mm) / -39.3701 (in)
const W_RPM = 5          // 99999
const W_DIAL = 11        // ' · dial 5.5' (dial tables top out at 6, rounded to half-detents)
const W_UNIT = 6         // 'mm/min' / 'in/min' / 'mm/s'
const W_CHIP_LABEL = 17  // 'rubbing · too hot'

// Read-outs follow the toolbar mm/in toggle, like every other length in the app — not
// the units the program declares. simStore holds everything in mm (the parser converts an
// inch program on the way in — the heightfield and cut trail depend on that), so the
// conversion belongs here, at the last step.
const progLen = (mm: number, inch: boolean) => (inch ? (mm / MM_PER_IN).toFixed(4) : mm.toFixed(3))
const progFz = (mm: number, inch: boolean) => (inch ? (mm / MM_PER_IN).toFixed(4) : mm.toFixed(3))
// Surface speed is quoted in the idiom of the display units: SFM in inch mode,
// m/min in metric. Same number, the name a machinist would reach for.
const FT_PER_M = 3.28084
const progSurf = (mMin: number, inch: boolean) =>
  inch ? `${Math.round(mMin * FT_PER_M)} ft/min` : `${Math.round(mMin)} m/min`

/**
 * A value in a status bar: fixed width, so the label beside it never moves.
 *
 * Every field is always rendered — a field that disappears when it has nothing to say
 * (chip load during a rapid, the status word between cuts) re-flows everything after it,
 * which is the same unreadable flicker by another route. Nothing-to-say prints as '—'.
 */
function Slot({ ch, children, align = 'right', color }: {
  ch: number
  children: ReactNode
  align?: 'left' | 'right'
  color?: string
}) {
  return (
    <span
      className="inline-block tabular-nums"
      style={{ width: `${ch}ch`, textAlign: align, color }}
    >
      {children}
    </span>
  )
}

export default function SimulationPlayer() {
  const playing = useSimStore((s) => s.playing)
  const speed = useSimStore((s) => s.speed)
  const elapsedTimeS = useSimStore((s) => s.elapsedTimeS)
  const totalTimeS = useSimStore((s) => s.totalTimeS)
  const segments = useSimStore((s) => s.segments)
  const genZOff = useSimStore((s) => s.genZOff)
  const toolStates = useSimStore((s) => s.toolStates)
  const messages = useSimStore((s) => s.messages)
  const toolStarts = useSimStore((s) => s.toolStarts)
  const rapidGouges = useSimStore((s) => s.rapidGouges)
  const gcode = useSimStore((s) => s.gcode)
  const gcodeViewerOpen = useSimStore((s) => s.gcodeViewerOpen)
  const units = useWorkpieceStore((s) => s.units)
  const ft = useWorkpieceStore((s) => s.feedTime)
  const progFeed = (mmMin: number) => feedValue(mmMin, units, ft)
  const fUnit = feedUnit(units, ft)
  const material = useWorkpieceStore((s) => s.material)
  const machineRigidity = useWorkpieceStore((s) => s.machineRigidity)
  const minSpindleRpm = useWorkpieceStore((s) => s.minSpindleRpm)
  const spindleType = useWorkpieceStore((s) => s.spindleType)
  const customDialRpm = useWorkpieceStore((s) => s.customDialRpm)
  const workspaceTab = useUIStore((s) => s.workspaceTab)
  const { play, pause, stop, seekToTime, setSpeed, toggleGcodeViewer } = useSimStore()

  // Animation loop — reads fresh store state each frame to avoid stale closures
  useEffect(() => {
    if (!playing) return
    let rafId = 0
    let lastTs: number | null = null

    function tick(ts: number) {
      if (lastTs !== null) {
        const dt = (ts - lastTs) / 1000
        const state = useSimStore.getState()
        if (!state.playing) return   // simulation ended or paused, stop loop
        state.advanceTime(dt * state.speed)
      }
      lastTs = ts
      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [playing])

  // The tool CHANGES: every tool start but the first, which is the start of the run.
  const toolChanges = useMemo(() => toolStarts.slice(1).map((t, i) => (
    { ...t, n: i + 2, timeS: segments[t.segIdx]?.startTimeS ?? 0 })), [toolStarts, segments])

  if (!gcode) return null

  const inch = units === 'in'
  // Feed values are one char wider in inch (3937.0 vs 99999) and per second (1666.7);
  // 'rapid' fits either way.
  const wFeed = inch || ft === 's' ? 6 : 5
  const wFz = inch ? 6 : 5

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
  const segIdx = getCurrentSegIdx(segments, elapsedTimeS)
  const curSeg = segIdx >= 0 ? segments[segIdx] : null
  const pos = interpolatePos(segments, elapsedTimeS)
  const currentLineNum = curSeg ? curSeg.lineIdx + 1 : 0

  // Spindle speed (read from the G-code) + chip-load feedback for the current move.
  const ts = curSeg ? segTool(curSeg, toolStates) : null
  const spindleRpm = ts?.spindleRpm ?? 0
  // A drill is judged as the end mill it is shaped like, as it always was here.
  const toolType: ToolType = ts ? (toolTypeOf(ts) === 'drill' ? 'endmill' : toolTypeOf(ts)) : 'endmill'
  const feedDiaMM = ts ? feedDiameterOf(ts) : 0
  const targetFz = ts ? targetChipLoad(toolType, feedDiaMM, material, ts.toolChipCeilingMM) : 0
  // Chip-load color applies only to steady side-cutting: the tip must be below the
  // material top (z < 0, not cutting air) AND not descending. Descending moves —
  // ramp-in, plunges, helical entries — run a deliberately reduced feed and have
  // light engagement, so judging them as steady-state would falsely read "rubbing".
  const descending = !!curSeg && curSeg.z < curSeg.prevZ - 1e-3
  // Segments are top-referenced (simStore.loadGcode), so below zero is in the material.
  // A stay-down link run at feed (markFeedLinks) cuts nothing either.
  const cutting = !!curSeg && !curSeg.rapid && !curSeg.travel && !!pos && pos.z < -0.001 && !descending
  // The speed the machine is REALLY moving at this instant (sim/motionPlanner.ts), not the
  // F word: on a short move or into a corner it never gets there, and the chip thins.
  const actualFeed = curSeg ? segFeedAt(curSeg, elapsedTimeS) : 0
  const actualFz = ts && cutting && spindleRpm > 0 && ts.fluteCount > 0
    ? actualFeed / (spindleRpm * ts.fluteCount)
    : null
  // Display the intrinsic target, but judge the color against the rigidity-adjusted
  // aim — so a hobby machine running its lighter chip still reads "sweet spot".
  const aimFz = ts ? aimChipLoad(toolType, feedDiaMM, material, machineRigidity, ts.toolChipCeilingMM) : 0
  const status = chipStatus(actualFz, aimFz)
  const chip = CHIP_STATUS[status]
  // For manual feeds, suggest the feed that puts chip load in the sweet spot at the
  // current spindle & flute count, with the RPM direction as an alternative lever.
  const sweetFeed = ts ? Math.round(aimFz * spindleRpm * ts.fluteCount) : 0
  // Rubbing only because the machine is SLOWING here — a corner, or a move too short to
  // get up to speed — while the programmed feed itself is fine. Raising the F word does
  // nothing for that, so no feed advice is given; and a banner that came and went at
  // every corner flashed too fast to read. The trail's heat map shows those spots instead.
  const programmedFz = actualFz !== null && curSeg ? curSeg.feedRateMmMin / (spindleRpm * ts!.fluteCount) : null
  const slowingDown = status === 'rubbing' && chipStatus(programmedFz, aimFz) !== 'rubbing'
  const suggestion =
    slowingDown ? '' :
    status === 'rubbing' && sweetFeed > 0 ? `raise feed to ~${progFeed(sweetFeed)} ${fUnit} (or lower RPM / fewer flutes)` :
    status === 'heavy'   && sweetFeed > 0 ? `lower feed to ~${progFeed(sweetFeed)} ${fUnit} (or raise RPM / more flutes)` : ''

  // Surface-speed (Vc) check: metals carry a safe cutting-speed ceiling. If the
  // programmed spindle drives the edge past it — typically because the machine's
  // minimum RPM is still too fast for the bit diameter — the cut runs hot (built-up
  // edge on aluminum, edge wear on brass). Flag it so the spindle reads red.
  const vcCeilingMMin = MATERIAL_INFO[material].maxSurfaceSpeedMMin
  const dia = ts?.toolDiameterMM ?? 0
  const surfaceSpeedMMin = dia > 0 && spindleRpm > 0 ? (Math.PI * dia * spindleRpm) / 1000 : 0
  // Compare on whole m/min so a 1-rpm integer rounding in the G-code (≈0.01 m/min)
  // doesn't flag a spindle that's sitting right on the ceiling.
  const spindleTooFast = !!vcCeilingMMin && Math.round(surfaceSpeedMMin) > vcCeilingMMin

  // When the spindle reads red, explain *why* and whether the user can fix it:
  //  • safeRpm   — fastest spindle that keeps this bit under the material's Vc limit.
  //  • machine-constrained — even the machine's slowest spindle is over the limit,
  //    so no RPM helps; only a smaller bit (or a lower-min spindle) will.
  const safeRpm = vcCeilingMMin && dia > 0 ? Math.floor((vcCeilingMMin * 1000) / (Math.PI * dia)) : 0
  const maxBitMM = vcCeilingMMin && minSpindleRpm > 0 ? (vcCeilingMMin * 1000) / (Math.PI * minSpindleRpm) : 0
  const machineConstrained = spindleTooFast && safeRpm > 0 && safeRpm < minSpindleRpm
  const spindleHint = !spindleTooFast ? '' : machineConstrained
    ? `${MATERIAL_INFO[material].label} should stay under ${progSurf(vcCeilingMMin!, inch)}, but a Ø${progLen(dia, inch)} ${units} tool reaches that at ${safeRpm} RPM — below your machine's ${minSpindleRpm} RPM minimum. The spindle can't slow down enough, so lowering RPM won't help: use a tool ≤ ${progLen(maxBitMM, inch)} ${units}, or fit a spindle that runs slower.`
    : `${MATERIAL_INFO[material].label} should stay under ${progSurf(vcCeilingMMin!, inch)}. Lower the spindle to ≤ ${safeRpm} RPM for this Ø${progLen(dia, inch)} ${units} tool (or turn on auto feeds & speeds to set it automatically).`

  // The elapsed clock never runs longer than the total, so the total's width sizes both.
  const totalTimeStr = formatSimTime(totalTimeS)
  const lastLineNum = segments.length > 0 ? segments[segments.length - 1].lineIdx + 1 : 0
  const wLine = Math.max(4, String(lastLineNum).length)
  const dialLabel = spindleDialLabel(spindleType, spindleRpm, customDialRpm)
  // The operator messages playback has reached — what the controller's console would be
  // showing at this point in the job.
  const reached = messagesReached(messages, segments, elapsedTimeS, totalTimeS)
  const shownMessages = messages.slice(0, reached)
  // The deepest rapids that cut, deepest first — the ones worth looking at.
  const worstGouges = [...rapidGouges].sort((a, b) => b.depthMM - a.depthMM).slice(0, GOUGES_LISTED)

  return (
    // Bottom-pinned column: the last child holds its place and the stack grows UPWARD, so
    // the rows that come and go (the two hint banners) live at the TOP. Below the bars they
    // shunted the whole player up and down every time the chip load crossed a band.
    // w-max: placed at left-1/2, the box may only size itself into the canvas's right half, and
    // on a narrow window that squeezed the two columns below — the message column, which has
    // no width of its own, gave way first and the controls slid over it.
    <div className="absolute bottom-12 left-1/2 -translate-x-1/2 w-max z-20 flex flex-col items-center gap-1.5 select-none">
      {/* Rapids that cut into the stock (sim/rapidGouge.ts) — click a line to go to it */}
      {worstGouges.length > 0 && (
        <div className="max-w-md bg-red-50/95 dark:bg-red-950/90 border border-red-300 dark:border-red-800 rounded-md px-3 py-1.5 text-body text-red-700 dark:text-red-300 text-center whitespace-normal">
          ⚠ {rapidGouges.length} rapid (G0) move{rapidGouges.length === 1 ? '' : 's'} run{rapidGouges.length === 1 ? 's' : ''} into
          stock at full speed. Often it is stock a later pass clears anyway; in 3D, red marks
          any the finished part keeps.
          <div className="flex flex-wrap justify-center gap-x-3 mt-0.5 font-mono">
            {worstGouges.map((g) => (
              <button
                key={g.segIdx}
                title="Go to this move"
                onClick={() => seekToTime(segments[g.segIdx]?.startTimeS ?? 0)}
                className="underline decoration-dotted hover:text-red-900 dark:hover:text-red-100"
              >
                line {g.lineIdx + 1} · {progLen(g.depthMM, inch)} {units}
              </button>
            ))}
            {rapidGouges.length > GOUGES_LISTED && <span>+{rapidGouges.length - GOUGES_LISTED} more</span>}
          </div>
        </div>
      )}

      {/* Surface-speed warning — explains the red spindle and how (or whether) to fix it */}
      {spindleTooFast && spindleHint && (
        <div className="max-w-md bg-red-50/95 dark:bg-red-950/90 border border-red-300 dark:border-red-800 rounded-md px-3 py-1.5 text-body text-red-700 dark:text-red-300 text-center whitespace-normal pointer-events-none">
          ⚠ Spindle too fast ({progSurf(surfaceSpeedMMin, inch)}) — {spindleHint}
        </div>
      )}

      {/* How to get the chip load back into the sweet spot */}
      {suggestion && (
        <div className="max-w-md bg-gray-50/95 dark:bg-neutral-900/95 border border-gray-300 dark:border-neutral-700 rounded-md px-3 py-1 text-body text-gray-600 dark:text-neutral-400 text-center whitespace-normal pointer-events-none">
          {suggestion}
        </div>
      )}

      {/* The messages and the bottom group side by side, centred on the canvas together. The
          message column is two thirds of the bars' (2fr : 3fr); the bars' is at least as wide as
          its widest content (minmax(max-content, …) — the plain grid-cols-2 let it shrink below
          that, and the readouts spilled out of their boxes). The message column is there from the start, empty until a message is
          reached, so the controls never move when the first one arrives; its box adds no width
          of its own (it is absolutely placed in its cell). */}
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(max-content,3fr)] gap-2">
        {/* Operator messages, (MSG, …) and (PRINT, …): every one the run has reached, the
            latest brightest, in a box that scrolls once it fills and follows each new one in.
            Click one to jump to where it is sent. Beside the bottom group, in a grid of two equal
            columns, so it is as wide as the bars and exactly as tall as the group — top level with
            the Line readout, bottom with the trail key — and the pair is centred on the canvas
            together (hung off the group's edge, it ran off the canvas's left side). Above the
            controls they stood over the part. Scrolled by a callback ref, not
            an effect — the component returns early above, so no hook may sit down here — and
            only when a NEW message arrives, so scrolling back through older ones holds. */}
        {/* The cell takes the row's height; the box fills it and scrolls, so it never grows it. */}
        <div className="relative">
        {shownMessages.length > 0 && (
          <div
            ref={(el) => {
              if (el && el.dataset.reached !== String(reached)) { el.dataset.reached = String(reached); el.scrollTop = el.scrollHeight }
            }}
            className="absolute inset-0 overflow-y-auto bg-gray-50/95 dark:bg-neutral-900/95 border border-gray-300 dark:border-neutral-700 rounded-md px-2 py-1 text-body flex flex-col gap-0.5 shadow-xl"
          >
            {shownMessages.map((m, i) => (
              <button
                key={`${m.lineIdx}-${i}`}
                title={`Line ${m.lineIdx + 1} — click to go there`}
                onClick={() => seekToTime(m.segIdx < segments.length ? segments[m.segIdx].startTimeS : totalTimeS)}
                className={[
                  // shrink-0: in a column of capped height the rows otherwise shrink to fit it,
                  // and with their text clipped (truncate) they drew over one another.
                  'shrink-0 flex items-baseline gap-2 text-left truncate hover:text-blue-600 dark:hover:text-blue-400',
                  i < shownMessages.length - 1 ? 'text-gray-500 dark:text-neutral-500' : 'text-gray-800 dark:text-neutral-200',
                ].join(' ')}
              >
                <span className="font-mono text-gray-500 dark:text-neutral-400 shrink-0">{MESSAGE_LABEL[m.kind]}</span>
                <span className="truncate">{m.text}</span>
              </button>
            ))}
          </div>
        )}
        </div>

        {/* The bottom group — line readout, controls, chip readout, trail key. Stretched, so the
            Line readout, the controls and the Spindle readout are one width — the widest of the
            three, and the trail key under them too — each with its contents centred. */}
        <div className="flex flex-col items-stretch gap-1.5">
          {/* Stats bar */}
          <div className="bg-gray-50/95 dark:bg-neutral-900/95 border border-gray-300 dark:border-neutral-700 rounded-md px-3 py-1 text-body font-mono text-gray-700 dark:text-neutral-300 flex justify-center gap-3 whitespace-nowrap pointer-events-none">
            <span>Line: <Slot ch={wLine}>{currentLineNum || '—'}</Slot></span>
            <span>Z: <Slot ch={W_Z}>{pos ? progLen(pos.z + genZOff, inch) : '—'}</Slot> {units}</span>
            {/* 'rapid' is the feed's VALUE, not a replacement label — swapping the label out
                was half the flicker, and it moved the clock beside it. */}
            <span className={curSeg?.rapid ? 'text-gray-600 dark:text-neutral-400' : ''}>
              {/* The speed the machine actually reaches, then the programmed feed: they part
                  company on every short move and every corner. */}
              F: <Slot ch={wFeed}>
                {!curSeg ? '—' : curSeg.rapid ? 'rapid' : progFeed(actualFeed)}
              </Slot>
              <Slot ch={wFeed + 1} align="left">
                {curSeg && !curSeg.rapid ? `/${progFeed(curSeg.feedRateMmMin)}` : ''}
              </Slot>
              {/* Held in a fixed slot rather than dropped on a rapid — vanishing would move
                  the clock beside it, which is the flicker this bar is built to avoid. */}
              <Slot ch={W_UNIT} align="left">{curSeg && !curSeg.rapid ? ` ${fUnit}` : ''}</Slot>
            </span>
            <span className="text-gray-500 dark:text-neutral-400">
              <Slot ch={totalTimeStr.length}>{formatSimTime(elapsedTimeS)}</Slot> / {totalTimeStr}
            </span>
          </div>

          {/* Controls */}
          <div className="bg-gray-50/95 dark:bg-neutral-900/95 border border-gray-300 dark:border-neutral-700 rounded-xl px-3 py-1.5 flex items-center justify-center gap-2 shadow-xl">
            {/* Back to the tool change before this point, else the start */}
            <button
              title={prevTool ? `Back to tool: ${prevTool.name}` : 'Back to the start'}
              aria-label="Previous tool change"
              onClick={stepBack}
              className="text-gray-500 dark:text-neutral-400 hover:text-gray-900 dark:hover:text-neutral-100 transition-colors p-0.5"
            >
              <Rewind size={ICON.md} />
            </button>

            {/* Play / Pause */}
            <button
              title={playing ? 'Pause (Space)' : 'Play (Space)'}
              onClick={() => (playing ? pause() : play())}
              className="w-7 h-7 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center transition-colors"
            >
              {playing ? <Pause size={ICON.sm} /> : <Play size={ICON.sm} className="ml-0.5" />}
            </button>

            {/* On to the next tool, else the end */}
            <button
              title={nextTool ? `Next tool: ${nextTool.name}` : 'To the end'}
              aria-label="Next tool change"
              onClick={stepForward}
              className="text-gray-500 dark:text-neutral-400 hover:text-gray-900 dark:hover:text-neutral-100 transition-colors p-0.5"
            >
              <FastForward size={ICON.md} />
            </button>

            {/* Seek slider, with a mark where each new tool starts cutting — click one to go there */}
            <div className="relative w-56 flex items-center">
              <input
                type="range"
                min={0}
                max={1000}
                value={Math.round(progress * 1000)}
                onChange={(e) => seekToTime((parseInt(e.target.value) / 1000) * totalTimeS)}
                className="w-full h-1 accent-blue-500 cursor-pointer"
              />
              {toolChanges.map((c) => (
                <button
                  key={c.segIdx}
                  title={`Tool ${c.n}: ${c.name} — go to this tool change`}
                  aria-label={`Go to tool ${c.n}, ${c.name}`}
                  onClick={() => seekToTime(c.timeS)}
                  // The thumb's CENTRE runs from half its width in to half its width short, so the
                  // marks do too, or they would drift off the thumb toward both ends.
                  style={{ left: `calc(${THUMB_PX / 2}px + (100% - ${THUMB_PX}px) * ${totalTimeS > 0 ? c.timeS / totalTimeS : 0})` }}
                  className="group absolute -top-2 -translate-x-1/2 w-3 h-3 flex justify-center"
                >
                  <span className="w-0.5 h-2.5 rounded-full bg-amber-500 group-hover:bg-amber-600 dark:group-hover:bg-amber-300" />
                </button>
              ))}
            </div>

            {/* Speed */}
            <div className="flex items-center gap-0.5">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  onClick={() => setSpeed(s)}
                  className={[
                    'text-body px-1.5 py-0.5 rounded transition-colors',
                    speed === s ? 'bg-blue-600 text-white' : 'text-gray-500 dark:text-neutral-400 hover:text-gray-800 dark:hover:text-neutral-200',
                  ].join(' ')}
                >
                  {s}×
                </button>
              ))}
            </div>

            {/* G-code viewer toggle */}
            <button
              title="Toggle G-code viewer"
              onClick={toggleGcodeViewer}
              className={[
                'p-0.5 transition-colors',
                gcodeViewerOpen ? 'text-blue-400' : 'text-gray-500 dark:text-neutral-400 hover:text-gray-900 dark:hover:text-neutral-100',
              ].join(' ')}
            >
              <FileText size={ICON.md} />
            </button>

            <div className="w-px h-4 bg-gray-200 dark:bg-neutral-700 mx-0.5" />

            {/* Close simulation — from the 3D view this also returns to 2D */}
            <CloseButton onClick={closeSimulation} title="Close simulation" />
          </div>

          {/* Spindle + chip-load feedback. Always mounted: it used to unmount between moves,
              which made the bar blink in and out and shifted the controls above it. */}
          <div className="bg-gray-50/95 dark:bg-neutral-900/95 border border-gray-300 dark:border-neutral-700 rounded-md px-3 py-1 text-body font-mono text-gray-700 dark:text-neutral-300 flex items-center justify-center gap-3 whitespace-nowrap pointer-events-none">
            <span className={spindleTooFast ? 'text-red-600 dark:text-red-500 font-semibold' : ''}>
              {/* The surface speed moved to the warning banner rather than being appended
                  here — it only ever appeared when something was wrong, so it dragged the
                  whole row sideways exactly when the numbers mattered most. */}
              Spindle: <Slot ch={W_RPM}>{spindleRpm > 0 ? Math.round(spindleRpm) : '—'}</Slot>
              <Slot ch={W_DIAL} align="left">{dialLabel ? ` · ${dialLabel}` : ''}</Slot>
            </span>
            <span className="flex items-center gap-1.5">
              Chip
              <span style={{ color: chip.color }}>●</span>
              <Slot ch={wFz}>{actualFz !== null ? progFz(actualFz, inch) : '—'}</Slot>
              /
              <Slot ch={wFz}>{targetFz > 0 ? progFz(targetFz, inch) : '—'}</Slot>
              {units}
            </span>
            {/* Holds its width whatever the band, and prints '—' rather than vanishing when
                the move isn't steady side-cutting and there is nothing to judge. */}
            <Slot ch={W_CHIP_LABEL} align="left" color={chip.color}>{chip.label || '—'}</Slot>
          </div>

          {/* Key to the 2D trail's heat map (sim/cutTrail.ts heatBand): chip load against the
              gauge's aim, at the speed the machine really reaches. The 3D view has no trail. */}
          {workspaceTab === '2d' && (
            <div className="bg-gray-50/95 dark:bg-neutral-900/95 border border-gray-300 dark:border-neutral-700 rounded-md px-3 py-1 text-body text-gray-700 dark:text-neutral-300 flex items-center justify-center gap-2.5 whitespace-nowrap pointer-events-none">
              <span className="text-gray-500 dark:text-neutral-400">Trail · chip vs aim</span>
              {HEAT_KEY.map(([band, label]) => (
                <span key={band} className="flex items-center gap-1">
                  <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: SIM_HEAT_COLORS[band] }} />
                  {label}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
