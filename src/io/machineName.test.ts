import { describe, it, expect, afterEach } from 'vitest'
import { planRestoreMachine, applyRestoreMachine } from './settingsFile'
import { useWorkpieceStore } from '../store/workpieceStore'

describe("the machine's name", () => {
  afterEach(() => useWorkpieceStore.setState(useWorkpieceStore.getInitialState()))

  it('is not a factory value: Restore neither lists it nor puts it back', () => {
    useWorkpieceStore.getState().setMachineName('  Shapeoko ')
    useWorkpieceStore.getState().setMaxFeed(4321)
    expect(useWorkpieceStore.getState().machineName).toBe('Shapeoko')
    expect(planRestoreMachine().some((l) => l.startsWith('Name'))).toBe(false)
    applyRestoreMachine()
    expect(useWorkpieceStore.getState().machineName).toBe('Shapeoko')
    expect(useWorkpieceStore.getState().maxFeedMmMin).toBe(3000)
  })
})
