// The preflight state the left panel and the Simulate checks show before Export is pressed.
// buildExportPreflight() generates and parses the whole program, so it is not run on every
// change: a while after the program, the stock, the tools or the post-processor last
// changed, when the browser is idle. Until then the state is 'checking'.
import { useEffect, useState } from 'react'
import { useToolpathStore } from '../store/toolpathStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useToolStore } from '../store/toolStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { afterSettled } from '../util/settled'
import { buildExportPreflight, type ExportPreflight } from '../cam/exportPreflight'

export type PreflightState =
  | { state: 'empty' }
  | { state: 'checking' }
  | { state: 'done'; report: ExportPreflight; warnings: number }

const DELAY_MS = 1200

const idle = (fn: () => void): (() => void) => {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(fn, { timeout: 2000 })
    return () => w.cancelIdleCallback?.(id)
  }
  const id = setTimeout(fn, 0)
  return () => clearTimeout(id)
}

export function usePreflight(): PreflightState {
  const operations = useToolpathStore((s) => s.operations)
  const workpiece = useWorkpieceStore((s) => s)
  const tools = useToolStore((s) => s.tools)
  const profiles = usePostProcessorStore((s) => s.profiles)
  const activeId = usePostProcessorStore((s) => s.activeId)
  const [result, setResult] = useState<PreflightState>({ state: 'checking' })

  const busy = operations.some((o) => o.status === 'pending' || o.status === 'generating')
  useEffect(() => {
    if (operations.length === 0) { setResult({ state: 'empty' }); return }
    setResult((r) => (r.state === 'checking' ? r : { state: 'checking' }))
    if (busy) return
    let cancelIdle: (() => void) | null = null
    const cancel = afterSettled(DELAY_MS, () => {
      cancelIdle = idle(() => {
        try {
          const report = buildExportPreflight()
          setResult({ state: 'done', report, warnings: report.warnings.filter((w) => w.level !== 'info').length })
        } catch {
          setResult({ state: 'empty' })
        }
      })
    })
    return () => { cancel(); cancelIdle?.() }
  }, [operations, workpiece, tools, profiles, activeId, busy])

  return result
}
