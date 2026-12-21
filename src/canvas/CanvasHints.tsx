import { useCanvasCard, CARD_LEFT, CARD_W } from '../design/CanvasCard'
import { shapeDisplayName, SCALE_LOCKED_SHAPES, type ShapeType } from '../shapes/shapeGenerators'
import { useUIStore, type RegionPickOp } from '../store/uiStore'
import type { AnchorCandidate } from '../store/constraints'

/** The pills across the top of the canvas saying what the current mode wants next. */
/** The region-picking hint's form name and verb, per form that has it on. */
const REGION_HINT: Record<RegionPickOp, [string, string]> = {
  pocket: ['Pocket', 'pocket'],
  vcarve: ['V-Carve', 'carve'],
  profile: ['Profile', 'profile'],
  trochoidal: ['Trochoidal', 'cut'],
  inlay: ['Inlay', 'inlay'],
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
      {/* Linkage arranging indicator */}
      {clockLinkPathId && (
        <div className="absolute top-[var(--hint-top,76px)] left-[var(--hint-left,50%)] max-w-[var(--hint-max,calc(100%-48px))] -translate-x-1/2 text-center bg-amber-600/90 text-white text-body px-3 py-1 rounded-full pointer-events-none">
          Drag a joint to fold the train · Shift snaps 15° · the escapement is fixed · Esc to finish
        </div>
      )}

      {/* Node edit indicator */}
      {nodeEditPathId && (
        <div className="absolute top-[var(--hint-top,76px)] left-[var(--hint-left,50%)] max-w-[var(--hint-max,calc(100%-48px))] -translate-x-1/2 text-center bg-emerald-700/90 text-white text-body px-3 py-1 rounded-full pointer-events-none">
          {connecting
            ? 'Click any point to connect · Esc to cancel'
            : hoveredEditNode !== null
              ? 'Delete key to remove point'
              : hoverSegIdx !== null
                ? 'Click to insert point · Delete key to delete segment'
              : 'Drag points or handles · Shift-click point to toggle curve · Click segment to insert · Esc to finish'}
        </div>
      )}

      {/* Tool active indicator */}
      {activeTool === 'drill' && (
        <div className="absolute top-[var(--hint-top,76px)] left-[var(--hint-left,50%)] max-w-[var(--hint-max,calc(100%-48px))] -translate-x-1/2 text-center bg-inverse/90 text-on-inverse text-body px-3 py-1 rounded-full pointer-events-none">
          Drill Point Mode — click to place points, Esc to exit
        </div>
      )}
      {activeTool === 'pen' && (
        <div className="absolute top-[var(--hint-top,76px)] left-[var(--hint-left,50%)] max-w-[var(--hint-max,calc(100%-48px))] -translate-x-1/2 text-center bg-violet-600/90 text-white text-body px-3 py-1 rounded-full pointer-events-none">
          {penClosing
            ? 'Click to close path'
            : penNodes.length === 0
              ? penCurveType === 'bezier'
                ? 'Pen Tool — click for corner, drag to curve'
                : 'Pen Tool — click to place points'
              : penCurveType === 'bezier'
                ? 'Click to add point, drag to curve, Shift for straight segment, click first point to close, Esc to finish'
                : 'Click to add point, Shift for straight segment, click first point to close, Esc to finish'}
        </div>
      )}
      {/* The Constrain tool is not a shape, and the catch-all below read as one:
          it announced "Drawing constrain — click to place, drag to size". It says
          the gesture instead, and the gesture has two halves. */}
      {activeTool === 'constrain' && (
        <div className="absolute top-[var(--hint-top,76px)] left-[var(--hint-left,50%)] max-w-[var(--hint-max,calc(100%-48px))] -translate-x-1/2 text-center bg-purple-600/90 text-white text-body px-3 py-1 rounded-full pointer-events-none">
          {pickHeld
            ? 'Now a point on another part or a stock edge — or press on it and drag the part into place · Esc to cancel'
            : 'Constrain — click a corner, edge or centre on one part, then a point on another part or a stock edge, and drag to set the dimension · Esc to exit'}
        </div>
      )}
      {activeTool === 'region' && (
        <div className="absolute top-[var(--hint-top,76px)] left-[var(--hint-left,50%)] max-w-[var(--hint-max,calc(100%-48px))] -translate-x-1/2 text-center bg-inverse/90 text-on-inverse text-body px-3 py-1 rounded-full pointer-events-none">
          {REGION_HINT[regionPickOp ?? 'pocket'][0]} — click a path to select it, or click inside any area the lines enclose to {REGION_HINT[regionPickOp ?? 'pocket'][1]} that area · Shift to add
        </div>
      )}
      {activeTool === 'measure' && (
        <div className="absolute top-[var(--hint-top,76px)] left-[var(--hint-left,50%)] max-w-[var(--hint-max,calc(100%-48px))] -translate-x-1/2 text-center bg-inverse/90 text-on-inverse text-body px-3 py-1 rounded-full pointer-events-none">
          Measure — click two points · Shift for 15° steps · Esc to clear, Esc again to leave
        </div>
      )}
      {activeTool === 'stamp' && (
        <div className="absolute top-[var(--hint-top,76px)] left-[var(--hint-left,50%)] max-w-[var(--hint-max,calc(100%-48px))] -translate-x-1/2 text-center bg-inverse/90 text-on-inverse text-body px-3 py-1 rounded-full pointer-events-none">
          Duplicate — click to place copies · Esc to finish
        </div>
      )}
      {!cardShown && activeTool !== 'select' && activeTool !== 'drill' && activeTool !== 'pen' && activeTool !== 'constrain' && activeTool !== 'region' && activeTool !== 'measure' && activeTool !== 'stamp' && (
        <div className="absolute top-[var(--hint-top,76px)] left-[var(--hint-left,50%)] max-w-[var(--hint-max,calc(100%-48px))] -translate-x-1/2 text-center bg-inverse/90 text-on-inverse text-body px-3 py-1 rounded-full pointer-events-none">
          Drawing {shapeDisplayName(activeTool as ShapeType)} — {SCALE_LOCKED_SHAPES.has(activeTool as ShapeType)
            ? 'click to place at its designed size, as many as you like · Esc to finish'
            : `click to place, drag to size${shapeFromCenterPref ? ' from the centre' : ''} · Esc to finish`}
        </div>
      )}
      {cornerPickPathId && !nodeEditPathId && (
        <div className="absolute top-[var(--hint-top,76px)] left-[var(--hint-left,50%)] max-w-[var(--hint-max,calc(100%-48px))] -translate-x-1/2 text-center bg-amber-600/90 text-white text-body px-3 py-1 rounded-full pointer-events-none">
          Corner Treatment — click corner markers to pick corners, none picked = all
        </div>
      )}
      {/* Select mode's hint is the status bar's (StatusBar modeHint), as the design has it:
          a pill over the drawing for the commonest mode covered the parts being moved. */}
    </div>
  )
}
