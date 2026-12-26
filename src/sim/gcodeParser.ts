
import type { ToolType } from '../store/toolStore'
import { arcAngles, fluteHelixFromName, type FluteHelix } from '../cam/geom'
import { hms } from '../util/time'
import { wordMatcher, codeOf, isProbeG, takesAxisArgs, isCannedG } from './gcodeWords'
import { planMotion, trapezoidAt, FALLBACK_RAPID_MM_MIN, type MotionLimits, type PlanBlock, type Trapezoid } from './motionPlanner'

export interface SimSegment {
  x: number
  y: number
  z: number
  prevX: number
  prevY: number
  prevZ: number
  /** The A axis, degrees, at each end: set from the first A word of a program on. */
  a?: number
  prevA?: number
  /** Rotary stock: how far the tool goes over the WOOD per unit the controller counts, a degree of
   *  A being a millimetre to it (set by simStore, which knows the stock). */
  surf?: number
  rapid: boolean
  // A stay-down LINK run at feed — recognised by its shape (see markFeedLinks): a small
  // vertical rise, faster moves at that height, a drop back to the same depth. It rides
  // over floor already cut, so the chip gauge and the trail's heat map do not judge it.
  travel?: boolean
  feedRateMmMin: number
  lineIdx: number       // 0-based line index in the gcode text
  durationS: number     // seconds to traverse this segment
  startTimeS: number    // cumulative elapsed time at the start of this segment
  toolStateIdx: number  // index into ParsedGcode.toolStates (flyweight; see ToolState)
  // The planned speed profile (sim/motionPlanner.ts), set when the program was parsed
  // with machine motion limits: entry, cruise and exit speed in mm/s at acceleration
  // `acc` mm/s². Absent = the move runs at `feedRateMmMin` throughout.
  v0?: number
  vc?: number
  v1?: number
  acc?: number
}

// Tool/spindle parameters change only at tool changes, so rather than repeat them
// on every segment we keep a small deduplicated table and store just an index on
// each segment. Resolve with `segTool(seg, toolStates)`.
export interface ToolState {
  toolDiameterMM: number
  toolVbitHalfAngleTan?: number  // set for V-bit AND taper segments; tan(halfAngle)
  // Radius of the ball on a taper's tip. Set only for a taper; a V-bit's tip is a
  // point, and the two are otherwise the same tool — a cone tangent to a tip ball.
  toolTipRadiusMM?: number
  toolBallNose?: boolean         // set for ball nose segments
  toolCornerRadiusMM?: number    // a bull nose's corner radius; set for bull nose segments
  toolChipCeilingMM?: number     // the tool's rated chip load (mm/tooth), when it has one
  toolDrill?: boolean            // set for drill-bit segments (118° point)
  // Which way the flutes twist, read from the tool's NAME on the `dia` line (see
  // fluteHelixFromName). Drawn by the 3D sim only; absent is an upcut.
  toolHelix?: FluteHelix
  // A ROUGHING pass, which leaves stock for a finish: our 3D Profile names its rougher on a
  // "Roughing:" tool line. The 3D sim draws what it leaves darker than a finished surface,
  // so a spot the finish never reached shows.
  toolRoughing?: boolean
  spindleRpm: number             // active spindle speed (S word); 0 if none seen
  fluteCount: number             // from "flutes:N" comment; defaults to 2
}

/**
 * A message the program sends the operator: FluidNC's `(MSG, …)` (any parenthesised
 * comment containing "MSG"), `(PRINT, …)` and `(DEBUG, …)` (only when the comment STARTS
 * with them) — the rules of FluidNC's own `gcode_comment_msg`. A `;` comment is never one:
 * the controller drops it unread. The controller sends it when it reaches the line, before
 * that line's motion, so `segIdx` is the first move it precedes (segments.length if none).
 */
export interface SimMessage {
  kind: 'msg' | 'print' | 'debug'
  text: string
  lineIdx: number
  segIdx: number
}

// The messages on one line, in order. Text is shown as written — PRINT's #parameter and
// %format substitution is the controller's, and our own PRINTs never contain either.
function lineMessages(raw: string, lineIdx: number, segIdx: number, out: SimMessage[]) {
  let i = raw.indexOf('(')
  while (i >= 0) {
    const semi = raw.indexOf(';')
    if (semi >= 0 && semi < i) return
    const close = raw.indexOf(')', i + 1)
    const body = raw.slice(i + 1, close < 0 ? raw.length : close)
    if (body.includes('MSG')) {
      out.push({ kind: 'msg', text: body.slice(4).trim(), lineIdx, segIdx })
    } else if (/^(PRINT|DEBUG),/i.test(body)) {
      out.push({ kind: /^P/i.test(body) ? 'print' : 'debug', text: body.slice(6).trim(), lineIdx, segIdx })
    }
    if (close < 0) return
    i = raw.indexOf('(', close + 1)
  }
}

/** Where the program starts cutting with a tool — its first included — at `segIdx`, the
 *  first move made with it. A new operation with the same tool is not one. */
export interface ToolStart {
  name: string
  segIdx: number
  lineIdx: number
}

export interface ParsedGcode {
  segments: SimSegment[]
  totalTimeS: number
  toolStates: ToolState[]
  // Deduplicated notes about G-code features the simulator can't honor
  // (non-XY arc planes, absolute arc centers, malformed arcs). Empty for
  // anything this app generates itself; imported external G-code may hit them.
  warnings: string[]
  // Operator messages in program order (see SimMessage).
  messages: SimMessage[]
  // Where each tool comes into use, in program order (see ToolStart).
  toolStarts: ToolStart[]
  // Units the PROGRAM is written in, from its own G20/G21 — the first one wins, since
  // that is the modal declaration every start block makes. Everything above is converted
  // to mm regardless (the heightfield, the cut trail and the tool position all assume mm);
  // this is only so the player can show its readouts back in the units of the file it is
  // simulating, which is what the G-code viewer beside it displays.
  units: 'mm' | 'in'
}

const RAPID_MM_PER_MIN = FALLBACK_RAPID_MM_MIN
const MM_PER_INCH = 25.4

const FALLBACK_TOOL_STATE: ToolState = { toolDiameterMM: 3.0, spindleRpm: 0, fluteCount: 2 }

// Resolve a segment's tool parameters from the flyweight table.
export function segTool(seg: SimSegment, toolStates: ToolState[]): ToolState {
  return toolStates[seg.toolStateIdx] ?? FALLBACK_TOOL_STATE
}

/** The tool type a program's tool comments describe, as the feed calculation names it. */
export function toolTypeOf(ts: ToolState): ToolType {
  return ts.toolDrill ? 'drill'
    : ts.toolBallNose ? 'ballnose'
    : ts.toolCornerRadiusMM !== undefined ? 'bullnose'
    : ts.toolTipRadiusMM ? 'taper'
    : ts.toolVbitHalfAngleTan !== undefined ? 'vbit' : 'endmill'
}

/**
 * The diameter the feed calculation sized this tool's chip by — a taper's MEAN cutting
 * diameter, the same figure `geom.feedDiameterMM` uses. Its parsed `dia` is the widest it
 * opens out to and its tip is far narrower, so either end alone would misjudge the chip.
 */
export function feedDiameterOf(ts: ToolState): number {
  return ts.toolTipRadiusMM ? ts.toolTipRadiusMM + ts.toolDiameterMM / 2 : ts.toolDiameterMM
}

// One G-code word: a letter and its number (sim/gcodeWords, shared with resume and the
// writer). Global, so `lastIndex` is reset per line.
const WORD_RE = wordMatcher()

// Every tool-comment marker read below ("dia", "vbit-angle:", "taper-tip:", "ballnose",
// "bullnose-r:", "fzmax:", "drillbit", "flutes:") contains an a, an i or a colon, so a line with none of them
// cannot match any of those regexes. That skips every plain G0/G1 X/Y/Z/F move exactly.
// (Gating on ';' or '(' instead would be cheaper but not equivalent: the markers are
// matched anywhere on the line, comment or not.)
const TOOL_MARKER_HINT = /[ai:]/i

/** The largest lift a feed-rate link is recognised by (mm). Ours lifts 0.5 (MICRO_LIFT_MM). */
export const LINK_MAX_LIFT_MM = 1.0
/** A link's moves must run at least this much faster than the cut before it — what tells
 *  it from a TAB, which has the same rise/run/drop shape but keeps cutting feed (it does
 *  cut: the first pass below the tab top takes the slice above it). */
const LINK_FEED_RATIO = 1.2

/**
 * Mark stay-down links run at FEED (`travel`). A link run as G0 needs nothing — rapids are
 * never judged — but a profile whose controller doglegs rapids emits its links as G1, and
 * those used to read as a heavy chip (2.5× feed), painted over the real cuts. The shape is
 * the generator's own and common elsewhere: a pure vertical rise of at most
 * LINK_MAX_LIFT_MM from a cutting depth, one or more moves at that height faster than the
 * cut that came before, and a pure vertical drop back to the same depth. A program that
 * links at its cutting feed is left alone — judged as cutting, as it always was.
 */
export function markFeedLinks(segs: SimSegment[]): void {
  const E = 1e-6
  const vertical = (s: SimSegment): boolean => Math.abs(s.x - s.prevX) < E && Math.abs(s.y - s.prevY) < E && s.a === s.prevA
  for (let i = 1; i < segs.length; i++) {
    const rise = segs[i]
    if (rise.rapid || !vertical(rise)) continue
    const lift = rise.z - rise.prevZ
    if (!(lift > E && lift <= LINK_MAX_LIFT_MM + E)) continue
    const before = segs[i - 1]
    if (before.rapid || Math.abs(before.z - rise.prevZ) > E) continue   // not from a cut at that depth
    let k = i + 1
    let moved = false, fast = true
    while (k < segs.length) {
      const s = segs[k]
      if (s.rapid || Math.abs(s.z - rise.z) > E || Math.abs(s.prevZ - rise.z) > E || vertical(s)) break
      moved = true
      if (s.feedRateMmMin < before.feedRateMmMin * LINK_FEED_RATIO) fast = false
      k++
    }
    if (!moved || !fast || k >= segs.length) continue
    const drop = segs[k]
    if (drop.rapid || !vertical(drop) || Math.abs(drop.z - rise.prevZ) > E) continue
    for (let m = i; m <= k; m++) segs[m].travel = true
    i = k
  }
}

function arcToSegments(
  x0: number, y0: number,
  x1: number, y1: number,
  ii: number, jj: number,
  cw: boolean,
  z0: number,  // start Z (for helical interpolation)
  z1: number,  // end Z
  feedMmMin: number,
  lineIdx: number,
  startTimeS: number,
  toolStateIdx: number,
): SimSegment[] {
  const cx = x0 + ii
  const cy = y0 + jj
  const r = Math.hypot(ii, jj)
  if (r < 0.001) return []

  // The controller's reading: exact angles, no near-coincident full-circle rule.
  const { a0, a1 } = arcAngles(x0, y0, x1, y1, cx, cy, cw, false)

  const sweep = Math.abs(a1 - a0)
  // Chord count from sagitta tolerance, not a fixed angular step. The
  // heightfield sim carves the chords, not the true arc: at a fixed 5°/chord
  // the sagitta grows with radius (≈ r·0.001), so on a larger circle the
  // inside profile's cut edge fell visibly short of the line the outside
  // profile cut to, leaving an uncut ring at the tangency. 0.01 mm keeps the
  // chord error well inside the carve's half-cell coverage margin.
  const ARC_SAGITTA_TOL_MM = 0.01
  const maxStep = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - ARC_SAGITTA_TOL_MM / r)))
  const steps = Math.max(4, Math.min(4096, Math.ceil(sweep / Math.max(maxStep, 1e-4))))
  const segs: SimSegment[] = []
  let px = x0, py = y0, pz = z0
  let cumT = startTimeS

  for (let k = 1; k <= steps; k++) {
    const t = k / steps
    const a = a0 + (a1 - a0) * t
    const nx = cx + r * Math.cos(a)
    const ny = cy + r * Math.sin(a)
    const nz = z0 + (z1 - z0) * t  // interpolate Z linearly along the arc (helical support)
    const dist = Math.hypot(nx - px, ny - py, nz - pz)
    const dur = dist / (feedMmMin / 60)
    segs.push({
      x: nx, y: ny, z: nz,
      prevX: px, prevY: py, prevZ: pz,
      rapid: false,
      feedRateMmMin: feedMmMin,
      lineIdx,
      durationS: dur,
      startTimeS: cumT,
      toolStateIdx,
    })
    cumT += dur
    px = nx; py = ny; pz = nz
  }
  return segs
}

/**
 * Parse a program into timed moves. With `limits`, the timing is what the machine's own
 * planner produces (acceleration, junction deviation, axis max rates — see
 * sim/motionPlanner.ts); without, every move runs at its programmed feed and rapids at a
 * fixed rate, which is a floor on the real time.
 */
export function parseGcode(text: string, initialZMM = 5, limits?: MotionLimits): ParsedGcode {
  // CRLF too: a line left ending in '\r' defeats the ';' comment strip below ('.' does not
  // match '\r', and '$' is end of string), so a Windows-saved program's comments were
  // parsed as words — "; retract to Z 20" simulated a move. The line count is unchanged,
  // so every lineIdx still points at the same line of the viewer.
  const rawLines = text.split(/\r?\n/)
  const segs: SimSegment[] = []

  let cx = 0, cy = 0, cz = initialZMM
  let ca = 0, aSeen = false
  // The letter that turns the stock: the first of A, B and C the program uses (a profile may call its
  // rotary B). One axis is followed, so another that tilts is not taken for it.
  let rotary = 0
  let feedRate = 1000
  let unitScale = 1
  let programUnits: 'mm' | 'in' = 'mm'
  let unitsDeclared = false
  let motionMode = 0  // 0 = G0, 1 = G1, 2 = G2, 3 = G3; 80 = cancelled, 73/81–89 = a canned cycle (neither moves here)
  let absolute = true // G90 (default) vs G91 incremental distance mode
  const warnings = new Set<string>()
  const messages: SimMessage[] = []
  // Tools are told apart by NAME and diameter, not by the shape in `toolStates`: an upcut
  // and a compression of one size are the same shape and still a change at the machine.
  const toolStarts: ToolStart[] = []
  const toolKeys: string[] = []     // beside toolStarts: what makes each one a different tool
  let toolsNamed = false            // the program names its tools in comments
  let tWord: number | undefined     // the last T, which M6 loads
  const useTool = (key: string, name: string, lineIdx: number) => {
    if (key === toolKeys[toolKeys.length - 1]) return
    // Named, then changed again before it moved: it was never used.
    if (toolStarts[toolStarts.length - 1]?.segIdx === segs.length) {
      toolStarts.pop(); toolKeys.pop()
      if (key === toolKeys[toolKeys.length - 1]) return
    }
    toolKeys.push(key)
    toolStarts.push({ name, segIdx: segs.length, lineIdx })
  }
  let toolDiameterMM = 3.0
  let toolVbitHalfAngleTan: number | undefined
  let toolTipRadiusMM: number | undefined
  let toolBallNose: boolean | undefined
  let toolCornerRadiusMM: number | undefined
  let toolChipCeilingMM: number | undefined
  let toolDrill: boolean | undefined
  let toolHelix: FluteHelix | undefined
  let toolRoughing: boolean | undefined
  let spindleRpm = 0
  let fluteCount = 2
  let cumT = 0
  // Per-segment planner input, filled alongside `segs` (see sim/motionPlanner.ts).
  const arcRadius: number[] = []
  const arcIdOf: number[] = []
  const stopBefore: boolean[] = []
  let arcSeq = 0
  // Something on a line made the controller finish its moves before going on (a spindle
  // or tool change, a pause, a dwell). The next move starts from rest.
  let syncPending = false
  const markNewSegs = (from: number, radius: number, arcId: number) => {
    for (let k = from; k < segs.length; k++) {
      arcRadius.push(radius)
      arcIdOf.push(arcId)
      stopBefore.push(k === from && syncPending)
    }
    if (segs.length > from) syncPending = false
  }

  // Deduplicated flyweight table of tool/spindle states. Segments store an index
  // into this (toolStateIdx). syncToolState() finds-or-creates the entry matching
  // the current parser state and points curStateIdx at it.
  const toolStates: ToolState[] = [{ toolDiameterMM, spindleRpm, fluteCount }]
  let curStateIdx = 0
  const matchesCur = (t: ToolState) =>
    t.toolDiameterMM === toolDiameterMM && t.toolVbitHalfAngleTan === toolVbitHalfAngleTan &&
    t.toolTipRadiusMM === toolTipRadiusMM &&
    t.toolBallNose === toolBallNose && t.toolCornerRadiusMM === toolCornerRadiusMM && t.toolChipCeilingMM === toolChipCeilingMM && t.toolDrill === toolDrill && t.toolHelix === toolHelix && t.toolRoughing === toolRoughing &&
    t.spindleRpm === spindleRpm && t.fluteCount === fluteCount
  const syncToolState = () => {
    if (matchesCur(toolStates[curStateIdx])) return
    const found = toolStates.findIndex(matchesCur)
    if (found >= 0) { curStateIdx = found; return }
    curStateIdx = toolStates.length
    toolStates.push({ toolDiameterMM, toolVbitHalfAngleTan, toolTipRadiusMM, toolBallNose, toolCornerRadiusMM, toolChipCeilingMM, toolDrill, toolHelix, toolRoughing, spindleRpm, fluteCount })
  }

  // Axis words: absolute (G90) coordinates, or deltas from the current
  // position in G91 incremental mode.
  const toMM = (value: number | undefined, current: number) =>
    value === undefined ? current : absolute ? value * unitScale : current + value * unitScale

  for (let li = 0; li < rawLines.length; li++) {
    const raw = rawLines[li]

    if (TOOL_MARKER_HINT.test(raw)) {
      // Parse tool diameter from comments: "; Tool: ... dia 6.350mm ..." or "(Tool: ... dia 6.350mm ...)"
      const diamMatch = raw.match(/dia\s+([\d.]+)\s*mm/i)
      if (diamMatch) {
        toolDiameterMM = parseFloat(diamMatch[1])
        toolVbitHalfAngleTan = undefined  // reset; overwritten below if vbit-angle present
        toolTipRadiusMM = undefined        // reset; overwritten below if taper-tip present
        toolBallNose = undefined           // reset; overwritten below if ballnose present
        toolCornerRadiusMM = undefined     // reset; overwritten below if bullnose-r present
        toolChipCeilingMM = undefined        // reset; overwritten below if fzmax present
        toolDrill = undefined              // reset; overwritten below if drillbit present
        // The name rides on the same line as `dia` (ours, and most CAM's tool comments).
        const helix = fluteHelixFromName(raw)
        toolHelix = helix === 'up' ? undefined : helix
        toolRoughing = /^\s*[;(]?\s*Roughing:/i.test(raw) || undefined
        const name = raw.match(/^\s*[;(]?\s*(?:(?:Tool|Roughing|Finishing):)?\s*(.*?)(?:\s+tip Ø\S+)?\s+dia\s/i)?.[1] || `Ø${toolDiameterMM} mm`
        toolsNamed = true
        useTool(`${name}|${toolDiameterMM}`, name, li)
      }

      // Parse V-bit half-angle tangent: "; vbit-angle:30.0" (half-angle in degrees)
      const vbitMatch = raw.match(/vbit-angle:([\d.]+)/i)
      if (vbitMatch) toolVbitHalfAngleTan = Math.tan(parseFloat(vbitMatch[1]) * (Math.PI / 180))

      // Parse a taper's tip ball: "; taper-tip:0.500" (tip DIAMETER in mm). Present only
      // for a taper — a bare vbit-angle with no tip is a V-bit, tip radius 0.
      const tipMatch = raw.match(/taper-tip:([\d.]+)/i)
      if (tipMatch) toolTipRadiusMM = parseFloat(tipMatch[1]) / 2

      // Parse ball nose marker: "; ballnose"
      const ballMatch = /\bballnose\b/i.test(raw)
      if (ballMatch) toolBallNose = true

      // Parse a bull nose's corner radius: "; bullnose-r:3.175" (mm)
      const bullMatch = raw.match(/bullnose-r:([\d.]+)/i)
      if (bullMatch) toolCornerRadiusMM = parseFloat(bullMatch[1])

      // Parse the maker's chip load: "; fzmax:0.00470" (mm per tooth)
      const fzMatch = raw.match(/fzmax:([\d.]+)/i)
      if (fzMatch) toolChipCeilingMM = parseFloat(fzMatch[1])

      // Parse drill-bit marker: "; drillbit" (distinct token — op descriptions
      // like "peck drill · 5mm" contain the bare word "drill" for any tool type)
      const drillMatch = /\bdrillbit\b/i.test(raw)
      if (drillMatch) toolDrill = true

      // Parse flute count: "; ... flutes:2"
      const fluteMatch = raw.match(/flutes:(\d+)/i)
      if (fluteMatch) fluteCount = Math.max(1, parseInt(fluteMatch[1]))

      // Fold any tool-comment changes on this line into the flyweight table.
      if (diamMatch || vbitMatch || tipMatch || fluteMatch || drillMatch || ballMatch || bullMatch || fzMatch) syncToolState()
    }

    if (raw.indexOf('(') >= 0) lineMessages(raw, li, segs.length, messages)

    // Words, in one pass. A letter's FIRST occurrence on the line is the one that
    // counts; the G words are folded straight into the flags read below.
    const clean = raw.indexOf(';') < 0 && raw.indexOf('(') < 0 ? raw : codeOf(raw)
    let wordCount = 0
    let wF: number | undefined, wS: number | undefined
    let wX: number | undefined, wY: number | undefined, wZ: number | undefined
    let wA: number | undefined
    let wI: number | undefined, wJ: number | undefined, wR: number | undefined
    let gm: number | undefined
    let g20 = false, g21 = false, g90 = false, g91 = false
    let g18or19 = false, g90dot1 = false, g41or42 = false, g4 = false, g38 = false, hasM = false, m6 = false
    // Words whose axis values are ARGUMENTS, not a destination (as machine/resume.ts reads
    // them): G10 and G92 set an offset, G28/G30 go home through a point, G53 moves in MACHINE
    // coordinates. Read as a move in the modal G0/G1, a post's `G53 G0 Z-5` end block was a
    // rapid 5 mm into the stock — carved, flagged red, and failed by the export check.
    let nonModalAxis = false
    let canned: number | undefined, g80 = false
    WORD_RE.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = WORD_RE.exec(clean)) !== null) {
      wordCount++
      const v = parseFloat(m[2])
      switch (m[1].charCodeAt(0) | 0x20) {  // lower-case the letter
        case 0x67: /* g */ {
          if (Math.abs(v - 20) < 0.001) g20 = true
          if (Math.abs(v - 21) < 0.001) g21 = true
          // Distance mode. Note the tolerance: G90.1/G91.1 (arc-center distance
          // mode) must NOT match here — they're handled as a warning below.
          if (Math.abs(v - 90) < 0.001) g90 = true
          if (Math.abs(v - 91) < 0.001) g91 = true
          if (Math.abs(v - 18) < 0.001 || Math.abs(v - 19) < 0.001) g18or19 = true
          if (Math.abs(v - 90.1) < 0.001) g90dot1 = true
          if (Math.abs(v - 41) < 0.001 || Math.abs(v - 42) < 0.001) g41or42 = true
          if (Math.abs(v - 4) < 0.001) g4 = true
          if (isProbeG(v)) g38 = true
          if (takesAxisArgs(v)) nonModalAxis = true
          if (Math.abs(v - 80) < 0.001) g80 = true
          if (isCannedG(v)) canned = Math.round(v)
          // G0-G3 motion mode
          if (gm === undefined && v >= 0 && v <= 3) gm = v
          break
        }
        case 0x6d: /* m */ hasM = true; if (v === 6) m6 = true; break
        case 0x74: /* t */ tWord = v; break
        case 0x66: /* f */ if (wF === undefined) wF = v; break
        case 0x73: /* s */ if (wS === undefined) wS = v; break
        case 0x78: /* x */ if (wX === undefined) wX = v; break
        case 0x79: /* y */ if (wY === undefined) wY = v; break
        case 0x7a: /* z */ if (wZ === undefined) wZ = v; break
        case 0x61: case 0x62: case 0x63: { // a, b, c
          const letter = m[1].charCodeAt(0) | 0x20
          if (!rotary) rotary = letter
          if (letter === rotary && wA === undefined) wA = v
          break
        }
        case 0x69: /* i */ if (wI === undefined) wI = v; break
        case 0x6a: /* j */ if (wJ === undefined) wJ = v; break
        case 0x72: /* r */ if (wR === undefined) wR = v; break
      }
    }
    if (wordCount === 0) continue
    // Another CAM's program, with no tool comments: the change is M6 and the tool its T.
    if (m6 && !toolsNamed && tWord !== undefined) useTool(`T${tWord}`, `T${tWord}`, li)

    if (g20) {
      unitScale = MM_PER_INCH
      if (!unitsDeclared) { programUnits = 'in'; unitsDeclared = true }
    }
    if (g21) {
      unitScale = 1
      if (!unitsDeclared) { programUnits = 'mm'; unitsDeclared = true }
    }
    if (g90) absolute = true
    if (g91) absolute = false

    // Features the simulator doesn't honor — flag instead of silently mis-simulating.
    if (g18or19) warnings.add('G18/G19 arc planes are not supported — arcs simulate in the XY plane')
    if (g90dot1) warnings.add('G90.1 absolute arc centers are not supported — arcs may render incorrectly')
    if (g41or42) warnings.add('G41/G42 cutter compensation is ignored')

    if (gm !== undefined) motionMode = gm
    // A canned cycle IS a motion mode: every later line of bare X/Y drills another hole
    // until G80 or a G0–G3. It is not simulated — but neither may it run as the G0 or G1 it
    // replaced, which drew each hole as a rapid plunge to the cycle's Z.
    if (canned !== undefined) {
      motionMode = canned
      warnings.add('Canned drilling cycles (G73, G81–G89) are not simulated — their holes are not shown')
    }
    if (g80) motionMode = 80

    if (wF !== undefined) feedRate = wF * unitScale

    if (wS !== undefined) { spindleRpm = wS; syncToolState() }
    // Every M word this app emits (spindle, coolant, tool change, pause, end) and a dwell
    // make the controller drain its buffer; so does an S word. The bare-G4 test is safe
    // because G4 never takes an axis word.
    if (hasM || g4 || wS !== undefined) syncPending = true

    // A probe's Z is a limit, not a destination: `G38.2 Z-110` stops on the plate, wherever
    // that is. Read as a move it took the modal G0 and bored a 110 mm hole at the probe spot,
    // and the export check saw a rapid through the stock. The tool does not cut here and the
    // next line retracts, so standing still simulates the cut the same. Its F still stands.
    if (g38) continue
    // Arguments, not a move (above); and no motion mode, or a canned one, moves nothing here.
    if (nonModalAxis || motionMode > 3) continue

    if (wX === undefined && wY === undefined && wZ === undefined && wA === undefined) continue

    const nx = toMM(wX, cx)
    const ny = toMM(wY, cy)
    const nz = toMM(wZ, cz)
    // Degrees, whatever the program's units.
    const na = wA === undefined ? ca : absolute ? wA : ca + wA
    if (wA !== undefined) aSeen = true
    const turn = aSeen ? { a: na, prevA: ca } : undefined

    // Arc center offsets. I/J are always relative to the start point (Grbl
    // G91.1 default). R-format arcs derive the center from the radius using
    // Grbl's formula: positive R = minor arc (≤180°), negative R = major arc.
    let ii = (wI ?? 0) * unitScale
    let jj = (wJ ?? 0) * unitScale
    const rWord = wR
    if ((motionMode === 2 || motionMode === 3) && rWord !== undefined
        && wI === undefined && wJ === undefined) {
      let r = rWord * unitScale
      const dx = nx - cx, dy = ny - cy
      const chord = Math.hypot(dx, dy)
      if (chord < 0.0001) {
        warnings.add('R-format arc with coincident start/end point skipped (use I/J for full circles)')
        continue
      }
      const disc = 4 * r * r - dx * dx - dy * dy
      if (disc < -0.0001) {
        warnings.add('R-format arc radius smaller than half the chord — arc flattened')
      }
      let h = -Math.sqrt(Math.max(0, disc)) / chord
      if (motionMode === 3) h = -h
      if (r < 0) { h = -h; r = -r }
      ii = 0.5 * (dx - dy * h)
      jj = 0.5 * (dy + dx * h)
    }

    const segsBefore = segs.length
    if (motionMode === 0) {
      const dist = Math.hypot(nx - cx, ny - cy, nz - cz, na - ca)
      if (dist > 0.0001) {
        const dur = dist / (RAPID_MM_PER_MIN / 60)
        segs.push({
          x: nx, y: ny, z: nz,
          prevX: cx, prevY: cy, prevZ: cz, ...turn,
          rapid: true,
          feedRateMmMin: RAPID_MM_PER_MIN,
          lineIdx: li,
          durationS: dur,
          startTimeS: cumT,
          toolStateIdx: curStateIdx,
        })
        cumT += dur
      }
    } else if (motionMode === 1) {
      const dist = Math.hypot(nx - cx, ny - cy, nz - cz, na - ca)
      if (dist > 0.0001) {
        const feed = Math.max(feedRate, 1)
        const dur = dist / (feed / 60)
        segs.push({
          x: nx, y: ny, z: nz,
          prevX: cx, prevY: cy, prevZ: cz, ...turn,
          rapid: false,
          feedRateMmMin: feed,
          lineIdx: li,
          durationS: dur,
          startTimeS: cumT,
          toolStateIdx: curStateIdx,
        })
        cumT += dur
      }
    } else if (motionMode === 2 || motionMode === 3) {
      if (wI === undefined && wJ === undefined && rWord === undefined)
        warnings.add('G2/G3 arc without I/J or R words — treated as no motion')
      const arcSegs = arcToSegments(cx, cy, nx, ny, ii, jj, motionMode === 2, cz, nz, Math.max(feedRate, 1), li, cumT, curStateIdx)
      for (const sg of arcSegs) segs.push(sg)
      if (arcSegs.length > 0) {
        const last = arcSegs[arcSegs.length - 1]
        cumT = last.startTimeS + last.durationS
      }
    }
    if (motionMode === 2 || motionMode === 3) markNewSegs(segsBefore, Math.hypot(ii, jj), arcSeq++)
    else markNewSegs(segsBefore, 0, -1)

    cx = nx; cy = ny; cz = nz; ca = na
  }

  if (limits) cumT = applyPlan(segs, arcRadius, arcIdOf, stopBefore, limits)
  markFeedLinks(segs)

  return { segments: segs, totalTimeS: cumT, toolStates, warnings: [...warnings], messages, toolStarts: toolStarts.filter((t) => t.segIdx < segs.length), units: programUnits }
}

// Re-time every move by the machine's planner, stamping its speed profile on it.
// Returns the program's total time.
function applyPlan(
  segs: SimSegment[], arcRadius: number[], arcIdOf: number[], stopBefore: boolean[], limits: MotionLimits,
): number {
  const blocks: PlanBlock[] = segs.map((sg, i) => ({
    dx: sg.x - sg.prevX, dy: sg.y - sg.prevY, dz: sg.z - sg.prevZ, ...(sg.a !== undefined ? { da: sg.a - sg.prevA! } : {}),
    feedMmMin: sg.feedRateMmMin, rapid: sg.rapid,
    arcRadiusMM: arcRadius[i], arcId: arcIdOf[i], stopBefore: stopBefore[i],
  }))
  const plan = planMotion(blocks, limits)
  let t = 0
  for (let i = 0; i < segs.length; i++) {
    const sg = segs[i], tr = plan[i]
    sg.startTimeS = t
    sg.durationS = tr.durationS
    sg.v0 = tr.v0; sg.vc = tr.vc; sg.v1 = tr.v1; sg.acc = tr.acc
    // A rapid's feed is the speed it is planned to reach, not the old fixed figure.
    if (sg.rapid) sg.feedRateMmMin = tr.vc * 60
    t += tr.durationS
  }
  return t
}

const segLength = (seg: SimSegment) => seg.a === undefined
  ? Math.hypot(seg.x - seg.prevX, seg.y - seg.prevY, seg.z - seg.prevZ)
  : Math.hypot(seg.x - seg.prevX, seg.y - seg.prevY, seg.z - seg.prevZ, seg.a - seg.prevA!)
const segTrap = (seg: SimSegment): Trapezoid | null =>
  seg.acc === undefined ? null : { v0: seg.v0!, vc: seg.vc!, v1: seg.v1!, acc: seg.acc, durationS: seg.durationS }

/** How far along `seg` (0–1) the tool is at program time `elapsedTimeS`. */
export function segFraction(seg: SimSegment, elapsedTimeS: number): number {
  if (seg.durationS <= 0) return 1
  const t = Math.max(0, Math.min(seg.durationS, elapsedTimeS - seg.startTimeS))
  const tr = segTrap(seg)
  if (!tr) return t / seg.durationS
  const L = segLength(seg)
  return L > 0 ? Math.max(0, Math.min(1, trapezoidAt(tr, L, t).dist / L)) : 1
}

/** The tool's actual speed (mm/min) on `seg` at program time `elapsedTimeS`: over the wood, which
 *  on rotary stock is not the controller's own figure. */
export function segFeedAt(seg: SimSegment, elapsedTimeS: number): number {
  const tr = segTrap(seg), surf = seg.surf ?? 1
  if (!tr) return seg.feedRateMmMin * surf
  const t = Math.max(0, Math.min(seg.durationS, elapsedTimeS - seg.startTimeS))
  return trapezoidAt(tr, segLength(seg), t).speed * 60 * surf
}

/**
 * Where each line of a program starts, as offsets into the one string.
 *
 * The same lines `parseGcode` splits a program into (`\n` or `\r\n`), without
 * keeping them: a 600k-line program split into an array is 600k separate strings on
 * top of the text itself, and the viewer only ever shows a screenful. Read one back
 * with `lineAt`.
 */
export function lineStartsOf(text: string): Uint32Array {
  let n = 1
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) n++
  const starts = new Uint32Array(n)
  let k = 1
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts[k++] = i + 1
  return starts
}

/** Line `i` of `text` without its line ending — `text.split(/\r?\n/)[i]`, without the split. */
export function lineAt(text: string, starts: Uint32Array, i: number): string {
  const start = starts[i]
  const last = i + 1 >= starts.length
  let end = last ? text.length : starts[i + 1] - 1
  if (!last && end > start && text.charCodeAt(end - 1) === 13) end--
  return text.slice(start, end)
}

export function getCurrentSegIdx(segments: SimSegment[], elapsedTimeS: number): number {
  if (segments.length === 0) return -1
  let lo = 0, hi = segments.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (segments[mid].startTimeS <= elapsedTimeS) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * How many of `messages` playback has reached at `elapsedTimeS`: a message is sent as its
 * line is reached, so it counts from the START of the move it precedes — and one after the
 * last move counts once the run is over.
 */
export function messagesReached(
  messages: SimMessage[], segments: SimSegment[], elapsedTimeS: number, totalTimeS: number,
): number {
  if (elapsedTimeS >= totalTimeS) return messages.length
  const cur = getCurrentSegIdx(segments, elapsedTimeS)
  let lo = 0, hi = messages.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (messages[mid].segIdx <= cur) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * Where a step back or forward from `t` lands: the nearest of `points` (ascending) that way,
 * else the start or the end of the run. `graceS` is how far past a point still counts as
 * being AT it when stepping back — playback has always run on a little by the second click,
 * and without it every click returned to the same point.
 */
export function stepTime(points: number[], t: number, dir: 1 | -1, totalTimeS: number, graceS = 0): number {
  const EPS = 1e-6
  if (dir > 0) return points.find((p) => p > t + EPS) ?? totalTimeS
  return [...points].reverse().find((p) => p < t - EPS - graceS) ?? 0
}

export function interpolatePos(
  segments: SimSegment[],
  elapsedTimeS: number,
): { x: number; y: number; z: number; a?: number } | null {
  if (segments.length === 0) return null
  const idx = getCurrentSegIdx(segments, elapsedTimeS)
  if (idx < 0) return null
  const seg = segments[idx]
  if (seg.durationS <= 0) return { x: seg.x, y: seg.y, z: seg.z, a: seg.a }
  const t = segFraction(seg, elapsedTimeS)
  return {
    x: seg.prevX + (seg.x - seg.prevX) * t,
    y: seg.prevY + (seg.y - seg.prevY) * t,
    z: seg.prevZ + (seg.z - seg.prevZ) * t,
    a: seg.a === undefined ? undefined : seg.prevA! + (seg.a - seg.prevA!) * t,
  }
}

/** The simulation clock: `hh:mm:ss`, hours always shown — a job running past the hour
 *  read as `75:12` in minutes, and a fixed width keeps the readout from jumping. */
export function formatSimTime(s: number): string {
  const { h, m, s: sec } = hms(Math.max(0, Math.floor(s)))
  const two = (n: number) => n.toString().padStart(2, '0')
  return `${two(h)}:${two(m)}:${two(sec)}`
}
