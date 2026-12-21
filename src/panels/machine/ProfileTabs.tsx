// The Profile form's TABS line: what holds the parts this profile cuts, in one line, and the
// way to change it. Tabs are edited in ONE place, Hold-down's Tabs form (design/HoldDown.tsx):
// this used to be a second editor for the same tabs. Tabs belong to the PATH, so every
// operation that cuts it takes them; adding a profile is when tabs are wanted next, so the
// link opens the Tabs form straight away, on these parts.
import { useTabStore } from '../../store/tabStore'
import { useWorkpieceStore } from '../../store/workpieceStore'
import type { ImportedPath } from '../../store/pathsStore'
import { stripHeldIds } from '../../tools/holdStatus'
import { openHoldDown } from '../../design/openHoldDown'
import { useUIStore } from '../../store/uiStore'

export function ProfileTabs({ paths }: {
  /** The paths the profile cuts. */
  paths: ImportedPath[]
}) {
  const tabs = useTabStore((s) => s.tabs)
  const bridges = useWorkpieceStore((s) => s.bridges)
  if (paths.length === 0) return null
  const ids = paths.map((p) => p.id)
  const idSet = new Set(ids)
  const onPaths = tabs.filter((t) => idSet.has(t.pathId))
  const tabbed = new Set(onPaths.map((t) => t.pathId)).size
  const stripped = bridges ? [...stripHeldIds(bridges)].filter((id) => idSet.has(id)).length : 0
  const n = paths.length
  const parts = (k: number) => `${k} part${k === 1 ? '' : 's'}`

  const summary = onPaths.length > 0
    ? `${onPaths.length} tab${onPaths.length === 1 ? '' : 's'} on ${tabbed === n && n === 1 ? 'the part' : parts(tabbed)}${stripped > 0 ? `, strips on ${parts(stripped)}` : ''}`
    : stripped > 0 ? `Holding strips on ${parts(stripped)}` : 'No tabs'

  return (
    <div className="space-y-1">
      <div className="text-section uppercase text-tertiary">Tabs</div>
      <p className="text-body text-secondary">
        {summary}
        {' · '}
        <button type="button" className="underline hover:text-primary"
          title="Open Hold-down's Tabs form on the parts this profile cuts"
          // On the side the Profile form is on: going on to its tabs does not jump across the screen.
          onClick={() => openHoldDown(onPaths.length === 0 && stripped > 0 ? 'bridges' : 'tabs', ids, useUIStore.getState().formSide)}>
          {onPaths.length > 0 || stripped > 0 ? 'Edit' : 'Add tabs'}
        </button>
      </p>
      {onPaths.length === 0 && stripped === 0 && (
        <p className="text-label text-tertiary">Tabs keep the part attached to the stock on the last pass.</p>
      )}
    </div>
  )
}
