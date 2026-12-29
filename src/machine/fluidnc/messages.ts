// What the controller SAYS, apart from its status reports: the running program's messages to
// the operator, and why it went into Alarm.
//
// Checked against FluidNC's source (bdring/FluidNC, main, Dec 2026):
//   - GCode.cpp gcode_comment_msg: `(MSG, text)` arrives as `[MSG:INFO: MSG, text]`, and
//     `(PRINT, text)` as `[MSG:INFO: PRINT, text]`, when the line is READ. For `M0 (MSG, …)` that
//     is before the hold, which waits for the moves still queued.
//   - Protocol.cpp alarm_msg: `[MSG:INFO: ALARM: Soft Limit]`, then `ALARM:2`. Codes: Alarm.h.
//   - Protocol.cpp protocol_do_alarm: codes 1, 2, 13 and 16 put it in its Critical state, which
//     the status report also calls Alarm (Report.cpp). There `$X` answers ok and does nothing
//     (ProcessSettings.cpp disable_alarm_lock): only a reset gets out, and out of 16 only a
//     restart of the controller.

import { FIRST_TOOL_NOTE } from '../../cam/gcode'

export interface ProgramMessage { kind: 'MSG' | 'PRINT'; text: string }

/** A message the running program sends: MSG is something to do, PRINT is progress. */
export function parseProgramMessage(line: string): ProgramMessage | null {
  const m = /^\[MSG:(?:INFO:\s*)?(MSG|PRINT),\s*(.*)\]$/i.exec(line.trim())
  if (!m || !m[2].trim()) return null
  return { kind: m[1].toUpperCase() as ProgramMessage['kind'], text: m[2].trim() }
}

/** Our own "start with this tool" line: said before the first cut, with no M0 waiting on it. */
export const isFirstToolNote = (text: string): boolean => text.endsWith(FIRST_TOOL_NOTE)

/** `ALARM:2` → 2. */
export function parseAlarm(line: string): number | null {
  const m = /^ALARM:(\d+)$/.exec(line.trim())
  return m ? Number(m[1]) : null
}

/** How to get out: `$X`, a soft reset, a restart of the controller, or not known which of the first two. */
export type AlarmAction = 'unlock' | 'reset' | 'restart' | 'unknown'
export interface AlarmInfo { title: string; todo: string; action: AlarmAction }

const LOST = 'Position may be lost, so home or zero again.'
const HOMING = 'Check the limit switches and the homing settings in the config file, then home again.'

const ALARMS: Record<number, AlarmInfo> = {
  1: { title: 'A limit switch was hit', todo: `Click Reset and jog clear of the switch. ${LOST}`, action: 'reset' },
  2: { title: 'The move went past the machine’s travel', todo: 'Click Reset, then check the work zero and whether the job fits.', action: 'reset' },
  3: { title: 'Stopped by a reset while moving', todo: `Click Unlock. ${LOST}`, action: 'unlock' },
  4: { title: 'The probe was already touching', todo: 'Click Unlock, then check the clip, the plate and the lead.', action: 'unlock' },
  5: { title: 'The probe never touched', todo: 'Click Unlock, jog closer to the plate and try again.', action: 'unlock' },
  6: { title: 'Homing was stopped by a reset', todo: 'Click Unlock, then home again.', action: 'unlock' },
  7: { title: 'The safety door opened while homing', todo: 'Close it, click Unlock, then home again.', action: 'unlock' },
  8: { title: 'Homing could not move off a limit switch', todo: `Click Unlock. ${HOMING}`, action: 'unlock' },
  9: { title: 'Homing did not find a limit switch', todo: `Click Unlock. ${HOMING}`, action: 'unlock' },
  10: { title: 'The spindle did not respond', todo: 'Check its power and cable, then click Unlock.', action: 'unlock' },
  11: { title: 'A switch or button was already on', todo: 'Release it, or move the axis off its limit switch, then click Unlock.', action: 'unlock' },
  12: { title: 'A limit switch is on, but not which end', todo: 'Click Unlock, jog clear of the switch, then home.', action: 'unlock' },
  13: { title: 'Emergency stop', todo: `Release the stop, then click Reset. ${LOST}`, action: 'reset' },
  14: { title: 'Not homed yet', todo: 'Home the machine, or click Unlock to go on without homing.', action: 'unlock' },
  15: { title: 'The controller has just started', todo: 'Click Unlock, then home or zero.', action: 'unlock' },
  16: { title: 'An I/O expander restarted', todo: 'Restart the controller: switch it off and on, or send $Bye in the console.', action: 'restart' },
  17: { title: 'The job stopped on a G-code error', todo: 'The console names the line. Click Unlock, then check the file.', action: 'unlock' },
  18: { title: 'The probe touched during another move', todo: `Click Unlock and clear the probe. ${LOST}`, action: 'unlock' },
}

/** Why it is in Alarm and what to do. No code: it was in Alarm before this app could hear why. */
export function alarmInfo(code: number | null): AlarmInfo {
  if (code !== null && ALARMS[code]) return ALARMS[code]
  return {
    title: code === null ? 'The machine is in Alarm' : `Alarm ${code}`,
    todo: 'Check the machine, then click Unlock. If it stays in Alarm, click Reset.',
    action: 'unknown',
  }
}
