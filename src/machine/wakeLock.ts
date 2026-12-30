// THE SCREEN STAYS ON WHILE A JOB RUNS, so a tablet beside the machine keeps its position and its
// STOP in view, and does not drop the connection by going to sleep. The browser gives this only on
// https or localhost, only while the app is in front, and may refuse (a low battery). Without it
// everything works as before.
import type { LinkState } from './machineStore'
import { useMachineStore } from './machineStore'

/** Should the screen be kept on: a file being read, or a program or macro under way. A hold counts,
 *  as a tool change is one; a jog does not. While a dropped connection is being retried the
 *  controller goes on with the job, so it stays as it was. */
export function wantsAwake(link: LinkState, state: string, sd: boolean, was: boolean): boolean {
  if (link === 'connecting') return was
  if (link !== 'connected' || state === 'Idle' || state === 'Alarm') return false
  return sd || state === 'Run' || state === 'Hold' || state === 'Door'
}

export function installWakeLock(): () => void {
  if (!('wakeLock' in navigator)) return () => {}
  let wanted = false, asking = false
  let lock: WakeLockSentinel | null = null
  const settle = async () => {
    if (!wanted) { const l = lock; lock = null; await l?.release().catch(() => {}); return }
    // The browser takes the lock away whenever the app is put behind another.
    if ((lock && !lock.released) || asking || document.visibilityState !== 'visible') return
    asking = true
    try { lock = await navigator.wakeLock.request('screen') } catch { lock = null } finally { asking = false }
    if (!wanted) void settle()   // the job ended while it was being asked for
  }
  const follow = () => {
    const { link, position } = useMachineStore.getState()
    const now = wantsAwake(link, position.state, position.sd !== null, wanted)
    if (now === wanted) return
    wanted = now
    void settle()
  }
  const onShow = () => void settle()
  const off = useMachineStore.subscribe(follow)
  document.addEventListener('visibilitychange', onShow)
  follow()
  return () => { off(); document.removeEventListener('visibilitychange', onShow); wanted = false; void settle() }
}
