// The sound at the end of a job: two notes up when it is done, three low ones when it stopped
// early. Made here with Web Audio, so there is no file to load.
//
// A browser plays nothing before the page has been clicked, so Start job calls `unlockSound`.
// After that it also plays with another tab in front. The notes are all scheduled on the audio
// clock at once: a page in the background has its own timers slowed down.
import type { JobEnd } from './jobEnd'

let ctx: AudioContext | null = null

/** Call from a click. */
export function unlockSound(): void {
  if (typeof AudioContext === 'undefined') return
  ctx ??= new AudioContext()
  if (ctx.state !== 'running') ctx.resume().catch(() => {})
}

/** [pitch in Hz, start, length in seconds] */
const NOTES: Record<JobEnd, [number, number, number][]> = {
  finished: [[660, 0, 0.25], [990, 0.2, 0.6]],
  interrupted: [[330, 0, 0.3], [330, 0.4, 0.3], [330, 0.8, 0.5]],
}

export function playJobSound(end: JobEnd): void {
  unlockSound()
  if (!ctx) return
  const t0 = ctx.currentTime + 0.05
  for (const [hz, at, len] of NOTES[end]) {
    const osc = ctx.createOscillator(), gain = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.value = hz
    // Eased in and out: a note cut off square clicks.
    gain.gain.setValueAtTime(0, t0 + at)
    gain.gain.linearRampToValueAtTime(0.5, t0 + at + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + at + len)
    osc.connect(gain).connect(ctx.destination)
    osc.start(t0 + at)
    osc.stop(t0 + at + len)
  }
}
