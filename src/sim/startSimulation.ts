import { useToolpathStore } from '../store/toolpathStore'
import { useUIStore } from '../store/uiStore'
import { useSimStore } from '../store/simStore'
import { useProjectStore } from '../store/projectStore'
import { generateGcodeWithOps } from '../cam/gcode'
import { reachesProgram, willReachProgram } from '../cam/programOps'
import { buildGcodeInputs } from '../io/gcodeExport'
import { loadImportedGcode } from '../io/importFile'

/** Is there anything to simulate? A visible toolpath, finished or out of date (regenerated first). */
export function hasSimulatableToolpaths(): boolean {
  return useToolpathStore.getState().operations.some((o) => (o.status === 'done' && o.visible) || willReachProgram(o))
}

/** Load the program into the simulator (what the Simulate step does on the way in). Imported
 *  G-code simulates on its own, as before; otherwise the whole program is generated, exactly
 *  as the export would write it. */
export async function startSimulation(): Promise<void> {
  const imported = loadImportedGcode()
  if (imported.length > 0) {
    const all = useToolpathStore.getState().operations
    if (all.some(reachesProgram)) {
      const what = imported.length === 1 ? imported[0].filename : `${imported.length} imported G-code files`
      useUIStore.getState().showStatus(
        `Simulating ${what} on its own — hide imported G-code to simulate the other operations`, 'info')
    }
    return
  }
  const { operations: ops, toolsById, profile, cell, tile } = await buildGcodeInputs()
  const { gcode, opStarts } = generateGcodeWithOps(ops, toolsById, useProjectStore.getState().name, profile)
  useSimStore.getState().loadGcode(gcode, { sheet: cell, tile, opStarts })
}

/** Go to the Simulate step, loading the program when nothing is loaded yet. */
export function goSimulate() {
  useUIStore.getState().setStep('simulate')
  const sim = useSimStore.getState()
  if (!sim.gcode && !sim.autoReload && hasSimulatableToolpaths()) void startSimulation()
}
