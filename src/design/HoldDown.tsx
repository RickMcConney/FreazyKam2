// HOLD-DOWN: how the job is held while it is cut. Tabs and holding strips are rows of the tool
// list's Hold-down group (design/AddToolpaths `HOLD_DOWN`); the project settings' Job card
// sums up every part a cut sets free and what holds it (tools/holdStatus). A part held by
// nothing is the line that matters — the cutter throws it on the last pass, or it shifts into
// the bit — so it is amber there and a preflight warning too, and its button puts tabs on it.
import { useMemo } from 'react'
import { usePathsStore } from '../store/pathsStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useTabStore } from '../store/tabStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useToolStore } from '../store/toolStore'
import { sweptTabIds } from '../tools/sweptTabs'
import { holdStatus, stripHeldIds, type PartHold } from '../tools/holdStatus'

/** Every part a cut sets free and what holds it (tools/holdStatus). The project settings'
 *  Job card sums it up in one line, and puts tabs on the ones held by nothing. */
export function useHeldParts(): PartHold[] {
  const paths = usePathsStore((s) => s.paths)
  const operations = useToolpathStore((s) => s.operations)
  const tabs = useTabStore((s) => s.tabs)
  const bridges = useWorkpieceStore((s) => s.bridges)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const tools = useToolStore((s) => s.tools)
  return useMemo(() => holdStatus(paths, operations, thicknessMM, tabs, stripHeldIds(bridges), sweptTabIds(tabs, paths, operations, tools, thicknessMM)),
    [paths, operations, thicknessMM, tabs, bridges, tools])
}
