/** The playback clock: m:ss, or h:mm:ss past the hour. */
export function fmtClock(seconds: number): string {
  const { h, m, s } = hms(Math.max(0, Math.floor(seconds)))
  const two = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`
}

/** A whole number of seconds split into hours, minutes and seconds. Each formatter decides
 *  how to round to whole seconds first (the sim clock floors, a run-time estimate rounds). */
export function hms(t: number): { h: number; m: number; s: number } {
  return { h: Math.floor(t / 3600), m: Math.floor((t % 3600) / 60), s: t % 60 }
}
