import type { ModelUp, RotaryPlace } from '../cam/rotaryModel'
import { parseNums, parseD, type AbsCmd } from '../cam/pathFlattener'
// The parser moved to `cam/pathFlattener` — the leaf this file already imports from, and
// one that no worker bundle has to drag `DOMParser` along with. Re-exported so the
// documented import site (root CLAUDE.md names this file) still works.
export { parseD, type AbsCmd }
import type { ShapeParams } from '../shapes/shapeGenerators'
import type { TransformStep } from '../canvas/selectionUtils'
import type { OffsetCornerStyle } from '../tools/offsetOp'
import type { PatternParams } from '../tools/patternOp'
import type { BooleanOpType } from '../tools/booleanOps'
import type { CornerTreatmentType } from '../tools/cornerTreatment'
import type { ClockSpec } from '../shapes/clockTrain'
import type { TraceParams } from '../tools/imageTrace'
import type { AlongPathOptions } from '../tools/alongPath'
import { PATH_COLOR } from '../colors'
import { splitCompoundPath } from '../canvas/nodeUtils'
import { normalizeColor, colorByLayer } from './layers'
import { uid } from '../uid'
import { round4 } from '../util/num'

export interface StlModelBounds {
  minX: number; maxX: number
  minY: number; maxY: number
  minZ: number; maxZ: number
}

export interface ImportedPath {
  id: string
  name: string
  d: string        // SVG d string in CNC mm coordinates (Y-up)
  visible: boolean
  hidden?: boolean // soft-hidden by boolean ops; shows in panel but not on canvas
  color: string
  shapeParams?: ShapeParams
  // Which piece of a multi-part shape this is (see generateShapeParts). All the
  // pieces carry the SAME shapeParams and share a groupId, so editing any one of
  // them regenerates the whole set.
  shapePart?: string
  // The Duplicate (Cmd+D stamp) click that made this copy: every copy one click made
  // carries the same id, so the object strip shows ONE chip per click however many
  // things were selected (buildChips). Only a chip grouping — selection, dragging and
  // the copies' own groups are untouched. A copy of a copy gets the new click's id.
  copyBatch?: string
  // The Weld that made this shape (tools/weldOp), shared by every shape that one click
  // made, for the same reason: ONE chip per click. A copy does not carry it.
  weldBatch?: string
  // Where this part sits RELATIVE to where its shapeParams nominally put it —
  // the consolidated recipe (see consolidateSteps) for every repositioning
  // gesture applied to this part alone. A multi-part shape regenerates all of
  // its parts from one shared set of params, so without this a gear's pinion
  // snapped back to its designed spot the moment any parameter was stepped,
  // taking the user's arrangement with it. `d` stays the baked result of
  // definition-then-placement, so nothing downstream reads this.
  //
  // Only repositioning lives here (move/rotate/mirror/skew). A SCALE is a
  // definition edit — scaling a gear scales its module — so it still rewrites
  // shapeParams the way it always has.
  placement?: TransformStep[]
  groupId?: string   // shared across all paths from the same SVG import
  groupName?: string // display name for the group (SVG filename without extension)
  // The groups the USER tied this path into (Group / Ungroup), so several paths
  // select and move as one thing. A SECOND, orthogonal axis to `groupId`,
  // deliberately not the same field: `groupId` says what MADE these paths — a
  // gear's parts regenerate through it, an import is named by it — and a gear's
  // parts must stay individually selectable and draggable (see `placement`).
  //
  // OUTERMOST FIRST, and it is a chain because groups NEST: grouping a group
  // with a shape has to give back that group and that shape when it is
  // ungrouped, not three loose paths. So Group PREPENDS an id and Ungroup drops
  // the first one, revealing whatever was inside. `userGroups[0]` is the only
  // one selection ever asks about — it is the outermost thing the path belongs
  // to, which is what a click on the canvas selects.
  userGroups?: string[]
  // The user typed `name` (the Paths list's rename). The strip otherwise labels a path by
  // WHAT it is — "Rectangle", "Offset" — and shows this name in its place when set.
  nameIsCustom?: boolean
  // THE NEST THIS PART WAS LAST ARRANGED BY (tools/nestRun): its settings, shared by id
  // with every part of the same run. A plain nest only MOVES parts — it generates nothing a
  // `definition` could ride on — so without this the settings were gone the moment it ran
  // and there was no chip to reopen them from. The Nest chip is found through it and the
  // form reopens on it; running again re-arranges the same parts. Not a fill: that makes
  // copies, which carry a `fill` definition instead.
  nest?: NestStamp
  // Names the user gave to user groups this path is in, by group id (the Paths list's
  // rename). A user group has no record of its own, so its name rides on its members; an
  // entry for a group since ungrouped is simply never looked up.
  groupLabels?: Record<string, string>
  // Which clock this shape was emitted as part of, and which wheel of it (see
  // shapes/clockTrain.ts). Purely a LINK: the shapes are ordinary, independent
  // and separately editable, and nothing regenerates through this. It exists so
  // the five groups can be found again and stood up in mesh — the one question a
  // drawing of loose wheels laid out flat cannot answer.
  clockId?: string
  clockPart?: string
  // The SPEC the whole clock was worked out from, carried by every one of its
  // parts — the same shape as `shapeParams` on a multi-part shape, and read back
  // by ClockPanel to reopen the designer on it. On the parts rather than in a
  // store of its own because a clock is only ever found THROUGH its parts: it
  // has no object of its own in the document.
  clockSpec?: ClockSpec
  // What GENERATED this path, and from what — the parameters its form reopens
  // on. Provenance belongs on the object rather than in the history: it is a
  // property of the thing, not of the moment it was made, and looking it up in
  // an event log meant a search with a failure mode (no chip found → fall back)
  // and a chip that had to be kept in step with the geometry it described.
  //
  // `definition.id` is shared by every path ONE generator call produced, which
  // is what a form's edit mode re-runs over: a pattern's copies, an offset's
  // results. It plays the part `groupId` plays for a multi-part shape.
  // How this object GROWS when its resize handles are dragged: outward from its
  // middle, or holding the opposite corner still. On the PATH rather than in
  // `shapeParams`, because it has to outlive them — a rotate, skew or mirror
  // drops shapeParams entirely (a rotated rectangle is no longer `{x,y,w,h}`),
  // and losing the preference with them means it can never be set on anything
  // that has been turned. It also lets an IMPORTED outline carry it, which has
  // no params at all.
  fromCenter?: boolean
  // Registration holes the app made and keeps in step with a setting: a double-sided job's
  // dowel holes (cam/doubleSided) or a tiled job's pin holes (cam/tiling). The setting lists
  // its paths by id, but the MARK is what lets a stray one — a station the list lost track
  // of — be found and removed instead of being left on the board to be drilled.
  registration?: 'dowel' | 'tile-pins'
  // What the drawing's author tagged this path as: a DXF layer name, an Inkscape layer's
  // label, or an SVG stroke colour ('#rrggbb'). Absent when the file said nothing. The
  // Select Only bar offers it; see importers/layers.ts.
  layer?: string
  // How the drawing GROUPED this path: the containers it sat in — an SVG <g> or <use>, a
  // DXF INSERT — outermost first, one id per INSTANCE (two inserts of one block are two
  // groups). Source structure only: selection, the strip and the paths list ignore it,
  // since a user group is what changes those. The nest reads it to keep a part together.
  sourceGroups?: string[]
  // What the file CALLED each of those groups, index for index — an SVG group's <title>
  // or id, a DXF block's name; '' where it named nothing. The paths list's folders.
  sourceGroupNames?: string[]
  // One drawn element the importer split into several paths — a compound SVG <path>, such
  // as a label's strokes. The nest keeps them together; Select Only reads them as one label.
  sourceElement?: string
  // How big this object stands against the size it was made at, in percent
  // (absent = 100). What the Properties panel's Scale field states, so a part
  // scaled to 50% can be put back by typing 100 rather than by remembering 200.
  // Only UNIFORM scales count (`uniformScaleOf`) — a stretch has no single
  // percentage — and `d` cannot recover it, so it has to be recorded.
  scalePct?: number
  definition?: PathDefinition
  // The path this one was DUPLICATED from (Duplicate, the stamp tool), which it follows
  // in shape until `unlinked` — see tools/duplicateFollow. Paste does not set it.
  copyOf?: { sourceId: string; unlinked?: boolean }
  // Corner treatments as a RECIPE over the untreated outline, not as baked
  // geometry: `d` is `applyCornerTreatments(baseD, treatments)`, so re-editing a
  // radius re-cuts the ORIGINAL corner instead of rounding an already-rounded
  // one. That is what makes a corner chip honest — a chip that reopens a form is
  // a lie unless the form can reproduce what it did.
  //
  // NodeEditForm has always kept this pair in a module-level session cache;
  // holding it here is what lets it survive a reload, a save and a project load,
  // and lets the strip find it. `treatments` is keyed by corner index into
  // `baseD`, which is why any edit that changes the outline drops the whole
  // thing (see applyPathEdit) — those indices would point at different corners.
  corners?: { baseD: string; treatments: [number, { type: CornerTreatmentType; radiusMM: number }][] }
  imageSrc?: string  // base64 data URL — path acts as bounding box for this image
  /** An STL on rotary stock: how it is held on the bar (cam/rotaryModel). `d` is then its outline
   *  from the side, kept on the centreline by store/rotarySeat. */
  rotaryPlace?: RotaryPlace
  // …or a revolved line's profile, 'revolve:…' (cam/revolve): decodeStlMesh reads either.
  stlSrc?: string            // base64-encoded STL file — path acts as 2D bounding box
  stlModelBounds?: StlModelBounds  // original STL bounding box in model space (mm)
  /** An STL on a flat board: which way of the model points up out of it (cam/stlPlacement). Absent: Z.
   *  Kept, and not read, while the stock is a bar (`rotaryPlace`). */
  modelUp?: ModelUp
}

// A generated path's provenance. A parametric SHAPE carries `shapeParams`
// instead — same idea, older field.
export type PathDefinition = { id: string } & (
  // `keepShape`: scaled until the MEAN gap is the distance (tools/scaleOffset) rather
  // than offset exactly; absent on offsets made before it, which are exact.
  // `keepGenerated`: a generated source came out as the same shape with new parameters
  // (tools/shapeOffset); absent on offsets made before it, which are outlines.
  | { kind: 'offset'; sourceId: string; distanceMM: number; cornerStyle: OffsetCornerStyle; keepShape?: boolean; keepGenerated?: boolean }
  | { kind: 'pattern'; sourceIds: string[]; params: PatternParams }
  // `unlinked`: the copy no longer follows its original's shape (tools/duplicateFollow) —
  // set by the Unlink button, or when the user reshapes the copy itself.
  | { kind: 'duplicate'; sourceId: string; offsetMM: number; unlinked?: boolean }
  | { kind: 'boolean'; op: BooleanOpType; sourceIds: string[] }
  // Fill-the-stock: copies of the part `sourceIds` nested onto the stock. The
  // settings are the Nest form's, so the chip reopens it to re-run the fill.
  // `copy` numbers the copy a path belongs to (2, 3, …; the original is 1): a
  // part is often several paths — a plate and the text inside it — so the
  // paths alone cannot say how many parts the fill made.
  | { kind: 'fill'; sourceIds: string[]; params: FillParams; copy?: number }
  // Outlines traced from the picture on the image path `sourceId` (tools/imageTrace).
  // Every outline of one trace shares the id; the Trace form re-traces them all.
  | { kind: 'trace'; sourceId: string; params: TraceParams }
  // The letters of the Text object `sourceId` (left hidden) laid along the path `guideId`
  // (tools/alongPath). The Along Path form reopens on it and Apply re-lays them.
  | { kind: 'along'; sourceId: string; guideId: string; params: AlongPathOptions }
  // A model made by turning the line `sourceId` about the bar's centreline (cam/revolve), which it
  // follows (store/rotarySeat). `axisMM` and `across`: where that centreline was on the drawing when
  // the line was last read, so a bar of another size takes the line with it.
  | { kind: 'revolve'; sourceId: string; axisMM: number; across: boolean }
)

/** Where on the stock a nest starts: in a corner, against an edge and centred along it, or in the middle. */
export type PackStart = 'bottom-left' | 'bottom' | 'bottom-right' | 'left' | 'centre' | 'right' | 'top-left' | 'top' | 'top-right'

/** The settings a plain nest was run with — what its chip reopens the form on. */
export interface NestStamp {
  id: string
  spacingMM: number
  marginMM: number
  /** 0 = parts keep their orientation; otherwise the angle grid step. */
  rotationStepDeg: number
  /** 'left' = in columns, 'bottom' = in rows. */
  packFrom: 'left' | 'bottom'
  /** Where the nest starts. Absent = bottom left. */
  packStart?: PackStart
  useHoles: boolean
  avoidOthers: boolean
  multiSheet: boolean
  /** The end mill whose diameter is the gap, when parts share cut lines. */
  sharedToolId?: string
  /** The gap was the one the parts' toolpaths need (tools/cutGap); `spacingMM` is then unused. */
  gapFromToolpaths?: boolean
}

/** The Nest settings a fill was made with — what its chip reopens the form on. */
export interface FillParams {
  /** Parts on the stock, the original included. 0 = as many as fit. */
  count: number
  spacingMM: number
  marginMM: number
  /** 0 = parts keep their orientation; otherwise the angle grid step. */
  rotationStepDeg: number
  /** 'left' = in columns, 'bottom' = in rows. */
  packFrom: 'left' | 'bottom'
  /** Where the nest starts. Absent = bottom left. */
  packStart?: PackStart
  useHoles: boolean
  avoidOthers: boolean
  /** The end mill whose diameter is the gap, when parts share cut lines. */
  sharedToolId?: string
  /** The gap was the one the part's toolpaths need (tools/cutGap); `spacingMM` is then unused. */
  gapFromToolpaths?: boolean
  copyToolpaths: boolean
}

export interface SvgImportResult {
  paths: ImportedPath[]
  /** The file does not say how big it is: its numbers were read at 96 to the inch. */
  needsUnits: boolean
  groupId: string
}

// Session-local numbering for display NAMES only ("Path 7") — ids come from
// uid() so they can never collide with ids loaded from a saved project.
let pathCounter = 0

export function nextPathColor(): string {
  return PATH_COLOR
}

// ── Path command types (absolute only) ───────────────────────────────────────



export function stringifyD(cmds: AbsCmd[]): string {
  return cmds.map(c => {
    switch (c.t) {
      case 'M': return `M${round4(c.x)},${round4(c.y)}`
      case 'L': return `L${round4(c.x)},${round4(c.y)}`
      case 'C': return `C${round4(c.x1)},${round4(c.y1)},${round4(c.x2)},${round4(c.y2)},${round4(c.x)},${round4(c.y)}`
      case 'S': return `S${round4(c.x2)},${round4(c.y2)},${round4(c.x)},${round4(c.y)}`
      case 'Q': return `Q${round4(c.x1)},${round4(c.y1)},${round4(c.x)},${round4(c.y)}`
      case 'T': return `T${round4(c.x)},${round4(c.y)}`
      case 'A': return `A${round4(c.rx)},${round4(c.ry)},${c.ang},${c.lg},${c.sw},${round4(c.x)},${round4(c.y)}`
      case 'Z': return 'Z'
    }
  }).join(' ')
}

// ── 2D affine matrix [a,b,c,d,e,f]: x'=ax+cy+e, y'=bx+dy+f ─────────────────
export type Mat6 = [number, number, number, number, number, number]
export const IDENTITY: Mat6 = [1, 0, 0, 1, 0, 0]

// Compose M1(M2(p)) — M2 is applied first, M1 second. The DXF importer composes its
// INSERT transforms through this too.
export function matMul(M1: Mat6, M2: Mat6): Mat6 {
  const [a1,b1,c1,d1,e1,f1] = M1
  const [a2,b2,c2,d2,e2,f2] = M2
  return [
    a1*a2 + c1*b2,
    b1*a2 + d1*b2,
    a1*c2 + c1*d2,
    b1*c2 + d1*d2,
    a1*e2 + c1*f2 + e1,
    b1*e2 + d1*f2 + f1,
  ]
}

function parseSvgTransform(attr: string | null): Mat6 {
  if (!attr) return IDENTITY
  let result: Mat6 = [...IDENTITY] as Mat6
  const re = /(\w+)\(([^)]*)\)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(attr)) !== null) {
    const name = m[1]; const args = parseNums(m[2])
    let mat: Mat6 = [...IDENTITY] as Mat6
    switch (name) {
      case 'translate': mat = [1,0,0,1, args[0]??0, args[1]??0]; break
      case 'scale': { const sx = args[0]??1, sy = args[1]??sx; mat = [sx,0,0,sy,0,0]; break }
      case 'matrix': if (args.length===6) mat = args as Mat6; break
      case 'rotate': {
        const a = ((args[0]??0)*Math.PI)/180, cos=Math.cos(a), sin=Math.sin(a)
        const px=args[1]??0, py=args[2]??0
        mat = [cos,sin,-sin,cos, px-cos*px+sin*py, py-sin*px-cos*py]
        break
      }
      case 'skewX': mat = [1, 0, Math.tan(((args[0]??0)*Math.PI)/180), 1, 0, 0]; break
      case 'skewY': mat = [1, Math.tan(((args[0]??0)*Math.PI)/180), 0, 1, 0, 0]; break
    }
    // SVG CTM: T1 T2 → combined = T1 * T2 (T2 applied first to points)
    result = matMul(result, mat)
  }
  return result
}

// Transform an arc's radii + x-axis-rotation under the linear part of a Mat6.
// An affine map takes an ellipse to an ellipse. The ellipse is the image of the
// unit circle under R(ang)·diag(rx,ry), so the transformed ellipse is the image
// under N = L·R(ang)·diag(rx,ry). The SVD N = R(u)·diag(σ1,σ2)·R(v)ᵀ gives the
// new axes directly (R(v)ᵀ maps the circle to itself): radii = |σ1|,|σ2| and
// axis angle = u. The old code scaled rx/ry by the matrix row norms and left
// ang untouched — correct only for translate/axis-aligned scale/mirror, which
// is why rotating or skewing an ellipse distorted it (tofix.md B3).
function xformArcAxes(
  rx: number, ry: number, angDeg: number,
  a: number, b: number, c: number, d: number,
): { rx: number; ry: number; ang: number } {
  const phi = angDeg * Math.PI / 180
  const cosP = Math.cos(phi), sinP = Math.sin(phi)
  // N = L·R(phi)·diag(rx,ry), with L = [[a,c],[b,d]] (x' = ax+cy, y' = bx+dy)
  const n11 = (a * cosP + c * sinP) * rx
  const n21 = (b * cosP + d * sinP) * rx
  const n12 = (c * cosP - a * sinP) * ry
  const n22 = (d * cosP - b * sinP) * ry
  // Closed-form 2×2 SVD via rotation sum/difference identities
  const E = (n11 + n22) / 2, F = (n11 - n22) / 2
  const G = (n21 + n12) / 2, H = (n21 - n12) / 2
  const Q = Math.hypot(E, H), R = Math.hypot(F, G)
  // Left-rotation angle = new ellipse axis angle. For a circle (F=G=0) a1 is
  // arbitrary — harmless, any angle describes the same circle.
  const a1 = Math.atan2(G, F), a2 = Math.atan2(H, E)
  return {
    rx: Q + R,
    ry: Math.abs(Q - R),
    ang: +(((a2 + a1) / 2) * 180 / Math.PI).toFixed(4),
  }
}

export function applyMat(cmds: AbsCmd[], m: Mat6): AbsCmd[] {
  const [a,b,c,d,e,f] = m
  const px = (x: number, y: number) => a*x + c*y + e
  const py = (x: number, y: number) => b*x + d*y + f
  const det = a*d - b*c
  const flipSweep = det < 0
  return cmds.map((cmd): AbsCmd => {
    switch (cmd.t) {
      case 'M': return { t:'M', x:px(cmd.x,cmd.y), y:py(cmd.x,cmd.y) }
      case 'L': return { t:'L', x:px(cmd.x,cmd.y), y:py(cmd.x,cmd.y) }
      case 'C': return { t:'C', x1:px(cmd.x1,cmd.y1), y1:py(cmd.x1,cmd.y1), x2:px(cmd.x2,cmd.y2), y2:py(cmd.x2,cmd.y2), x:px(cmd.x,cmd.y), y:py(cmd.x,cmd.y) }
      case 'S': return { t:'S', x2:px(cmd.x2,cmd.y2), y2:py(cmd.x2,cmd.y2), x:px(cmd.x,cmd.y), y:py(cmd.x,cmd.y) }
      case 'Q': return { t:'Q', x1:px(cmd.x1,cmd.y1), y1:py(cmd.x1,cmd.y1), x:px(cmd.x,cmd.y), y:py(cmd.x,cmd.y) }
      case 'T': return { t:'T', x:px(cmd.x,cmd.y), y:py(cmd.x,cmd.y) }
      case 'A': {
        const ax = xformArcAxes(cmd.rx, cmd.ry, cmd.ang, a, b, c, d)
        return { t:'A', rx:ax.rx, ry:ax.ry, ang:ax.ang, lg:cmd.lg, sw:flipSweep?1-cmd.sw:cmd.sw, x:px(cmd.x,cmd.y), y:py(cmd.x,cmd.y) }
      }
      case 'Z': return { t:'Z' }
    }
  })
}

// Apply simple scale+translate (SVG px → CNC mm with Y-flip). Just a special
// case of applyMat — delegating keeps arc axis handling (incl. rotated arcs
// under non-uniform viewBox scaling) in one place.
function applyGlobalTransform(cmds: AbsCmd[], sx: number, sy: number, tx: number, ty: number): AbsCmd[] {
  return applyMat(cmds, [sx, 0, 0, sy, tx, ty])
}

// ── Shape element → d string (SVG coordinate space) ──────────────────────────
function getRectD(el: Element): string {
  const a = (n: string) => parseFloat(el.getAttribute(n) ?? '0')
  const x=a('x'), y=a('y'), w=a('width'), h=a('height')
  let rx=a('rx')||a('ry'), ry=a('ry')||a('rx')
  rx=Math.min(rx,w/2); ry=Math.min(ry,h/2)
  if (rx===0) return `M${x},${y} L${x+w},${y} L${x+w},${y+h} L${x},${y+h} Z`
  return `M${x+rx},${y} L${x+w-rx},${y} A${rx},${ry},0,0,1,${x+w},${y+ry} L${x+w},${y+h-ry} A${rx},${ry},0,0,1,${x+w-rx},${y+h} L${x+rx},${y+h} A${rx},${ry},0,0,1,${x},${y+h-ry} L${x},${y+ry} A${rx},${ry},0,0,1,${x+rx},${y} Z`
}

function getCircleD(el: Element): string {
  const a=(n:string)=>parseFloat(el.getAttribute(n)?? '0')
  const cx=a('cx'), cy=a('cy'), r=a('r')
  return `M${cx-r},${cy} A${r},${r},0,0,1,${cx+r},${cy} A${r},${r},0,0,1,${cx-r},${cy} Z`
}

function getEllipseD(el: Element): string {
  const a=(n:string)=>parseFloat(el.getAttribute(n)?? '0')
  const cx=a('cx'), cy=a('cy'), rx=a('rx'), ry=a('ry')
  return `M${cx-rx},${cy} A${rx},${ry},0,0,1,${cx+rx},${cy} A${rx},${ry},0,0,1,${cx-rx},${cy} Z`
}

function getLineD(el: Element): string {
  const a=(n:string)=>parseFloat(el.getAttribute(n)?? '0')
  return `M${a('x1')},${a('y1')} L${a('x2')},${a('y2')}`
}

function getPolyD(el: Element, close: boolean): string {
  const pts = el.getAttribute('points') ?? ''
  const n = pts.trim().split(/[\s,]+/).map(Number)
  const cmds: string[] = []
  for (let i=0; i+1<n.length; i+=2) cmds.push(`${i===0?'M':'L'}${n[i]},${n[i+1]}`)
  return cmds.join(' ') + (close ? ' Z' : '')
}

// ── Unit helpers ─────────────────────────────────────────────────────────────
const UNIT_PX: Record<string,number> = { px:1, pt:96/72, pc:16, mm:96/25.4, cm:96/2.54, in:96 }
const REAL_WORLD = new Set(['mm','cm','in','pt','pc'])

function parseSvgLength(attr: string|null): {px:number; unit:string}|null {
  if (!attr) return null
  const m = attr.trim().match(/^([\d.eE+\-]+)(mm|cm|in|pt|pc|px)?$/)
  if (!m) return null
  const unit = m[2]??'px', factor=UNIT_PX[unit]
  if (!factor) return null
  return { px: parseFloat(m[1])*factor, unit }
}

// ── Page fit, visibility ─────────────────────────────────────────────────────

/**
 * The viewBox that maps UNIFORMLY onto the page, as `preserveAspectRatio` asks.
 *
 * `svgToCncMat` scales X by widthMM/vbW and Y by heightMM/vbH independently — which is
 * `preserveAspectRatio="none"`. The SVG default is `xMidYMid meet`: one scale for both
 * axes, the drawing centred on the page. When the viewBox and the page disagree in
 * aspect (width 100mm, height 50mm, viewBox 0 0 100 100) the old import stretched a
 * circle into an ellipse. Rather than teach `svgToCncMat` alignment — the SVG exporter
 * is its exact inverse and relies on it staying that simple — this widens the viewBox
 * to the page's aspect about the requested alignment, and the plain transform of the
 * widened box IS the uniform one. Units stay SVG user units, y down: `yMin` is the TOP.
 */
export function fitViewBox(
  widthMM: number, heightMM: number,
  vb: { x: number; y: number; w: number; h: number },
  preserveAspectRatio: string | null,
): { x: number; y: number; w: number; h: number } {
  const par = (preserveAspectRatio ?? '').trim()
  if (par.startsWith('none') || vb.w <= 0 || vb.h <= 0 || widthMM <= 0 || heightMM <= 0) return vb
  const sx = widthMM / vb.w, sy = heightMM / vb.h
  // Equal to within rounding is equal: a file whose page matches its viewBox (every
  // file this app exports) must come back byte-for-byte where it was.
  if (Math.abs(sx - sy) <= 1e-9 * Math.max(sx, sy)) return vb
  const m = par.match(/x(Min|Mid|Max)Y(Min|Mid|Max)(?:\s+(meet|slice))?/)
  const frac = (k: string | undefined) => (k === 'Min' ? 0 : k === 'Max' ? 1 : 0.5)
  const ax = frac(m?.[1]), ay = frac(m?.[2])
  const s = m?.[3] === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy)
  const w = widthMM / s, h = heightMM / s
  return { x: vb.x - (w - vb.w) * ax, y: vb.y - (h - vb.h) * ay, w, h }
}

/**
 * Is this element switched off? `display:none` hides the element AND everything in it —
 * it is how Inkscape hides a layer (`style="display:none"` on the layer's <g>), so a
 * hidden construction layer or the photo someone traced over was imported as paths to
 * machine. `visibility:hidden` is honoured on the element itself only: a child may set
 * it back to visible, so it does not prune a subtree.
 */
export function svgDisplayNone(get: (name: string) => string | null): boolean {
  if (get('display')?.trim() === 'none') return true
  return /(?:^|;)\s*display\s*:\s*none\s*(?:;|!|$)/.test(get('style') ?? '')
}
export function svgVisibilityHidden(get: (name: string) => string | null): boolean {
  const v = get('visibility')?.trim()
  if (v === 'hidden' || v === 'collapse') return true
  return /(?:^|;)\s*visibility\s*:\s*(?:hidden|collapse)\s*(?:;|!|$)/.test(get('style') ?? '')
}

// ── Layers ────────────────────────────────────────────────────────────────────

export interface Ink { layer?: string; stroke?: string; fill?: string; groups?: string[]; groupNames?: string[] }

const INKSCAPE_NS = 'http://www.inkscape.org/namespaces/inkscape'

/** A presentation attribute, or the same property in the element's `style`. */
function styleProp(el: Element, name: string): string | null {
  const m = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;!]+)`).exec(el.getAttribute('style') ?? '')
  return m ? m[1].trim() : el.getAttribute(name)
}

/**
 * What `el` inherits: the innermost Inkscape layer it sits in, and its stroke and fill as
 * the cascade gives them (a property left unset is inherited; `none` is a value, and
 * clears it).
 */
export function inkOf(el: Element, parent: Ink): Ink {
  const ink = { ...parent }
  const mode = el.getAttribute('inkscape:groupmode') ?? el.getAttributeNS(INKSCAPE_NS, 'groupmode')
  if (mode === 'layer') {
    const label = (el.getAttribute('inkscape:label') ?? el.getAttributeNS(INKSCAPE_NS, 'label') ?? el.getAttribute('id') ?? '').trim()
    if (label) ink.layer = label
  }
  for (const k of ['stroke', 'fill'] as const) {
    const raw = styleProp(el, k)
    if (raw === null || raw.trim() === 'inherit') continue
    const c = normalizeColor(raw)
    if (c) ink[k] = c
    else delete ink[k]
  }
  return ink
}

/** The tag for a path: its layer when it is in one, else its stroke, else its fill. */
export const inkLayer = (ink: Ink): string | undefined => ink.layer ?? ink.stroke ?? ink.fill
const layerOf = (layer: string | undefined) => layer === undefined ? {} : { layer }
const groupsOf = (ink: Ink) => ink.groups?.length ? { sourceGroups: ink.groups, sourceGroupNames: ink.groupNames } : {}

/** Open a new source group inside `ink`'s chain. */
function enterGroup(ink: Ink, name: string): void {
  ink.groups = [...(ink.groups ?? []), uid('srcg')]
  ink.groupNames = [...(ink.groupNames ?? []), name]
}

/** What a group calls itself: its <title>, else its id, else its Inkscape label. */
function svgGroupName(el: Element): string {
  for (const c of Array.from(el.children)) {
    if (c.tagName.toLowerCase().replace(/^.*:/, '') === 'title' && c.textContent?.trim()) return c.textContent.trim()
  }
  return (el.getAttribute('id') ?? el.getAttribute('inkscape:label') ?? el.getAttributeNS(INKSCAPE_NS, 'label') ?? '').trim()
}

// ── Main export ───────────────────────────────────────────────────────────────
export interface ImportOptions {
  /** Drawing units to the inch, for a file that does not state a real size. */
  ppi?: number
}

/** What a browser, and most drawing programs, take a unit without a size to be. */
export const DEFAULT_PPI = 96

/**
 * The page an SVG describes: its size in mm and the drawing units that fill it.
 *
 * A width or height in mm, cm, in, pt or pc settles the scale, and one of them is enough when the
 * viewBox gives the page's shape. Pixels and bare numbers do not: 96 to the inch in Inkscape or a
 * browser is 72 in older Illustrator files, and "1 unit = 1 mm" in many CAD exports. `needsUnits`
 * says nobody has settled it (no `ppi` given), so the import should ask.
 */
export function svgPage(width: string | null, height: string | null, viewBox: string | null, preserveAspectRatio: string | null, ppi?: number) {
  let vb = { x: 0, y: 0, w: 0, h: 0 }
  if (viewBox) { const [x = 0, y = 0, w = 0, h = 0] = parseNums(viewBox); vb = { x, y, w, h } }
  const w = parseSvgLength(width), h = parseSvgLength(height)
  const real = (l: typeof w) => l !== null && REAL_WORLD.has(l.unit)
  const mmPer = 25.4 / (ppi ?? DEFAULT_PPI), realMM = 25.4 / 96
  let widthMM: number, heightMM: number, needsUnits = false
  if (w && h) {
    const stated = real(w) || real(h)
    needsUnits = !stated && !ppi
    widthMM = w.px * (stated ? realMM : mmPer)
    heightMM = h.px * (stated ? realMM : mmPer)
    if (!viewBox) vb = { ...vb, w: w.px, h: h.px }
  } else if (vb.w && vb.h && (real(w) || real(h))) {
    const scale = real(w) ? w!.px * realMM / vb.w : h!.px * realMM / vb.h
    widthMM = vb.w * scale
    heightMM = vb.h * scale
  } else {
    if (!vb.w || !vb.h) vb = { ...vb, w: 100, h: 100 }
    needsUnits = !ppi
    widthMM = vb.w * mmPer
    heightMM = vb.h * mmPer
  }
  // A viewBox whose aspect differs from the page is fitted, not stretched — see fitViewBox.
  if (viewBox && w && h) vb = fitViewBox(widthMM, heightMM, vb, preserveAspectRatio)
  return { widthMM, heightMM, vb, needsUnits }
}

/**
 * SVG user units → CNC mm, Y-up: the one transform an SVG import hangs on.
 *
 *   x_mm = (x − vbX)·(widthMM/vbW)
 *   y_mm = heightMM − (y − vbY)·(heightMM/vbH)
 *
 * Exported because `io/svgExport.ts` has to be its exact inverse — a file this
 * app writes and reads back must land where it started, and two copies of this
 * arithmetic in two files is how that quietly stops being true.
 */
export function svgToCncMat(
  widthMM: number, heightMM: number,
  vbX: number, vbY: number, vbW: number, vbH: number,
): Mat6 {
  const sx = widthMM / vbW
  const sy = -(heightMM / vbH)
  return [sx, 0, 0, sy, -vbX * sx, heightMM + vbY * (heightMM / vbH)]
}

/**
 * The child a `<switch>` draws: the FIRST one whose conditions hold (SVG 1.1 §5.8.2). We
 * support no extensions, so a child naming any `requiredExtensions` fails — that is what
 * Illustrator's `<foreignObject requiredExtensions="…adobe…">` is for, its private copy of
 * the artwork, with the plain `<g>` after it as the fallback every other reader draws. A
 * `<foreignObject>` is passed over even without one: it is HTML, with no outline to cut.
 * `systemLanguage` holds when absent or naming the browser's language (or English when
 * there is no browser to ask); `requiredFeatures` is obsolete and always holds.
 */
export function switchChild(el: Element): Element | null {
  const lang = (typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en').toLowerCase()
  for (const child of Array.from(el.children)) {
    const tag = child.tagName.toLowerCase().replace(/^.*:/, '')
    if (tag === 'foreignobject') continue
    const ext = child.getAttribute('requiredExtensions')
    if (ext !== null && ext.trim() !== '') continue
    const langs = child.getAttribute('systemLanguage')
    if (langs !== null) {
      const ok = langs.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
        .some((l) => l === lang || lang.startsWith(l + '-') || l.startsWith(lang.split('-')[0]))
      if (!ok) continue
    }
    return child
  }
  return null
}

export function importSvg(svgText: string, options: ImportOptions = {}, groupName?: string): SvgImportResult {
  const groupId = uid('svg-group')
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml')
  if (doc.querySelector('parsererror')) throw new Error('Invalid SVG file')
  const svg = doc.querySelector('svg')
  if (!svg) throw new Error('No <svg> element found')

  const attr = (n: string) => svg.getAttribute(n)
  const { widthMM, heightMM, vb, needsUnits } = svgPage(attr('width'), attr('height'), attr('viewBox'), attr('preserveAspectRatio'), options.ppi)

  // Global transform: SVG px → CNC mm (Y-up). See `svgToCncMat` — the exporter
  // has to invert exactly this, so it is stated once.
  const [gsx, , , gsy, gtx, gty] = svgToCncMat(widthMM, heightMM, vb.x, vb.y, vb.w, vb.h)

  const paths: ImportedPath[] = []

  // Built on the first <use>, so a file without any never walks the document for ids.
  let idMap: Map<string, Element> | null = null

  // `depth` bounds <use> chains, which may reference each other in a cycle. `ink` is what
  // the element inherits that says what it is for: an Inkscape layer, a stroke, a fill.
  function processElement(el: Element, parentMat: Mat6, depth = 0, parentInk: Ink = {}) {
    const tag = el.tagName.toLowerCase().replace(/^.*:/, '')
    const get = (n: string) => el.getAttribute(n)
    if (svgDisplayNone(get)) return
    const elMat = matMul(parentMat, parseSvgTransform(el.getAttribute('transform')))
    const ink = inkOf(el, parentInk)
    // A group the author drew is a source group — one per element, so a group drawn twice
    // by <use> is two. An Inkscape layer is a LAYER (inkOf), not a group of things.
    if ((tag === 'g' || tag === 'a') && ink.layer === parentInk.layer) enterGroup(ink, svgGroupName(el))

    if (tag === 'g' || tag === 'svg' || tag === 'a') {
      for (const child of el.children) processElement(child, elMat, depth, ink)
      return
    }
    // <switch> draws ONE of its children (see switchChild). Illustrator wraps the whole
    // drawing in one, so falling through to "not a shape" imported nothing at all.
    if (tag === 'switch') {
      const chosen = switchChild(el)
      if (chosen) processElement(chosen, elMat, depth, ink)
      return
    }

    // <use href="#id" x y>: the referenced element drawn again, shifted by (x, y) after
    // the use's own transform. Icons, repeated parts and some font-to-path exports are
    // drawn this way, and were silently missing. A <symbol> contributes its children.
    // (A symbol's own viewBox scaling is not applied — rare in the files this imports.)
    if (tag === 'use') {
      if (depth >= 16) return
      const href = el.getAttribute('href') ?? el.getAttribute('xlink:href')
        ?? el.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
      if (!href?.startsWith('#')) return
      const id = href.slice(1)
      if (!idMap) {
        idMap = new Map()
        for (const n of Array.from(doc.getElementsByTagName('*'))) {
          const nid = n.getAttribute('id')
          if (nid && !idMap.has(nid)) idMap.set(nid, n)
        }
      }
      const ref = idMap.get(id)
      if (!ref) return
      const num = (n: string) => parseFloat(el.getAttribute(n) ?? '0') || 0
      const useMat = matMul(elMat, [1, 0, 0, 1, num('x'), num('y')])
      enterGroup(ink, svgGroupName(ref))
      if (ref.tagName.toLowerCase().replace(/^.*:/, '') === 'symbol') {
        for (const child of ref.children) processElement(child, useMat, depth + 1, ink)
      } else {
        processElement(ref, useMat, depth + 1, ink)
      }
      return
    }

    if (svgVisibilityHidden(get)) return

    let rawD: string|null = null
    switch (tag) {
      case 'path':     rawD = el.getAttribute('d'); break
      case 'rect':     rawD = getRectD(el); break
      case 'circle':   rawD = getCircleD(el); break
      case 'ellipse':  rawD = getEllipseD(el); break
      case 'line':     rawD = getLineD(el); break
      case 'polyline': rawD = getPolyD(el, false); break
      case 'polygon':  rawD = getPolyD(el, true); break
    }
    if (!rawD?.trim()) return

    try {
      const cmds = parseD(rawD)
      const withElMat = applyMat(cmds, elMat)
      const withGlobal = applyGlobalTransform(withElMat, gsx, gsy, gtx, gty)

      // M-only paths are drill-point markers — render each M as a crosshair
      const hasDrawable = withGlobal.some(c => c.t !== 'M' && c.t !== 'Z')
      if (!hasDrawable) {
        const baseName = el.getAttribute('id') || el.getAttribute('inkscape:label') || null
        const ARM = 1 // crosshair arm length in CNC mm
        for (const cmd of withGlobal) {
          if (cmd.t !== 'M') continue
          const cx = cmd.x, cy = cmd.y
          const crossD = `M${round4(cx - ARM)},${round4(cy)} L${round4(cx + ARM)},${round4(cy)} M${round4(cx)},${round4(cy - ARM)} L${round4(cx)},${round4(cy + ARM)}`
          const id = uid('path')
          const name = baseName || `Marker ${++pathCounter}`
          paths.push({ id, name, d: crossD, visible: true, color: PATH_COLOR, groupId, groupName, ...layerOf(inkLayer(ink)), ...groupsOf(ink) })
        }
        return
      }

      const d = stringifyD(withGlobal)
      const layer = inkLayer(ink)
      const baseName = el.getAttribute('id') || el.getAttribute('inkscape:label') || null
      const subDs = splitCompoundPath(d)
      if (subDs.length > 1) {
        const sourceElement = uid('srcel')
        subDs.forEach((subD, i) => {
          const id = uid('path')
          const name = baseName ? `${baseName} ${i + 1}` : `Path ${++pathCounter}`
          paths.push({ id, name, d: subD, visible: true, color: PATH_COLOR, groupId, groupName, ...layerOf(layer), ...groupsOf(ink), sourceElement })
        })
      } else {
        const id = uid('path')
        const name = baseName || `Path ${++pathCounter}`
        paths.push({ id, name, d, visible: true, color: PATH_COLOR, groupId, groupName, ...layerOf(layer), ...groupsOf(ink) })
      }
    } catch {
      // skip malformed elements
    }
  }

  const svgMat = parseSvgTransform(svg.getAttribute('transform'))
  for (const child of svg.children) processElement(child, svgMat, 0, inkOf(svg, {}))
  colorByLayer(paths)

  return { paths, needsUnits, groupId }
}
