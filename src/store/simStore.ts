import { create } from 'zustand'
import { movesToDrawing } from '../cam/machineFrame'
import { parseGcode, getCurrentSegIdx, lineStartsOf, type SimMessage, type SimSegment, type ToolStart, type ToolState } from '../sim/gcodeParser'
import { useWorkpieceStore, zDatumOffsetMM, machineMotionLimits } from './workpieceStore'
import { useUIStore } from './uiStore'
import { STOCK_CELL, type Cell } from '../cam/sheets'
import { tileOffset } from '../cam/tiling'
import { findRapidGougesInSlices, type RapidGouge } from '../sim/rapidGouge'
import type { OpStart } from '../cam/gcode'

export type SimSpeed = 1 | 5 | 20 | 100

interface SimState {
  gcode: string
  // Where each line of `gcode` starts (read a line with `lineAt`) — an index into the one
  // text rather than a second copy of the program as an array of line strings.
  lineStarts: Uint32Array
  // TOP-REFERENCED — Z = 0 at the stock top, negative in material — whatever datum the
  // program was generated for. `loadGcode` takes `genZOff` off ONCE, so the 2D layer, the
  // 3D carve and the player all read this one array; each of them used to map its own
  // copy, which on a bottom-datum program was three copies of every segment.
  segments: SimSegment[]
  toolStates: ToolState[]
  // The program's operator messages — (MSG, …) / (PRINT, …) — each tied to the move it
  // precedes; the player shows the ones playback has reached.
  messages: SimMessage[]
  // Where each tool comes into use — the player's slider marks and step buttons.
  toolStarts: ToolStart[]
  // G0 moves that cut into the stock (sim/rapidGouge.ts). Worked out just AFTER a load —
  // it is a carve of the whole program, and the player should not wait for it — so it is
  // empty for a moment on every load.
  rapidGouges: RapidGouge[]
  /** The rapid check has run for this program (rapidGouges is its answer, not a placeholder). */
  rapidChecked: boolean
  // Where each operation's section starts, for a program the app generated (empty for an
  // imported file): the player's coloured timeline and the Simulate step's program list.
  opStarts: OpStart[]
  totalTimeS: number
  playing: boolean
  speed: SimSpeed
  elapsedTimeS: number
  gcodeViewerOpen: boolean
  // Units the loaded PROGRAM is written in (its own G20/G21). Everything in this store is
  // mm; this is what the player formats its read-outs with, so they match the G-code lines
  // rather than the design-side mm/in toggle.
  programUnits: 'mm' | 'in'
  // Z datum offset that was in effect when this G-code was generated — already taken off
  // `segments`, and kept so a readout can put the machine's own Z back. Captured at load
  // so it stays right even if the user later changes zOrigin without regenerating.
  genZOff: number
  // The simulator is on screen (or was, and is only waiting for a rebuild), so a change
  // to the program should be re-simulated without the user pressing Simulate again.
  // See sim/simAutoReload.ts — this flag is the "controls are showing" test, kept in the
  // store because `invalidateSim` blanks `gcode` while the toolpaths regenerate.
  autoReload: boolean
  // The sheet of stock a generated program was built for (cam/sheets) — the stock for an
  // ordinary drawing. The trail is drawn on THIS sheet, and hidden while it is not the
  // active one: a sheet change reaches the program only after simAutoReload rebuilds it,
  // and until then the loaded program is still the previous sheet's.
  sheet: Cell
  // The TILE of a tiled job (cam/tiling) a generated program is, or null — and where that
  // tile's window starts on the board, which is what its program was moved back by. The
  // views put the carve and the trail back there, and hide it while another tile is picked.
  tile: number | null
  tileAt: { x: number; y: number }

  // Two kinds of program, and the options say which — see LoadGcodeOpts.
  loadGcode: (text: string, opts: LoadGcodeOpts) => void
  play: () => void
  pause: () => void
  stop: () => void
  seekToTime: (t: number) => void
  setSpeed: (s: SimSpeed) => void
  advanceTime: (dtS: number) => void
  toggleGcodeViewer: () => void
  clearSim: () => void
  // Drop the loaded program because the toolpaths it was built from are being
  // regenerated — but stay armed, so simAutoReload rebuilds and reloads it once the
  // regenerations settle. `clearSim` is the opposite: it puts the simulator away
  // (the player's X, New/Open Project) and disarms the reload.
  invalidateSim: () => void
  currentLineIdx: () => number
}

/**
 * What `loadGcode` is told about the program it loads — required, and one of two shapes:
 *  - `{ autoReload: false }`: a program the app did NOT generate (an imported .gcode file).
 *    Regenerating operations can't rebuild it, so it must not arm the auto-reload, and it is
 *    in its own coordinates, so it belongs to no sheet.
 *  - `{ sheet }`: a program the app GENERATED, for that sheet of stock (cam/sheets). The
 *    views draw it there, and hide it while another sheet is on show. REQUIRED rather than
 *    defaulted: a caller that forgot it got the stock, and on a multi-sheet job that program
 *    was then hidden as another sheet's — no error, just a simulation that never appeared.
 */
export type LoadGcodeOpts = { autoReload: false } | { autoReload?: true; sheet: Cell; tile?: number; opStarts?: OpStart[] }

// Where a tile's program goes back on the board: its window's start (cam/tiling).
function tilePlacement(opts: LoadGcodeOpts): { tile: number | null; tileAt: { x: number; y: number } } {
  const tiling = useWorkpieceStore.getState().tiling
  if (!('sheet' in opts) || opts.tile === undefined || !tiling) return { tile: null, tileAt: { x: 0, y: 0 } }
  return { tile: opts.tile, tileAt: tileOffset(tiling, useWorkpieceStore.getState(), opts.tile) }
}

/**
 * A program parsed as the simulator holds it: timed by the machine's planner, Z made
 * top-referenced, and turned onto the drawing's axes. What `loadGcode` loads — and what an
 * imported file's operation takes its segments from, without loading it into the player.
 */
export function parseGcodeForDrawing(text: string): ReturnType<typeof parseGcode> {
  const { zOrigin, thicknessMM, safeHeightMM } = useWorkpieceStore.getState()
  const genZOff = zDatumOffsetMM(zOrigin, thicknessMM)
  // Parser's initial cz must match the machine-coord safe height so the tool
  // starts at the right position when elapsedTimeS = 0 (reset to start). Timed by the
  // machine's own planner, so playback, the clock and the chip gauge see real speeds.
  const parsed = parseGcode(text, safeHeightMM + genZOff, machineMotionLimits())
  // To top-referenced, once and in place: these are this parse's own objects, so
  // nothing else holds them, and every consumer reads this one array.
  if (genZOff) for (const s of parsed.segments) { s.z -= genZOff; s.prevZ -= genZOff }
  // And onto the drawing's axes: a program is in the MACHINE's, which may run turned
  // (cam/machineFrame.ts). An imported file too — it was written for the machine.
  movesToDrawing(parsed.segments, useWorkpieceStore.getState().machineXDir)
  return parsed
}

// Fresh arrays per call — the cleared state is handed to consumers, not shared.
const emptyProgram = (): Partial<SimState> => ({
  gcode: '', lineStarts: new Uint32Array(0), segments: [], toolStates: [], messages: [], toolStarts: [], rapidGouges: [], rapidChecked: false, opStarts: [],
  totalTimeS: 0, elapsedTimeS: 0, playing: false, genZOff: 0, programUnits: 'mm', sheet: STOCK_CELL, tile: null, tileAt: { x: 0, y: 0 },
})

export const useSimStore = create<SimState>()((set, get) => ({
  gcode: '',
  lineStarts: new Uint32Array(0),
  segments: [],
  toolStates: [],
  messages: [],
  toolStarts: [],
  rapidGouges: [],
  rapidChecked: false,
  opStarts: [],
  totalTimeS: 0,
  playing: false,
  speed: 20,
  elapsedTimeS: 0,
  gcodeViewerOpen: false,
  programUnits: 'mm',
  genZOff: 0,
  autoReload: false,
  sheet: STOCK_CELL,
  tile: null,
  tileAt: { x: 0, y: 0 },

  loadGcode: (text, opts) => {
    const { zOrigin, thicknessMM } = useWorkpieceStore.getState()
    const genZOff = zDatumOffsetMM(zOrigin, thicknessMM)
    const parsed = parseGcodeForDrawing(text)
    // App-generated G-code never triggers these; imported external files can.
    if (parsed.warnings.length > 0)
      useUIStore.getState().showStatus(`G-code simulation: ${parsed.warnings.join('; ')}`, 'warn')
    set({
      gcode: text,
      lineStarts: lineStartsOf(text),
      segments: parsed.segments,
      toolStates: parsed.toolStates,
      messages: parsed.messages,
      toolStarts: parsed.toolStarts,
      rapidGouges: [],
      rapidChecked: false,
      opStarts: 'sheet' in opts ? opts.opStarts ?? [] : [],
      programUnits: parsed.units,
      totalTimeS: parsed.totalTimeS,
      // A loaded program shows its RESULT: the finished part, every cut made. That is
      // what the user opened the simulator to see, and watching it happen is the second
      // question, not the first — so playback starts from the answer and Play rewinds to
      // the start (see `play`). Both views derive the material state from elapsedTimeS
      // alone, so parking it at the end is the whole of "render the final result"; the
      // 3D carve that backs it is spread over frames (HeightfieldMaterial.applyUpTo).
      elapsedTimeS: parsed.totalTimeS,
      playing: false,
      genZOff,
      autoReload: opts.autoReload !== false,
      sheet: 'sheet' in opts ? opts.sheet : STOCK_CELL,
      ...tilePlacement(opts),
    })
    // The rapid check, once the player is up. A newer load (or a clear) in the meantime
    // replaced `segments`, and this result belongs to the program it was worked out for.
    // (WorkpieceLayer is imported lazily: it reaches useSheets, which imports this store.)
    const segments = parsed.segments
    setTimeout(async () => {
      const { originWorldXY } = await import('../canvas/layers/WorkpieceLayer')
      if (get().segments !== segments) return
      const { widthMM, heightMM, origin } = useWorkpieceStore.getState()
      const org = originWorldXY(origin, widthMM, heightMM)
      const rapidGouges = await findRapidGougesInSlices(segments, parsed.toolStates,
        { widthMM, heightMM, thicknessMM, orgX: org.x, orgY: org.y }, () => get().segments !== segments)
      if (rapidGouges && get().segments === segments) set({ rapidGouges, rapidChecked: true })
    }, 0)
  },

  // Play from the start when the run is sitting at its end — which is where a freshly
  // loaded program sits, and where a finished one is left. Pressing Play on a finished
  // run is only ever a request to watch it happen. A paused run mid-way resumes.
  play: () =>
    set((s) => (s.totalTimeS > 0 && s.elapsedTimeS >= s.totalTimeS
      ? { playing: true, elapsedTimeS: 0 }
      : { playing: true })),
  pause: () => set({ playing: false }),
  stop: () => set({ playing: false, elapsedTimeS: 0 }),

  seekToTime: (t) =>
    set((s) => ({ elapsedTimeS: Math.max(0, Math.min(t, s.totalTimeS)) })),

  setSpeed: (speed) => set({ speed }),

  advanceTime: (dtS) =>
    set((s) => {
      if (!s.playing) return s
      const newTime = s.elapsedTimeS + dtS
      if (newTime >= s.totalTimeS) return { elapsedTimeS: s.totalTimeS, playing: false }
      return { elapsedTimeS: newTime }
    }),

  toggleGcodeViewer: () => set((s) => ({ gcodeViewerOpen: !s.gcodeViewerOpen })),

  clearSim: () => set({ ...emptyProgram(), autoReload: false }),

  invalidateSim: () => set((s) => (s.gcode ? { ...emptyProgram(), autoReload: s.autoReload } : s)),

  currentLineIdx: () => {
    const { segments, elapsedTimeS } = get()
    const idx = getCurrentSegIdx(segments, elapsedTimeS)
    return idx >= 0 ? (segments[idx]?.lineIdx ?? -1) : -1
  },
}))
