// THE PROJECT in the top bar, and its SETTINGS. The bar shows the project's name with its
// stock's swatch; a click opens the settings as a sheet over whatever step is on show, as the
// machine profile is: the name, then the Stock and the Job side by side, all in reach at
// once. The File menu is about the file, Workshop about what this browser keeps, this about
// this project.
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useProjectStore } from '../store/projectStore'
import { useUIStore } from '../store/uiStore'
import { useSetupFacts } from '../design/setupFacts'
import { openProjectSettings } from '../design/openProjectSettings'
import { StockSettings, JobSettings, ElsewhereNote } from '../panels/WorkpiecePanel'
import { helpAttr } from '../help/helpTopics'
import { Sheet, cx } from '../ui'

export default function ProjectButton() {
  const name = useProjectStore((s) => s.name)
  const open = useUIStore((s) => s.sheet === 'project')
  const { stock } = useSetupFacts()
  // The stock in short, for the tooltip: its material and size. In the bar only its swatch:
  // the words would push the workflow steps off the bar's centre on a laptop (the left side
  // has room for about 500 px at 1280 px wide), and the sheet has them all, one click away.
  const summary = stock.lines.slice(0, 2).map((l) => (typeof l === 'string' ? l : l.text)).join(' ')
  return (
    <button type="button" onClick={openProjectSettings} aria-haspopup="dialog" aria-expanded={open}
      title={`${name} · ${summary}\nThe project's name, stock and job`}
      className={cx('h-7 flex items-center gap-2 px-2 rounded-md min-w-0 hover:bg-hover', open && 'bg-hover')}>
      <span className="max-w-[200px] truncate text-body text-primary">{name}</span>
      {stock.tile}
      <ChevronDown size={14} className="text-icon flex-shrink-0" />
    </button>
  )
}

export function ProjectSheet() {
  const open = useUIStore((s) => s.sheet === 'project')
  const close = () => useUIStore.getState().setSheet(null)
  return (
    <Sheet open={open} onClose={close} title="Project" width={880}
      subtitle="Saved with the project: its name, the stock it is cut from and how it is cut.">
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="px-5 pt-4 pb-2"><NameField /></div>
        <div className="grid grid-cols-2 gap-x-6 px-2">
          <section className="flex flex-col min-w-0" aria-label="Stock" {...helpAttr('setup')}>
            <h3 className="px-3 pt-2 pb-1 text-title text-primary">Stock</h3>
            <StockSettings />
          </section>
          <section className="flex flex-col min-w-0" aria-label="Job" {...helpAttr('job')}>
            <h3 className="px-3 pt-2 pb-1 text-title text-primary">Job</h3>
            <JobSettings />
          </section>
        </div>
        <div className="px-2"><ElsewhereNote here="project" /></div>
      </div>
    </Sheet>
  )
}

// The name, edited where it stands: kept on Enter or on leaving the field. Esc closes the
// sheet (Sheet catches it first) and leaves the name as it was.
function NameField() {
  const name = useProjectStore((s) => s.name)
  const setName = useProjectStore((s) => s.setName)
  const [draft, setDraft] = useState(name)
  const commit = () => { const n = draft.trim() || 'Untitled Project'; setDraft(n); if (n !== name) setName(n) }
  return (
    <label className="flex items-center gap-3 max-w-[420px]">
      <span className="text-body text-secondary flex-shrink-0">Name</span>
      <input value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} aria-label="Project name"
        onKeyDown={(e) => { if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur() } }}
        className="flex-1 h-8 px-2 rounded-md bg-raised border border-default text-body text-primary focus:outline-none focus:border-strong" />
    </label>
  )
}
