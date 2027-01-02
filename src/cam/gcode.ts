import { CORNER_RELIEF_LABEL, DEFAULT_RELIEF_SHORT_PCT, type ReliefSetting } from './cornerRelief'
import type { AnyOperation, MotionSegment, ProfileOperation } from '../store/toolpathStore'
import { BUILD_DATE } from '../version'
import { perfLog } from '../debug'
import type { Tool } from '../store/toolStore'
import { linksAsRapids, omitsModalWords, type PostProcessorProfile } from '../store/postProcessorStore'
import { useWorkpieceStore, stockZOffsetMM, MM_PER_INCH as MM_PER_IN } from '../store/workpieceStore'
import { spindleInfo, spindleDialLabel } from '../store/spindle'
import { feedsForTool, feedUnderLoad, toolChipCeilingMM } from './feeds'
import { arcAngles, cornerRadiusMM, includedAngleDeg, isVCutter, maxCutRadiusMM } from './geom'
import { ARC_FIT_MAX_SPAN, fitAndThin, type Pt2 } from './pathFlattener'
import { lineSpacingMM } from './photoVcarve'
import { asciiFileName } from '../io/filename'
import { downloadText } from '../io/download'
import { reachesProgram, overrideFor, roughsAndFinishes } from './programOps'
import { rotaryFrame, workOriginXY } from './rotary'
import { barComment, barOf } from './barComment'
import { toMachine, type MachineXDir } from './machineFrame'
import { thumbnailLines } from './thumbnail'
import { wordMatcher, codeOf } from '../sim/gcodeWords'
import { runToEnd } from '../util/slices'


function f(n: number, decimals = 3) { return n.toFixed(decimals) }

// The tool's size as the SIMULATOR needs it: `dia` is the widest the tool cuts, which
// is what every consumer of it (footprint radius, cut-trail width, tool mesh) uses it
// for. Every type stores that directly except a taper, whose stored diameter is the
// ball on its TIP — so it reports its opened-out diameter and names its tip alongside.
function toolDiaComment(tool: Tool): string {
  return tool.type === 'taper'
    ? `tip Ø${f(tool.diameterMM)}mm  dia ${f(2 * maxCutRadiusMM(tool))}mm`
    : `dia ${f(tool.diameterMM)}mm`
}

// The tool-shape markers the sim parser reads, emitted AFTER the `dia` line — that
// line resets them, so anything written before it is thrown away. `angleDeg` is an
// operation's own included angle where it has one (inlay's two halves share one),
// otherwise the tool's.
function toolShapeComments(tool: Tool, angleDeg: number | undefined, c: (s: string) => void) {
  if (isVCutter(tool)) {
    c(`vbit-angle:${f((angleDeg ?? includedAngleDeg(tool)) / 2)}`)
    // A taper is a V-cutter with a ball on the tip; without this the sim carves it
    // as a knife-edged V and shows a groove that runs to a point.
    if (tool.type === 'taper') c(`taper-tip:${f(tool.diameterMM)}`)
  }
  if (tool.type === 'ballnose') c(`ballnose`)
  // The corner radius in mm; without it the sim carves a bowl bit as a flat end mill.
  if (tool.type === 'bullnose') c(`bullnose-r:${f(cornerRadiusMM(tool))}`)
  if (tool.type === 'drill') c(`drillbit`)
  // The tool's rated chip load, so the simulator's chip gauge judges the feed against the
  // same reference as Auto Feeds and the export check — with Auto Feeds on or off.
  const ceiling = toolChipCeilingMM(tool)
  if (ceiling !== undefined) c(`fzmax:${ceiling.toFixed(5)}`)
}

function sub(template: string, vals: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(vals[k] ?? ''))
}

/** The letter this profile gives the rotary: what stands before its `{a}`, else A. */
export function rotaryLetter(profile: Pick<PostProcessorProfile, 'cutTemplate' | 'rapidTemplate'>): string {
  const m = /([ABC])\s*\{a\}/i.exec(profile.cutTemplate) ?? /([ABC])\s*\{a\}/i.exec(profile.rapidTemplate)
  return m ? m[1].toUpperCase() : 'A'
}

/** A move's template for a move that turns the bar. One with no `{a}` is given it, before the feed and
 *  before any comment: behind a `;` the controller never saw it, and the bit cut on over a bar standing still. */
export function withRotaryWord(template: string, letter = 'A'): string {
  if (template.includes('{a}')) return template
  return template.split('\n').map((line) => {
    if (!/\{[xyz]\}/.test(line)) return line
    const tail = /(?:\s*\([^)]*\))*\s*(?:;.*)?$/.exec(line)![0]
    const code = line.slice(0, line.length - tail.length), word = `${letter}{a}`
    return (/\sF\S+$/i.test(code) ? code.replace(/\s(F\S+)$/i, ` ${word} $1`) : `${code} ${word}`) + tail
  }).join('\n')
}

/** …and for one that does not: a flat job never names the axis, so one profile does for both. */
export const withoutRotaryWord = (template: string): string => template.replace(/\s*[A-Z]?\s*\{a\}/gi, '')

/** `{safeZ}` in a start, tool-change or end block: the job's safe height as the program writes Z.
 *  Only that placeholder — these blocks are free text, and other braces in them are the user's. */
const fillSafeZ = (block: string, safeZ: string): string => block.replace(/\{safeZ\}/gi, safeZ)

/**
 * The height (mm over the stock) an end block brings the tool DOWN to before it moves across the
 * board, or null when it never goes under the safe height first. A fixed `G0 Z10` clears the work
 * until the safe height is raised past it for a clamp; then the way home is through the clamp.
 * Read as the machine would, up to where that stops being possible: a homing or machine-coordinate
 * move leaves the height unknown, and relative moves (G91) end the reading.
 */
export function endBlockLowTravelMM(endGcode: string, unitMode: 'mm' | 'in', safeHeightMM: number): number | null {
  let low: number | null = null
  for (const raw of endGcode.split('\n')) {
    const line = raw.replace(/\([^)]*\)?/g, ' ').replace(/;.*/, '').toUpperCase()
    if (/G0*91(?![\d.])/.test(line)) return null
    if (/\$H|G0*(53|28|30)(?!\d)/.test(line)) { low = null; continue }
    const z = /Z\s*([-+]?(?:\d+\.?\d*|\.\d+))/.exec(line)
    if (z) {
      const mm = parseFloat(z[1]) * (unitMode === 'in' ? 25.4 : 1)
      low = mm < safeHeightMM - 1e-6 ? mm : null
    } else if (/Z\s*\{SAFEZ\}/.test(line)) low = null
    if (low !== null && /[XY]\s*[-+.\d]/.test(line)) return low
  }
  return null
}

/** What the controller already holds: the motion mode, the last X/Y/Z written and the
 *  feed. null = not known, so the next word for it is written whatever its value. */
export interface ModalWords { g: number | null; x: number | null; y: number | null; z: number | null; f: number | null; a?: number | null }
export const unknownModal = (): ModalWords => ({ g: null, x: null, y: null, z: null, f: null, a: null })

const MOTION_WORD_RE = wordMatcher()

/**
 * A motion line with every word the controller already holds left out — G0/G1/G2/G3, X, Y,
 * Z and F are all MODAL in RS274, so `G1 X10 Y5 Z-1 F800` followed by `G1 X12 Y5 Z-1 F800`
 * only needs to say `X12`. Works on the line the TEMPLATE produced, so a user's own template
 * is compacted the same way, and updates `st` to what the line leaves in force. Returns ''
 * for a line that would move nothing — dropping it changes nothing the controller does.
 * An arc keeps X and Y (Grbl refuses a G2/G3 with no axis word in the plane, error 26, and a
 * full circle's end IS its start) and always keeps I/J. A line carrying a comment is left
 * whole: what it says may be about the words on it.
 */
export function compactMotionLine(line: string, st: ModalWords): string {
  if (line.includes('(') || line.includes(';')) { modalAfter(line, st); return line }
  const words: { letter: string; text: string; v: number }[] = []
  MOTION_WORD_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = MOTION_WORD_RE.exec(line)) !== null) words.push({ letter: m[1].toUpperCase(), text: m[0], v: parseFloat(m[2]) })
  let g = st.g
  for (const w of words) if (w.letter === 'G' && w.v >= 0 && w.v <= 3 && Number.isInteger(w.v)) g = w.v
  const arc = g === 2 || g === 3
  const kept: string[] = []
  let moves = false
  for (const w of words) {
    const L = w.letter
    if (L === 'G' && w.v === g && Number.isInteger(w.v) && w.v <= 3) { if (g !== st.g) kept.push(w.text); continue }
    // One rotary a program, whichever letter its profile calls it by.
    const turns = L === 'A' || L === 'B' || L === 'C'
    if (L === 'X' || L === 'Y' || L === 'Z' || turns) {
      const key = turns ? 'a' : L.toLowerCase() as 'x' | 'y' | 'z'
      if (st[key] !== w.v || (arc && key !== 'z' && key !== 'a')) { kept.push(w.text); moves = true }
      continue
    }
    if (L === 'F') { if (st.f !== w.v) kept.push(w.text); continue }
    if (L === 'I' || L === 'J' || L === 'R') moves = true
    kept.push(w.text)
  }
  if (!moves) return ''
  modalAfter(line, st)
  return kept.join(' ')
}

/** Fold what `line` sets into `st`, unchanged in its wording. */
function modalAfter(line: string, st: ModalWords): void {
  MOTION_WORD_RE.lastIndex = 0
  const code = codeOf(line)
  let m: RegExpExecArray | null
  while ((m = MOTION_WORD_RE.exec(code)) !== null) {
    const v = parseFloat(m[2])
    switch (m[1].toUpperCase()) {
      case 'G': if (v >= 0 && v <= 3 && Number.isInteger(v)) st.g = v; break
      case 'X': st.x = v; break
      case 'Y': st.y = v; break
      case 'Z': st.z = v; break
      case 'A': case 'B': case 'C': st.a = v; break
      case 'F': st.f = v; break
    }
  }
}

// THE LONGEST LINE ANY CONTROLLER IS SURE TO TAKE. Grbl's line buffer is 80 characters.
// FluidNC's gc_execute_line (GCode.cpp) copies each line into char[128] and refuses
// anything over 127 with error 14 "Line too long" — BEFORE comments are stripped, so a
// long comment-only line fails though it holds no G-code. 3.9 had the same check but a
// bug in InputFile::ack (`_pending_error == status`) meant an SD job logged the error
// and carried on; 4.x fixed it, so a 142-character note now aborts the job (ALARM 17).
// A sender that strips comments hides all this; `$SD/Run` hands the controller the
// file as written. Motion lines are far shorter; only comments get long.
export const MAX_GCODE_LINE = 80

/**
 * A comment as one or more lines, each at most MAX_GCODE_LINE characters with its
 * delimiters, split at spaces (a word longer than a line is split where it must be).
 */
export function commentLines(text: string, style: PostProcessorProfile['commentStyle'], max = MAX_GCODE_LINE): string[] {
  if (style !== 'semicolon' && style !== 'parenthesis') return []
  const body = commentSafe(text, style)
  const wrap = (t: string) => (style === 'semicolon' ? `; ${t}` : `(${t})`)
  const width = max - wrap('').length
  // A comment that fits is left exactly as written, spacing and all.
  if (body.length <= width) return [wrap(body)]
  const out: string[] = []
  let line = ''
  for (let word of body.split(/\s+/).filter(Boolean)) {
    while (word.length > width) {
      if (line) { out.push(line); line = '' }
      out.push(word.slice(0, width))
      word = word.slice(width)
    }
    if (!line) line = word
    else if (line.length + 1 + word.length <= width) line += ` ${word}`
    else { out.push(line); line = word }
  }
  if (line || !out.length) out.push(line)
  return out.map(wrap)
}

// ─── Stock-simulation header (CNC GCode Tools) ────────────────────────────────
// `(CNCSIM …)`, `(Stock: …)` and one `(ToolDef N: …)` per tool, the header the CNC GCode
// Tools viewer (jeyeager65/cnc-gcode-tools — the FluidNC WebUI / FigUI / VS Code viewer)
// reads to carve the stock as a solid; its docs/stock-simulation-metadata.md is the format.
// Comments only, so no controller sees them. Three rules of that format shape this code:
// - Each is a line ON ITS OWN, and a wrapped one is two broken lines — so they are never
//   passed through `commentLines`' wrapping; numbers are written short (≤ 4 dp, no trailing
//   zeros) and a ToolDef's NAME, which runs to the end of the line, is cut to fit.
// - Our files have no T words, so N is the viewer's SEQUENTIAL tool number: tool 1 from the
//   start, the next one at each `M0` whose comment mentions "tool". The tool-change M0 is
//   tagged with such a comment for exactly that reason (`tagToolChangeM0`), and every tool
//   change gets its own N even when an earlier tool comes back.
// - Values are in the program's own units and coordinates (origin and Z datum applied).
function num4(n: number): string {
  return String(+n.toFixed(4))
}

// Characters a comment may not carry, whatever its style. Grbl and FluidNC take realtime
// commands out of a STREAMED program byte by byte, before they know what a comment is: `!` holds
// the feed, `~` starts the cycle (it ends the M0 a tool change is waiting at), `?` asks for
// status, and on Grbl every byte of a non-ASCII character counts too (an en dash holds "feed
// +1%", an Ä the safety door). So a comment is printable ASCII without those three: what has a
// plain spelling gets it, the rest is dropped.
const PLAIN: Record<string, string> = {
  '·': '-', '•': '-', '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '-', '−': '-',
  '°': 'deg', '×': 'x', '÷': '/', '⁄': '/', '±': '+/-', 'µ': 'u', 'μ': 'u',
  '‘': "'", '’': "'", '′': "'", '“': '"', '”': '"', '„': '"', '″': '"',
  'ß': 'ss', 'ø': 'o', 'Ø': 'O', 'æ': 'ae', 'Æ': 'AE', 'œ': 'oe', 'Œ': 'OE', 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D',
}
function plainText(text: string): string {
  return text
    .replace(/(\d)(?=[¼-¾⅐-⅞])/g, '$1 ') // 1½ is "1 1/2", not "11/2"
    .replace(/[″‴]/g, '"')               // NFKD would make two primes of it
    .normalize('NFKD')                    // Ä is A and an accent; ½ is 1⁄2
    .replace(/\s/g, ' ')
    .replace(/[^\x20-\x7e]/g, (m) => PLAIN[m] ?? '')
    .replace(/[~!?]/g, '')
}

// Comment text made safe for its style. RS274 parenthesis comments don't nest: the first ')'
// closes the comment, so any '(' or ')' inside becomes a bracket. And there no '%': FluidNC 3.9.5
// to 4.0.1 takes one ANYWHERE in a parenthesis comment as the end-of-file mark and skips the rest
// of an SD job, with no error (collapseGCode; fixed in 4.0.2). The length changes, so cut to
// length AFTER this.
function commentSafe(text: string, style: PostProcessorProfile['commentStyle']): string {
  const plain = plainText(text)
  return style === 'parenthesis'
    ? plain.replace(/[()]/g, (m) => (m === '(' ? '[' : ']')).replace(/%/g, 'pct')
    : plain
}

// A tool name or message on one line: trimmed, every run of whitespace one space.
function oneLine(text: string): string {
  return text.trim().replace(/\s+/g, ' ')
}

function commentLine(text: string, style: PostProcessorProfile['commentStyle']): string {
  const body = commentSafe(text, style)
  return style === 'semicolon' ? `; ${body}` : `(${body})`
}

function toolDefFields(tool: Tool, k: number): string {
  const L = (mm: number) => num4(mm * k)
  const common = `FLUTES=${Math.max(1, Math.round(tool.fluteCount) || 1)}${tool.maxDepthMM > 0 ? ` LEN=${L(tool.maxDepthMM)}` : ''}`
  switch (tool.type) {
    case 'ballnose': return `SHAPE=ball D=${L(tool.diameterMM)} ${common}`
    case 'bullnose': return `SHAPE=bullnose D=${L(tool.diameterMM)} CR=${L(cornerRadiusMM(tool))} ${common}`
    case 'vbit': return `SHAPE=vbit D=${L(tool.diameterMM)} ANGLE=${num4(includedAngleDeg(tool))} TIP=0 ${common}`
    // D is the widest it cuts and TIP its ball; ANGLE is INCLUDED there as everywhere
    // in that format, where ours is stored per side.
    case 'taper': return `SHAPE=taperball D=${L(2 * maxCutRadiusMM(tool))} ANGLE=${num4(includedAngleDeg(tool))} TIP=${L(tool.diameterMM)} ${common}`
    // The format's own mapping for a drill: a V-bit of its point angle.
    case 'drill': return `SHAPE=vbit D=${L(tool.diameterMM)} ANGLE=118 TIP=0 ${common}`
    default: return `SHAPE=flat D=${L(tool.diameterMM)} ${common}`
  }
}

/** The header lines, in the program's units and coordinates. Empty with comments off. */
export function stockSimHeader(
  tools: Tool[], profile: PostProcessorProfile,
  stock: { widthMM: number; heightMM: number; thicknessMM: number; orgX: number; orgY: number; zOffMM: number; xDir?: MachineXDir },
): string[] {
  const style = profile.commentStyle
  if (style !== 'semicolon' && style !== 'parenthesis') return []
  const k = profile.unitMode === 'in' ? 1 / MM_PER_IN : 1
  const v = (mm: number) => num4(mm * k)
  // The stock's box in MACHINE axes — the drawing's box turned, as the moves are.
  const dir = stock.xDir ?? 'right'
  const [ax, ay] = toMachine(-stock.orgX, -stock.orgY, dir)
  const [bx, by] = toMachine(stock.widthMM - stock.orgX, stock.heightMM - stock.orgY, dir)
  const out = [
    commentLine(`CNCSIM 1 UNITS=${profile.unitMode === 'in' ? 'in' : 'mm'}`, style),
    commentLine(`Stock: XMIN=${v(Math.min(ax, bx))} XMAX=${v(Math.max(ax, bx))} ` +
      `YMIN=${v(Math.min(ay, by))} YMAX=${v(Math.max(ay, by))} ` +
      `ZMIN=${v(stock.zOffMM - stock.thicknessMM)} ZMAX=${v(stock.zOffMM)}`, style),
  ]
  tools.forEach((tool, i) => {
    const head = `ToolDef ${i + 1}: ${toolDefFields(tool, k)}`
    // NAME runs to the end of the line, so it is the part that gives way to the limit.
    const room = MAX_GCODE_LINE - commentLine(`${head} NAME=`, style).length
    const name = oneLine(commentSafe(tool.name, style)).slice(0, Math.max(0, room)).trim()
    out.push(commentLine(name ? `${head} NAME=${name}` : head, style))
  })
  return out
}

// ─── Operator messages ─────────────────────────────────────────────────────────
// FluidNC sends a comment to the sender's console as it reaches the line
// (gcode_comment_msg, GCode.cpp): `(MSG, …)` is any PARENTHESISED comment containing
// "MSG"; `(PRINT, …)` substitutes `#<number or parameter>` and `%` formats into the text,
// so those two characters are kept out of ours (the `%` by `commentSafe`). A `;` comment is
// dropped unread, so with a
// semicolon post there are no messages, only the plain comments. Grbl and other controllers
// skip them as ordinary comments. MSG is for what the operator must DO (the tool change the
// M0 is waiting on); PRINT is progress (which operation is starting).
function controllerMessage(kind: 'MSG' | 'PRINT', text: string, prefix = ''): string {
  let body = oneLine(commentSafe(text, 'parenthesis'))
  if (kind === 'PRINT') body = body.replace(/#/g, '')
  const head = `${prefix}(${kind}, `
  return `${head}${body.slice(0, Math.max(0, MAX_GCODE_LINE - head.length - 1)).trim()})`
}

/** How the message naming the FIRST bit ends. The Machine step knows it by this: no M0 waits on it. */
export const FIRST_TOOL_NOTE = 'start with this tool'
// The name gives way to the length limit, never the note.
function firstToolMessage(tool: Tool): string {
  const tail = ` - ${FIRST_TOOL_NOTE}`
  const room = MAX_GCODE_LINE - controllerMessage('MSG', `T1 ${tail}`).length
  const name = oneLine(commentSafe(tool.name, 'parenthesis')).slice(0, Math.max(0, room)).trim()
  return controllerMessage('MSG', `T1 ${name}${tail}`)
}

// The tool-change template's bare `M0` with a comment naming the tool — which is what the
// viewer above counts as a tool change, and (as a MSG) what FluidNC shows the operator while
// it waits. Any other line, or a template without an M0, is left exactly as the user wrote it.
// Tool first, wording after: a pendant shows the start of the line and cuts the rest off.
// The NAME gives way to the length limit, never the words after it — resume counts an M0
// as a tool change by the word "tool" in its comment.
//
// A template with more to say than a bare M0 writes `{tool}` where the bit goes, and gets the
// same `T2 name`. Only the comment knows it: the words around it are the template's own, so
// they must include "tool" for resume and the viewers to count the line as a tool change.
function tagToolChangeM0(line: string, n: number, tool: Tool, style: PostProcessorProfile['commentStyle']): string {
  if (line.includes('{tool}')) {
    const room = MAX_GCODE_LINE - line.replace('{tool}', `T${n} `).length
    const name = oneLine(commentSafe(tool.name, 'parenthesis')).slice(0, Math.max(0, room)).trim()
    return line.replace('{tool}', () => `T${n}${name ? ` ${name}` : ''}`)
  }
  if (!/^\s*M0?0\s*$/i.test(line) || (style !== 'semicolon' && style !== 'parenthesis')) return line
  const bare = line.trim()
  const tail = ' - change tool'
  // The line with no name in it; the name and the space before it get what is left.
  const frame = style === 'parenthesis'
    ? controllerMessage('MSG', `T${n}${tail}`, `${bare} `)
    : `${bare} ${commentLine(`T${n}${tail}`, style)}`
  const name = oneLine(commentSafe(tool.name, style)).slice(0, Math.max(0, MAX_GCODE_LINE - frame.length - 1)).trim()
  const text = `T${n}${name ? ` ${name}` : ''}${tail}`
  return style === 'parenthesis' ? controllerMessage('MSG', text, `${bare} `) : `${bare} ${commentLine(text, style)}`
}

// A roughing pass and its finishing pass differ ONLY by the allowance, so without this
// the two ops read identically in the file the operator checks the run against.
function allowanceDesc(mm: number | undefined): string {
  return mm ? ` · ${mm}mm allowance` : ''
}

// A profile with a finishing pass cuts the wall twice over, which the operator watching the
// run should expect.
function finishDesc(op: ProfileOperation): string {
  if (op.side === 'centerline' || !(op.finishPassMM && op.finishPassMM > 0)) return ''
  return ` · ${op.finishPassMM}mm finishing pass${op.springPass ? ' + spring pass' : ''}`
}

// Corner relief notches the walls past the line drawn, which the operator should know to expect.
function reliefDesc(op: { cornerRelief?: ReliefSetting; reliefShortPct?: number }): string {
  if (!op.cornerRelief || op.cornerRelief === 'none') return ''
  return ` · ${CORNER_RELIEF_LABEL[op.cornerRelief].toLowerCase()} corners${op.cornerRelief === 'minimal' ? ` (${op.reliefShortPct ?? DEFAULT_RELIEF_SHORT_PCT}% short)` : ''}`
}

function opDesc(op: AnyOperation): string {
  if (op.type === 'profile') return `${op.side} · ${op.depthMM}mm${allowanceDesc(op.allowanceMM)}${finishDesc(op)}${op.side === 'centerline' || op.sharedLines ? '' : reliefDesc(op)}`
  if (op.type === 'pocket' && op.finishing && op.finishHalf) {
    const f = op.finishing
    const what = f.walls === false ? 'floor only' : `${f.floor ? 'floor, ' : ''}corners and walls${f.springPass ? ' + spring pass' : ''}`
    return `pocket finish · ${f.stepoverPercent}% stepover · ${op.depthMM}mm · ${what}${allowanceDesc(op.allowanceMM)}${reliefDesc(op)}`
  }
  if (op.type === 'pocket') return `pocket · ${op.stepoverPercent}% stepover · ${op.depthMM}mm${allowanceDesc(op.allowanceMM)}${reliefDesc(op)}`
  if (op.type === 'drill') return `${op.drillMode} drill · ${op.depthMM}mm`
  if (op.type === 'surface') return `surface${op.boundary === 'path' ? ' in a shape' : ''} · ${op.stepoverPercent}% stepover · ${op.passAngleDeg}° · ${op.depthMM}mm`
  if (op.type === 'vcarve') return `vcarve · ${op.angleDeg}° · ${op.maxDepthMM}mm max${!op.clearPass && op.carveFinishMM ? ` · ${op.carveFinishMM}mm finishing pass` : ''}`
  // Line spacing is derived, so the operator can't read it off the settings — spell it out.
  if (op.type === 'photovcarve') return `photo vcarve · ${op.angleDeg}° · ${op.minDepthMM}–${op.maxDepthMM}mm · ${lineSpacingMM(op.maxDepthMM, op.angleDeg).toFixed(2)}mm lines`
  if (op.type === 'fluting') return `fluting · ${op.depthMM}mm max · ${op.profile.length} point profile${op.smooth ? ', smooth' : ''}`
  if (op.type === 'rotary3d') return `rotary 3D ${op.direction}${op.direction === 'around' ? ` ${op.finishDirection ?? 'conventional'}` : ''} - ${op.stepoverPercent}% stepover - ${op.stemMM}mm stems`
  if (op.type === 'profile3d') {
    // An op saved before waterline existed has no strategy: it is a raster.
    const strategy = op.finishStrategy === 'waterline' ? 'waterline' : 'raster'
    const boundary = op.boundary === 'stock' ? ' · stock boundary' : op.boundary === 'path' ? ' · path boundary' : op.boundary === 'outlineInside' ? ' · inside outline' : ''
    return `3D ${strategy} · ${op.stepoverPercent}% stepover · ${op.maxDepthMM}mm max depth${boundary}`
  }
  return ''
}

/** Where an operation's section of the program starts, and — for a 3D profile that roughed
 *  with another tool — where it changes to the finishing one. */
export interface OpStart { opId: string; line: number; changeLine?: number }

/**
 * The tool an operation's motion STARTS with.
 *
 * Only a 3D profile names two tools, and naming a roughing tool is not the same as having
 * a roughing pass: the generator only roughs with a ball nose or a flat end mill, and the
 * op keeps the id whatever the library later does to that tool (its type changed, or
 * deleted). So the SEGMENTS decide — a `toolChange` marker is the handover out of a
 * roughing pass that was actually generated, and without one every segment belongs to the
 * finishing tool.
 * Trusting the id instead ran the whole finish raster under the roughing tool's header and
 * spindle speed, and the split export filed it under a tool that got no file at all.
 */
export function initialToolId(op: AnyOperation): string {
  return roughsAndFinishes(op) && op.roughingToolId && op.segments.some((s) => s.toolChange)
    ? op.roughingToolId
    : op.toolId
}

function toOut(mm: number, profile: PostProcessorProfile): number {
  return profile.unitMode === 'in' ? mm / MM_PER_IN : mm
}

// The F word, in the post's units. Whole mm/min — a 1 mm/min step is far below anything a
// hobby machine resolves — but TWO decimals of in/min, because a whole in/min is 25.4 mm/min:
// rounding to it sent a 10 mm/min plunge out as F0 (which Grbl rejects as an undefined
// feed) and a 20 mm/min one as F1, 27 % fast, exactly on the small tools that are fed that
// slowly because they break. Floored at one unit of the last digit for the same reason — a
// feedScale slow-down or a zero stored feed must never reach the controller as F0.
function fmtFeed(feedMm: number, profile: PostProcessorProfile): string {
  if (profile.unitMode === 'in') return String(Math.max(0.01, Math.round(feedMm / MM_PER_IN * 100) / 100))
  return String(Math.max(1, Math.round(feedMm)))
}

// Tolerance (mm) between the original chords and a fitted arc. Matches the value
// profile/trochoidal already pass to arcFitPolyline so every strategy arc-fits
// the same way. Chord vertices sit on the true curve, so genuine arcs fit well
// inside this; arcFitPolyline's own sagitta/sharp-corner guards reject straights
// and polygon corners.
const ARC_FIT_TOLERANCE_MM = 0.1

/** How `reconstructArcs` fits a run: its tolerance, and how much its points wobble. */
interface ArcFit { tolMM: number; noiseMM: number }
const DEFAULT_ARC_FIT: ArcFit = { tolMM: ARC_FIT_TOLERANCE_MM, noiseMM: 0 }
// A 3D Profile's constant-Z runs (a waterline ring, a raster across a flat) are traced off
// a faceted STL, so they wobble about the true curve — ±0.006–0.009 mm round the steep-walls
// test's dome at 20% stepover — and the fit is told so. Without that it fitted almost no
// arcs: the rings came out as thousands of straight moves a fraction of a millimetre long,
// which in wood cut rougher and made the machine pause between them. The tolerance is the
// one that gave the fewest moves on that job (0.03: 921 arcs + 2529 lines, 0.05: 827 + 1685,
// 0.1: 627 + 3475); fitted through the wobble, an arc follows the true circle rather than
// the facets.
const SURFACE_ARC_FIT: ArcFit = { tolMM: 0.05, noiseMM: 0.02 }

// Feed multiplier for `travel` moves — stay-down repositioning over already-cleared
// floor. Capped rather than uncapped because these run a fraction of a millimetre above
// the floor: fast enough to stop dominating cycle time on link-heavy adaptive paths,
// slow enough that a small Z error or a bit of spring in the machine is survivable.
const TRAVEL_FEED_FACTOR = 2.5


/** `reconstructArcs` for an operation's toolpath, remembered with it. The fit is most of the work of
 *  writing a big program (2 s of 2.9 on a 582 000-move relief) and reads nothing but the moves, while
 *  the program is written again for every readout after a change of feed. A toolpath is replaced, never
 *  edited in place, so its array stands for it, and what is remembered goes when it does. */
const fittedArcs = new WeakMap<MotionSegment[], { fit: ArcFit; segs: MotionSegment[] }>()
function* arcsOf(segments: MotionSegment[], fit: ArcFit): Generator<void, MotionSegment[]> {
  const had = fittedArcs.get(segments)
  if (had?.fit === fit) return had.segs
  const segs = yield* arcFitting(segments, fit)
  fittedArcs.set(segments, { fit, segs })
  return segs
}

// Simplify the emitted cut moves in two ways so curved and straight passes export
// compactly. Strategies like profile/trochoidal already arc-fit upstream; this
// catches the ones (pocket, adaptive, surfacing, …) that only emit flattened
// line chords:
//   - dense chords that approximate a *curve* collapse to one G2/G3 arc, and
//   - dense chords along a *straight* line collapse to a single endpoint move
//     (a straight cut needs only its start and end).
//
// Order matters: arcs are fit first on the original dense points, then only the
// straight spans between arcs are thinned — thinning first could starve a tight
// arc of points and trip arcFitPolyline's sharp-corner guard, losing the arc.
//
// Only constant-Z runs at full feed are eligible: a G2/G3 move carries a single
// feed and the emitter ignores per-segment feedScale on arcs, so any segment with
// a reduced feedScale (e.g. a slowed bite) is left untouched to
// preserve its protective feed override. A `loadScale` is different: an arc carries it, so a
// run ends where it changes and is fitted like any other. Rapids, travels, plunges/lifts (pure Z
// moves), tool changes, and segments that already carry an arc pass through
// verbatim — as do segments a generator marked `exact`, which it has already fitted at a
// finer tolerance than this one: re-thinning them at 0.1 mm undid a profile's rounded
// corners, merging a small corner arc back into the kink it was made to remove.
export function reconstructArcs(segments: MotionSegment[], fit: ArcFit = DEFAULT_ARC_FIT): MotionSegment[] {
  return runToEnd(arcFitting(segments, fit))
}

/** Moves between pauses, here and in `writeProgram` (util/slices). */
const MOVES_PER_PAUSE = 256

function* arcFitting(segments: MotionSegment[], fit: ArcFit): Generator<void, MotionSegment[]> {
  const eligible = (s: MotionSegment) =>
    !s.rapid && !s.travel && !s.arc && !s.exact && !s.toolChange && (s.feedScale ?? 1) === 1
  const out: MotionSegment[] = []
  const n = segments.length
  let i = 0, paused = 0
  while (i < n) {
    if (i - paused >= MOVES_PER_PAUSE) { paused = i; yield }
    const s = segments[i]
    // A pure vertical move (plunge/lift) shares XY with the prior point; an XY
    // simplifier would drop it and turn the descent into an angled cut. Keep it,
    // and every ineligible/first segment, exactly as-is.
    const verticalMove = i > 0
      && Math.abs(s.x - segments[i - 1].x) < 1e-6
      && Math.abs(s.y - segments[i - 1].y) < 1e-6
    if (i === 0 || !eligible(s) || verticalMove) { out.push(s); i++; continue }

    // Maximal run of eligible cut moves at a constant Z.
    const z0 = s.z
    let e = i
    const load = s.loadScale === undefined ? undefined : { loadScale: s.loadScale }
    while (e < n && eligible(segments[e]) && Math.abs(segments[e].z - z0) <= 1e-4 && segments[e].loadScale === s.loadScale) e++

    // The run is thinned against an anchor, and the anchor must already be at z0 —
    // only then is dropping an intermediate point a pure XY simplification. When the
    // preceding point sits at a DIFFERENT Z, the run's first point is the knee where
    // the sloped move ends and the constant-Z cut begins; thinning it away merges the
    // two into one move and spreads the Z change over the whole run. A V-carve leaving
    // a deep stroke junction onto a constant-depth stroke is exactly that shape, and
    // the whole stroke came out ramped: E's middle arm should sit flat at 2.76 mm and
    // instead tapered 3.86 → 2.74 mm over its 11 mm, over 1 mm too deep at the stem.
    // Emit that first point verbatim and anchor the run on it.
    let start = i
    if (Math.abs(segments[i - 1].z - z0) > 1e-4) {
      out.push(s)
      start = i + 1
      if (start >= e) { i = e; continue }
    }

    // arcFitPolyline treats pts[0] as the (already-emitted) current position and
    // returns one segment per pts[1..]; circular spans collapse to a single arc.
    const pts: Pt2[] = [[segments[start - 1].x, segments[start - 1].y]]
    for (let k = start; k < e; k++) pts.push([segments[k].x, segments[k].y])

    // Arcs through intact, each straight span between them RDP-thinned (fitAndThin).
    for (const seg of fitAndThin(pts, fit.tolMM, ARC_FIT_MAX_SPAN, fit.noiseMM)) {
      out.push(seg.arc
        ? { x: seg.x, y: seg.y, z: z0, rapid: false, arc: seg.arc, ...load }
        : { x: seg.x, y: seg.y, z: z0, rapid: false, ...load })
    }
    i = e
  }
  return out
}

/** `forFile`: the program is being written out as a file, so it carries the profile's
 *  thumbnails. Off for everything that only reads the program (simulator, run time, export
 *  check), which would carve the picture for nothing. */
export interface GcodeOptions { forFile?: boolean }

export function generateGcode(
  operations: AnyOperation[],
  toolsById: Record<string, Tool>,
  projectName: string,
  profile: PostProcessorProfile,
  opts: GcodeOptions = {},
): string {
  return generateGcodeWithOps(operations, toolsById, projectName, profile, opts).gcode
}

/**
 * `generateGcode`, plus the line each operation's section STARTS on (0-based, in emission
 * order; an op that emits nothing is absent). A section runs from its `=== name ===`
 * header to the next one, so it holds the transit from wherever the previous op left the
 * tool — which is how a per-op run time (`cam/opTime.ts`) adds up to the whole program's,
 * where timing each op on its own charged every one a rapid from the origin.
 */
export function generateGcodeWithOps(
  operations: AnyOperation[],
  toolsById: Record<string, Tool>,
  projectName: string,
  profile: PostProcessorProfile,
  opts: GcodeOptions = {},
): WrittenProgram {
  return runToEnd(writeProgram(operations, toolsById, projectName, profile, opts))
}

export interface WrittenProgram { gcode: string; opStarts: OpStart[] }

/** The writer itself, pausing every few hundred moves: a big job is a second of it, which the
 *  live readouts spread out (cam/programAnalysis). It reads the stores as it goes, so what is
 *  written across a change of them is to be thrown away. */
export function* writeProgram(
  operations: AnyOperation[],
  toolsById: Record<string, Tool>,
  projectName: string,
  profile: PostProcessorProfile,
  opts: GcodeOptions = {},
): Generator<void, WrittenProgram> {
  const opStarts: OpStart[] = []
  const _tStart = performance.now()
  let _arcMs = 0
  let _segIn = 0
  let _segOut = 0

  const lines: string[] = []
  const date = new Date().toISOString().replace('T', ' ').slice(0, 19)
  const c = (text: string) => { lines.push(...commentLines(text, profile.commentStyle)) }

  // Segments are stored in workpiece-local coords (0→W, 0→H).
  // G-code must be relative to the machine zero (the origin point the user set on the workpiece).
  const { widthMM, heightMM, thicknessMM, origin, zOrigin, safeHeightMM, spindleType, customDialRpm, machineXDir, machineName, rotary, maxRateADegMin } = useWorkpieceStore.getState()
  const xDir: MachineXDir = machineXDir ?? 'right'
  const org = workOriginXY(origin, widthMM, heightMM, rotary)
  // A drawing point → machine X/Y in mm: relative to the work origin, then turned to the
  // machine's axes (cam/machineFrame.ts). The origin stays the corner the user picked ON THE
  // DRAWING — that is where they zero the machine, whichever way its axes run.
  const mach = (x: number, y: number) => toMachine(x - org.x, y - org.y, xDir)
  // Z datum offset: segment Z is top-referenced (Z=0 at top surface). For a bottom-of-stock
  // origin, shift the emitted Z up by the stock thickness so Z=0 lands at the stock bottom.
  // On a bar it is measured from the radius the bare stock sweeps (cam/rotary).
  const zOff = stockZOffsetMM({ zOrigin, thicknessMM, rotary })
  const bar = rotary ? rotaryFrame(rotary, xDir) : null
  const axisLetter = rotaryLetter(profile)
  // Where A stands, degrees, as the program last sent it: it runs on from one operation to the
  // next, and is never wound back.
  let lastA = 0
  const safeZ = f(toOut(safeHeightMM + zOff, profile), profile.unitMode === 'in' ? 4 : 3)

  // Comment telling the operator which dial detent to set on a fixed-speed trim
  // router (DeWalt/Makita/custom) for the given RPM. Empty for VFD/manual spindles.
  const dialComment = (rpm: number): string => {
    const label = spindleDialLabel(spindleType, rpm, customDialRpm)
    // Setting first: the pendant shows the start of a line, and the dial is what to act on.
    return label ? `${label[0].toUpperCase()}${label.slice(1)} - ${rpm} RPM - ${spindleInfo(spindleType).label}` : ''
  }

  const doneOps = operations.filter(reachesProgram)
  // The bit the program starts with, so the head of the file says what to load and where to
  // set the dial before anything runs — what the operator checks when loading the job.
  const firstOp = doneOps.find((op) => toolsById[op.toolId])
  const startTool = firstOp ? toolsById[initialToolId(firstOp)] ?? toolsById[firstOp.toolId] : undefined

  c(`${projectName}`) // file name (no extension) — first line, for a quick check when loading on the machine
  // The version is the build's commit date, as the status bar shows it.
  // What matters first on each line — a pendant shows only the start of one.
  c(`${date}  Generated by FreazyKam ${BUILD_DATE}`)
  if (startTool) {
    c(`T1 ${startTool.name} - start with this tool`)
    const dc = profile.spindleOnTemplate.trim() ? dialComment(feedsForTool(startTool, overrideFor(firstOp!, startTool.id)).rpm) : ''
    if (dc) c(dc)
  }
  // The machine the file was made for, when it has a name: a shop with two routers can tell.
  if (machineName) c(`Machine: ${machineName}`)
  c(`Post-processor: ${profile.name}`)
  c(`Origin: ${origin}  offset X${f(org.x)} Y${f(org.y)}`)
  if (xDir !== 'right') c(`Machine axes: +X points ${xDir} on the drawing`)
  if (rotary) {
    c(`ROTARY: ${axisLetter} turns ${rotary.shape === 'round' ? `a round bar, dia ${f(rotary.sizeMM, 1)}` : `a square bar, side ${f(rotary.sizeMM, 1)}`} x ${f(rotary.lengthMM, 1)} mm along ${rotary.axis.toUpperCase()}`)
    c(`Z0 is the ${rotary.zZero === 'centre' ? 'centreline of the rotary' : 'surface of the stock, a flat side up'}`)
  } else c(`Z origin: ${zOrigin} of stock (Z0 = ${zOrigin === 'bottom' ? 'stock bottom' : 'top surface'})`)
  // The stock-simulation header goes HERE, but which tools it lists is only known once the
  // program is written — so the place is held and the lines spliced in at the end.
  const simHeaderAt = lines.length
  // Every tool the program runs, in the order it runs them (ToolDef N is entry N).
  const toolSeq: Tool[] = []
  const toolChangeLines = (tool: Tool) =>
    fillSafeZ(profile.toolChangeGcode, safeZ).split('\n').map((l) => tagToolChangeM0(l, toolSeq.length, tool, profile.commentStyle))
  // The unit word is emitted from `profile.unitMode`, which is the ONLY thing that decides
  // whether the coordinates below are inches or mm (see `fmtCoord`). It used to come from
  // the start-block template, which every built-in gets right — but a user profile copied
  // from the mm one and switched to inch output kept `G21`, so the file declared mm while
  // carrying inch numbers. The machine reads that as a 25.4× move. So: emit the word that
  // matches the numbers, and strip any contradicting one out of the template. A start block
  // cannot express "inch output" on its own anyway, so nothing is lost by overriding it.
  lines.push(profile.unitMode === 'in' ? 'G20' : 'G21')
  if (profile.startGcode.trim()) {
    const startLines = fillSafeZ(profile.startGcode, safeZ).split('\n').flatMap((line) => {
      if (!/\bG2[01]\b/.test(line)) return [line]   // nothing to do — leave it alone
      const stripped = line.replace(/\bG2[01]\b\s*/g, '').trimEnd()
      // If the unit word was the only code on the line, drop the line whole — otherwise
      // `G21 (metric)` in an inch profile leaves the comment behind, still saying "metric"
      // above inch coordinates. Lines the user wrote as pure comments never reach here.
      const codeLeft = stripped.replace(/\([^)]*\)/g, '').replace(/;.*$/, '').trim()
      return codeLeft === '' ? [] : [stripped]
    })
    lines.push(...startLines)
  }
  lines.push('')

  if (doneOps.length === 0) {
    c('No toolpaths to export.')
    lines.push('M30')
    return { gcode: lines.join('\n'), opStarts }
  }

  let lastToolId = ''
  let lastRpm = 0

  for (const op of doneOps) {
    const finishTool = toolsById[op.toolId]
    if (!finishTool) continue

    // For profile3d ops that actually rough, the first tool is the rougher (ball or flat).
    const startToolId = initialToolId(op)
    const roughingToolId = startToolId !== op.toolId ? startToolId : undefined
    const roughTool = roughingToolId ? toolsById[roughingToolId] : null
    const firstTool = roughTool || finishTool
    const firstToolId = roughTool ? roughingToolId! : op.toolId
    const firstFeeds = feedsForTool(firstTool, overrideFor(op, firstToolId))

    opStarts.push({ opId: op.id, line: lines.length })
    c(`=== ${op.name} ===`)
    if (profile.commentStyle === 'parenthesis') {
      lines.push(controllerMessage('PRINT', `Op ${opStarts.length} of ${doneOps.length}: ${op.name}`))
    }
    if (roughingToolId && toolsById[roughingToolId]) {
      const rt = toolsById[roughingToolId]
      // Sim parser reads "dia X.XXXmm" to set tool diameter — emit roughing tool LAST so
      // the roughing segments get the correct (large) diameter.  Finishing tool dia is
      // emitted at the tool-change segment later.
      c(`Finishing: ${finishTool.name}  ${opDesc(op)}`)
      c(`Roughing: ${rt.name}  ${toolDiaComment(rt)}  flutes:${rt.fluteCount}`)
      toolShapeComments(rt, undefined, c)
    } else {
      c(`Tool: ${finishTool.name}  ${toolDiaComment(finishTool)}  flutes:${finishTool.fluteCount}  ${opDesc(op)}`)
      const angleDeg = (op.type === 'vcarve' || op.type === 'inlay' || op.type === 'photovcarve')
        ? op.angleDeg
        : undefined
      toolShapeComments(finishTool, angleDeg, c)
    }

    if (lastToolId !== firstToolId) {
      toolSeq.push(firstTool)
      if (lastToolId && profile.toolChangeGcode.trim()) {
        lines.push(...toolChangeLines(firstTool))
      } else if (!lastToolId && profile.commentStyle === 'parenthesis') {
        // Every later bit is named by the M0 that waits for it; the first has no M0, so
        // without this the operator is never told what to load before pressing Start.
        lines.push(firstToolMessage(firstTool))
      }
      if (profile.spindleOnTemplate.trim()) {
        // The first tool's dial setting is in the header; later ones are given at the change.
        if (lastToolId) { const dc = dialComment(firstFeeds.rpm); if (dc) c(dc) }
        lines.push(sub(profile.spindleOnTemplate, { s: firstFeeds.rpm }))
      }
      if (firstFeeds.rpmAdjusted) {
        c(`NOTE: auto feeds & speeds set spindle to ${firstFeeds.rpm} RPM (tool stored ${firstTool.rpm}). If your machine has no spindle-speed control, set the speed by hand.`)
      }
      lastToolId = firstToolId
    } else if (firstFeeds.rpm !== lastRpm && profile.spindleOnTemplate.trim()) {
      // Same bit, another speed: only an operation's own spindle override does this.
      const dc = dialComment(firstFeeds.rpm); if (dc) c(dc)
      lines.push(sub(profile.spindleOnTemplate, { s: firstFeeds.rpm }))
    }
    lastRpm = firstFeeds.rpm

    // 3 dp in mm (1 µm), 4 dp in inches (0.1 mil). This is NOT cosmetic: Grbl and
    // FluidNC reject an arc whose two radii disagree, and at 2 dp the rounding
    // alone blows the budget. The check (gcode.c) fails the block when
    //     |r_end - r_start| > 0.005mm  AND  |r_end - r_start| > 0.001 * r
    // so the effective tolerance on a small arc is a flat 5 µm — while rounding
    // start, end and the centre offsets to 0.01 mm can shift the two radii by
    // ~15 µm between them. Large arcs were saved by the 0.001*r term and small
    // ones were not, which is why "Gcode invalid target" (error 33) only ever
    // showed up on tight corner arcs.
    const coordDecimals = profile.unitMode === 'in' ? 4 : 3
    const rapidLinks = linksAsRapids(profile)
    const compact = omitsModalWords(profile)
    const rnd = (n: number) => Number(n.toFixed(coordDecimals))
    // Grbl's tolerance is in mm regardless of the file's unit mode — it converts
    // before checking — so the guard below has to convert back to compare.
    const toMM = profile.unitMode === 'in' ? MM_PER_IN : 1
    // The last coordinates actually WRITTEN, in output units. An arc's centre must
    // be expressed relative to these and not to the true position: the controller
    // starts the arc from the rounded point it was last told to go to, so I/J
    // measured from the unrounded one is off by the rounding error every time.
    let emitX = NaN, emitY = NaN
    let prevX = NaN, prevY = NaN, prevZ = NaN
    let currentTool = firstTool
    let currentFeeds = firstFeeds
    /** The feed of a cut: slower where a pocket marked it as cutting wider than its stepover. */
    const cutFeed = (seg: MotionSegment) =>
      seg.loadScale === undefined ? currentFeeds.xyFeedMmMin : feedUnderLoad(currentTool, currentFeeds, seg.loadScale)
    // Max Feed Rate is a ceiling on every F this writes — a travel's too, which is a multiple
    // of the cutting feed and went past it (2000 × 2.5 = 5000 against a 3000 ceiling).
    const maxFeed = useWorkpieceStore.getState().maxFeedMmMin
    const feedCeiling = maxFeed > 0 ? maxFeed : Infinity
    // What the controller holds, for leaving unchanged words out of each move. Forgotten at
    // the start of every op and after every tool change: a user's tool-change block or
    // spindle line may move the machine or say anything, so the first move after one is
    // written whole — and an op that starts whole can be read (or run) on its own.
    const modal = unknownModal()
    const move = (line: string) => {
      const out = compact ? compactMotionLine(line, modal) : line
      if (out) lines.push(out)
    }

    // Collapse dense straight-line cut runs into G2/G3 arcs (skipped if the post
    // can't output arcs — they'd just be expanded straight back to lines).
    const _ta = performance.now()
    const segs = op.type === 'rotary3d' ? op.segments : profile.outputArcs
      ? yield* arcsOf(op.segments, op.type === 'profile3d' ? SURFACE_ARC_FIT : DEFAULT_ARC_FIT)
      : op.segments
    _arcMs += performance.now() - _ta
    _segIn += op.segments.length
    _segOut += segs.length

    // ON A BAR each move carries A as well. The operation counts its own turns from 0, so it is
    // taken up at the turn nearest to where the last one left A.
    const turns = bar && op.type === 'rotary3d' && segs.length > 0 ? Math.round((lastA - (segs[0].a ?? 0)) / 360) * 360 : 0
    const onBar = bar && op.type === 'rotary3d' ? bar : null
    let prevA = NaN
    const forOp = (template: string) => (onBar ? withRotaryWord(template, axisLetter) : withoutRotaryWord(template))
    const rapidTemplate = forOp(profile.rapidTemplate), cutTemplate = forOp(profile.cutTemplate)
    /** A as this move leaves it, as the program writes it. */
    const aOf = (seg: MotionSegment): string => {
      if (!onBar) return ''
      lastA = turns + (seg.a ?? 0)
      return f(lastA * onBar.aSign + 0)
    }
    // THE CONTROLLER COUNTS A DEGREE AS A MILLIMETRE (FluidNC, Grbl: Planner.cpp), and knows nothing
    // of the radius. So F is raised by what a move is to it over what it is on the wood, up to
    // where A turns at its full rate, which is all it can do near the centreline.
    const onWood = (feedMm: number, seg: MotionSegment): number => {
      if (!onBar) return feedMm
      const da = (seg.a ?? 0) - prevA, along = Math.hypot(seg.x - prevX, seg.y - prevY, seg.z - prevZ)
      const counted = Math.hypot(along, da), r = Math.max(0.5, onBar.sweptMM + (seg.z + prevZ) / 2)
      const real = Math.hypot(along, da * Math.PI / 180 * r)
      if (!(counted > 0 && real > 0)) return feedMm
      const raised = feedMm * counted / real
      return Math.abs(da) > 1e-9 ? Math.min(raised, maxRateADegMin * counted / Math.abs(da)) : raised
    }

    // UP BEFORE ANYTHING ELSE. With Z0 on the centreline a tool left at its zero stands inside the bar.
    if (onBar && segs.length > 0) move(`G0 Z${f(toOut(segs[0].z + zOff, profile), coordDecimals)}`)

    for (let i = 0; i < segs.length; i++) {
      if (i % MOVES_PER_PAUSE === MOVES_PER_PAUSE - 1) yield
      const seg = segs[i]

      // Tool-change marker: emit tool-change gcode, update current tool, no movement
      if (seg.toolChange) {
        // The marker is a POSITION as well as a change: the safe-Z point the old tool
        // leaves from. It used to be skipped (only prev* updated), so the program stopped
        // the spindle and paused for the swap wherever the last cut left the tool — still in
        // the stock — and the new tool's first rapid then ran diagonally out of the cut.
        // Lift there FIRST, with the old tool still in, then change.
        const toMarker = () => {
          const [mx, my] = mach(seg.x, seg.y)
          const xn = rnd(toOut(mx, profile))
          const yn = rnd(toOut(my, profile))
          const zn = rnd(toOut(seg.z + zOff, profile))
          move(sub(rapidTemplate, {
            x: xn.toFixed(coordDecimals), y: yn.toFixed(coordDecimals), z: zn.toFixed(coordDecimals), a: aOf(seg),
          }))
          emitX = xn; emitY = yn
        }
        if (seg.x !== prevX || seg.y !== prevY || seg.z !== prevZ || (onBar && seg.a !== prevA)) toMarker()
        const newTool = toolsById[seg.toolChange]
        if (newTool && seg.toolChange !== lastToolId) {
          toolSeq.push(newTool)
          opStarts[opStarts.length - 1].changeLine = lines.length
          if (profile.toolChangeGcode.trim()) lines.push(...toolChangeLines(newTool))
          // Emit dia + tool type so sim parser updates to the new tool
          c(`${newTool.name}  ${toolDiaComment(newTool)}  flutes:${newTool.fluteCount}`)
          toolShapeComments(newTool, op.type === 'inlay' ? op.angleDeg : undefined, c)
          const newFeeds = feedsForTool(newTool, overrideFor(op, seg.toolChange))
          if (profile.spindleOnTemplate.trim()) {
            const dc = dialComment(newFeeds.rpm); if (dc) c(dc)
            lines.push(sub(profile.spindleOnTemplate, { s: newFeeds.rpm }))
          }
          if (newFeeds.rpmAdjusted) {
            c(`NOTE: auto feeds & speeds set spindle to ${newFeeds.rpm} RPM (tool stored ${newTool.rpm}). If your machine has no spindle-speed control, set the speed by hand.`)
          }
          currentTool = newTool
          currentFeeds = newFeeds
          lastRpm = newFeeds.rpm
          lastToolId = seg.toolChange
          Object.assign(modal, unknownModal())
          // The user's tool-change block may have parked the tool elsewhere. A first move that goes
          // off at the marker's height or above is safe from anywhere; one that starts AT the
          // marker is not: it would come down on a slant from the parking place, through the stock.
          const next = segs[i + 1]
          const goesOff = next?.rapid && next.z >= seg.z
            && (next.x !== seg.x || next.y !== seg.y || next.z !== seg.z || (onBar !== null && next.a !== seg.a))
          if (next && !goesOff) toMarker()
        }
        prevX = seg.x; prevY = seg.y; prevZ = seg.z; prevA = seg.a ?? NaN
        continue
      }

      const posChanged = seg.x !== prevX || seg.y !== prevY || seg.z !== prevZ || (onBar !== null && seg.a !== prevA)
      // Arc segments (full circle) have start == end, so posChanged is false — never skip them.
      if (!posChanged && !seg.arc) { prevX = seg.x; prevY = seg.y; prevZ = seg.z; continue }

      // Convert workpiece-local → machine-relative: subtract the origin, turn to the machine's axes
      const [mx, my] = mach(seg.x, seg.y)
      const xn = rnd(toOut(mx, profile))
      const yn = rnd(toOut(my, profile))
      const zn = rnd(toOut(seg.z + zOff, profile))
      const x = xn.toFixed(coordDecimals)
      const y = yn.toFixed(coordDecimals)
      const z = zn.toFixed(coordDecimals)

      // I/J are offsets from the arc START to the centre — and "start" means the
      // point the controller is at, i.e. the rounded coordinates last emitted.
      // Rounding these too means the centre the controller reconstructs
      // (emitX+ii, emitY+jj) is EXACTLY the one this radius check reasons about,
      // so r_start is exact by construction and only the endpoint can drift.
      let arcOk = false
      let ii = '', jj = ''
      if (seg.arc) {
        // A turn keeps an arc's hand, so G2 stays G2; only the centre turns with it.
        const [mcx, mcy] = mach(seg.arc.cx, seg.arc.cy)
        const iN = rnd(toOut(mcx, profile) - emitX)
        const jN = rnd(toOut(mcy, profile) - emitY)
        const rStart = Math.hypot(iN, jN)
        const rEnd = Math.hypot(xn - (emitX + iN), yn - (emitY + jN))
        const dR = Math.abs(rEnd - rStart) * toMM
        // Grbl's own test, at half the tolerance so a file that squeaks through
        // here is not relying on the last micron of the controller's budget.
        arcOk = dR <= 0.0025 || dR <= 0.0005 * rStart * toMM
        ii = iN.toFixed(coordDecimals)
        jj = jN.toFixed(coordDecimals)
      }

      if (seg.rapid) {
        move(sub(rapidTemplate, { x, y, z, a: aOf(seg) }))
      } else if (seg.arc && profile.outputArcs && arcOk) {
        const isHelical = seg.z !== prevZ
        const feedMm = (isHelical || currentTool.xyFeedMmMin === 0) ? currentFeeds.plungeMmMin : cutFeed(seg)
        const feed = fmtFeed(feedMm, profile)
        const template = withoutRotaryWord(seg.arc.cw ? profile.arcCWTemplate : profile.arcCCWTemplate)
        move(sub(template, { x, y, z, i: ii, j: jj, f: feed }))
      } else if (seg.arc) {
        // Either the post can't output arcs, or the rounded arc failed the radius
        // check above and the controller would reject it (error 33). Both expand
        // to a G1 chord approximation, which is always accepted.
        if (profile.outputArcs) c('arc expanded to lines: radius mismatch at output precision')
        const { cx, cy, cw } = seg.arc
        // Two radii, not one. They are equal for an arc the fitter produced, but
        // an inconsistent one arrives here precisely BECAUSE they differ, and
        // sweeping at the start radius would end the move short of the commanded
        // endpoint — 0.5mm out on the arc that first exercised this path.
        // Interpolating between them lands on both ends exactly.
        const r0 = Math.hypot(prevX - cx, prevY - cy)
        const r1 = Math.hypot(seg.x - cx, seg.y - cy)
        const { a0, a1, full: isFullCircle } = arcAngles(prevX, prevY, seg.x, seg.y, cx, cy, cw)
        const steps = Math.max(4, Math.ceil(Math.abs(a1 - a0) / (5 * Math.PI / 180)))
        // Same feed selection as the G2/G3 branch above: a helical entry
        // (ramp/helical drill) must run at plunge feed even when expanded to
        // chords, or it plunges a full step-down per rev at cutting feed.
        const isHelical = seg.z !== prevZ
        const feedMm = (isHelical || currentTool.xyFeedMmMin === 0) ? currentFeeds.plungeMmMin : cutFeed(seg)
        const feed = fmtFeed(feedMm, profile)
        for (let k = 1; k <= steps; k++) {
          const t = k / steps
          const a = a0 + (a1 - a0) * t
          const rt = r0 + (r1 - r0) * t
          // The radius lerp above already lands t=1 on the commanded endpoint;
          // emitting its string verbatim just keeps cos/sin/atan2 round-off from
          // flipping the last digit, so the move ends on the exact coordinates
          // the next segment will measure its own I/J against.
          const last = k === steps && !isFullCircle
          const [cmx, cmy] = mach(cx + rt * Math.cos(a), cy + rt * Math.sin(a))
          const ax = last ? x : f(toOut(cmx, profile), coordDecimals)
          const ay = last ? y : f(toOut(cmy, profile), coordDecimals)
          const az = f(toOut(prevZ + (seg.z - prevZ) * t + zOff, profile), coordDecimals)
          move(sub(cutTemplate, { x: ax, y: ay, z: az, f: feed }))
        }
      } else {
        const xyChanged = seg.x !== prevX || seg.y !== prevY
        const isPlunge = !xyChanged && seg.z < prevZ && !(onBar && seg.a !== prevA)
        // A `travel` move rides just above a floor the tool has already cleared — it is
        // repositioning, not cutting, so running it at cutting feed is pure cycle time
        // (adaptive clearing links between passes constantly). Where the profile says its
        // G0 is a straight line (linksAsRapids — Grbl, FluidNC) it is a G0, as CAM programs
        // normally write links. Elsewhere it stays a G1 at a travel feed: a G0 may dogleg
        // on those controllers, which half a millimetre above the floor could clip a wall.
        const feedMm = isPlunge ? currentFeeds.plungeMmMin
          : seg.travel ? Math.min(currentFeeds.xyFeedMmMin * TRAVEL_FEED_FACTOR, feedCeiling)
          : cutFeed(seg)
        if (seg.travel && rapidLinks) {
          // A link as a RAPID: what CAM programs normally emit, priced as one by the time
          // estimate and left unjudged by the simulator's chip gauge. Only where the profile
          // says its G0 is a straight line (see PostProcessorProfile.linksAsRapids).
          move(sub(rapidTemplate, { x, y, z, a: aOf(seg) }))
        } else {
          const feed = fmtFeed(onWood(feedMm * (seg.feedScale ?? 1), seg), profile)
          move(sub(cutTemplate, { x, y, z, f: feed, a: aOf(seg) }))
        }
      }

      prevX = seg.x; prevY = seg.y; prevZ = seg.z; prevA = seg.a ?? NaN
      emitX = xn; emitY = yn
    }
    lines.push('')
  }

  if (profile.commentStyle === 'parenthesis') lines.push(controllerMessage('PRINT', 'All operations done'))

  // A HAS WOUND UP A TURN FOR EVERY PASS. Its zero is moved to match instead of unwinding, which
  // at a rotary's pace is minutes of turning nothing: the bar stands as it did, less whole turns.
  if (bar && Math.abs(lastA) >= 360) {
    lines.push(`G10 L20 P0 ${axisLetter}${f((lastA * bar.aSign) % 360 + 0)}`)
    c(`${axisLetter} turned ${Math.round(Math.abs(lastA) / 360)} times: its zero is moved, not unwound`)
  }

  if (profile.endGcode.trim()) {
    // Shift literal Z values in endGcode by the datum offset so a hardcoded retract like
    // "G0 Z10" becomes "G0 Z22" when bottom-of-stock (T=12) is selected.
    const endBlock = zOff
      ? (() => {
          const decs = profile.unitMode === 'in' ? 4 : 3
          const zOffOut = toOut(zOff, profile)
          return profile.endGcode.split('\n').map((line) => shiftEndBlockZ(line, zOffOut, decs)).join('\n')
        })()
      : profile.endGcode
    // {safeZ} after the shift: it already counts the datum.
    lines.push(...fillSafeZ(endBlock, safeZ).split('\n'))
  }

  // A bar has a line of its own (cam/barComment); the rest, and the pictures, describe a flat board.
  const simHeader = rotary
    ? (profile.commentStyle === 'semicolon' || profile.commentStyle === 'parenthesis' ? [commentLine(barComment(barOf(rotary)), profile.commentStyle)] : [])
    : stockSimHeader(toolSeq, profile, {
    widthMM, heightMM, thicknessMM, orgX: org.x, orgY: org.y, zOffMM: zOff, xDir,
  })
  // Thumbnails after it, still ahead of the first G-code word: Moonraker only reads the head.
  // And Moonraker only extracts them from a file it can name the slicer of — an "Unknown"
  // one gets none (every release to v0.9.3; master reads them anyway). So two `;` lines name
  // it: the first in the form PrusaSlicer and its forks write, which current Moonraker reads
  // as the slicer's name and version ("FreazyKam", the build); the second for older
  // releases, which only know the PrusaSlicer family by the pattern `PrusaSlicer … on`.
  const thumbs = opts.forFile && profile.thumbnails && !bar
    ? [
        `; generated by FreazyKam ${BUILD_DATE} on ${date.replace(' ', ' at ')}`,
        '; thumbnails in PrusaSlicer format on the lines below',
        ...thumbnailLines(doneOps, toolsById, { widthMM, heightMM, thicknessMM }, initialToolId),
      ]
    : []
  lines.splice(simHeaderAt, 0, ...simHeader, ...thumbs)
  for (const s of opStarts) {
    s.line += simHeader.length + thumbs.length
    if (s.changeLine !== undefined) s.changeLine += simHeader.length + thumbs.length
  }

  perfLog(`[perf] generateGcode total ${(performance.now() - _tStart).toFixed(0)}ms | arc-fit ${_arcMs.toFixed(0)}ms | segs ${_segIn}→${_segOut}`)

  return { gcode: lines.join('\n'), opStarts }
}

/** One end-block line with every Z word moved by the datum offset. Matches a Z after a
 *  digit ("G0Z10") and in lowercase, which `\bZ` missed — a retract left unshifted on a
 *  bottom datum rapids into the part. Leaves comments (`(...)`, `;` to end of line)
 *  alone, and a G53 line too: its Z is in machine coordinates, which the work datum
 *  does not move. */
export function shiftEndBlockZ(line: string, zOffOut: number, decs: number): string {
  const semi = line.indexOf(';')
  const code = semi < 0 ? line : line.slice(0, semi)
  const tail = semi < 0 ? '' : line.slice(semi)
  // Split into code and (...) comment pieces; only the code pieces are rewritten.
  const parts = code.split(/(\([^)]*\)?)/)
  // No lookbehind, (?<!…): Safari before 16.4 cannot read a file that has one, and shows nothing at all.
  if (/(?:^|[^A-Za-z\d.])[Gg]0*53(?![\d.])/.test(parts.filter((_, i) => i % 2 === 0).join(' '))) return line
  return parts.map((p, i) => i % 2 === 1 ? p
    : p.replace(/([A-Za-z]?)([Zz])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g,
        (all, before, z, n) => before ? all : `${z}${f(parseFloat(n) + zOffOut, decs)}`)).join('') + tail
}

// ─── Split-by-tool export ──────────────────────────────────────────────────
// One standalone file per tool LOAD (and therefore one spindle speed per file, since RPM
// is derived from the tool). Lets a hobbyist run each setup on its own, setting the tool
// and spindle by hand between files instead of mid-program. The files, run in letter
// order, cut in exactly the program's order.

export interface SplitGcodeFile {
  toolId: string
  toolName: string
  rpm: number
  filename: string  // no extension
  gcode: string
}

/**
 * The program cut at every tool change: maximal stretches of consecutive motion with one
 * tool, each as single-tool copies of the operations in it.
 *
 * A tool the program comes back to gets ANOTHER run, never its work moved up into the
 * first one. Gathering it there reorders the job: a 3D profile that roughs with the 6 mm
 * and finishes with a taper, followed by a 6 mm profile cutting the part out, would cut
 * the part free before the taper had touched it. Fewer loads is the user's choice, made by
 * reordering the Toolpaths list (Group by tool).
 */
export function programToolRuns(
  operations: AnyOperation[],
  toolsById: Record<string, Tool>,
): { toolId: string; ops: AnyOperation[] }[] {
  const runs: { toolId: string; ops: AnyOperation[] }[] = []
  const add = (op: AnyOperation, toolId: string, segments: MotionSegment[]) => {
    if (segments.length === 0 || !toolsById[toolId]) return
    // Drop roughingToolId so generateGcode treats the copy as a single-tool op, run at the
    // override of the pass it is.
    const copy = { ...op, segments, toolId, ...(roughsAndFinishes(op) ? { roughingToolId: undefined, ...overrideFor(op, toolId) } : {}) } as AnyOperation
    const last = runs[runs.length - 1]
    if (last?.toolId === toolId) last.ops.push(copy)
    else runs.push({ toolId, ops: [copy] })
  }
  for (const op of operations) {
    if (!reachesProgram(op)) continue
    // The active tool flips at each `toolChange` marker (a 3D profile's roughing →
    // finishing handover).
    let current = initialToolId(op)
    let segments: MotionSegment[] = []
    for (const s of op.segments) {
      if (!s.toolChange) { segments.push(s); continue }
      if (s.toolChange !== current) {
        add(op, current, segments)
        current = s.toolChange
        segments = []
      }
      // The marker is a safe-Z rapid into the next tool's work — keep it as a plain
      // positioning move (no embedded tool change) in that tool's file.
      const { toolChange: _tc, ...rest } = s
      segments.push(rest)
    }
    add(op, current, segments)
  }
  return runs
}

// 0 → A, 25 → Z, 26 → AA — sorts in run order in a file listing up to 26 tools.
function runLetter(i: number): string {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

export function generateGcodePerTool(
  operations: AnyOperation[],
  toolsById: Record<string, Tool>,
  baseName: string,
  profile: PostProcessorProfile,
  opts: GcodeOptions = {},
): SplitGcodeFile[] {
  const files: SplitGcodeFile[] = []
  for (const { toolId, ops } of programToolRuns(operations, toolsById)) {
    const tool = toolsById[toolId]
    // A letter, not a number, marks the run order: tool names are full of numbers
    // (1/4" end mill, 60° V-bit) and a leading "_2_" reads as a bit size.
    const filename = `${asciiFileName(baseName)}_${runLetter(files.length)}_${asciiFileName(tool.name, 'tool')}`
    files.push({
      toolId,
      toolName: tool.name,
      rpm: feedsForTool(tool, ops[0]).rpm,
      filename,
      gcode: generateGcode(ops, toolsById, filename, profile, opts),
    })
  }
  return files
}

export function downloadGcode(content: string, filename: string) {
  downloadText(content, filename.endsWith('.gcode') ? filename : `${filename}.gcode`)
}

// The longest each placeholder can come out: a 4-digit coordinate at 4 places with a
// sign (inch posts write 4 places), a 5-digit feed or spindle speed.
const WORST_CASE_PLACEHOLDER: Record<string, string> = {
  x: '-1234.5678', y: '-1234.5678', z: '-1234.5678', i: '-1234.5678', j: '-1234.5678',
  f: '99999', s: '99999', safeZ: '-1234.5678', a: '-123456.789',
}

/**
 * The lines of a post-processor template that would come out longer than
 * MAX_GCODE_LINE — the user's own text, written into every program as it stands,
 * so the comment wrapping cannot help it. Placeholders are measured filled with
 * their longest values. Line numbers are 1-based within the template.
 */
/**
 * Whether a motion template writes one axis's value under another axis's word — `X{y}`,
 * `Y{x}`, `I{j}` … — the hand-made way of fitting a machine whose X runs up the drawing.
 * A swap is a MIRROR, not a turn: the part comes out reflected and every arc runs the wrong
 * way. Setup → Machine Axes turns the coordinates instead (cam/machineFrame.ts), and the
 * two stack if both are set.
 */
export function templateSwapsAxes(template: string): boolean {
  for (const m of template.matchAll(/\b([XYIJ])\s*\{([xyij])\}/gi)) {
    if (m[1].toLowerCase() !== m[2].toLowerCase()) return true
  }
  return false
}

export function templateLongLines(template: string): { line: number; length: number }[] {
  const out: { line: number; length: number }[] = []
  template.split('\n').forEach((raw, i) => {
    const length = sub(raw.replace(/\r$/, ''), WORST_CASE_PLACEHOLDER).length
    if (length > MAX_GCODE_LINE) out.push({ line: i + 1, length })
  })
  return out
}
