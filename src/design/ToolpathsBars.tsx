// The Program's canvas bars, there in Design while its Program section is open
// (useProgramShown): the filter bar along the top, which says which operations are drawn at
// full strength and what is drawn with them. (A cut-order strip along the bottom repeated
// the Program list, and went.) The sheet picker is Design's own, top left (CanvasControls).
import { useUIStore, type ToolpathView } from '../store/uiStore'
import { RULER_H } from '../canvas/types'
import { floatCls } from './CanvasBars'
import { cx } from '../ui'

const LAYERS: [keyof ToolpathView, string, string][] = [
  ['rapids', 'Rapids', 'Moves in the air between cuts, dashed red'],
  ['width', 'Tool width', 'The full width the tool cuts, as a faint band'],
  ['direction', 'Direction', 'Arrows the way the tool travels along each cut'],
]

function FilterButton({ on, onClick, title, children, toggle }: {
  on: boolean; onClick: () => void; title: string; children: React.ReactNode; toggle?: boolean
}) {
  return (
    <button type="button" onClick={onClick} title={title} aria-pressed={on}
      className={cx('h-[26px] px-2.5 rounded-md text-label transition-colors',
        on
          ? toggle ? 'bg-tint-select-bg text-tint-select-fg font-medium' : 'bg-hover text-primary font-semibold'
          : 'text-secondary hover:text-primary hover:bg-hover')}>
      {children}
    </button>
  )
}

/** Top centre: which operations, and rapids / tool width / direction. */
export function ToolpathFilters() {
  const view = useUIStore((s) => s.tpView)
  const set = useUIStore((s) => s.setTpView)
  return (
    <>
      {/* Top right, level with the sheet and snap bar on the left (CanvasControls); the zoom
          bar is in the bottom-right corner. */}
      <div className="absolute right-4 z-10 flex justify-end pointer-events-none" style={{ top: RULER_H + 12 }}>
        <div className={cx(floatCls, 'pointer-events-auto')} role="toolbar" aria-label="Toolpath filters">
          {LAYERS.map(([k, l, t]) => (
            <FilterButton key={k} toggle on={view[k]} onClick={() => set({ [k]: !view[k] })} title={t}>{l}</FilterButton>
          ))}
        </div>
      </div>
    </>
  )
}
