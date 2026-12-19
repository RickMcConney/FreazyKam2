// The Toolpaths step's canvas bars (02 Toolpaths): the filter bar along the top, which
// says which operations are drawn at full strength and what is drawn with them, and the
// Cut order bar along the bottom, the program as one strip of its operations, each as
// long as it takes to run.
import { useUIStore, type ToolpathView } from '../store/uiStore'
import { useToolpathStore, pathIdsOf, GCODE_IMPORT_TOOL_ID, type AnyOperation } from '../store/toolpathStore'
import { useToolStore } from '../store/toolStore'
import { usePathsStore } from '../store/pathsStore'
import { opColor } from '../colors'
import { SheetPicker } from '../components/SheetPicker'
import { useActiveSheet } from '../canvas/useSheets'
import { RULER_H, RULER_W } from '../canvas/types'
import { useOpRunTimes } from './useOpRunTimes'
import { fmtMinSec, compactOpName } from './format'
import { openOperation } from './OpTags'
import { floatCls } from './CanvasBars'
import { cx } from '../ui'

const SCOPES: [ToolpathView['scope'], string, string][] = [
  ['all', 'All operations', 'Draw every operation'],
  ['tool', 'This tool', 'Draw the operations on the same tool as the one being edited; the rest faint'],
  ['selected', 'Selected', 'Draw only the operation being edited; the rest faint'],
]
const LAYERS: [keyof Omit<ToolpathView, 'scope'>, string, string][] = [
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
  const { cells } = useActiveSheet()
  return (
    <>
      {cells.length > 1 && (
        <div className={cx('absolute z-10', floatCls)} style={{ left: RULER_W + 12, top: RULER_H + 12 }}>
          <SheetPicker />
        </div>
      )}
      {/* Under the zoom bar, which holds the top right: a narrow canvas has no room for both in one row. */}
      <div className="absolute inset-x-0 z-10 flex justify-center pointer-events-none" style={{ top: RULER_H + 51 }}>
        <div className={cx(floatCls, 'pointer-events-auto')} role="toolbar" aria-label="Toolpath filters">
          {SCOPES.map(([k, l, t]) => (
            <FilterButton key={k} on={view.scope === k} onClick={() => set({ scope: k })} title={t}>{l}</FilterButton>
          ))}
          <span className="w-px h-4 bg-default mx-1" />
          {LAYERS.map(([k, l, t]) => (
            <FilterButton key={k} toggle on={view[k]} onClick={() => set({ [k]: !view[k] })} title={t}>{l}</FilterButton>
          ))}
        </div>
      </div>
    </>
  )
}

/** Bottom: the program as a strip, each operation as long as it runs, tool changes as ticks. */
export function CutOrderBar() {
  const operations = useToolpathStore((s) => s.operations)
  const tools = useToolStore((s) => s.tools)
  const editOpId = useUIStore((s) => s.editOpId)
  const selectedIds = usePathsStore((s) => s.selectedIds)
  const times = useOpRunTimes(operations, tools)
  const live = operations.filter((o) => o.visible && o.status === 'done' && (times.total.get(o.id) ?? 0) > 0)
  if (live.length === 0) return null
  const total = live.reduce((t, o) => t + (times.total.get(o.id) ?? 0), 0)
  const sel = new Set(selectedIds)
  const isFocus = (o: AnyOperation) => o.id === editOpId
    || (!editOpId && pathIdsOf(o).length > 0 && pathIdsOf(o).every((id) => sel.has(id)))
  const hover = (ids: string[]) => useUIStore.getState().setHoverOpIds(ids)
  return (
    <div className="absolute left-2 right-2 bottom-4 z-10 pointer-events-none">
      <div className="pointer-events-auto rounded-lg bg-raised border border-default shadow-[0_8px_24px_rgb(0_0_0/0.35)] px-7 pt-3 pb-4"
        role="group" aria-label="Cut order">
        <div className="flex items-center justify-between mb-2">
          <span className="text-section uppercase text-tertiary">Cut order</span>
          <span className="font-mono text-label text-tertiary tabular">{fmtMinSec(total)}</span>
        </div>
        <div className="flex items-stretch gap-[3px] h-[14px]" onMouseLeave={() => hover([])}>
          {live.map((op, i) => {
            const change = i > 0 && live[i - 1].toolId !== op.toolId
            const t = times.total.get(op.id) ?? 0
            const focus = isFocus(op)
            const tool = tools.find((x) => x.id === op.toolId)
            const color = opColor(op)
            return (
              <div key={op.id} className="contents">
                {change && <span className="w-[2px] -my-1 rounded bg-secondary/70 flex-shrink-0" title="Tool change" />}
                <button type="button" onClick={() => openOperation(op)} onMouseEnter={() => hover([op.id])}
                  title={`${compactOpName(op, tool)} — ${fmtMinSec(t)}${op.toolId === GCODE_IMPORT_TOOL_ID ? '' : `\n${tool?.name ?? 'Unknown tool'}`}\nClick to edit`}
                  className={cx('min-w-[4px] rounded-[3px]', focus && 'ring-2 ring-primary')}
                  style={{ flexGrow: t, flexBasis: 0, background: color, opacity: focus || !editOpId ? 1 : 0.55 }} />
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
