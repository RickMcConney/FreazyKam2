// HOLD-DOWN: how the job is held while it is cut. Tabs and holding strips are rows of the tool
// list's Hold-down group (design/AddToolpaths `HOLD_DOWN`); the Job settings' Hold-down section
// shows this list under them: every part a cut sets free, and what holds it
// (tools/holdStatus). A part held by nothing is the line that matters — the cutter throws it
// on the last pass, or it shifts into the bit — so it is amber here and a preflight warning
// too. A row opens what holds that part, or the Tabs form on it when nothing does.
import { useMemo } from 'react'
import { usePathsStore } from '../store/pathsStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useTabStore } from '../store/tabStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { holdStatus, stripHeldIds, type PartHold } from '../tools/holdStatus'
import { openHoldDown } from './openHoldDown'
import { openProjectSettings } from './openProjectSettings'
import { cx } from '../ui'

function heldText(h: PartHold): string {
  if (h.heldBy === 'tabs') return `${h.tabs} tab${h.tabs === 1 ? '' : 's'}`
  if (h.heldBy === 'strips') return 'strips'
  return 'nothing — comes loose'
}

export function HoldStatusList() {
  const paths = usePathsStore((s) => s.paths)
  const operations = useToolpathStore((s) => s.operations)
  const tabs = useTabStore((s) => s.tabs)
  const bridges = useWorkpieceStore((s) => s.bridges)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const parts = useMemo(() => holdStatus(paths, operations, thicknessMM, tabs, stripHeldIds(bridges)),
    [paths, operations, thicknessMM, tabs, bridges])
  const loose = parts.filter((h) => h.heldBy === 'none').length

  return (
    <div className="mt-4 space-y-1.5" aria-label="Parts cut free">
      <div className="flex items-baseline gap-2">
        <span className="text-section uppercase text-tertiary">Parts cut free</span>
        <span className="flex-1" />
        {parts.length > 0 && (
          <span className={cx('text-label', loose > 0 ? 'text-warn' : 'text-tertiary')}>
            {loose > 0 ? `${loose} of ${parts.length} not held` : `all ${parts.length} held`}
          </span>
        )}
      </div>
      {parts.length === 0 ? (
        <p className="text-label text-tertiary">
          None yet. A profile that cuts through the stock lists its part here, with what holds it.
        </p>
      ) : (
        <ul className="space-y-0.5">
          {parts.map((h) => (
            <li key={h.path.id}>
              <button type="button"
                title={h.heldBy === 'strips' ? `${h.path.name}: edit the holding strips` : `${h.path.name}: ${h.heldBy === 'tabs' ? 'edit its tabs' : 'add tabs'}`}
                onClick={() => openHoldDown(h.heldBy === 'strips' ? 'bridges' : 'tabs', [h.path.id])}
                className="w-full h-7 flex items-center gap-2 px-2 rounded-md text-left hover:bg-hover">
                <span className={cx('w-1.5 h-1.5 rounded-full flex-shrink-0', h.heldBy === 'none' ? 'bg-warn' : 'bg-ok')} />
                <span className="text-label text-primary truncate flex-1 min-w-0">{h.path.name}</span>
                <span className={cx('text-label whitespace-nowrap', h.heldBy === 'none' ? 'text-warn' : 'text-secondary')}>{heldText(h)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-label text-tertiary pt-2">
        Hold-down is part of the{' '}
        <button type="button" className="text-tint-select-fg hover:underline" onClick={openProjectSettings}>Job</button>,
        with the safe height and Auto Feeds.
      </p>
    </div>
  )
}
