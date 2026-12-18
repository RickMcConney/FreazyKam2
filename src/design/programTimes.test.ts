import { describe, it, expect } from 'vitest'
import { programTimes } from './useOpRunTimes'
import { opStageTimesS } from '../cam/opTime'
import { useToolStore } from '../store/toolStore'
import { usePostProcessorStore } from '../store/postProcessorStore'
import type { AnyOperation } from '../store/toolpathStore'

// programTimes repeats opStageTimesS's walk to add up cutting and rapids in the same pass:
// it must charge every operation exactly what opStageTimesS does.
describe('programTimes', () => {
  it('matches opStageTimesS per operation, and its kinds add up to the whole', () => {
    const tool = useToolStore.getState().tools[0]
    const seg = (x: number, y: number, z: number, rapid = false) => ({ x, y, z, rapid })
    const op = {
      id: 'op1', type: 'profile', name: 'P', toolId: tool.id, status: 'done', visible: true, color: '#f97316',
      pathId: 'p', depthMM: 3, stepDownMM: 1, side: 'outside',
      segments: [seg(0, 0, 5, true), seg(10, 0, 5, true), seg(10, 0, -1), seg(40, 0, -1), seg(40, 30, -1), seg(40, 30, 5, true)],
    } as unknown as AnyOperation
    const byId = { [tool.id]: tool }
    const profile = usePostProcessorStore.getState().getActiveProfile()
    const a = programTimes([op], byId, profile)
    const b = opStageTimesS([op], byId, profile)
    expect([...a.total.entries()]).toEqual([...b.total.entries()])
    const sum = [...a.total.values()].reduce((s, v) => s + v, 0)
    expect(a.cutS + a.rapidS).toBeCloseTo(sum, 6)
    expect(a.cutS).toBeGreaterThan(0)
  })
})
