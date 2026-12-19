import { useEffect } from 'react'
import { useSimStore } from '../store/simStore'

/**
 * THE playback clock: advances the simulation while it plays, one requestAnimationFrame
 * loop for the whole app. It lived in the player, which both the 2D canvas and the 3D view
 * mount, so whichever was on screen ran it; now App runs it once, and the player and the
 * Simulate panels only read the time.
 */
export function useSimClock(): void {
  const playing = useSimStore((s) => s.playing)
  useEffect(() => {
    if (!playing) return
    let rafId = 0
    let lastTs: number | null = null
    function tick(ts: number) {
      if (lastTs !== null) {
        const dt = (ts - lastTs) / 1000
        const state = useSimStore.getState()
        if (!state.playing) return   // ended or paused: stop the loop
        state.advanceTime(dt * state.speed)
      }
      lastTs = ts
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [playing])
}
