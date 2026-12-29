import { describe, expect, it } from 'vitest'
import { wantsAwake } from './wakeLock'

describe('wantsAwake', () => {
  it('keeps the screen on through a job, its tool changes included', () => {
    expect(wantsAwake('connected', 'Run', true, false)).toBe(true)
    expect(wantsAwake('connected', 'Hold', false, true)).toBe(true)
  })
  it('lets it sleep when nothing runs', () => {
    for (const state of ['Idle', 'Alarm', 'Jog', 'Home']) expect(wantsAwake('connected', state, false, true)).toBe(false)
    expect(wantsAwake('connected', 'Alarm', true, true)).toBe(false)
    expect(wantsAwake('disconnected', 'Run', true, true)).toBe(false)
  })
  it('stays as it was while a dropped connection is retried', () => {
    expect(wantsAwake('connecting', 'Unknown', false, true)).toBe(true)
    expect(wantsAwake('connecting', 'Unknown', false, false)).toBe(false)
  })
})
