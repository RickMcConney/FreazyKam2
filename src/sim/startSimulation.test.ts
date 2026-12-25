import { describe, it, expect, vi } from 'vitest'
vi.mock('../cam/regenerate')
import { useToolpathStore, type AnyOperation } from '../store/toolpathStore'
import { hasSimulatableToolpaths } from './startSimulation'

const has = (o: object) => {
  useToolpathStore.setState({ operations: [{ id: 'p', type: 'profile', visible: true, segments: [], ...o } as unknown as AnyOperation] })
  return hasSimulatableToolpaths()
}

describe('whether there is anything to simulate', () => {
  it('counts a toolpath that is only out of date: it is regenerated on the way', () => {
    expect([has({ status: 'done' }), has({ status: 'needs-update' })]).toEqual([true, true])
  })
  it('does not count a failed one, a hidden one, or an imported program with nothing in it', () => {
    expect([has({ status: 'error' }), has({ status: 'needs-update', visible: false }), has({ status: 'needs-update', type: 'gcode' })]).toEqual([false, false, false])
  })
})
