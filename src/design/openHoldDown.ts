// Opening HOLD-DOWN (design/HoldDown.tsx) from anywhere: the tool rail, a Profile form's tabs
// line, an object's tab count, Add toolpath. Here rather than in uiStore, which pathsStore
// imports: selecting the part first needs pathsStore.
import { formMayClose, openForm, useUIStore } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'
import { useTabStore } from '../store/tabStore'
import { useToolpathStore, pathIdsOf } from '../store/toolpathStore'

/** What Hold-down opens: tabs, holding strips (the Tabs form on its other kind), or a job. */
export type HoldDownForm = 'tabs' | 'bridges' | 'doublesided' | 'tiling'

/**
 * Open Hold-down: the panel, or one of its forms with the panel as its way back. `pathIds`,
 * when given, are selected first: the Tabs form tabs the selection, so a Profile's "Edit"
 * or an object's tab count opens it on that part.
 */
export function openHoldDown(form?: HoldDownForm, pathIds?: string[]) {
  const ui = useUIStore.getState()
  // Asked once, before the selection changes: a half-filled form is not lost unasked.
  if (ui.machineFormActive && !formMayClose()) return
  if (ui.step !== 'design') ui.setStep('design')
  if (pathIds) usePathsStore.getState().setSelectedIds(pathIds)
  if (!form) { ui.setPickerPanel('holddown'); return }
  if (form === 'tabs' || form === 'bridges') ui.setRequestTabsMode(form)
  openForm(form === 'bridges' ? 'tabs' : form, 'holddown')
}

/**
 * The way back to the tabs of what is selected: "Tabs · 4" when the parts carry tabs, "Add
 * tabs" when a Profile cuts them and none do, else nothing. Both open the Tabs form on them.
 */
export function selectionTabs(ids: string[]): { count: number; label: string; open: () => void } | null {
  if (!ids.length) return null
  const count = useTabStore.getState().tabs.reduce((n, t) => n + (ids.includes(t.pathId) ? 1 : 0), 0)
  const profiled = count > 0 || useToolpathStore.getState().operations
    .some((op) => op.type === 'profile' && pathIdsOf(op).some((id) => ids.includes(id)))
  if (!profiled) return null
  return { count, label: count ? `Tabs · ${count}` : 'Add tabs', open: () => openHoldDown('tabs', ids) }
}
