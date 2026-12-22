import { drawingHint } from './toolHints'
import { makesNew } from './toolSelection'
import { shapeDisplayName, type ShapeType } from '../shapes/shapeGenerators'
import { FLOAT_INSET } from './types'
import { useUIStore, type RegionPickOp } from '../store/uiStore'
import type { AnchorCandidate } from '../store/constraints'

/** The hints across the top of the canvas saying what the current mode wants next. */
/** The region-picking hint's form name, per form that has it on. */
const REGION_HINT: Record<RegionPickOp, string> = {
  pocket: 'Pocket', vcarve: 'V-Carve', profile: 'Profile', trochoidal: 'Trochoidal', inlay: 'Inlay',
}

/** One hint: the mode's name as a small label, the same colour whatever the mode, then its steps, short and dotted
 *  apart, in the canvas's own small type. Centred at the top of the canvas, where the eye is; a longer one wraps. */
function Hint({ mode, steps }: { mode: string; steps: string[] }) {
  return (
    <div role="status" className="absolute top-[var(--hint-top)] left-1/2 -translate-x-1/2 max-w-[calc(100%_-_2*var(--hint-side))] w-max flex items-start gap-2 py-1 pl-1 pr-3 rounded-2xl bg-raised/95 border border-default shadow-[0_4px_12px_rgb(0_0_0/0.25)] text-label text-secondary pointer-events-none">
      <span className="flex-shrink-0 h-5 px-2 rounded-full flex items-center font-semibold bg-inverse text-on-inverse">{mode}</span>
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
  const penCurveType = useUIStore((s) => s.penCurveType)
  // Centred on the canvas, on a line of its own under the canvas bar (32 px and a gap), so
  // neither covers the other however narrow the canvas is.
  const top = `${FLOAT_INSET + 40}px`
  const fromCentre = useUIStore((s) => s.shapeFromCenter)

  // After every hook: returning before one renders fewer hooks than the last time, which
  // React refuses (it crashed the canvas the moment Help was switched on).
  if (helpMode) return null
  return (
    <div className="contents" style={{ '--hint-top': top, '--hint-side': `${FLOAT_INSET}px` } as React.CSSProperties}>
      {clockLinkPathId && <Hint mode="Linkage" steps={['Drag a joint to fold the train', 'Shift snaps 15°', 'the escapement stays put', 'Esc to finish']} />}

      {nodeEditPathId && <Hint mode="Edit points" steps={
        connecting ? ['Click a point to connect', 'Esc to cancel']
          : hoveredEditNode !== null ? ['Delete removes this point']
            : hoverSegIdx !== null ? ['Click to add a point', 'Delete removes the segment']
              : ['Drag points or handles', 'Shift-click: curve or corner', 'Click a segment to add a point', 'Esc to finish']} />}

      {activeTool === 'drill' && <Hint mode="Drill" steps={['Click to place points', 'Esc to finish']} />}
      {activeTool === 'pen' && <Hint mode="Pen" steps={
        penClosing ? ['Click to close the path'] : drawingHint('pen', fromCentre, penCurveType)} />}
      {/* The Constrain tool is not a shape, and the catch-all below read as one: it says
          the gesture instead, and the gesture has two halves. */}
      {activeTool === 'constrain' && <Hint mode="Constrain" steps={
        pickHeld ? ['Now a point on another part or a stock edge', 'or drag the part into place', 'Esc to cancel']
          : ['Click a corner, edge or centre', 'then one on another part or a stock edge', 'Esc to exit']} />}
      {activeTool === 'region' && <Hint mode={REGION_HINT[regionPickOp ?? 'pocket']} steps={['Click a path, or inside an area the lines close', 'Shift adds']} />}
      {activeTool === 'measure' && <Hint mode="Measure" steps={['Click two points: a corner, an outline or a centre', 'or click inside a part, then hover another for the gaps', 'Shift: 15° steps', 'Esc clears, again leaves']} />}
      {activeTool === 'stamp' && <Hint mode="Duplicate" steps={['Click to place copies', 'Esc to finish']} />}
      {makesNew(activeTool) && activeTool !== 'pen' && <Hint mode={shapeDisplayName(activeTool as ShapeType)} steps={drawingHint(activeTool, fromCentre)} />}
      {cornerPickPathId && !nodeEditPathId && <Hint mode="Corners" steps={['Click the markers to pick corners', 'none picked means all']} />}
      {/* Select mode's hint is the status bar's (StatusBar modeHint), as the design has it:
          a pill over the drawing for the commonest mode covered the parts being moved. */}
    </div>
  )
}
