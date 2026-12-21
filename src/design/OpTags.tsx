// The small tags on an object row (01 Design › Objects): which toolpaths cut it, in their
// colour, and how many holding tabs it carries. A tag opens its toolpath; the tab count opens
// Hold-down's Tabs form on the object.
import { useMemo } from 'react'
import { useToolpathStore, pathIdsOf, type AnyOperation } from '../store/toolpathStore'
import { useTabStore } from '../store/tabStore'
import { usePathsStore } from '../store/pathsStore'
import { useUIStore } from '../store/uiStore'
import { opColor, OP_TYPE_COLORS } from '../colors'
import { OpGlyph } from '../icons/registry'
import { openHoldDown } from './openHoldDown'
import { selectionHold } from './selectionHold'
import { useWorkpieceStore } from '../store/workpieceStore'
import { cx } from '../ui'

export const OP_TYPE_LABEL: Record<string, string> = {
  profile: 'Profile', pocket: 'Pocket', drill: 'Drill', vcarve: 'V-Carve', surface: 'Surface',
  inlay: 'Inlay', profile3d: '3D Profile', trochoidal: 'Trochoidal', fluting: 'Fluting',
  photovcarve: 'Photo V-Carve', gcode: 'G-code',
}

/** Operations by the path ids they cut. */
export function useOpsByPath(): Map<string, AnyOperation[]> {
  const operations = useToolpathStore((s) => s.operations)
  return useMemo(() => {
    const m = new Map<string, AnyOperation[]>()
    for (const op of operations) for (const id of pathIdsOf(op)) {
      const list = m.get(id)
      if (list) { if (!list.includes(op)) list.push(op) } else m.set(id, [op])
    }
    return m
  }, [operations])
}

/** Open an operation in the panel on the right, with what it cuts selected (as a program row does). */
export function openOperation(op: AnyOperation) {
  const ui = useUIStore.getState()
  if (ui.step !== 'design') ui.setStep('design')
  const live = new Set(usePathsStore.getState().paths.map((p) => p.id))
  const ids = pathIdsOf(op).filter((id) => live.has(id))
  if (ids.length) usePathsStore.getState().setSelectedIds(ids)
  ui.closeDrawPanels()
  ui.setRequestEditOpId(op.id)
}

export function OpTags({ ids, byPath, selected, noTabs }: { ids: string[]; byPath: Map<string, AnyOperation[]>; selected?: boolean; noTabs?: boolean }) {
  const counted = useTabStore((s) => s.tabs.reduce((n, t) => n + (ids.includes(t.pathId) ? 1 : 0), 0))
  const tabCount = noTabs ? 0 : counted
  const ops: AnyOperation[] = []
  for (const id of ids) for (const op of byPath.get(id) ?? []) if (!ops.includes(op)) ops.push(op)
  // One tag per type: three profiles on a sign are "Profile", not three tags.
  const byType = new Map<string, AnyOperation>()
  for (const op of ops) if (!byType.has(op.type)) byType.set(op.type, op)
  const shown = [...byType.values()].slice(0, 2)
  const more = byType.size - shown.length
  if (!shown.length && !tabCount) return null
  return (
    <span className="flex items-center gap-1 flex-shrink-0">
      {shown.map((op) => {
        const c = opColor(op)
        return (
          <button key={op.id} type="button" title={`${op.name} — open`}
            onClick={(e) => { e.stopPropagation(); openOperation(op) }}
            className="inline-flex items-center gap-1.5 h-5 px-1.5 rounded text-label whitespace-nowrap hover:brightness-125"
            style={selected
              ? { color: c, backgroundColor: `color-mix(in srgb, ${c} 16%, transparent)` }
              : { backgroundColor: 'rgb(var(--bg-raised))', color: 'rgb(var(--text-secondary))' }}>
            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: c }} />
            {OP_TYPE_LABEL[op.type] ?? op.type}
          </button>
        )
      })}
      {more > 0 && <span className="text-label text-tertiary">+{more}</span>}
      {tabCount > 0 && (
        <button type="button" title={`${tabCount} holding tab${tabCount === 1 ? '' : 's'} — edit in Hold-down`}
          onClick={(e) => { e.stopPropagation(); openHoldDown('tabs', ids) }}
          className="inline-flex items-center gap-1 h-5 px-1.5 rounded text-label bg-raised text-secondary hover:text-primary">
          <OpGlyph type="tabs" color={OP_TYPE_COLORS.tabs} size={10} />{tabCount}
        </button>
      )}
    </span>
  )
}

/**
 * The top of the canvas card's Properties: which toolpaths cut the selection, and what holds
 * it as a button of its own — "Tabs · 4", "Strips", or "Not held" on a part a through cut sets
 * free with nothing holding it — so Hold-down is one click from a part picked on the canvas.
 */
export function SelectionCuts() {
  const ids = usePathsStore((s) => s.selectedIds)
  const byPath = useOpsByPath()
  // Re-read when what holds a part changes; selectionHold reads the stores itself.
  useTabStore((s) => s.tabs)
  useWorkpieceStore((s) => `${s.thicknessMM}|${s.bridges?.lines.length ?? 0}`)
  usePathsStore((s) => s.paths)
  const hold = selectionHold(ids)
  const cut = ids.some((id) => byPath.has(id))
  if (!cut && !hold) return null
  const btn = !hold ? null
    : hold.loose ? { label: hold.free > 1 ? `${hold.loose} not held` : 'Not held', warn: true, open: () => openHoldDown(undefined, ids),
      title: 'A through cut sets this free and nothing holds it: add tabs or holding strips (Hold-down)' }
      : hold.tabs ? { label: `Tabs · ${hold.tabs}`, warn: false, open: () => openHoldDown('tabs', ids), title: 'Edit the holding tabs (Hold-down → Tabs)' }
        : hold.strips ? { label: 'Strips', warn: false, open: () => openHoldDown('bridges', ids), title: 'Held by holding strips: edit them (Hold-down → Holding strips)' }
          : null
  return (
    <div className="flex items-center gap-2 px-3 py-2 border-b border-subtle">
      <span className="text-label text-tertiary flex-shrink-0">{cut ? 'Cut by' : 'Not cut yet'}</span>
      <span className="flex-1 min-w-0 flex"><OpTags ids={ids} byPath={byPath} selected noTabs /></span>
      {btn && (
        <button type="button" onClick={btn.open} title={btn.title}
          className={cx('flex-shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-body hover:brightness-125',
            btn.warn ? 'bg-tint-warn-bg text-tint-warn-fg' : 'bg-hover text-primary')}>
          <OpGlyph type="tabs" color={btn.warn ? 'currentColor' : OP_TYPE_COLORS.tabs} size={11} />{btn.label}
        </button>
      )}
    </div>
  )
}
