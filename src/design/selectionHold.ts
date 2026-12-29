// WHAT HOLDS THE SELECTED PARTS, for the ways into Hold-down from a part picked on the canvas:
// the button at the top of the start panel and the right-click menu. The same rule as
// Hold-down's own list (tools/holdStatus): a part a through cut sets free is held by its tabs,
// by holding strips, or by nothing. Tabs and strips belong to a part; a double-sided or tiled
// job belongs to the whole job, so those are reached from Hold-down itself.
import { createElement } from 'react'
import type { MenuItem } from '../ui'
import { usePathsStore } from '../store/pathsStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useTabStore } from '../store/tabStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { holdStatus, stripHeldIds } from '../tools/holdStatus'
import { sweptTabsNow } from '../tools/sweptTabs'
import { HOLD_DOWN_ICONS } from '../icons/registry'
import { openHoldDown } from './openHoldDown'

export interface SelectionHold {
  /** Tabs on the selected paths, cut free or not. */
  tabs: number
  /** Selected parts a through cut sets free. */
  free: number
  /** Of those, held by a holding strip (and no tabs). */
  strips: number
  /** Of those, held by nothing: thrown by the cutter on the last pass. */
  loose: number
}

/** What holds the parts `ids` names; null when none is cut free and none carries tabs. */
export function selectionHold(ids: readonly string[]): SelectionHold | null {
  if (!ids.length) return null
  const sel = new Set(ids)
  const tabs = useTabStore.getState().tabs
  const ws = useWorkpieceStore.getState()
  const n = tabs.reduce((k, t) => k + (sel.has(t.pathId) ? 1 : 0), 0)
  const paths = usePathsStore.getState().paths.filter((p) => sel.has(p.id))
  const parts = holdStatus(paths, useToolpathStore.getState().operations, ws.thicknessMM, tabs, stripHeldIds(ws.bridges), sweptTabsNow())
  if (!parts.length && !n) return null
  return {
    tabs: n,
    free: parts.length,
    strips: parts.filter((h) => h.heldBy === 'strips').length,
    loose: parts.filter((h) => h.heldBy === 'none').length,
  }
}

const icon = (id: 'tabs' | 'bridges') => createElement(HOLD_DOWN_ICONS[id], { size: 14 })

/** The right-click menu's Hold-down lines for the selection: its tabs, and its holding strips. */
export function holdMenuItems(ids: string[]): MenuItem[] {
  const h = selectionHold(ids)
  if (!h) return []
  const items: MenuItem[] = [{
    label: h.tabs ? `Edit tabs (${h.tabs})…` : 'Add tabs…', icon: icon('tabs'),
    title: 'Hold-down → Tabs on this selection', onSelect: () => openHoldDown('tabs', ids),
  }]
  if (h.free) items.push({
    label: h.strips ? 'Edit holding strips…' : 'Hold with strips…', icon: icon('bridges'),
    title: 'Hold-down → Holding strips: join these parts to each other and the sheet', onSelect: () => openHoldDown('bridges', ids),
  })
  return items
}
