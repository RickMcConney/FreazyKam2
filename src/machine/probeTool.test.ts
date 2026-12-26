import { describe, it, expect } from 'vitest'
import { probeToolZ, type ProbeView } from './probeTool'

const view = (over: Partial<ProbeView> = {}): ProbeView => ({ startZ: 0, startWorkZ: null, searchMM: 25, contactZ: null, ...over })
describe('the height the tool is drawn at while probing', () => {
  it('is unknown until the touch when Z is not zeroed', () => {
    expect(probeToolZ(view(), 35, { mZ: -4, wZ: 60, zeroed: false })).toEqual({ toolZ: null, zeroOff: false })
  })
  it('is its work Z on the way down, until that says it is under a plate it has not touched', () => {
    expect(probeToolZ(view(), 35, { mZ: 0, wZ: 60, zeroed: true })).toEqual({ toolZ: 60, zeroOff: false })
    expect(probeToolZ(view(), 35, { mZ: 0, wZ: 20, zeroed: true })).toEqual({ toolZ: null, zeroOff: true })
  })
  it('is the top of the plate at the touch, whatever Z said, and moves from there', () => {
    expect(probeToolZ(view({ contactZ: -10 }), 35, { mZ: -10, wZ: 999, zeroed: true }).toolZ).toBe(35)
    expect(probeToolZ(view({ contactZ: -10 }), 35, { mZ: -5, wZ: 0, zeroed: false }).toolZ).toBe(40)
  })
})
