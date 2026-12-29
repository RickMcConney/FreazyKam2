import { memo, useMemo } from 'react'
import { opColor } from '../../colors'
import { Group, Shape } from 'react-konva'
import type Konva from 'konva'
import { rotaryRunsAcross, rotarySweptRadiusMM } from '../../cam/rotary'
import { useWorkpieceStore } from '../../store/workpieceStore'
import { useToolpathStore, type MotionSegment, type AnyOperation } from '../../store/toolpathStore'
import { usePostProcessorStore, linksAsRapids } from '../../store/postProcessorStore'
import { useToolStore, type Tool } from '../../store/toolStore'
import { useUIStore } from '../../store/uiStore'
import { useProgramShown } from '../../design/useProgramShown'
import { isBarCut, useBarCuts, type BarCut } from '../barCuts'
import { arcAngles, maxCutRadiusMM } from '../../cam/geom'
import { makeBatch, groupInto, runBox, strokeBatches, drawFrame, nativeCtx, type Box, type BatchItem, type StrokeBatch } from '../batchDraw'

interface SegmentGroups {
  cutting: number[][]
  rapid: number[][]
  travel: number[][]
  /** Cuts through waste an optimized profile added to join toolpaths (cam/sharedLineProfile). */
  bridge: number[][]
  firstCut: [number, number] | null
}

type SegType = 'cutting' | 'rapid' | 'travel' | 'bridge'

function segType(seg: MotionSegment): SegType {
  if (seg.rapid) return 'rapid'
  if (seg.travel) return 'travel'
  if (seg.bridge) return 'bridge'
  return 'cutting'
}

// Expands an arc MotionSegment to flat [x,y,...] polyline points starting after the given prev position.
function arcToPolyPts(px: number, py: number, seg: MotionSegment): number[] {
  const { cx, cy, cw } = seg.arc!
  const r = Math.hypot(px - cx, py - cy)
  if (r < 0.001) return [seg.x, seg.y]
  const { a0, a1 } = arcAngles(px, py, seg.x, seg.y, cx, cy, cw)
  const steps = Math.max(8, Math.ceil(Math.abs(a1 - a0) / (5 * Math.PI / 180)))
  const pts: number[] = []
  for (let k = 1; k <= steps; k++) {
    const a = a0 + (a1 - a0) * (k / steps)
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a))
  }
  return pts
}

function groupSegments(segments: MotionSegment[]): SegmentGroups {
  const cutting: number[][] = []
  const rapid: number[][] = []
  const travel: number[][] = []
  const bridge: number[][] = []
  let cur: number[] = []
  let curType: SegType = segType(segments[0] ?? { rapid: true, x: 0, y: 0, z: 0 })
  let firstCut: [number, number] | null = null
  let prevX = segments[0]?.x ?? 0
  let prevY = segments[0]?.y ?? 0

  const pushCur = (t: SegType) => {
    if (cur.length >= 4) {
      if (t === 'rapid') rapid.push(cur)
      else if (t === 'travel') travel.push(cur)
      else if (t === 'bridge') bridge.push(cur)
      else cutting.push(cur)
    }
  }

  for (const seg of segments) {
    const pts = seg.arc ? arcToPolyPts(prevX, prevY, seg) : [seg.x, seg.y]
    const st = segType(seg)

    if (st !== curType) {
      pushCur(curType)
      cur = cur.length >= 2 ? [cur[cur.length - 2], cur[cur.length - 1], ...pts] : [...pts]
      curType = st
    } else {
      cur.push(...pts)
    }
    if ((st === 'cutting' || st === 'bridge') && firstCut === null) firstCut = [pts[0], pts[1]]
    prevX = seg.x; prevY = seg.y
  }
  pushCur(curType)

  return { cutting, rapid, travel, bridge, firstCut }
}

// GROUPED ONCE PER TOOLPATH, NOT ONCE PER RENDER. Any change to the operations redraws the
// layer, and grouping walked every segment of every visible op, expanded every arc and
// allocated fresh point arrays each time. Segments arrays are
// replaced, never mutated, so an unchanged array has an unchanged grouping; the WeakMap lets
// a toolpath's grouping go when its segments do.
/** A rotary toolpath as the bar is drawn: from the side, each point where it lies on the wood. Its
 *  own X and Y never leave the centreline. */
function fromTheSide(segments: MotionSegment[]): MotionSegment[] {
  const { rotary, machineXDir } = useWorkpieceStore.getState()
  if (!rotary || segments[0]?.a === undefined) return segments
  const across = rotaryRunsAcross(rotary.axis, machineXDir), swept = rotarySweptRadiusMM(rotary)
  const out: MotionSegment[] = []
  let was = segments[0].a
  segments.forEach((s, i) => {
    const p = segments[Math.max(0, i - 1)], a = s.a ?? 0
    // A long turn is drawn as the wave it is from here.
    const n = Math.max(1, Math.ceil(Math.abs(a - was) / 15))
    for (let k = 1; k <= n; k++) {
      const t = k / n, z = p.z + (s.z - p.z) * t, off = -(swept + z) * Math.sin((was + (a - was) * t) * Math.PI / 180)
      const x = p.x + (s.x - p.x) * t, y = p.y + (s.y - p.y) * t
      out.push({ ...s, x: across ? x : x - off, y: across ? y + off : y, z })
    }
    was = a
  })
  return out
}

const groupCache = new WeakMap<MotionSegment[], SegmentGroups>()
function groupsFor(segments: MotionSegment[]): SegmentGroups {
  let g = groupCache.get(segments)
  if (!g) {
    g = groupSegments(fromTheSide(segments))
    groupCache.set(segments, g)
  }
  return g
}

// ── Batched drawing ───────────────────────────────────────────────────────────
// ALL toolpaths of a style are ONE stroke (canvas/batchDraw), not four Konva nodes and a
// start circle per toolpath: a nest of 2,675 toolpaths was ~13,000 nodes repainted on
// every pan frame. Each toolpath's runs of a style are one `Path2D` with its box, cached on
// the segments array like the grouping above, so a zoomed-in frame strokes only toolpaths
// in view and a regenerate rebuilds only the combined paths, not every op's.

type Style = 'cutting' | 'rapid' | 'travel' | 'bridge'
const runItems = new WeakMap<number[][], BatchItem | null>()
function itemOfRuns(runs: number[][]): BatchItem | null {
  if (runItems.has(runs)) return runItems.get(runs)!
  let item: BatchItem | null = null
  if (runs.length > 0) {
    const path = new Path2D()
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    for (const pts of runs) {
      if (pts.length < 4) continue
      path.moveTo(pts[0], pts[1])
      for (let i = 2; i < pts.length; i += 2) path.lineTo(pts[i], pts[i + 1])
      const b = runBox(pts)
      if (b.minX < minX) minX = b.minX
      if (b.minY < minY) minY = b.minY
      if (b.maxX > maxX) maxX = b.maxX
      if (b.maxY > maxY) maxY = b.maxY
    }
    if (isFinite(minX)) item = { path, minX, minY, maxX, maxY }
  }
  runItems.set(runs, item)
  return item
}

/** A marker drawn at a constant screen size: the cut's start, or a drill hole without a tool. */
interface Dot { x: number; y: number }

interface Drawn {
  strokes: StrokeBatch[]
  /** What rotary toolpaths take off the bar, by colour, where the tool's width is asked for. */
  wood: [string, Path2D][]
  /** Cut runs of the operations in focus, for the direction arrows: [colour, runs]. */
  arrows: [string, number[][]][]
  /** Drill holes at the tool's radius, in mm — a batch per colour. */
  holes: StrokeBatch[]
  /** Start markers by colour: filled, white-rimmed, 3.5 px. */
  starts: Map<string, Dot[]>
  /** Drill holes whose tool is gone, by colour: a 3.5 px ring. */
  looseHoles: Map<string, Dot[]>
}

/** What the Program's canvas filters ask of the drawing. With the Program folded, the default. */
interface BuildOpts {
  rapids: boolean
  width: boolean
  direction: boolean
}
const PLAIN: BuildOpts = { rapids: true, width: false, direction: false }

function build(operations: AnyOperation[], tools: Tool[], rapidLinks: boolean, opts: BuildOpts, barCuts: ReadonlyMap<string, BarCut>): Drawn {
  const visible = operations.filter((o) => o.visible && o.status === 'done' && o.segments.length > 0)
  const entries: { key: string; item: BatchItem }[] = []
  const holeEntries: { key: string; item: BatchItem }[] = []
  const starts = new Map<string, Dot[]>()
  const looseHoles = new Map<string, Dot[]>()
  const push = (m: Map<string, Dot[]>, k: string, d: Dot) => {
    const l = m.get(k)
    if (l) l.push(d)
    else m.set(k, [d])
  }
  const widthEntries: { key: string; item: BatchItem }[] = []
  const arrows: [string, number[][]][] = []
  const wood: [string, Path2D][] = []
  for (const op of visible) {
    const g = groupsFor(op.segments)
    const color = opColor(op)
    const add = (style: Style, color: string) => {
      const item = itemOfRuns(g[style])
      if (item) entries.push({ key: `${style}|${color}`, item })
    }
    add('cutting', color)
    if (opts.rapids) add('rapid', '#e53e3e')
    add('bridge', '#f97316')
    if (opts.rapids || !rapidLinks) add('travel', rapidLinks ? '#e53e3e' : '#38a169')
    const onBar = barCuts.get(op.id)
    if (opts.width && onBar) wood.push([color, onBar.wood])
    if (opts.width && op.type !== 'drill' && !isBarCut(op)) {
      const tool = tools.find((t) => t.id === op.toolId)
      const d = tool ? maxCutRadiusMM(tool) * 2 : 0
      const item = d > 0 ? itemOfRuns(g.cutting) : null
      if (item) widthEntries.push({ key: `${color}|${d}`, item })
    }
    if (opts.direction && g.cutting.length > 0) arrows.push([color, g.cutting])
    if (op.type === 'drill') {
      const tool = tools.find((t) => t.id === op.toolId)
      const r = tool ? maxCutRadiusMM(tool) : 0
      for (const pt of op.points) {
        if (r > 0) {
          const path = new Path2D()
          path.arc(pt.x, pt.y, r, 0, 2 * Math.PI)
          holeEntries.push({ key: color, item: { path, minX: pt.x - r, minY: pt.y - r, maxX: pt.x + r, maxY: pt.y + r } })
        } else push(looseHoles, color, pt)
      }
    } else if (g.firstCut) {
      push(starts, color, { x: g.firstCut[0], y: g.firstCut[1] })
    }
  }
  const STYLE: Record<Style, Omit<StrokeBatch, 'color' | 'batch'>> = {
    cutting: { widthPx: 1.5, opacity: 0.9, round: true },
    rapid: { widthPx: 1.2, opacity: 0.75, round: true, dashPx: [5, 4] },
    bridge: { widthPx: 2.2, opacity: 0.95, round: true },
    travel: { widthPx: 1.2, opacity: 0.75, round: true, dashPx: rapidLinks ? [5, 4] : [4, 3] },
  }
  // Drawn in the order the per-op nodes stacked: cuts, rapids, bridges, links.
  const order: Style[] = ['cutting', 'rapid', 'bridge', 'travel']
  const grouped = [...groupInto(entries)]
  // The tool's width first, under every line: a faint band as wide as the cut.
  const strokes: StrokeBatch[] = [...groupInto(widthEntries)].map(([key, items]) => {
    const [color, d] = key.split('|')
    return { color, widthPx: 0, widthMM: Number(d), opacity: 0.22, round: true, batch: makeBatch(items) }
  })
  for (const style of order) {
    for (const [key, items] of grouped) {
      const [st, color] = key.split('|')
      if (st !== style) continue
      strokes.push({ ...STYLE[style], color, batch: makeBatch(items) })
    }
  }
  const holes = [...groupInto(holeEntries)].map(([color, items]) => (
    { color, widthPx: 1.5, opacity: 0.9, batch: makeBatch(items) }
  ))
  return { strokes, wood, arrows, holes, starts, looseHoles }
}

// Direction arrows: a chevron every ARROW_GAP_PX of screen along each cut run in view,
// pointing the way the tool moves. Capped, so a huge nest zoomed out stays responsive.
const ARROW_GAP_PX = 70
const ARROW_PX = 5
const ARROW_CAP = 1500
function drawArrows(c: CanvasRenderingContext2D, arrows: [string, number[][]][], ppu: number, view: Box) {
  const gap = ARROW_GAP_PX / ppu
  const a = ARROW_PX / ppu
  let n = 0
  for (const [color, runs] of arrows) {
    const p = new Path2D()
    for (const pts of runs) {
      if (n >= ARROW_CAP) break
      const b = runBox(pts)
      if (b.maxX < view.minX || b.minX > view.maxX || b.maxY < view.minY || b.minY > view.maxY) continue
      let next = gap / 2
      let along = 0
      for (let i = 2; i < pts.length && n < ARROW_CAP; i += 2) {
        const x0 = pts[i - 2], y0 = pts[i - 1], dx = pts[i] - x0, dy = pts[i + 1] - y0
        const len = Math.hypot(dx, dy)
        if (len === 0) continue
        while (next <= along + len && n < ARROW_CAP) {
          const t = (next - along) / len
          const x = x0 + dx * t, y = y0 + dy * t
          const ux = dx / len, uy = dy / len
          p.moveTo(x - ux * a - uy * a * 0.8, y - uy * a + ux * a * 0.8)
          p.lineTo(x, y)
          p.lineTo(x - ux * a + uy * a * 0.8, y - uy * a - ux * a * 0.8)
          next += gap
          n++
        }
        along += len
      }
    }
    c.save()
    c.strokeStyle = color
    c.lineWidth = 1.6 / ppu
    c.lineJoin = 'round'
    c.lineCap = 'round'
    c.stroke(p)
    c.restore()
  }
}

/** A green "Start" pill left of where the edited operation first cuts, at screen size. */
function drawStartLabel(c: CanvasRenderingContext2D, [x, y]: [number, number], ppu: number) {
  const px = 1 / ppu
  c.save()
  c.translate(x, y)
  // The layer is Y-up (scaleY negative): flip back so the text reads upright.
  c.scale(px, -px)
  c.font = '600 10px Inter, system-ui, sans-serif'
  const w = c.measureText('Start').width + 12
  const h = 16
  const left = -w - 10, right = left + w, top = -h / 2, bottom = h / 2, r = 3
  c.fillStyle = '#1EAA52'
  // Not roundRect: Safari has it only from 16.
  c.beginPath()
  c.moveTo(left + r, top)
  c.arcTo(right, top, right, bottom, r)
  c.arcTo(right, bottom, left, bottom, r)
  c.arcTo(left, bottom, left, top, r)
  c.arcTo(left, top, right, top, r)
  c.closePath()
  c.fill()
  c.fillStyle = '#04140A'
  c.textBaseline = 'middle'
  c.fillText('Start', left + 6, 0.5)
  c.beginPath()
  c.arc(0, 0, 4, 0, 2 * Math.PI)
  c.fillStyle = '#1EAA52'
  c.fill()
  c.strokeStyle = '#04140A'
  c.lineWidth = 1.5
  c.stroke()
  c.restore()
}

const MARKER_PX = 3.5
// A start marker is 3.5 px up close but never more than this across the stock, so zoomed
// out it shrinks with the parts: a fixed screen size on a nest of thousands of toolpaths
// was a carpet of dots over the drawing.
const START_MAX_MM = 1

function drawDots(c: CanvasRenderingContext2D, dots: Map<string, Dot[]>, ppu: number, view: Box, filled: boolean) {
  const r = filled ? Math.min(MARKER_PX / ppu, START_MAX_MM) : MARKER_PX / ppu
  for (const [color, list] of dots) {
    const p = new Path2D()
    let any = false
    for (const d of list) {
      if (d.x + r < view.minX || d.x - r > view.maxX || d.y + r < view.minY || d.y - r > view.maxY) continue
      p.moveTo(d.x + r, d.y)
      p.arc(d.x, d.y, r, 0, 2 * Math.PI)
      any = true
    }
    if (!any) continue
    c.save()
    if (filled) {
      c.globalAlpha = 0.95
      c.fillStyle = color
      c.fill(p)
      c.strokeStyle = '#ffffff'
      // The rim shrinks with the dot, or a tiny dot is all rim.
      c.lineWidth = Math.min(1 / ppu, r * 0.3)
    } else {
      c.globalAlpha = 0.9
      c.strokeStyle = color
      c.lineWidth = 1.5 / ppu
    }
    c.stroke(p)
    c.restore()
  }
}

export const ToolpathLayer = memo(function ToolpathLayer() {
  // Selectors, not whole-store destructuring: the tool store has nothing to say about a
  // toolpath but its drill radius, and the toolpath store's other fields change on writes
  // this layer does not draw.
  const operations = useToolpathStore((s) => s.operations)
  const tools = useToolStore((s) => s.tools)
  // Stay-down links are drawn as what the machine will be sent: rapids when the active
  // post-processor emits them as G0 (linksAsRapids), the green link style when they go out
  // as G1 at a travel feed. The segments carry `travel` either way; only the G-code differs.
  const rapidLinks = usePostProcessorStore((s) => linksAsRapids(s.profiles.find((p) => p.id === s.activeId) ?? s.profiles[0]))

  // Nothing here depends on the viewport: widths, dashes and markers are in screen pixels,
  // converted inside the draw, so a pan or zoom only repaints.
  // The scene function is the same object until the toolpaths change — a new one would
  // make Konva redraw the layer on every stage re-render (the cursor readout is enough).
  // The toolpath view, there while Design's Program is open.
  const inToolpaths = useProgramShown()
  const view = useUIStore((s) => s.tpView)
  const editOpId = useUIStore((s) => s.editOpId)

  // Where the operation being edited starts cutting, labelled while the Program is open.
  const start = useMemo(() => {
    if (!inToolpaths || !editOpId) return null
    const op = operations.find((o) => o.id === editOpId)
    return op && op.type !== 'drill' && op.segments.length > 0 ? groupsFor(op.segments).firstCut : null
  }, [inToolpaths, editOpId, operations])

  const widthOf = useMemo(() => (inToolpaths && view.width ? operations.filter((o) => o.visible && o.status === 'done') : []),
    [inToolpaths, view.width, operations])
  const barCuts = useBarCuts(widthOf)

  const sceneFunc = useMemo(() => {
    const opts: BuildOpts = inToolpaths
      ? { rapids: view.rapids, width: view.width, direction: view.direction }
      : PLAIN
    const drawn = build(operations, tools, rapidLinks, opts, barCuts)
    return (ctx: Konva.Context, shape: Konva.Shape) => {
      for (const [color, path] of drawn.wood) {
        const c = nativeCtx(ctx)
        c.save(); c.globalAlpha = 0.22; c.fillStyle = color; c.fill(path); c.restore()
      }
      strokeBatches(ctx, shape, drawn.strokes)
      strokeBatches(ctx, shape, drawn.holes)
      const { ppu, view } = drawFrame(shape)
      const c = nativeCtx(ctx)
      drawDots(c, drawn.looseHoles, ppu, view, false)
      if (drawn.arrows.length > 0) drawArrows(c, drawn.arrows, ppu, view)
      drawDots(c, drawn.starts, ppu, view, true)
      if (start) drawStartLabel(c, start, ppu)
    }
  }, [operations, tools, rapidLinks, inToolpaths, view, start, barCuts])

  return (
    <Group name="toolpaths" listening={false}>
      <Shape
        sceneFunc={sceneFunc}
        listening={false}
        perfectDrawEnabled={false}
      />
    </Group>
  )
})
