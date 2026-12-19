// ADD TOOLPATH, at the top of the inspector in Design: one tile per operation, the six used
// most always shown and the rest behind More. It sits where the operation's form will open,
// so the click and the form it brings up are in the same place. (It was a dock floating on
// the bottom edge of the canvas, where it covered the drawing.)
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { openForm } from '../store/uiStore'
import { opColor } from '../colors'
import { OpGlyph } from '../icons/registry'
import { helpAttr, type HelpTopic } from '../help/helpTopics'
import { cx } from '../ui'

const MAIN: [string, string, HelpTopic][] = [
  ['profile', 'Profile', 'profile'], ['pocket', 'Pocket', 'pocket'], ['drill', 'Drill', 'drill'],
  ['vcarve', 'V-Carve', 'vcarve'], ['surface', 'Surface', 'surface'], ['inlay', 'Inlay', 'inlay'],
]
const MORE: [string, string][] = [
  ['trochoidal', 'Trochoidal'], ['photovcarve', 'Photo V-Carve'], ['profile3d', '3D Profile'],
  ['fluting', 'Fluting'], ['doublesided', 'Double-Sided'], ['tiling', 'Tiling'],
]

/** Every toolpath the app can add, main ones first: also the Program panel's Add operation. */
export const ADD_TOOLPATHS: [string, string][] = [...MAIN.map(([t, l]) => [t, l] as [string, string]), ...MORE]

// Shorter names where the full one does not fit a third of the panel; the tooltip has it whole.
const TILE_LABEL: Record<string, string> = { photovcarve: 'Photo', doublesided: 'Two-Sided' }

function Tile({ type, label, help }: { type: string; label: string; help?: HelpTopic }) {
  return (
    <button type="button" onClick={() => openForm(type)} title={`Add a ${label} toolpath`}
      {...(help ? helpAttr(help) : {})}
      className="h-[50px] min-w-0 flex flex-col items-center justify-center gap-1 px-1 rounded-md border border-default bg-app text-secondary hover:bg-hover hover:text-primary hover:border-strong transition-colors">
      <OpGlyph type={type} color={opColor({ type })} size={13} />
      <span className="text-label truncate max-w-full">{TILE_LABEL[type] ?? label}</span>
    </button>
  )
}

export function AddToolpaths() {
  const [more, setMore] = useState(false)
  return (
    <section className="px-4 pt-3 pb-3.5 border-b border-subtle" aria-label="Add toolpath" {...helpAttr('toolpaths-list')}>
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-section uppercase text-tertiary">Add toolpath</h3>
        <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more}
          className="flex items-center gap-0.5 text-label text-tertiary hover:text-primary">
          {more ? 'Less' : 'More'}
          <ChevronDown size={13} className={cx('transition-transform', more && 'rotate-180')} />
        </button>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {MAIN.map(([t, l, h]) => <Tile key={t} type={t} label={l} help={h} />)}
        {more && MORE.map(([t, l]) => <Tile key={t} type={t} label={l} />)}
      </div>
    </section>
  )
}
