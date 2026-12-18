// The spindle library's two ties to the machine settings, kept out of both stores so
// neither has to import the other.

import { useWorkpieceStore } from './workpieceStore'
import { isBuiltinSpindle, normalizeCustomDial, spindleRpmRange } from './spindle'
import { librarySpindle, sameSpindle, useSpindleStore, type SpindleDef } from './spindleStore'

/**
 * Move a 'custom' router — the six dial speeds typed into Setup, before there was a
 * spindle library — into the library, and use it from there. The same dial already in
 * the library is used as it is; nothing is lost and nothing is added twice.
 */
export function migrateCustomSpindle(): void {
  const w = useWorkpieceStore.getState()
  if (w.spindleType !== 'custom') return
  const dialRpm = normalizeCustomDial(w.customDialRpm)
  const def: Omit<SpindleDef, 'id'> = { name: 'My router', kind: 'dial', minRpm: Math.min(...dialRpm), maxRpm: Math.max(...dialRpm), dialRpm }
  const st = useSpindleStore.getState()
  let id = st.spindles.find((d) => d.kind === 'dial' && (d.dialRpm ?? []).join() === dialRpm.join())?.id
  if (!id) {
    id = st.addSpindle(def)
    st.updateSpindle(id, { name: def.name })
  }
  // Straight to the state, not setSpindleType: the range the user narrowed stays.
  useWorkpieceStore.setState({ spindleType: id })
}

/** When the spindle in use is edited in the library, its new range is the one Auto Feeds
 *  works in — as choosing it again would set. */
export function syncActiveSpindleRange(prev: SpindleDef[]): void {
  const w = useWorkpieceStore.getState()
  if (isBuiltinSpindle(w.spindleType)) return
  const now = librarySpindle(w.spindleType)
  const before = prev.find((d) => d.id === w.spindleType)
  if (!now || (before && sameSpindle(now, before))) return
  const range = spindleRpmRange(w.spindleType)
  if (range && (range.min !== w.minSpindleRpm || range.max !== w.maxSpindleRpm)) {
    useWorkpieceStore.setState({ minSpindleRpm: range.min, maxSpindleRpm: range.max })
  }
}
