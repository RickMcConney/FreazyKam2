import { useEffect } from 'react'
import { useUIStore, type RegionPickOp } from '../../store/uiStore'

/** Region picking for as long as an area-cutting form is open: a click inside an area the
 *  drawn lines enclose makes a closed path of it and selects it, while a click on a line
 *  still selects that path (cam/regionPick.ts, CanvasStage). Only an idle canvas is taken
 *  over — picking a draw tool still works, and region picking resumes when it finishes.
 *  `op` only words the canvas hint ("Pocket — … to pocket that area"). */
export function useRegionPicking(op: RegionPickOp) {
  const activeTool = useUIStore((s) => s.activeTool)
  useEffect(() => {
    useUIStore.getState().setRegionPickOp(op)
    if (activeTool === 'select') useUIStore.getState().setActiveTool('region')
  }, [activeTool, op])
  useEffect(() => () => {
    const ui = useUIStore.getState()
    if (ui.activeTool === 'region') ui.setActiveTool('select')
    ui.setRegionPickOp(null)
  }, [])
}
