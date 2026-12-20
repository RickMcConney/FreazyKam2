// TAB RAMP MOVED FROM THE CUT TO THE TABS (#6). A project saved before kept it on each profile
// (`tabRampDeg`), which ramped over both that path's tabs and the sheet's holding strips. It is
// now a setting of what is ridden over: each tab's `rampDeg` (tabStore) and the strips'
// (BridgeSet `rampDeg`). Read once, as the project opens (io/projectLoad parseProject):
//
//   - a path's tabs take the ramp of the LAST profile in the program that cuts that path on
//     its own — the finishing pass, where two disagreed. Optimize Path never rode over its
//     parts' tabs, so it does not count.
//   - the strips take the ramp of the last profile, Optimize Path too, deep enough to reach
//     their top (`holdTopZ`): one that passes over them never rode over them.
//   - the profiles lose the field.
//
// Where the profiles agreed, the G-code is the same as before.
import type { AnyOperation } from '../store/toolpathStore'
import type { Tab } from '../store/tabStore'
import { BRIDGE_DEFAULTS } from '../cam/bridges'

const legacyRamp = (op: AnyOperation): number | undefined => (op as { tabRampDeg?: unknown }).tabRampDeg as number | undefined
const isRamp = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 89

export function migrateTabRamp(operations: AnyOperation[], tabs: Tab[], bridges: unknown, thicknessMM: unknown):
  { operations: AnyOperation[]; tabs: Tab[]; bridges: unknown } {
  if (!operations.some((op) => 'tabRampDeg' in op)) return { operations, tabs, bridges }
  const profiles = operations.filter((op) => op.type === 'profile')

  // Tabs: the last profile that cuts the path on its own decides, square (0) included.
  const byPath = new Map<string, number>()
  for (const op of profiles) if (!op.sharedLines) byPath.set(op.pathId, legacyRamp(op) ?? 0)
  const nextTabs = tabs.map((t) => {
    const deg = byPath.get(t.pathId)
    return t.rampDeg === undefined && isRamp(deg) ? { ...t, rampDeg: deg } : t
  })

  // Strips: the last profile that reaches their top.
  let nextBridges = bridges
  if (bridges && typeof bridges === 'object' && !('rampDeg' in bridges)) {
    const b = bridges as Record<string, unknown>
    const height = typeof b.heightMM === 'number' ? b.heightMM : BRIDGE_DEFAULTS.heightMM
    const thick = typeof thicknessMM === 'number' ? thicknessMM : 0
    const reaching = profiles.filter((op) => op.depthMM > thick - height + 1e-6)
    const deg = reaching.length > 0 ? legacyRamp(reaching[reaching.length - 1]) : undefined
    if (isRamp(deg)) nextBridges = { ...b, rampDeg: deg }
  }

  const nextOps = operations.map((op) => {
    if (!('tabRampDeg' in op)) return op
    const { tabRampDeg: _gone, ...rest } = op as AnyOperation & { tabRampDeg?: number }
    return rest as AnyOperation
  })
  return { operations: nextOps, tabs: nextTabs, bridges: nextBridges }
}
