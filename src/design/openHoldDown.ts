// Opening HOLD-DOWN (design/HoldDown.tsx) from anywhere: the tool rail, a Profile form's tabs
// line, an object's tab count, the Program step. Here rather than in uiStore, which pathsStore
// imports: selecting the part first needs pathsStore.
import { formMayClose, openForm, useUIStore } from '../store/uiStore'
import { usePathsStore } from '../store/pathsStore'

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
  if (ui.step !== 'design' && ui.step !== 'toolpaths') ui.setStep('design')
  if (pathIds) usePathsStore.getState().setSelectedIds(pathIds)
  if (!form) { ui.setPickerPanel('holddown'); return }
  if (form === 'tabs' || form === 'bridges') ui.setRequestTabsMode(form)
  openForm(form === 'bridges' ? 'tabs' : form, 'holddown')
}
