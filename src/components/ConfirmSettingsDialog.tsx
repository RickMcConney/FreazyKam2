import { useEffect } from 'react'
import { exportSettings } from '../io/settingsFile'

export interface ChangeGroup {
  heading: string
  items: string[]
  tone?: 'remove' | 'keep' | 'change'
}

const TONE: Record<NonNullable<ChangeGroup['tone']>, string> = {
  remove: 'text-danger',
  keep: 'text-ok',
  change: 'text-primary',
}

// The confirm before a restore or a replace: these change SETTINGS, which undo does not
// cover, so the dialog says exactly what will be reset, what comes back, what is kept
// and what goes — and offers a backup first. A plan that changes nothing says so and
// offers only Close.
export default function ConfirmSettingsDialog({ title, intro, groups, confirmLabel, onConfirm, onClose }: {
  title: string
  intro?: string
  groups: ChangeGroup[]
  confirmLabel: string
  onConfirm: () => void
  onClose: () => void
}) {
  const shown = groups.filter((g) => g.items.length)
  const changes = shown.some((g) => g.tone !== 'keep')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={onClose}>
      <div className="bg-panel rounded-lg shadow-2xl border border-subtle w-[460px] flex flex-col"
        onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-3 border-b border-subtle">
          <h2 className="text-base font-semibold text-primary">{changes ? title : 'Nothing to change'}</h2>
        </div>

        <div className="px-5 py-4 text-body text-secondary space-y-3 max-h-[60vh] overflow-y-auto">
          {changes && intro && <p>{intro}</p>}
          {!changes && <p>These settings are already as they would be — there is nothing to change.</p>}
          {shown.map((g) => (
            <div key={g.heading}>
              <p className={`font-medium ${TONE[g.tone ?? 'change']}`}>{g.heading}</p>
              <ul className="mt-1 ml-4 list-disc text-secondary">
                {g.items.map((it) => <li key={it}>{it}</li>)}
              </ul>
            </div>
          ))}
          {changes && <p className="text-xs">This can't be undone with Undo. Export a backup first if you might want these back.</p>}
        </div>

        <div className="flex items-center gap-2 px-5 py-3 border-t border-subtle">
          {changes && (
            <button onClick={exportSettings} title="Download every setting as it is now, as a .fkset file you can import to get them back"
              className="px-3 py-1.5 text-body rounded text-tint-select-fg hover:bg-hover transition-colors">
              Export a backup
            </button>
          )}
          <span className="flex-1" />
          <button onClick={onClose} autoFocus
            className="px-3 py-1.5 text-body rounded text-secondary hover:bg-hover transition-colors">
            {changes ? 'Cancel' : 'Close'}
          </button>
          {changes && (
            <button onClick={() => { onConfirm(); onClose() }}
              className="px-3 py-1.5 text-body rounded bg-danger hover:bg-danger text-on-inverse transition-colors">
              {confirmLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
