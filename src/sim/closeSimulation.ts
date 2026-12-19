import { useSimStore } from '../store/simStore'
import { useUIStore } from '../store/uiStore'

/** Put the simulator away — the player's X and the Simulate step's Stop. From the Simulate
 *  step this goes back to Toolpaths, the step the program is edited in. */
export function closeSimulation() {
  useSimStore.getState().clearSim()
  const ui = useUIStore.getState()
  if (ui.step === 'simulate') ui.setStep('toolpaths')
}
