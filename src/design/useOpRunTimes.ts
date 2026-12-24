import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { AnyOperation } from '../store/toolpathStore'
import type { Tool } from '../store/toolStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useMaterialStore } from '../store/materialStore'
import { useSpindleStore } from '../store/spindleStore'
import { factsLater, programOf } from '../cam/programAnalysis'
import type { StageTimes } from '../cam/programFacts'
import { WRITER_INPUTS } from '../cam/programKey'
import { afterSettled } from '../util/settled'

const EMPTY: StageTimes = { total: new Map(), rough: new Map(), cutS: 0, rapidS: 0 }

/** The machine's motion settings, which time the program (`machineMotionLimits`). */
const MOTION_INPUTS = ['accelXYMmS2', 'accelZMmS2', 'rapidRateXYMmMin', 'maxRateZMmMin', 'junctionDeviationMM', 'maxFeedMmMin'] as const

/** Each operation's run time (and its roughing part), worked out a moment after the program
 *  or anything it is written or timed from last changed. Shared by the Program list, the
 *  compact program in the Design step and the inspector's estimate: several are on screen at
 *  once, and are given the one answer (cam/programAnalysis). Until a new one is ready, the last. */
export function useOpRunTimes(operations: AnyOperation[], tools: Tool[]): StageTimes {
  const profile = usePostProcessorStore((s) => s.profiles.find((p) => p.id === s.activeId))
  const settings = useWorkpieceStore(useShallow((s) => [...WRITER_INPUTS, ...MOTION_INPUTS].map((k) => s[k])))
  const materials = useMaterialStore((s) => s)
  const spindles = useSpindleStore((s) => s)
  const [times, setTimes] = useState<StageTimes>(EMPTY)
  useEffect(() => {
    let live = true
    const cancel = afterSettled(300, () => {
      // Null: something changed under it, and this effect has been, or is about to be, run again.
      factsLater(programOf(operations)).then((facts) => { if (live && facts) setTimes(facts) }).catch(() => { /* the last times stand */ })
    })
    return () => { live = false; cancel() }
  }, [operations, tools, profile, settings, materials, spindles])
  return times
}
