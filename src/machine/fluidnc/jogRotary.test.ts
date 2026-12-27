import { describe, it, expect } from 'vitest'
import { dropTurnsCommand, unwindDir, wholeTurns, zeroCommand } from './jog'
import { jobPreview } from '../jobPreview'
import { workZeroText } from '../workZeroText'
import { DEFAULT_ROTARY } from '../../cam/rotary'

describe('the turns A has wound up', () => {
  it('are counted whole, either way round, and a hair short of a turn in the report is a turn', () => {
    expect([0, 359.9, 360, 725, -360, -1000].map(wholeTurns)).toEqual([0, 0, 1, 2, -1, -2])
    expect(wholeTurns(359.9999999)).toBe(1)
  })
  it('are dropped without changing the angle', () => {
    expect(dropTurnsCommand(725)).toBe('G10 L20 P0 A5')
    expect(dropTurnsCommand(-1000)).toBe('G10 L20 P0 A-280')
    expect(dropTurnsCommand(720)).toBe('G10 L20 P0 A0')
    expect(dropTurnsCommand(200)).toBeNull()
  })
  it('are unwound by turning back towards machine zero from either side, and there is nothing to unwind within a turn of it', () => {
    expect([125000, 360, 359, 0, -359, -360].map(unwindDir)).toEqual([-1, -1, 0, 0, 0, 1])
  })
  it('A is zeroed as the others are', () => { expect(zeroCommand(['a'])).toBe('G10 L20 P0 A0') })
})

describe('a job read off the card', () => {
  it('says whether it turns the rotary', () => {
    expect(jobPreview('G21 G90\nG0 X0 Y0 Z5\nG1 X10 F500').turnsA).toBe(false)
    expect(jobPreview('G21 G90\nG0 X0 Y0 Z5 A0\nG1 X10 A90 F500').turnsA).toBe(true)
  })
})

describe('where the work zero goes', () => {
  const bar = { ...DEFAULT_ROTARY, flat: { widthMM: 1, heightMM: 1, thicknessMM: 1, origin: 'bottom-left', zOrigin: 'top' } as const }
  it('is on the centreline of a bar, clear of the chuck, and never "the stock top" when Z0 is the centreline', () => {
    const t = workZeroText('mid-left', 'top', bar, 'mm')
    expect(t.xy).toMatch(/Y on the centreline, X 25/)
    expect(t.z).toMatch(/centreline/)
    expect(workZeroText('mid-left', 'top', { ...bar, axis: 'y', zZero: 'surface' }, 'mm')).toMatchObject({ xy: expect.stringMatching(/^X on the centreline, Y/), z: 'on the surface of the bar' })
  })
  it('is as it was for a board', () => {
    expect(workZeroText('bottom-left', 'bottom', null, 'mm')).toEqual({ xy: 'bottom left of stock', z: 'on the table, the stock bottom' })
  })
})
