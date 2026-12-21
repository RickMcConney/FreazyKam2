import { useCanvasCard, CARD_LEFT, CARD_W } from '../design/CanvasCard'
import { shapeDisplayName, SCALE_LOCKED_SHAPES, type ShapeType } from '../shapes/shapeGenerators'
import { useUIStore, type RegionPickOp } from '../store/uiStore'
import type { AnchorCandidate } from '../store/constraints'

/** The hints across the top of the canvas saying what the current mode wants next. */
/** The region-picking hint's form name, per form that has it on. */
const REGION_HINT: Record<RegionPickOp, string> = {
  pocket: 'Pocket', vcarve: 'V-Carve', profile: 'Profile', trochoidal: 'Trochoidal', inlay: 'Inlay',
}

/** The mode's colour, on its name only: the pill itself stays as quiet as the card beside it. */
const TONE = {
  neutral: 'bg-inverse text-on-inverse',
  amber: 'bg-amber-600 text-white',
  emerald: 'bg-emerald-700 text-white',
  violet: 'bg-violet-600 text-white',
  purple: 'bg-purple-600 text-white',
} as const

/** One hint: the mode's name as a small coloured label, then its steps, short and dotted
 *  apart, in the canvas's own small type. Centred in the room right of the card. */
function Hint({ mode, steps, tone = 'neutral' }: { mode: string; steps: string[]; tone?: keyof typeof TONE }) {
  return (
    <div role="status" className="absolute top-[var(--hint-top,76px)] left-[var(--hint-left,50%)] max-w-[var(--hint-max,calc(100%-48px))] w-max -translate-x-1/2 flex items-start gap-2 py-1 pl-1 pr-3 rounded-2xl bg-raised/95 border border-default shadow-[0_4px_12px_rgb(0_0_0/0.25)] text-label text-secondary pointer-events-none">
      <span className={`flex-shrink-0 h-5 px-2 rounded-full flex items-center font-semibold ${TONE[tone]}`}>{mode}</span>
      <span className="min-w-0 leading-5">
        {steps.map((t, i) => <span key={i}>{i > 0 && <span className="text-tertiary mx-1.5">·</span>}{t}</span>)}
      </span>
    </div>
  )
}

export function CanvasHints({ connecting, hoveredEditNode, hoverSegIdx, penClosing, pickHeld }: {
  connecting: boolean
  hoveredEditNode: number | null
  hoverSegIdx: number | null
  penClosing: boolean
  pickHeld: AnchorCandidate | null
}) {
  const activeTool = useUIStore((s) => s.activeTool)
  const regionPickOp = useUIStore((s) => s.regionPickOp)
  // Help mode's own tip takes this spot (HelpModeBanner); a click there is not a tool click.
  const helpMode = useUIStore((s) => s.helpMode)
  const nodeEditPathId = useUIStore((s) => s.nodeEditPathId)
  const clockLinkPathId = useUIStore((s) => s.clockLinkPathId)
  const cornerPickPathId = useUIStore((s) => s.cornerPickPathId)
  const penNodes = useUIStore((s) => s.penNodes)
  const penCurveType = useUIStore((s) => s.penCurveType)
  const shapeFromCenterPref = useUIStore((s) => s.shapeFromCenter)
  const top = '76px'
  // The canvas card (design/CanvasCard) holds the top left. A shape tool's card says how to
  // draw it, so its pill stands down while the card shows it; every other pill is centred in
  // the room right of the card rather than on the canvas, so the two never overlap.
  const card = useCanvasCard()
  const cardShown = card === 'tool'
  const cardRight = CARD_LEFT + CARD_W + 12

  // After every hook: returning before one renders fewer hooks than the last time, which
  // React refuses (it crashed the canvas the moment Help was switched on).
  if (helpMode) return null
  return (
    <div className="contents" style={{
      '--hint-top': top,
      ...(card ? { '--hint-left': `calc(50% + ${cardRight / 2}px)`, '--hint-max': `calc(100% - ${cardRight + 24}px)` } : {}),
    } as React.CSSProperties}>
      {clockLinkPathId && <Hint tone="amber" mode="Linkage" steps={['Drag a joint to fold the train', 'Shift snaps 15°', 'the escapement stays put', 'Esc to finish']} />}

      {nodeEditPathId && <Hint tone="emerald" mode="Edit points" steps={
        connecting ? ['Click a point to connect', 'Esc to cancel']
          : hoveredEditNode !== null ? ['Delete removes this point']
            : hoverSegIdx !== null ? ['Click to add a point', 'Delete removes the segment']
              : ['Drag points or handles', 'Shift-click: curve or corner', 'Click a segment to add a point', 'Esc to finish']} />}

      {activeTool === 'drill' && <Hint mode="Drill" steps={['Click to place points', 'Esc to finish']} />}
      {activeTool === 'pen' && <Hint tone="violet" mode="Pen" steps={
        penClosing ? ['Click to close the path']
          : penNodes.length === 0 ? [penCurveType === 'bezier' ? 'Click for a corner, drag for a curve' : 'Click to place points']
            : [penCurveType === 'bezier' ? 'Click to add, drag to curve' : 'Click to add a point', 'Shift: straight', 'First point closes', 'Esc to finish']} />}
      {/* The Constrain tool is not a shape, and the catch-all below read as one: it says
          the gesture instead, and the gesture has two halves. */}
      {activeTool === 'constrain' && <Hint tone="purple" mode="Constrain" steps={
        pickHeld ? ['Now a point on another part or a stock edge', 'or drag the part into place', 'Esc to cancel']
          : ['Click a corner, edge or centre', 'then one on another part or a stock edge', 'Esc to exit']} />}
      {activeTool === 'region' && <Hint mode={REGION_HINT[regionPickOp ?? 'pocket']} steps={['Click a path, or inside an area the lines close', 'Shift adds']} />}
      {activeTool === 'measure' && <Hint mode="Measure" steps={['Click two points', 'Shift: 15° steps', 'Esc clears, again leaves']} />}
      {activeTool === 'stamp' && <Hint mode="Duplicate" steps={['Click to place copies', 'Esc to finish']} />}
      {!cardShown && activeTool !== 'select' && activeTool !== 'drill' && activeTool !== 'pen' && activeTool !== 'constrain' && activeTool !== 'region' && activeTool !== 'measure' && activeTool !== 'stamp' &&
        <Hint mode={shapeDisplayName(activeTool as ShapeType)} steps={SCALE_LOCKED_SHAPES.has(activeTool as ShapeType)
          ? ['Click to place at its designed size', 'Esc to finish']
          : [`Click to place, drag to size${shapeFromCenterPref ? ' from the centre' : ''}`, 'Esc to finish']} />}
      {cornerPickPathId && !nodeEditPathId && <Hint tone="amber" mode="Corners" steps={['Click the markers to pick corners', 'none picked means all']} />}
      {/* Select mode's hint is the status bar's (StatusBar modeHint), as the design has it:
          a pill over the drawing for the commonest mode covered the parts being moved. */}
    </div>
  )
}
