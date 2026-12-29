// The preflight state the left panel and the Simulate checks show before Export is pressed.
// The check reads the whole program back, so it is not begun on every change but a while after
// the last, and runs beside the page rather than on it (`checkExport`). Until then the state is
// 'checking' — unless the change is one the program does not depend on, such as mm to inches,
// when only the words are done again.
import { useEffect, useState } from 'react'
import { useToolpathStore } from '../store/toolpathStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useToolStore } from '../store/toolStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useMaterialStore } from '../store/materialStore'
import { useSpindleStore } from '../store/spindleStore'
import { useProjectStore } from '../store/projectStore'
import { projectsOtherMachine, useMachineLibraryStore } from '../store/machineLibraryStore'
import { afterSettled } from '../util/settled'
import { checkExport, exportIsRead, type ExportPreflight } from '../cam/exportPreflight'

export type PreflightState =
  | { state: 'empty' }
  | { state: 'checking' }
  | { state: 'done'; report: ExportPreflight; warnings: number }

const DELAY_MS = 1200
const REWORD_MS = 100

export function usePreflight(): PreflightState {
  const operations = useToolpathStore((s) => s.operations)
  const workpiece = useWorkpieceStore((s) => s)
  const tools = useToolStore((s) => s.tools)
  const profiles = usePostProcessorStore((s) => s.profiles)
  const activeId = usePostProcessorStore((s) => s.activeId)
  const materials = useMaterialStore((s) => s)
  const spindles = useSpindleStore((s) => s)
  const projectMachine = useProjectStore((s) => s.machineId)
  const otherMachine = useMachineLibraryStore((s) => projectsOtherMachine(projectMachine, s)?.name)
  const [result, setResult] = useState<PreflightState>({ state: 'checking' })

  const busy = operations.some((o) => o.status === 'pending' || o.status === 'generating')
  useEffect(() => {
    if (operations.length === 0) { setResult({ state: 'empty' }); return }
    const reword = !busy && exportIsRead()
    if (!reword) setResult((r) => (r.state === 'checking' ? r : { state: 'checking' }))
    if (busy) return
    let live = true
    const cancel = afterSettled(reword ? REWORD_MS : DELAY_MS, () => {
      checkExport(() => live).then((report) => {
        if (live && report) setResult({ state: 'done', report, warnings: report.warnings.filter((w) => w.level !== 'info').length })
      }).catch(() => { if (live) setResult({ state: 'empty' }) })
    })
    return () => { live = false; cancel() }
  }, [operations, workpiece, tools, profiles, activeId, materials, spindles, otherMachine, busy])

  return result
}
