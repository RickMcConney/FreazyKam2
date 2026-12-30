// THE BAR A ROTARY PROGRAM IS FOR, in a comment at its head, as a flat one names its stock
// (stockSimHeader, cam/gcode). A job off the card is then drawn on its own bar whatever project is
// open, and one that does not fit the project is said so: Probe Z and the work zero go by the project.
// Not "Stock:", which G-code viewers read as a box. Always in mm, whatever the program is in.
import type { MachineXDir } from './machineFrame'
import { toMachine } from './machineFrame'
import { rotaryRunsAcross, rotarySweptRadiusMM, rotaryZeroMM, type RotaryAxis, type RotaryFrame, type RotaryShape, type RotaryStock } from './rotary'

export interface JobBar {
  shape: RotaryShape
  axis: RotaryAxis
  lengthMM: number
  sizeMM: number
  /** The work zero, from the chuck end. */
  zeroMM: number
  zZero: RotaryStock['zZero']
}

export const barOf = (r: RotaryStock): JobBar =>
  ({ shape: r.shape, axis: r.axis, lengthMM: r.lengthMM, sizeMM: r.sizeMM, zeroMM: rotaryZeroMM(r), zZero: r.zZero })

const n = (mm: number) => String(Number(mm.toFixed(2)))

export const barComment = (b: JobBar): string =>
  `Rotary bar: ${b.shape === 'round' ? 'ROUND DIA' : 'SQUARE SIDE'}=${n(b.sizeMM)} LEN=${n(b.lengthMM)} AXIS=${b.axis.toUpperCase()} `
  + `ZERO=${n(b.zeroMM)} Z0=${b.zZero === 'centre' ? 'CENTRE' : 'SURFACE'} MM`

const NUM = '(\\d+(?:\\.\\d+)?)'
const BAR_RE = new RegExp(`^\\s*[(;]\\s*Rotary bar: (ROUND DIA|SQUARE SIDE)=${NUM} LEN=${NUM} AXIS=([XY]) ZERO=${NUM} Z0=(CENTRE|SURFACE) MM\\)?\\s*$`, 'm')
/** It stands among the first lines, before any move. */
const HEAD_CHARS = 20_000

/** Null for a program without one: a flat job, one made before there was the comment, or by another app. */
export function readBarComment(gcode: string): JobBar | null {
  const m = BAR_RE.exec(gcode.slice(0, HEAD_CHARS))
  if (!m) return null
  const [sizeMM, lengthMM, zeroMM] = [m[2], m[3], m[5]].map(Number)
  if (!(sizeMM > 0 && lengthMM > 0)) return null
  return { shape: m[1] === 'ROUND DIA' ? 'round' : 'square', sizeMM, lengthMM, axis: m[4] === 'X' ? 'x' : 'y', zeroMM, zZero: m[6] === 'CENTRE' ? 'centre' : 'surface' }
}

/** As cam/rotary's rotaryFrame, for a bar known only by its comment. */
export function barFrame(b: JobBar, dir: MachineXDir): RotaryFrame {
  const across = rotaryRunsAcross(b.axis, dir)
  const [mx, my] = toMachine(across ? 1 : 0, across ? 0 : 1, dir)
  return { bar: { shape: b.shape, lengthMM: b.lengthMM, sizeMM: b.sizeMM }, across, sweptMM: rotarySweptRadiusMM(b), zeroMM: b.zeroMM, aSign: mx + my < 0 ? -1 : 1 }
}

/** Closer than this is the same bar: the comment is rounded, and nobody cuts wood finer. */
const SAME_MM = 0.05
const near = (a: number, b: number) => Math.abs(a - b) <= SAME_MM

/** What to tell the user when the loaded job is not for the open project's bar; null when it is. */
export function barMismatch(job: JobBar, project: JobBar | null, num: (mm: number) => string, unit: string): string | null {
  const size = (b: JobBar) => `${b.shape === 'round' ? 'Ø' : ''}${num(b.sizeMM)}${b.shape === 'round' ? '' : ' square'} × ${num(b.lengthMM)} ${unit}`
  const zero = (b: JobBar) => `${b.axis.toUpperCase()}0 ${num(b.zeroMM)} ${unit} from the chuck end and Z0 on the ${b.zZero === 'centre' ? 'centreline' : 'surface'}`
  const act = 'Open the job\'s own project before you zero: Probe Z and the zeros named here go by the project.'
  if (!project) return `This job is for a rotary bar, ${size(job)}, but the open project has flat stock. ${act}`
  if (job.shape !== project.shape || !near(job.sizeMM, project.sizeMM) || !near(job.lengthMM, project.lengthMM))
    return `This job is for another bar: ${size(job)}. The open project has ${size(project)}. ${act}`
  if (job.axis !== project.axis || job.zZero !== project.zZero || !near(job.zeroMM, project.zeroMM))
    return `This job has another work zero: ${zero(job)}. The open project has ${zero(project)}. ${act}`
  return null
}
