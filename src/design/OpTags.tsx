// The small tags on an object row (01 Design › Objects): which toolpaths cut it, in their
// colour, and how many holding tabs it carries. A tag opens its toolpath; the tab count opens
// Hold-down's Tabs form on the object.
import { useMemo } from 'react'
import { useToolpathStore, batchOf, pathIdsOf, type AnyOperation } from '../store/toolpathStore'
import { useTabStore } from '../store/tabStore'
import { usePathsStore } from '../store/pathsStore'
import { useUIStore, formMayClose } from '../store/uiStore'
import { opColor, OP_TYPE_COLORS } from '../colors'
import { HOLD_DOWN_ICONS, OpGlyph } from '../icons/registry'
import { openHoldDown } from './openHoldDown'
import { selectionHold } from './selectionHold'
import { useWorkpieceStore } from '../store/workpieceStore'
import { cx } from '../ui'

export const OP_TYPE_LABEL: Record<string, string> = {
  profile: 'Profile', pocket: 'Pocket', drill: 'Drill', vcarve: 'V-Carve', surface: 'Surface',
  inlay: 'Inlay', profile3d: '3D Profile', rotary3d: 'Rotary Carve', trochoidal: 'Trochoidal', fluting: 'Fluting',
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

/** Open an operation in the panel on the right, with what it cuts selected (as a program row does).
 *  A changed form asks first; kept, nothing changes, the selection it works on included. */
export function openOperation(op: AnyOperation) {
  if (!formMayClose()) return
  const ui = useUIStore.getState()
  // Simulate has a form host too (beside the player), so the form opens where you are.
  if (ui.step === 'machine') ui.setStep('design')
  // The whole BATCH's paths, as a program row selects them: the form edits every operation
  // one Generate made, and the forms read their path list back out of the selection, where
  // one member's paths would read as "the others were taken away" (and Regenerate would).
  const live = new Set(usePathsStore.getState().paths.map((p) => p.id))
  const ids = [...new Set(batchOf(op, useToolpathStore.getState().operations).flatMap(pathIdsOf))].filter((id) => live.has(id))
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
 * The top of the start panel's Properties: which toolpaths cut the selection, and what holds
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
  // One button for each way the parts are held: a selection can be part tabs, part strips.
  const btns = !hold ? [] : [
    hold.loose > 0 && { key: 'loose', label: hold.free > 1 ? `${hold.loose} not held` : 'Not held', warn: true, open: () => openHoldDown(undefined, ids),
      title: 'A through cut sets this free and nothing holds it: add tabs or holding strips (Hold-down)' },
    hold.tabs > 0 && { key: 'tabs', label: `Tabs · ${hold.tabs}`, warn: false, open: () => openHoldDown('tabs', ids), title: 'Edit the holding tabs (Hold-down → Tabs)' },
    hold.strips > 0 && { key: 'bridges', label: hold.free > 1 ? `Strips · ${hold.strips}` : 'Strips', warn: false, open: () => openHoldDown('bridges', ids),
      title: 'Held by holding strips: edit them (Hold-down → Holding strips)' },
  ].filter((x): x is Exclude<typeof x, false> => !!x)
  return (
    <div className="px-3 py-2 space-y-1.5 border-b border-subtle">
      <div className="flex items-center gap-2 min-h-7">
        <span className="w-14 text-label text-tertiary flex-shrink-0">{cut ? 'Cut by' : 'Not cut'}</span>
        <span className="flex-1 min-w-0 flex">{cut ? <OpTags ids={ids} byPath={byPath} selected noTabs /> : <span className="text-label text-tertiary">no toolpath yet</span>}</span>
      </div>
      {btns.length > 0 && (
        <div className="flex items-start gap-2">
          <span className="w-14 h-7 flex items-center text-label text-tertiary flex-shrink-0">Held by</span>
          <span className="flex-1 min-w-0 flex flex-wrap gap-1">
            {btns.map((b) => {
              const Icon = HOLD_DOWN_ICONS[b.key === 'bridges' ? 'bridges' : 'tabs']
              return (
                <button key={b.key} type="button" onClick={b.open} title={b.title}
                  className={cx('inline-flex items-center gap-1.5 h-7 px-2 rounded-md text-body whitespace-nowrap hover:brightness-125',
                    b.warn ? 'bg-tint-warn-bg text-tint-warn-fg' : 'bg-hover text-primary')}>
                  <Icon size={13} style={{ color: b.warn ? 'currentColor' : OP_TYPE_COLORS.tabs }} />{b.label}
                </button>
              )
            })}
          </span>
        </div>
      )}
    </div>
  )
}
