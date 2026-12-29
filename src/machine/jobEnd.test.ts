import { describe, it, expect } from 'vitest'
import { jobWatch } from './jobEnd'

const running = () => { const w = jobWatch(); expect(w.report('Run', true)).toBeNull(); return w }

describe('jobWatch', () => {
  it('is finished once Idle, not while the last moves still run', () => {
    const w = running()
    expect(w.report('Run', false)).toBeNull()
    expect(w.report('Idle', true)).toBeNull()
    expect(w.report('Idle', false)).toBe('finished')
    expect(w.report('Idle', false)).toBeNull()
  })
  it('a pause or a tool change is not an end', () => {
    const w = running()
    expect(w.report('Hold', false)).toBeNull()
    expect(w.report('Run', true)).toBeNull()
    expect(w.report('Idle', false)).toBe('finished')
  })
  it('jogging and homing are not jobs', () => {
    const w = jobWatch()
    for (const s of ['Jog', 'Idle', 'Home', 'Idle', 'Run', 'Idle', 'Alarm']) expect(w.report(s, false)).toBeNull()
  })
  it('an alarm interrupts it, once', () => {
    const w = running()
    expect(w.report('Alarm', false)).toBe('interrupted')
    expect(w.report('Alarm', false)).toBeNull()
  })
  it('a file error interrupts it, but not error 20, which FluidNC carries on after', () => {
    const w = running()
    w.line('[MSG:ERR: 20 (Unsupported GCode command) in /a.nc at line 3]')
    expect(w.report('Idle', false)).toBe('finished')
    w.report('Run', true)
    w.line('[MSG:ERR: 33 (Gcode invalid target) in /a.nc at line 9]')
    expect(w.report('Idle', false)).toBe('interrupted')
  })
  it('ended by the user is silent', () => {
    const w = running()
    w.endedByUser()
    expect(w.report('Alarm', false)).toBeNull()
  })
  it('a lost connection interrupts it, a Disconnect does not', () => {
    expect(running().lost(false)).toBe('interrupted')
    expect(running().lost(true)).toBeNull()
    expect(jobWatch().lost(false)).toBeNull()
  })
  it('an end that went unseen while reconnecting asks to be looked at', () => {
    const w = running()
    w.dropped()
    expect(w.report('Idle', false)).toBe('interrupted')
    const back = running()
    back.dropped()
    back.report('Run', true)
    expect(back.report('Idle', false)).toBe('finished')
  })
})
