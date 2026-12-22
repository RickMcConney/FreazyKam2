// Open the STOCK or the JOB panel (issue #7): the stock's size, origin and material; the
// job's safe height, Auto Feeds and how the parts are held. They live in the Design step's
// project panel, in its place, so from any other step (or from over a sheet) they go there
// first.
import { useUIStore } from '../store/uiStore'

function openSetup(which: 'stock' | 'job'): void {
  const ui = useUIStore.getState()
  if (ui.sheet) ui.setSheet(null)
  if (ui.step !== 'design') ui.setStep('design')
  ui.setSetupPanel(which)
}

export const openJob = (): void => openSetup('job')
export const openStock = (): void => openSetup('stock')
