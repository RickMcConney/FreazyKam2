import { beforeEach, describe, expect, it } from 'vitest'
import { useWorkpieceStore } from './workpieceStore'
import { spindleDialLabel, spindleHasDial, spindleInfo, spindleRpmRange, spindleSetByHand } from './spindle'
import { adoptProjectSpindle, planSpindleMerge, useSpindleStore } from './spindleStore'
import { migrateCustomSpindle, syncActiveSpindleRange } from './spindleMigrate'

beforeEach(() => {
  useSpindleStore.setState({ spindles: [] })
  useWorkpieceStore.setState({ spindleType: 'vfd', minSpindleRpm: 8000, maxSpindleRpm: 24000 })
})

describe('spindle library', () => {
  it('reads a dial router of the library like a charted one, with its own number of detents', () => {
    const id = useSpindleStore.getState().addSpindle({ name: 'Kress', kind: 'dial', minRpm: 0, maxRpm: 0, dialRpm: [5000, 10000, 15000, 20000, 25000] })
    useSpindleStore.getState().updateSpindle(id, { name: 'Kress 800' })
    expect(spindleInfo(id).label).toBe('Kress 800')
    expect(spindleHasDial(id)).toBe(true)
    expect(spindleSetByHand(id)).toBe(true)
    expect(spindleDialLabel(id, 12500)).toBe('dial 2.5')
    expect(spindleRpmRange(id)).toEqual({ min: 5000, max: 25000 })
  })

  it('sets the range Auto Feeds works in when chosen, and again when edited while in use', () => {
    const id = useSpindleStore.getState().addSpindle({ name: 'VFD 2.2', kind: 'vfd', minRpm: 6000, maxRpm: 24000 })
    useWorkpieceStore.getState().setSpindleType(id)
    expect(useWorkpieceStore.getState()).toMatchObject({ minSpindleRpm: 6000, maxSpindleRpm: 24000 })
    expect(spindleSetByHand(id)).toBe(false)
    const prev = useSpindleStore.getState().spindles
    useSpindleStore.getState().updateSpindle(id, { maxRpm: 18000 })
    syncActiveSpindleRange(prev)
    expect(useWorkpieceStore.getState().maxSpindleRpm).toBe(18000)
  })

  it('shows no dial for detents that do not rise', () => {
    const id = useSpindleStore.getState().addSpindle({ name: 'x', kind: 'dial', minRpm: 0, maxRpm: 0, dialRpm: [20000, 10000] })
    expect(spindleDialLabel(id, 15000)).toBeNull()
  })

  it('reads an unknown id as a VFD with no range', () => {
    expect(spindleInfo('spn-gone').kind).toBe('vfd')
    expect(spindleRpmRange('spn-gone')).toBeNull()
  })
})

describe('moving a custom router into the library', () => {
  it('makes it a library spindle with the same dial, once, and keeps the range', () => {
    useWorkpieceStore.setState({ spindleType: 'custom', customDialRpm: [11000, 15000, 19000, 23000, 27000, 31000], minSpindleRpm: 12000, maxSpindleRpm: 30000 })
    migrateCustomSpindle()
    const id = useWorkpieceStore.getState().spindleType
    expect(id).not.toBe('custom')
    expect(spindleInfo(id).label).toBe('My router')
    expect(spindleDialLabel(id, 19000)).toBe('dial 3')
    expect(useWorkpieceStore.getState()).toMatchObject({ minSpindleRpm: 12000, maxSpindleRpm: 30000 })
    useWorkpieceStore.setState({ spindleType: 'custom' })
    migrateCustomSpindle()
    expect(useSpindleStore.getState().spindles).toHaveLength(1)
  })
})

describe('spindles from files', () => {
  it('adds a project\'s spindle once and never selects it', () => {
    const def = { id: 'spn-a', name: 'Their router', kind: 'fixed', minRpm: 10000, maxRpm: 30000 }
    adoptProjectSpindle(def)
    adoptProjectSpindle(def)
    expect(useSpindleStore.getState().spindles.map((d) => d.id)).toEqual(['spn-a'])
    expect(useWorkpieceStore.getState().spindleType).toBe('vfd')
  })

  it('merges a settings file without overwriting: other numbers under the same name come in as a renamed copy', () => {
    useSpindleStore.setState({ spindles: [{ id: 'spn-a', name: 'A', kind: 'vfd', minRpm: 1000, maxRpm: 2000 }] })
    const plan = planSpindleMerge([
      { id: 'spn-a', name: 'A', kind: 'vfd', minRpm: 1000, maxRpm: 2000 },
      { id: 'spn-a', name: 'A', kind: 'vfd', minRpm: 1000, maxRpm: 3000 },
      { id: 'spn-b', name: 'B', kind: 'fixed', minRpm: 1000, maxRpm: 3000 },
      'junk',
    ])
    expect(plan.same).toBe(1)
    expect(plan.copied).toEqual(['A (imported)'])
    expect(plan.added).toEqual(['B'])
    expect(plan.spindles).toHaveLength(3)
    expect(new Set(plan.spindles.map((d) => d.id)).size).toBe(3)
    expect(plan.spindles[0].maxRpm).toBe(2000)
  })

  it('renames a router of the same name with another dial, whatever its id', () => {
    const dial = (id: string, top: number) => ({ id, name: 'Kress', kind: 'dial' as const, minRpm: 5000, maxRpm: top, dialRpm: [5000, 12000, top] })
    const plan = planSpindleMerge([dial('spn-theirs', 24000)], [dial('spn-mine', 25000)])
    expect(plan.copied).toEqual(['Kress (imported)'])
    expect(planSpindleMerge([dial('spn-theirs', 25000)], [dial('spn-mine', 25000)]).same).toBe(1)
  })
})
