import { describe, it, expect } from 'vitest'
import { alarmInfo, isFirstToolNote, parseAlarm, parseProgramMessage } from './messages'

describe('parseProgramMessage', () => {
  it('reads the program\'s messages, with or without INFO', () => {
    expect(parseProgramMessage('[MSG:INFO: MSG, T2 1/4" End Mill - change tool]')).toEqual({ kind: 'MSG', text: 'T2 1/4" End Mill - change tool' })
    expect(parseProgramMessage('[MSG:PRINT, Op 1 of 2: Pocket]')).toEqual({ kind: 'PRINT', text: 'Op 1 of 2: Pocket' })
  })
  it('leaves the controller\'s own notices alone', () => {
    for (const l of ['[MSG:INFO: ALARM: Soft Limit]', '[MSG:ERR: Probe pin is not configured]', '[MSG:INFO: MSG, ]', 'ok'])
      expect(parseProgramMessage(l)).toBeNull()
  })
  it('knows the first tool\'s note, which no M0 waits on', () => {
    expect(isFirstToolNote('T1 V-bit - start with this tool')).toBe(true)
    expect(isFirstToolNote('T2 V-bit - change tool')).toBe(false)
  })
})

describe('alarms', () => {
  it('reads the code', () => {
    expect(parseAlarm('ALARM:13')).toBe(13)
    expect(parseAlarm('[MSG:INFO: ALARM: Hard Stop]')).toBeNull()
  })
  it('only a reset leaves the alarms $X is ignored in, and only a restart leaves 16', () => {
    const byAction = (a: string) => Array.from({ length: 18 }, (_, i) => i + 1).filter((c) => alarmInfo(c).action === a)
    expect(byAction('reset')).toEqual([1, 2, 13])
    expect(byAction('restart')).toEqual([16])
    expect(byAction('unknown')).toEqual([])
  })
  it('offers both ways out when the reason is not known', () => {
    expect(alarmInfo(null).action).toBe('unknown')
    expect(alarmInfo(99)).toMatchObject({ title: 'Alarm 99', action: 'unknown' })
  })
})
