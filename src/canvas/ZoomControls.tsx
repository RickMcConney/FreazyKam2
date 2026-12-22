import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react'
import { usePathsStore } from '../store/pathsStore'
import { useCanvasStore } from '../store/canvasStore'
import { helpAttr } from '../help/helpTopics'
import { FLOAT_INSET } from './types'

// One click of the zoom buttons. Coarser than a wheel notch (1.12) on purpose: a button
// is pressed a few times, not spun, so a notch-sized step would feel like nothing moved.
const ZOOM_BUTTON_STEP = 1.4

// Without a calibrated screen, 100% is the CSS inch: 96 px to 25.4 mm.
const CSS_PX_PER_MM = 96 / 25.4

const BTN = 'w-7 h-7 flex items-center justify-center rounded-md text-icon hover:bg-hover hover:text-icon-strong'

/** The zoom bar (01 Design › Zoom), standing in the bottom right corner: in, the zoom, out,
 *  then fit and actual size. The top right is the mode hints' (CanvasHints), and the bars along
 *  the bottom keep clear of it (ZOOM_BAR_ROOM). The step buttons zoom on the selection (or the centre of the
 *  view), not the cursor: pinch-zooming a trackpad over the canvas is awkward. */
export function ZoomControls({ zoomBy, fitToWorkpiece, zoomToActualSize, realPx }: {
  zoomBy: (factor: number) => void
  fitToWorkpiece: () => void
  zoomToActualSize: () => void
  realPx: number | null
}) {
  const hasSelection = usePathsStore((s) => s.selectedIds.length !== 0)
  // Stored under the name zoomPct, but the value is the viewport scale in px/mm.
  const scale = useCanvasStore((s) => s.zoomPct)
  const pct = Math.round((scale / (realPx ?? CSS_PX_PER_MM)) * 100)
  return (
    <div className="absolute z-10 flex flex-col items-center p-0.5 rounded-lg bg-raised border border-default shadow-[0_8px_24px_rgb(0_0_0/0.35)]"
      style={{ bottom: FLOAT_INSET, right: FLOAT_INSET }} {...helpAttr('zoom')}>
      <button type="button" onClick={() => zoomBy(ZOOM_BUTTON_STEP)} title={hasSelection ? 'Zoom in on the selection' : 'Zoom in'} className={BTN}>
        <ZoomIn size={16} />
      </button>
      <span className="py-1 w-8 text-center font-mono text-[10px] text-secondary tabular"
        title={realPx === null ? 'Zoom (100% = 96 px per inch; calibrate the screen for real size)' : 'Zoom (100% = real size on this screen)'}>
        {pct}%
      </span>
      <button type="button" onClick={() => zoomBy(1 / ZOOM_BUTTON_STEP)} title={hasSelection ? 'Zoom out from the selection' : 'Zoom out'} className={BTN}>
        <ZoomOut size={16} />
      </button>
      <span className="h-px w-4 bg-default my-0.5" />
      <button type="button" onClick={fitToWorkpiece} title="Zoom to fit stock" className={BTN}>
        <Maximize2 size={16} />
      </button>
      {/* Text rather than an icon: "1:1" says what it does, where a ruler glyph would not. */}
      <button type="button" onClick={zoomToActualSize} {...helpAttr('actual-size')}
        title={realPx === null ? 'Actual size — calibrate this screen first' : 'Actual size — parts at their real size on this screen'}
        className={`${BTN} font-mono text-[11px] font-semibold text-secondary`}>
        1:1
      </button>
    </div>
  )
}
