import { describe, it, expect } from 'vitest'
import { jogForKey } from './useMachineKeys'
import { screenDirToWork, type MapRotation } from './mapRotation'

describe('the Machine step\'s jog keys', () => {
  it('arrows jog X and Y by the XY step, Page Up / Down jog Z by the Z step', () => {
    expect(jogForKey('ArrowLeft', 1, 0.1)).toEqual({ x: -1 })
    expect(jogForKey('ArrowRight', 1, 0.1)).toEqual({ x: 1 })
    expect(jogForKey('ArrowUp', 10, 0.1)).toEqual({ y: 10 })
    expect(jogForKey('ArrowDown', 10, 0.1)).toEqual({ y: -10 })
    expect(jogForKey('PageUp', 10, 0.5)).toEqual({ z: 0.5 })
    expect(jogForKey('PageDown', 10, 0.5)).toEqual({ z: -0.5 })
  })
  it('on a turned map each arrow jogs where the pad arrow pointing the same way jogs', () => {
    const dirs: [string, number, number][] = [['ArrowRight', 1, 0], ['ArrowLeft', -1, 0], ['ArrowUp', 0, 1], ['ArrowDown', 0, -1]]
    for (const rot of [0, 90, 180, 270] as MapRotation[]) for (const [key, right, up] of dirs) {
      const w = screenDirToWork(right, up, rot)
      const move = jogForKey(key, 5, 1, rot)!
      expect({ x: move.x ?? 0, y: move.y ?? 0 }).toEqual({ x: w.x * 5, y: w.y * 5 })
    }
  })
  it('with the map turned 90° clockwise (+X down the screen, +Y right), → jogs Y+ and ↑ jogs X−', () => {
    expect(jogForKey('ArrowRight', 1, 1, 90)).toEqual({ y: 1 })
    expect(jogForKey('ArrowUp', 1, 1, 90)).toEqual({ x: -1 })
  })
  it('Page Up / Down jog Z whatever the map rotation', () => {
    expect(jogForKey('PageUp', 1, 0.5, 270)).toEqual({ z: 0.5 })
    expect(jogForKey('PageDown', 1, 0.5, 90)).toEqual({ z: -0.5 })
  })
  it('any other key is no jog', () => {
    for (const k of ['Home', 'End', 'a', 'Escape', ' ', 'Enter']) expect(jogForKey(k, 1, 1)).toBeNull()
  })
})
