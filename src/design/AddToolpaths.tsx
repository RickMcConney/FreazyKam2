// ADD TOOLPATH, at the top of the inspector in Design: one tile per operation, all twelve
// in view — none hidden behind a More, which testers did not think to open. It sits where the operation's form will open,
// so the click and the form it brings up are in the same place. (It was a dock floating on
// the bottom edge of the canvas, where it covered the drawing.)
import { openForm } from '../store/uiStore'
import { opColor } from '../colors'
import { OP_ICONS } from '../icons/registry'
import { helpAttr, type HelpTopic } from '../help/helpTopics'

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

// The tiles carry the full icon, not the small glyph the lists use: a glyph is a colour key
// (a ring, a block, a star), which says which toolpath is which once you know them but not
// which operation to pick. The icon wears the operation's colour, so the key still carries.
function Tile({ type, label, help }: { type: string; label: string; help?: HelpTopic }) {
  const Icon = OP_ICONS[type]
  return (
    <button type="button" onClick={() => openForm(type)} title={`Add a ${label} toolpath`}
      {...(help ? helpAttr(help) : {})}
      className="h-[54px] min-w-0 flex flex-col items-center justify-center gap-1 px-1 rounded-md border border-default bg-app text-secondary hover:bg-hover hover:text-primary hover:border-strong transition-colors">
      <Icon size={18} style={{ color: opColor({ type }) }} />
      <span className="text-label truncate max-w-full">{TILE_LABEL[type] ?? label}</span>
    </button>
  )
}

export function AddToolpaths() {
  return (
    <section className="px-4 pt-3 pb-3.5 border-b border-subtle" aria-label="Add toolpath" {...helpAttr('toolpaths-list')}>
      <h3 className="text-section uppercase text-tertiary mb-2">Add toolpath</h3>
      <div className="grid grid-cols-3 gap-1.5">
        {MAIN.map(([t, l, h]) => <Tile key={t} type={t} label={l} help={h} />)}
        {MORE.map(([t, l]) => <Tile key={t} type={t} label={l} />)}
      </div>
    </section>
  )
}
