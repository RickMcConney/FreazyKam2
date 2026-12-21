// Opening HOLD-DOWN (design/HoldDown.tsx) from anywhere: the tool rail, a Profile form's tabs
// line, an object's tab count, Add toolpath. Here rather than in uiStore, which pathsStore
// imports: selecting the part first needs pathsStore.
import { formMayClose, openForm, useUIStore } from '../store/uiStore'
import { showToolGroup } from './toolMenus'
import { usePathsStore } from '../store/pathsStore'

/** What Hold-down opens: tabs, or holding strips (the Tabs form on its other kind). */
export type HoldDownForm = 'tabs' | 'bridges'

/**
 * Open Hold-down: the panel, or one of its forms with the panel as its way back. `pathIds`,
 * when given, are selected first: the Tabs form tabs the selection, so a Profile's "Edit"
 * or an object's tab count opens it on that part. `side`: where the form shows (uiStore formSide).
 */
export function openHoldDown(form?: HoldDownForm, pathIds?: string[], side: 'left' | 'right' = 'right') {
  const ui = useUIStore.getState()
  // Asked once, before the selection changes: a half-filled form is not lost unasked.
  if (ui.machineFormActive && !formMayClose()) return
  if (ui.step !== 'design') ui.setStep('design')
  if (pathIds) usePathsStore.getState().setSelectedIds(pathIds)
  if (!form) { showToolGroup('holddown'); return }
  ui.setRequestTabsMode(form)
  openForm('tabs', 'holddown', side)
}

