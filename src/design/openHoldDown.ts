// Opening HOLD-DOWN (design/HoldDown.tsx) from anywhere: the tool rail, a Profile form's tabs
// line, an object's tab count, Add toolpath. Here rather than in uiStore, which pathsStore
// imports: selecting the part first needs pathsStore.
import { formMayClose, openForm, useUIStore } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'

/** What Hold-down opens: tabs, or holding strips (the Tabs form on its other kind). */
export type HoldDownForm = 'tabs' | 'bridges'

/**
 * Open Hold-down's form, with the tool list's Hold-down as its way back. `form` left out: the
 * form on the kind last used (a part that is "Not held" picks tabs or strips there). `pathIds`,
 * when given, are selected first: the Tabs form tabs the selection, so a Profile's "Edit"
 * or an object's tab count opens it on that part. `side`: where the form shows (uiStore formSide).
 */
export function openHoldDown(form?: HoldDownForm, pathIds?: string[], side: 'left' | 'right' = 'right') {
  const ui = useUIStore.getState()
  // Asked once, before the selection changes: a half-filled form is not lost unasked.
  if (ui.machineFormActive && !formMayClose()) return
  if (ui.step !== 'design') ui.setStep('design')
  if (pathIds) usePathsStore.getState().setSelectedIds(pathIds)
  if (form) ui.setRequestTabsMode(form)
  openForm('tabs', 'holddown', side)
}

