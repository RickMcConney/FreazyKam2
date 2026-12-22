// THE PROJECT in the top bar: its name, with its stock's swatch after it. A click opens
// the project's own settings under it: the name to edit, and the Stock and Job cards, each
// opening its panel (design/openJob). They sit here rather than in a panel because they are
// the project's settings, reachable in every step: the File menu is about the file, Workshop
// about what this browser keeps, and this about this project.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown } from 'lucide-react'
import { useProjectStore } from '../store/projectStore'
import { SetupCard, useSetupFacts } from '../design/setupFacts'
import { openJob, openStock } from '../design/openJob'
import { cx } from '../ui'

export default function ProjectMenu() {
  const name = useProjectStore((s) => s.name)
  const { stock, job } = useSetupFacts()
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const [pos, setPos] = useState<CSSProperties>({})
  // Under the button, kept inside the window.
  useLayoutEffect(() => {
    if (!open || !btn.current) return
    const r = btn.current.getBoundingClientRect()
    setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - 400 - 8)) })
  }, [open])
  useEffect(() => {
    if (!open) return
    // Caught first and kept there: Esc closes this, and only this.
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    window.addEventListener('keydown', key, true)
    window.addEventListener('resize', close)
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('resize', close) }
    function close() { setOpen(false) }
  }, [open])
  const pick = (f: () => void) => () => { setOpen(false); f() }
  // The stock in short, for the tooltip: its material and size. In the bar only its swatch:
  // the words would push the workflow steps off the bar's centre on a laptop (the left side
  // has room for about 500 px at 1280 px wide), and the menu has them all, one click away.
  const summary = stock.lines.slice(0, 2).map((l) => (typeof l === 'string' ? l : l.text)).join(' ')
  return (
    <>
      <button ref={btn} type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog"
        title={`${name} · ${summary}\nThe project's name, stock and job`}
        className={cx('h-7 flex items-center gap-2 px-2 rounded-md min-w-0 hover:bg-hover', open && 'bg-hover')}>
        <span className="max-w-[200px] truncate text-body text-primary">{name}</span>
        {stock.tile}
        <ChevronDown size={14} className="text-icon flex-shrink-0" />
      </button>
      {open && createPortal(
        <>
          <div className="fixed inset-0 z-50" onClick={() => setOpen(false)} />
          <div role="dialog" aria-label="Project" style={pos}
            className="fixed z-50 w-[400px] p-3 rounded-lg bg-raised border border-default shadow-xl">
            <NameField onDone={() => setOpen(false)} />
            <div className="mt-3 grid grid-cols-2 gap-2">
              <SetupCard help="setup" title="Stock" hint="The stock: size, origin and material"
                onClick={pick(openStock)} tile={stock.tile} lines={stock.lines} />
              <SetupCard help="job" title="Job" hint="The job: safe height, Auto Feeds and hold-down"
                onClick={pick(openJob)} tile={job.tile} lines={job.lines} />
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  )
}

// The name, edited where it stands: kept on Enter or on leaving the field, Esc keeps the old one.
function NameField({ onDone }: { onDone: () => void }) {
  const name = useProjectStore((s) => s.name)
  const setName = useProjectStore((s) => s.setName)
  const [draft, setDraft] = useState(name)
  const commit = () => { const n = draft.trim() || 'Untitled Project'; if (n !== name) setName(n) }
  return (
    <label className="flex flex-col gap-1">
      <span className="text-section uppercase text-tertiary">Project</span>
      <input value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} aria-label="Project name"
        onKeyDown={(e) => {
          if (e.key === 'Enter') { commit(); onDone() }
          if (e.key === 'Escape') setDraft(name)
        }}
        className="h-8 px-2 rounded-md bg-panel border border-default text-body text-primary focus:outline-none focus:border-strong" />
    </label>
  )
}
