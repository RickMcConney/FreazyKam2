// HOW A JOB ENDED, from the controller's own reports, for the sound at its end (jobSound).
//
// A job is known by the `SD:` field, which every report carries while the controller reads the
// file, so a job started elsewhere counts too. It is done when the machine is Idle without that
// field: at the end of the file the field goes first, while the last moves still run. A hold with
// no field is a program's M0, part of the job.
//
// Pure: events in, at most one ending out. The store feeds it.

export type JobEnd = 'finished' | 'interrupted'

export interface JobWatch {
  report: (state: string, sd: boolean) => JobEnd | null
  /** A line that is not a report: the controller says so when a file stops on an error. */
  line: (line: string) => void
  /** The user ended it (Cancel, Stop): they know, so no sound. */
  endedByUser: () => void
  /** The connection dropped and is being retried: an end meanwhile goes unseen. */
  dropped: () => void
  /** The connection is gone for good, or closed by the user. */
  lost: (byUser: boolean) => JobEnd | null
}

/** `[MSG:ERR: 20 (Unsupported GCode command) in /a.nc at line 12]`. FluidNC carries on after
 *  error 20, and stops the file on any other (InputFile.cpp ack). */
const FILE_ERROR = /^\[MSG:ERR:\s*(\d+)\b.* in .* at line \d+\]$/i

export function jobWatch(): JobWatch {
  let running = false, failed = false, missed = false
  const over = (end: JobEnd | null) => { running = failed = missed = false; return end }
  return {
    report(state, sd) {
      if (state === 'Alarm') return over(running ? 'interrupted' : null)
      if (state === 'Idle' && !sd) return over(running ? (failed || missed ? 'interrupted' : 'finished') : null)
      if (sd && state !== 'Idle') running = true
      // Back in touch and still at it: nothing was missed after all.
      if (running) missed = false
      return null
    },
    line(line) {
      const m = FILE_ERROR.exec(line.trim())
      if (running && m && m[1] !== '20') failed = true
    },
    endedByUser() { over(null) },
    dropped() { if (running) missed = true },
    lost: (byUser) => over(running && !byUser ? 'interrupted' : null),
  }
}
