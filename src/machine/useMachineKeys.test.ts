import { describe, it, expect } from 'vitest'
import { jogForKey } from './useMachineKeys'

describe('the Machine step\'s jog keys', () => {
  it('arrows jog X and Y by the XY step, Page Up / Down jog Z by the Z step', () => {
    expect(jogForKey('ArrowLeft', 1, 0.1)).toEqual({ x: -1 })
    expect(jogForKey('ArrowRight', 1, 0.1)).toEqual({ x: 1 })
    expect(jogForKey('ArrowUp', 10, 0.1)).toEqual({ y: 10 })
    expect(jogForKey('ArrowDown', 10, 0.1)).toEqual({ y: -10 })
    expect(jogForKey('PageUp', 10, 0.5)).toEqual({ z: 0.5 })
    expect(jogForKey('PageDown', 10, 0.5)).toEqual({ z: -0.5 })
  })
  it('any other key is no jog', () => {
    for (const k of ['Home', 'End', 'a', 'Escape', ' ', 'Enter']) expect(jogForKey(k, 1, 1)).toBeNull()
  })
})
