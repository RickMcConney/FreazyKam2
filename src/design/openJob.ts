// Open the JOB panel (issue #7): safe height, Auto Feeds and how the parts are held. It lives
// in the Design step's project panel, under the stock card, so from any other step (or from
// over a sheet) it goes there first.
import { useUIStore } from '../store/uiStore'

export function openJob(): void {
  const ui = useUIStore.getState()
  if (ui.sheet) ui.setSheet(null)
  if (ui.step !== 'design') ui.setStep('design')
  ui.setSetupPanel('job')
}
