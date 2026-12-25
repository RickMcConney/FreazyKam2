import { describe, it, expect } from 'vitest'
import { fmtClock } from './time'

describe('the playback clock', () => {
  it('reads m:ss, and h:mm:ss from the hour on', () => {
    expect([0, 59, 60, 3599, 3600, 36061].map(fmtClock)).toEqual(['0:00', '0:59', '1:00', '59:59', '1:00:00', '10:01:01'])
  })
  it('counts whole seconds that have passed, and never runs below zero', () => {
    expect([59.9, -3].map(fmtClock)).toEqual(['0:59', '0:00'])
  })
})
