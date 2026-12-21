// THE PICKERS the tool rail opens in the inspector, as Shapes opens the shape picker:
//   Add toolpath — the ten CAM operations
//   Path tools   — the nine edits that make or change paths (Boolean, Offset, Corners…)
//   Hold-down    — how the parts are held while they are cut: tabs, holding strips, and the
//                  double-sided and tiled jobs, which are job setup rather than operations;
//                  with the list of parts a cut sets free and what holds each (HoldDown.tsx)
// A tile per entry, all in view (none behind a More, which testers did not think to open),
// with its name under the icon. A tile opens its form in the picker's place, and the form's
// header leads back here. A tile that cannot work on the current selection is dimmed and
// says why, but still opens: the form explains the rest, and a click on the canvas may be
// what it needs next.
import { openForm, useUIStore, type PickerPanel } from '../store/uiStore'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { opColor } from '../colors'
import { HOLD_DOWN_ICONS, OP_ICONS, PATH_TOOL_ICONS, type IconComponent } from '../icons/registry'
import { helpAttr, type HelpTopic } from '../help/helpTopics'
import { isOpenPath } from '../panels/machine/containment'
import { PickerGrid, PickerTile } from '../ui'
import { PanelHeader } from './PanelHeader'
import { openHoldDown, type HoldDownForm } from './openHoldDown'
import { HoldStatusList } from './HoldDown'

export type Entry = { id: string; label: string; tile?: string; desc: string; help?: HelpTopic }

const TOOLPATHS: Entry[] = [
  { id: 'profile', label: 'Profile', desc: 'Cut along a path: outside, inside or on the line', help: 'profile' },
  { id: 'pocket', label: 'Pocket', desc: 'Clear the area inside a shape', help: 'pocket' },
  { id: 'drill', label: 'Drill', desc: 'Peck or helical holes', help: 'drill' },
  { id: 'vcarve', label: 'V-Carve', desc: 'Carve with a V-bit, deeper where the shape is wider', help: 'vcarve' },
  { id: 'surface', label: 'Surface', desc: 'Flatten the top of the stock', help: 'surface' },
  { id: 'inlay', label: 'Inlay', desc: 'A socket and a plug that fit into it', help: 'inlay' },
  { id: 'trochoidal', label: 'Trochoidal', desc: 'Looping cuts along a path, gentle on the tool' },
  { id: 'photovcarve', label: 'Photo V-Carve', tile: 'Photo', desc: 'A photo as V-grooves, darker cut deeper' },
  { id: 'profile3d', label: '3D Profile', desc: 'Carve an STL model or a depth map' },
  { id: 'fluting', label: 'Fluting', desc: 'Along a path, its depth following a profile you draw' },
]

const PATH_TOOLS: Entry[] = [
  { id: 'boolean', label: 'Boolean', desc: 'Union, subtract or intersect paths', help: 'boolean' },
  { id: 'weld', label: 'Weld', desc: 'Join the ends of open paths into closed shapes', help: 'weld' },
  { id: 'offset', label: 'Offset', desc: 'Inset or outset a path', help: 'offset' },
  { id: 'pattern', label: 'Pattern', desc: 'A linear or circular array', help: 'pattern' },
  { id: 'nest', label: 'Nest', desc: 'Arrange parts on the stock with the least waste', help: 'nest' },
  { id: 'nodeedit', label: 'Corners', desc: 'Round, chamfer or dogbone corners', help: 'nodeedit' },
  { id: 'along', label: 'Along Path', tile: 'Along', desc: 'Lay text along a path', help: 'along' },
  { id: 'trace', label: 'Trace', desc: 'Turn a picture into outlines', help: 'trace' },
  { id: 'duplicate', label: 'Duplicate', desc: 'Copies that follow the mouse; click to place each', help: 'duplicate' },
]

// The ids are what openHoldDown opens: 'bridges' is the Tabs form on its holding-strips kind.
const HOLD_DOWN: Entry[] = [
  { id: 'tabs', label: 'Tabs', desc: 'Small bridges on a part\'s outline that keep it attached to the stock', help: 'tabs' },
  { id: 'bridges', label: 'Holding Strips', tile: 'Strips', desc: 'Strips joining the parts of a tight nest to each other and the sheet', help: 'strips' },
  { id: 'doublesided', label: 'Double-Sided', tile: 'Two-Sided', desc: 'Cut both faces of a board, flipped on dowels', help: 'doublesided' },
  { id: 'tiling', label: 'Tiling', desc: 'A board longer than the machine, cut in tiles', help: 'tiling' },
]

/** Every toolpath the app can add, in picker order: also the Program panel's Add operation. */
export const ADD_TOOLPATHS: [string, string][] = TOOLPATHS.map((e) => [e.id, e.label])
/** The path tools, in picker order: also the selection bar's Path tools menu. */
export const PATH_TOOL_LIST: readonly Entry[] = PATH_TOOLS
export const TOOLPATH_LIST: readonly Entry[] = TOOLPATHS
export const HOLD_DOWN_LIST: readonly Entry[] = HOLD_DOWN
/** The forms Hold-down opens (the Tabs form for both tabs and strips). */
export const HOLD_DOWN_FORMS: readonly string[] = ['tabs', 'doublesided', 'tiling']

/**
 * Why an entry cannot work on this selection, or null when it can. Only what is sure: an area
 * cut that could pick an area by a click once open is never dimmed for an empty selection.
 */
export function unfitReason(id: string, sel: ImportedPath[], all: ImportedPath[]): string | null {
  const n = sel.length
  switch (id) {
    case 'pocket': case 'vcarve': case 'inlay':
      return n > 0 && !sel.some((p) => !p.imageSrc && !isOpenPath(p)) ? 'Needs a closed shape: these paths are all open' : null
    case 'photovcarve': return all.some((p) => p.imageSrc) ? null : 'Import a picture first'
    case 'boolean': return n < 2 ? 'Select two or more paths' : null
    case 'weld': return sel.some((p) => !p.imageSrc && isOpenPath(p)) ? null : 'Select the open paths to join'
    case 'trace': return sel.some((p) => p.imageSrc) ? null : 'Select an imported picture'
    case 'along': return sel.some((p) => p.shapeParams?.type === 'text') ? null : 'Select a text and the path to lay it along'
    case 'offset': case 'pattern': case 'nest': case 'tabs': case 'nodeedit': case 'duplicate':
      return n === 0 ? 'Select a path first' : null
    case 'bridges': return n === 0 ? 'Select the parts first' : null
  }
  return null
}

function Tile({ entry, Icon, color, from, reason }: { entry: Entry; Icon: IconComponent; color?: string; from: PickerPanel; reason: string | null }) {
  return (
    <PickerTile onClick={() => (from === 'holddown' ? openHoldDown(entry.id as HoldDownForm) : openForm(entry.id, from))}
      title={reason ? `${entry.label}: ${reason}` : `${entry.label}: ${entry.desc}`}
      {...(entry.help ? helpAttr(entry.help) : {})}
      icon={<Icon />} color={color} label={entry.tile ?? entry.label} dimmed={!!reason} />
  )
}

const KIND: Record<PickerPanel, { title: string; entries: Entry[]; help?: HelpTopic }> = {
  toolpaths: { title: 'Add toolpath', entries: TOOLPATHS, help: 'toolpaths-list' },
  pathtools: { title: 'Path tools', entries: PATH_TOOLS },
  holddown: { title: 'Hold-down', entries: HOLD_DOWN, help: 'holddown' },
}

const ICONS: Record<PickerPanel, Record<string, IconComponent>> = {
  toolpaths: OP_ICONS, pathtools: PATH_TOOL_ICONS, holddown: HOLD_DOWN_ICONS,
}

/** A picker in the inspector. `embedded`: the Toolpaths step's standing panel, with no close. */
export function Picker({ kind, embedded = false }: { kind: PickerPanel; embedded?: boolean }) {
  const paths = usePathsStore((s) => s.paths)
  const selectedIds = usePathsStore((s) => s.selectedIds)
  const sel = paths.filter((p) => selectedIds.includes(p.id))
  const n = sel.length
  const { title, entries, help } = KIND[kind]
  const subtitle = kind === 'holddown' ? 'How the parts stay put while they are cut'
    : n > 0 ? `For ${n === 1 ? 'the selected object' : `${n} selected objects`}`
      : kind === 'toolpaths' ? 'Pick one, then what it cuts' : 'Select the paths first'
  return (
    <div className="flex-1 min-h-0 flex flex-col" aria-label={title} {...(help ? helpAttr(help) : {})}>
      <PanelHeader title={title} subtitle={subtitle}
        onClose={embedded ? undefined : () => useUIStore.getState().setPickerPanel(null)} />
      <PickerGrid after={<>
        {kind === 'toolpaths' && n === 0 && (
          <p className="text-label text-tertiary mt-3">
            Nothing is selected: pick an operation, then click the paths or the areas it should cut.
          </p>
        )}
        {embedded && (
          <p className="text-label text-tertiary mt-2">
            Or click an operation in the Program to edit it here. To hold the parts down, open{' '}
            <button type="button" className="underline hover:text-primary" onClick={() => openHoldDown()}>Hold-down</button>.
          </p>
        )}
        {kind === 'holddown' && <HoldStatusList />}
      </>}>
        {entries.map((e) => (
          <Tile key={e.id} entry={e} from={kind} reason={unfitReason(e.id, sel, paths)}
            Icon={ICONS[kind][e.id]}
            color={kind === 'toolpaths' ? opColor({ type: e.id }) : undefined} />
        ))}
      </PickerGrid>
    </div>
  )
}
