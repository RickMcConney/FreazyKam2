import { useEffect, useState } from 'react'
import type { AnyOperation } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { opStageTimesS } from '../cam/opTime'

/** Each operation's run time (and its roughing part), worked out a moment after the program
 *  or anything its feeds depend on last changed. Shared by the Program list, the compact
 *  program in the Design step and the inspector's estimate. */
export function useOpRunTimes(operations: AnyOperation[], tools: Tool[]): ReturnType<typeof opStageTimesS> {
  const profile = usePostProcessorStore((s) => s.profiles.find((p) => p.id === s.activeId))
  const material = useWorkpieceStore((s) => s.material)
  const rigidity = useWorkpieceStore((s) => s.machineRigidity)
  const maxFeed = useWorkpieceStore((s) => s.maxFeedMmMin)
  const minRpm = useWorkpieceStore((s) => s.minSpindleRpm)
  const maxRpm = useWorkpieceStore((s) => s.maxSpindleRpm)
  const autoFeed = useWorkpieceStore((s) => s.autoFeedEnabled)
  const [times, setTimes] = useState<ReturnType<typeof opStageTimesS>>(() => ({ total: new Map(), rough: new Map() }))
  useEffect(() => {
    const t = setTimeout(() => {
      const toolsById = Object.fromEntries(tools.map((x) => [x.id, x]))
      setTimes(opStageTimesS(operations, toolsById, usePostProcessorStore.getState().getActiveProfile()))
    }, 300)
    return () => clearTimeout(t)
  }, [operations, tools, profile, material, rigidity, maxFeed, minRpm, maxRpm, autoFeed])
  return times
}
