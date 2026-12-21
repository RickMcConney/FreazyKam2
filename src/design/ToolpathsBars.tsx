// The Program's canvas controls, there in Design while its Program section is open
// (useProgramShown). They stay small, as the canvas is for the drawing:
// - VIEW, a button in the canvas bar top left (CanvasControls) that drops down what the
//   toolpaths show: which operations at full strength, and rapids / tool width / direction.
//   A dot on it says the view is not the plain one.
// - the CUT ORDER, a slim strip along the bottom (CanvasBottomBars): the program as one bar
//   of its operations, each as long as it takes to run, tool changes as ticks.
import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Eye } from 'lucide-react'
import { useUIStore, type ToolpathView } from '../store/uiStore'
import { useToolpathStore, pathIdsOf, GCODE_IMPORT_TOOL_ID, type AnyOperation } from '../store/toolpathStore'
import { useToolStore } from '../store/toolStore'
import { usePathsStore } from '../store/pathsStore'
import { opColor } from '../colors'
import { useOpRunTimes } from './useOpRunTimes'
import { fmtMinSec, compactOpName } from './format'
import { openOperation } from './OpTags'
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

function Row({ on, onClick, title, children, round }: {
  on: boolean; onClick: () => void; title: string; children: React.ReactNode; round?: boolean
}) {
  return (
    <button type="button" onClick={onClick} title={title} role={round ? 'menuitemradio' : 'menuitemcheckbox'} aria-checked={on}
      className="w-full h-7 flex items-center gap-2 px-2 rounded-[5px] text-label text-left text-secondary hover:bg-hover hover:text-primary">
      <span className={cx('w-4 h-4 flex items-center justify-center flex-shrink-0', round ? 'rounded-full' : 'rounded-[4px]',
        on ? 'bg-inverse text-panel' : 'border border-default')}>
        {on && (round ? <span className="w-1.5 h-1.5 rounded-full bg-panel" /> : <Check size={12} strokeWidth={3} />)}
      </span>
      <span className={on ? 'text-primary' : undefined}>{children}</span>
    </button>
  )
}

/** The View button of the canvas bar, and what it drops down. Stays open while it is used. */
export function ToolpathViewButton({ compact = false }: { compact?: boolean }) {
  const view = useUIStore((s) => s.tpView)
  const set = useUIStore((s) => s.setTpView)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('keydown', esc, true)
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', esc, true) }
  }, [open])
  const plain = view.scope === 'all' && view.rapids && !view.width && !view.direction
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu"
        title="What the toolpaths show: which operations, rapids, tool width, direction"
        className={cx('h-6 flex items-center gap-1.5 pl-1.5 pr-1.5 rounded-[5px] text-label',
          open ? 'bg-hover text-primary' : 'text-secondary hover:bg-hover hover:text-primary')}>
        <Eye size={16} className={plain ? 'text-icon' : 'text-icon-strong'} />{!compact && 'View'}
        {!plain && <span className="w-1.5 h-1.5 rounded-full bg-tint-select-fg" />}
        <ChevronDown size={12} className="text-icon" />
      </button>
      {open && (
        <div role="menu" aria-label="Toolpath view"
          className="absolute left-0 top-full mt-2 w-[200px] p-1 rounded-lg bg-raised border border-default shadow-[0_8px_24px_rgb(0_0_0/0.35)] z-20">
          <div className="px-2 pt-1.5 pb-1 text-section uppercase text-tertiary">Show</div>
          {SCOPES.map(([k, l, t]) => (
            <Row key={k} round on={view.scope === k} onClick={() => set({ scope: k })} title={t}>{l}</Row>
          ))}
          <div className="my-1 h-px bg-subtle" />
          <div className="px-2 pt-1.5 pb-1 text-section uppercase text-tertiary">Draw</div>
          {LAYERS.map(([k, l, t]) => (
            <Row key={k} on={view[k]} onClick={() => set({ [k]: !view[k] })} title={t}>{l}</Row>
          ))}
        </div>
      )}
    </div>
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
    <div className="w-full max-w-[640px] pointer-events-none">
      <div className="pointer-events-auto flex items-center gap-2.5 h-7 px-2.5 rounded-lg bg-raised border border-default shadow-[0_8px_24px_rgb(0_0_0/0.35)]"
        role="group" aria-label="Cut order" title="The order the machine cuts, left to right: each operation as long as it runs">
        <span className="text-section uppercase text-tertiary flex-shrink-0">Cut order</span>
        <div className="flex-1 min-w-0 flex items-stretch gap-[2px] h-[8px]" onMouseLeave={() => hover([])}>
          {live.map((op, i) => {
            const change = i > 0 && live[i - 1].toolId !== op.toolId
            const t = times.total.get(op.id) ?? 0
            const focus = isFocus(op)
            const tool = tools.find((x) => x.id === op.toolId)
            const color = opColor(op)
            return (
              <div key={op.id} className="contents">
                {change && <span className="w-[2px] -my-[4px] rounded bg-secondary/70 flex-shrink-0" title="Tool change" />}
                <button type="button" onClick={() => openOperation(op)} onMouseEnter={() => hover([op.id])}
                  title={`${compactOpName(op, tool)} — ${fmtMinSec(t)}${op.toolId === GCODE_IMPORT_TOOL_ID ? '' : `\n${tool?.name ?? 'Unknown tool'}`}\nClick to edit`}
                  className={cx('min-w-[3px] rounded-[2px]', focus && 'ring-1 ring-primary')}
                  style={{ flexGrow: t, flexBasis: 0, background: color, opacity: focus || !editOpId ? 1 : 0.55 }} />
              </div>
            )
          })}
        </div>
        <span className="font-mono text-[11px] text-tertiary tabular flex-shrink-0">{fmtMinSec(total)}</span>
      </div>
    </div>
  )
}
