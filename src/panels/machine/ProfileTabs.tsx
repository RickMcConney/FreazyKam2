// The Profile form's TABS section (02 Toolpaths › Operation editor): holding tabs on the
// paths this profile cuts, without opening the Tabs form. It writes the same tabs the Tabs
// form does (tabStore.applyTabsMany, keeping hand-placed ones), so the two never disagree,
// and nothing about the operation itself changes: tabs belong to the PATH, which is why it
// says so when another operation cuts the same path and will take them too.
import { useEffect, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { useTabStore } from '../../store/tabStore'
import { useToolpathStore, pathIdsOf } from '../../store/toolpathStore'
import { useFormDefaultsStore } from '../../store/formDefaultsStore'
import { regenerateAffectedMany } from '../../cam/regenerate'
import { BRIDGE_DEFAULTS } from '../../cam/bridges'
import type { ImportedPath } from '../../store/pathsStore'
import { CheckRow, LengthInput, FIELD_CLS } from './shared'

interface Sizes { count: number; lengthMM: number; heightMM: number }

export function ProfileTabs({ paths, ownOpIds }: {
  /** The paths the profile cuts. */
  paths: ImportedPath[]
  /** This profile's own operations (its batch), which are not "other" operations. */
  ownOpIds: string[]
}) {
  const tabs = useTabStore((s) => s.tabs)
  const operations = useToolpathStore((s) => s.operations)
  const ids = paths.map((p) => p.id)
  const idSet = new Set(ids)
  const onPaths = tabs.filter((t) => idSet.has(t.pathId))
  const on = onPaths.length > 0

  // Seeded from the tabs already there (count per path, their size), else the Tabs form's last.
  const [sizes, setSizes] = useState<Sizes>(() => {
    const saved = useFormDefaultsStore.getState().load('tabs') as Partial<Sizes> | null
    return { count: saved?.count ?? 4, lengthMM: saved?.lengthMM ?? 5, heightMM: saved?.heightMM ?? BRIDGE_DEFAULTS.heightMM }
  })
  const key = ids.join(',')
  useEffect(() => {
    const first = paths.find((p) => onPaths.some((t) => t.pathId === p.id))
    if (!first) return
    const own = onPaths.filter((t) => t.pathId === first.id)
    setSizes({ count: own.length, lengthMM: own[0].lengthMM, heightMM: own[0].heightMM })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  if (paths.length === 0) return null

  const apply = (s: Sizes) => {
    useTabStore.getState().applyTabsMany(paths, s.count, s.lengthMM, s.heightMM, { keepPlaces: true })
    regenerateAffectedMany(ids)
    useFormDefaultsStore.getState().save('tabs', { ...(useFormDefaultsStore.getState().load('tabs') ?? {}), ...s })
  }
  const toggle = (v: boolean) => {
    if (v) apply(sizes)
    else { useTabStore.getState().deleteTabsOf(ids); regenerateAffectedMany(ids) }
  }
  const change = (patch: Partial<Sizes>) => {
    const next = { ...sizes, ...patch }
    setSizes(next)
    if (on) apply(next)
  }

  const own = new Set(ownOpIds)
  const others = operations.filter((o) => !own.has(o.id) && pathIdsOf(o).some((id) => idSet.has(id))).length

  return (
    <div className="space-y-2">
      <div className="text-section uppercase text-tertiary">Tabs</div>
      <CheckRow id="profile-tabs" checked={on} onChange={toggle}
        label="Holding tabs" hint={on ? 'drag a tab on the canvas to move it' : 'keep the part attached to the stock'} />
      {on && (
        <div className="grid grid-cols-3 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-label text-secondary">Count</span>
            <input type="number" min={1} max={32} step={1} value={sizes.count} className={FIELD_CLS}
              onChange={(e) => { const n = Math.round(Number(e.target.value)); if (n >= 1 && n <= 32) change({ count: n }) }} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-label text-secondary">Length</span>
            <LengthInput valueMM={sizes.lengthMM} minMM={0.5} maxMM={100} stepMM={0.5} onChangeMM={(v) => change({ lengthMM: v })} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-label text-secondary">Height</span>
            <LengthInput valueMM={sizes.heightMM} minMM={0.1} maxMM={50} stepMM={0.1} onChangeMM={(v) => change({ heightMM: v })} />
          </label>
        </div>
      )}
      {on && others > 0 && (
        <p className="flex items-start gap-1.5 text-label text-warn">
          <TriangleAlert size={13} className="flex-shrink-0 mt-px" />
          Tabs belong to the path: {others} other operation{others === 1 ? '' : 's'} on {paths.length === 1 ? 'it' : 'these paths'} take{others === 1 ? 's' : ''} them too.
        </p>
      )}
    </div>
  )
}
