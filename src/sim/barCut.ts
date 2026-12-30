// WHAT A ROTARY TOOLPATH TAKES OFF THE BAR, seen from the side as the bar is drawn. Its own X and Y
// never leave the centreline (the stock turns under the tool), so a band of the tool's width along
// them says nothing about the cut. It is carved instead, on the simulator's own bar
// (sim/rotaryField), and what stands afterwards is measured from the side.
import type { MotionSegment } from '../store/toolpathStore'
import { movesToDrawing, type MachineXDir } from '../cam/machineFrame'
import { rotarySweptRadiusMM, type RotaryFrame, type RotaryStock } from '../cam/rotary'
import { parseGcode, segTool } from './gcodeParser'
import { carveMove, movesOntoBar, RotaryField, surfaceOf, type ToolSurface } from './rotaryField'

/** The carved bar's outline from the side: at `i * duMM` from the chuck end it stands from `lo[i]`
 *  to `hi[i]` about the centreline, where the bare bar stood `halfMM` either way. */
export interface BarOutline { duMM: number; halfMM: number; hi: Float32Array; lo: Float32Array }

// Within hundredths of a much finer grid on the chess pieces, in a quarter of a second.
const CELL_MM = 0.5
const MAX_CELLS = 250_000
const RAD = Math.PI / 180

const fieldFor = (bar: Pick<RotaryStock, 'shape' | 'lengthMM' | 'sizeMM'>) =>
  new RotaryField(bar, Math.max(CELL_MM, Math.sqrt(bar.lengthMM * 2 * Math.PI * rotarySweptRadiusMM(bar) / MAX_CELLS)))

/** `surfaceFor`: the tool after a change to that id; null, the one the toolpath starts with. */
export function* carveBarOutline(
  segs: MotionSegment[], surfaceFor: (toolId: string | null) => ToolSurface | null,
  bar: Pick<RotaryStock, 'shape' | 'lengthMM' | 'sizeMM'>, across: boolean,
): Generator<void, BarOutline> {
  const swept = rotarySweptRadiusMM(bar)
  const field = fieldFor(bar)
  let tool = surfaceFor(null)
  for (let i = 1; i < segs.length; i++) {
    if (i % 64 === 0) yield
    const s = segs[i], p = segs[i - 1]
    if (s.toolChange) { tool = surfaceFor(s.toolChange); continue }
    if (s.rapid || !tool || (s.z >= 0 && p.z >= 0)) continue
    field.carve(across ? p.x : p.y, (p.a ?? 0) * RAD, swept + p.z, across ? s.x : s.y, (s.a ?? 0) * RAD, swept + s.z, tool, false)
  }
  return outlineOf(field)
}

function outlineOf(field: RotaryField): BarOutline {
  const hi = new Float32Array(field.nu), lo = new Float32Array(field.nu)
  for (let i = 0; i < field.nu; i++) for (let k = 0; k < field.na; k++) {
    // Up the drawing is against the way A counts (cam/rotaryModel: V = -rho sin theta).
    const v = -field.r[i * field.na + k] * Math.sin(k * field.dth)
    if (v > hi[i]) hi[i] = v
    if (v < lo[i]) lo[i] = v
  }
  return { duMM: field.du, halfMM: field.bar.sizeMM / 2, hi, lo }
}

/** Copied to the worker, so the text and numbers alone. */
export interface ProgramOutlineJob { gcode: string; zOffMM: number; xDir: MachineXDir; rotary: RotaryFrame }

/** What a whole PROGRAM leaves of the bar, for a job off the card, which has no toolpaths. */
export function programBarOutline({ gcode, zOffMM, xDir, rotary }: ProgramOutlineJob): BarOutline {
  const { segments, toolStates } = parseGcode(gcode)
  const field = fieldFor(rotary.bar)
  movesToDrawing(segments, xDir)
  movesOntoBar(segments, rotary)
  const tools = new Map(toolStates.map((t) => [t, surfaceOf(t)]))
  for (const s of segments) {
    if (s.rapid) continue
    s.z -= zOffMM; s.prevZ -= zOffMM
    const t = segTool(s, toolStates)
    carveMove(field, s, rotary, tools.get(t) ?? surfaceOf(t))
  }
  return outlineOf(field)
}
