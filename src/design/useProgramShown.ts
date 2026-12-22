// Is the PROGRAM on show? The Program tab of Design's project panel, its list open, with
// something in it. Its canvas bars follow it: the toolpath filters along the top, the cut order along
// the bottom, and the filters' faint and focus drawing of the toolpaths (ToolpathLayer).
// The panel gives way to the Stock or Job settings and to an opened G-code file; then the
// program is not on show and the bars go with it.
import { useUIStore } from '../store/uiStore'
import { useSimStore } from '../store/simStore'
import { useToolpathStore } from '../store/toolpathStore'

export function useProgramShown(): boolean {
  const panel = useUIStore((s) => s.step === 'design' && s.projectTab === 'program' && s.projectListOpen && !s.setupPanel)
  const gcodeOpen = useSimStore((s) => s.gcodeViewerOpen && !!s.gcode)
  const hasOps = useToolpathStore((s) => s.operations.length > 0)
  return panel && !gcodeOpen && hasOps
}
