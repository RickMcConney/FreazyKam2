// ADD TOOLPATH, the picker the tool rail's toolpath button (and the selection bar's Add
// toolpath) opens in the inspector, as Shapes opens the shape picker: one tile per
// operation, all twelve in view — none behind a More, which testers did not think to open.
// A tile opens that operation's form in its place. It sits where the operation's form will open,
// so the click and the form it brings up are in the same place. (It was a dock floating on
// the bottom edge of the canvas, where it covered the drawing.)
import { openForm, useUIStore } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import { PanelHeader } from './PanelHeader'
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

export function AddToolpathPicker() {
  const selected = usePathsStore((s) => s.selectedIds.length)
  return (
    <div className="flex-1 min-h-0 flex flex-col" aria-label="Add toolpath" {...helpAttr('toolpaths-list')}>
      <PanelHeader title="Add toolpath" subtitle={selected > 0 ? `For ${selected === 1 ? 'the selected object' : `${selected} selected objects`}` : 'Pick one, then what it cuts'}
        onClose={() => useUIStore.getState().setToolpathPickerOpen(false)} />
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
        <div className="grid grid-cols-3 gap-1.5">
          {MAIN.map(([t, l, h]) => <Tile key={t} type={t} label={l} help={h} />)}
          {MORE.map(([t, l]) => <Tile key={t} type={t} label={l} />)}
        </div>
        {selected === 0 && (
          <p className="text-label text-tertiary mt-3">
            Nothing is selected: pick an operation, then click the paths or the areas it should cut.
          </p>
        )}
      </div>
    </div>
  )
}
