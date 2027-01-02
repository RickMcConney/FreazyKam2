// THE TOOL LIST'S ENTRIES (design/ToolRail), also its menus by the part (design/toolMenus):
//   Add toolpath — the ten CAM operations
//   Modify       — the edits that place, make or change paths (Align, Boolean, Offset, Corners…)
//   Hold-down    — how the parts are held while they are cut: tabs and holding strips, with
//                  the parts a cut sets free and what holds each in the Job settings (HoldDown.tsx)
// and, for the tool list only, the JOB: the double-sided and tiled jobs, which are job setup
// rather than operations or holding (design/ToolRail).
// An entry that cannot work on the current selection says why at once (unfitReason): under
// its tile on hover, beside its name in a menu. It is not faded, as it still opens: the form
// explains the rest, and a click on the canvas may be what it needs next.
import { type ImportedPath } from '../store/pathsStore'
import { type HelpTopic } from '../help/helpTopics'
import { isOpenPath } from '../ops/containment'
import { wrongStock } from '../cam/rotary'
import { useWorkpieceStore } from '../store/workpieceStore'

export type Entry = { id: string; label: string; desc: string; help?: HelpTopic }

const TOOLPATHS: Entry[] = [
  { id: 'profile', label: 'Profile', desc: 'Cut along a path: outside, inside or on the line', help: 'profile' },
  { id: 'pocket', label: 'Pocket', desc: 'Clear the area inside a shape', help: 'pocket' },
  { id: 'drill', label: 'Drill', desc: 'Peck or helical holes', help: 'drill' },
  { id: 'vcarve', label: 'V-Carve', desc: 'Carve with a V-bit, deeper where the shape is wider', help: 'vcarve' },
  { id: 'surface', label: 'Surface', desc: 'Flatten the top of the stock, or a shape on it', help: 'surface' },
  { id: 'inlay', label: 'Inlay', desc: 'A socket and a plug that fit into it', help: 'inlay' },
  { id: 'trochoidal', label: 'Trochoidal', desc: 'Looping cuts along a path, gentle on the tool' },
  { id: 'photovcarve', label: 'Photo V-Carve', desc: 'A photo as V-grooves, darker cut deeper' },
  { id: 'profile3d', label: '3D Profile', desc: 'Carve an STL model or a depth map' },
  { id: 'rotary3d', label: 'Rotary Carve', desc: 'Carve STL models all round on a bar turned by the A axis' },
  { id: 'fluting', label: 'Fluting', desc: 'Along a path, its depth following a profile you draw' },
]

// In both halves: under Modify, and under Job, where the parts have the toolpaths its gap can
// be taken from.
const NEST: Entry = { id: 'nest', label: 'Nest', desc: 'Arrange parts on the stock with the least waste', help: 'nest' }

const PATH_TOOLS: Entry[] = [
  { id: 'align', label: 'Align', desc: 'Line parts up with each other or the sheet, and space them evenly', help: 'align' },
  { id: 'boolean', label: 'Boolean', desc: 'Union, subtract or intersect paths', help: 'boolean' },
  { id: 'weld', label: 'Weld', desc: 'Join the ends of open paths into closed shapes', help: 'weld' },
  { id: 'revolve', label: 'Revolve', desc: 'Turn a line about the bar\'s centreline into a 3D model', help: 'revolve' },
  { id: 'offset', label: 'Offset', desc: 'Inset or outset a path', help: 'offset' },
  { id: 'pattern', label: 'Pattern', desc: 'A linear or circular array', help: 'pattern' },
  NEST,
  { id: 'nodeedit', label: 'Corners', desc: 'Round, chamfer or dogbone corners', help: 'nodeedit' },
  { id: 'along', label: 'Along Path', desc: 'Lay text along a path', help: 'along' },
  { id: 'trace', label: 'Trace', desc: 'Turn a picture into outlines', help: 'trace' },
  { id: 'duplicate', label: 'Duplicate', desc: 'Copies that follow the mouse; click to place each', help: 'duplicate' },
]

// The ids are what openHoldDown opens: 'bridges' is the Tabs form on its holding-strips kind.
const HOLD_DOWN: Entry[] = [
  { id: 'tabs', label: 'Tabs', desc: 'Small bridges on a part\'s outline that keep it attached to the stock', help: 'tabs' },
  { id: 'bridges', label: 'Holding Strips', desc: 'Strips joining the parts of a tight nest to each other and the sheet', help: 'strips' },
]

// How the job is laid out on the machine: the ids are the forms they open.
const JOB: Entry[] = [
  NEST,
  { id: 'doublesided', label: 'Double-Sided', desc: 'Cut both faces of a board, flipped on dowels', help: 'doublesided' },
  { id: 'tiling', label: 'Tiling', desc: 'A board longer than the machine, cut in tiles', help: 'tiling' },
]

/**
 * THE ENTRIES THIS PROJECT'S STOCK CAN USE. A tool for a flat board is not shown on a rotary bar, nor
 * a bar's on a board: the stock is the project's own choice, so the tool could not be used here
 * whatever was selected. One that only wants another SELECTION stays, and says so (unfitReason): a
 * click mends that, and a list that changed with every click would be worse. The command palette
 * alone lists them all, so that looking for one that is hidden finds out why.
 */
export const forStock = (list: readonly Entry[], rotary = !!useWorkpieceStore.getState().rotary): readonly Entry[] =>
  list.filter((e) => !wrongStock(e.id, rotary))

/** The path tools, in the tool list's order: also the selection bar's Modify menu. */
export const PATH_TOOL_LIST: readonly Entry[] = PATH_TOOLS
export const TOOLPATH_LIST: readonly Entry[] = TOOLPATHS
export const HOLD_DOWN_LIST: readonly Entry[] = HOLD_DOWN
export const JOB_LIST: readonly Entry[] = JOB

/**
 * Why an entry cannot work on this selection, or null when it can. Only what is sure: an area
 * cut that could pick an area by a click once open never asks for a selection.
 */
export function unfitReason(id: string, sel: ImportedPath[], all: ImportedPath[]): string | null {
  const n = sel.length
  switch (id) {
    case 'pocket': case 'vcarve': case 'inlay':
      return n > 0 && !sel.some((p) => !p.imageSrc && !isOpenPath(p)) ? 'Needs a closed shape: these paths are all open' : null
    case 'photovcarve': return all.some((p) => p.imageSrc) ? null : 'Import a picture first'
    case 'boolean': return n < 2 ? 'Select two or more paths' : null
    case 'weld': return sel.some((p) => !p.imageSrc && isOpenPath(p)) ? null : 'Select the open paths to join'
    case 'revolve': return n === 1 && !sel[0].stlSrc && !sel[0].imageSrc ? null : 'Select one line beside the centreline'
    case 'trace': return sel.some((p) => p.imageSrc) ? null : 'Select an imported picture'
    case 'along': return sel.some((p) => p.shapeParams?.type === 'text') ? null : 'Select a text and the path to lay it along'
    case 'offset': case 'pattern': case 'nest': case 'tabs': case 'nodeedit': case 'duplicate': case 'align':
      return n === 0 ? 'Select a path first' : null
    case 'bridges': return n === 0 ? 'Select the parts first' : null
  }
  return null
}
