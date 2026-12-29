// THE SPINDLE LIBRARY: the Tool library sheet's Spindles tab.
//
// The spindles and routers FreazyKam knows: the built-ins (a VFD, a router set by hand,
// and the charted DeWalt and Makita trim routers), read-only, and the user's own, each
// with its speed range and — for a router with a numbered dial — the speed at every
// detent. Which one the machine has is chosen here or in the machine profile; Auto Feeds then keeps to
// its range, and every speed reads as the dial setting to turn to.

import { useState } from 'react'
import { Check, CopyPlus, Cylinder, Import, Minus, Plus, Share, Trash2, User } from 'lucide-react'
import { NumericInput } from '../components/NumericInput'
import { NUMERIC_HINT } from '../components/parseNumeric'
import ImportPreviewDialog from '../components/ImportPreviewDialog'
import { exportSpindles, pickSectionFile } from '../io/settingsFile'
import type { SettingsFile } from '../io/settingsMerge'
import { useUIStore } from '../store/uiStore'
import { neededBy, useMachineLibraryStore } from '../store/machineLibraryStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { BUILTIN_SPINDLES, SPINDLE_INFO, dialValid, isBuiltinSpindle, spindleDialTable, spindleInfo, type BuiltinSpindle, type SpindleType } from '../store/spindle'
import { MAX_DETENTS, MIN_DETENTS, useSpindleStore, type SpindleDef, type SpindleKind } from '../store/spindleStore'
import { Button, Segmented, Sheet, cx } from '../ui'
import { LibraryTabs } from './LibraryTabs'
import { Labeled, SideRow, fieldCls, sideBtn, th, thousands } from './libraryParts'

type Filter = 'all' | 'builtin' | 'mine'
const KIND_LABEL: Record<SpindleKind, string> = { vfd: 'VFD', dial: 'Dial', fixed: 'By hand' }
const KIND_HINT: Record<SpindleKind, string> = {
  vfd: 'The controller sets the speed from the program (M3 S…).',
  dial: 'Set by hand on a numbered dial: every speed reads as the dial setting to turn to.',
  fixed: 'Set by hand with no numbers to go by: Auto Feeds keeps to its range.',
}
// The built-ins as the machine profile lists them. 'custom' is the spindle library's forerunner: App
// moves one into the library on start, so it is only listed while it is still in use.
const builtinsShown = (inUse: SpindleType) => BUILTIN_SPINDLES.filter((t) => t !== 'custom' || inUse === 'custom')

/** The spindle in use, and a way to the library — for the post-processor sheet's header. */
export function SpindleLink() {
  const type = useWorkpieceStore((s) => s.spindleType)
  useSpindleStore((s) => s.spindles)
  return (
    <button type="button" onClick={() => useUIStore.getState().openLibrary('spindles')}
      title="The spindle this machine has: its speed range, and the dial of a router set by hand. Opens the spindle library."
      className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-default text-body text-secondary hover:bg-hover hover:text-primary">
      <Cylinder size={15} className="text-icon" />
      <span className="max-w-[220px] truncate">{spindleInfo(type).label}</span>
      <span className="text-tint-select-fg">Spindles…</span>
    </button>
  )
}

export default function SpindleLibrarySheet({ onClose }: { onClose: () => void }) {
  const spindles = useSpindleStore((s) => s.spindles)
  const inUse = useWorkpieceStore((s) => s.spindleType)
  const [filter, setFilter] = useState<Filter>('all')
  const [selectedId, setSelectedId] = useState<SpindleType>(inUse)
  const [importing, setImporting] = useState<SettingsFile | null>(null)
  const builtins = builtinsShown(inUse)
  const rows: SpindleType[] = [
    ...(filter !== 'mine' ? builtins : []),
    ...(filter !== 'builtin' ? spindles.map((d) => d.id) : []),
  ]
  const selected = isBuiltinSpindle(selectedId) || spindles.some((d) => d.id === selectedId) ? selectedId : null

  const add = () => { setSelectedId(useSpindleStore.getState().addSpindle()); setFilter('mine') }

  return (
    <Sheet open onClose={onClose} title="Library" tabs={<LibraryTabs />} width={1200}
      subtitle="Spindles · kept in this browser; the one in use is a machine setting"
      actions={
        <>
          <Button icon={<Import size={15} />} onClick={async () => { const f = await pickSectionFile('spindles'); if (f) setImporting(f) }}
            title="Import spindles from a .fkset file — added beside yours, never over them">
            Import
          </Button>
          <Button icon={<Plus size={15} />} onClick={add} title="Add a spindle or router of your own">New spindle</Button>
        </>
      }>
      {importing && <ImportPreviewDialog file={importing} sectionKey="spindles" onClose={() => setImporting(null)} />}
      {/* ── Groups ── */}
      <aside className="w-[200px] max-[899px]:w-[160px] flex-shrink-0 flex flex-col border-r border-subtle bg-app overflow-y-auto">
        <div className="px-4 pt-4 pb-2 text-section uppercase text-tertiary">Spindles</div>
        <div className="px-2 space-y-0.5">
          <SideRow on={filter === 'all'} icon={<Cylinder size={15} className="text-icon" />} label="All" count={builtins.length + spindles.length} onClick={() => setFilter('all')} />
          <SideRow on={filter === 'builtin'} icon={<span className="w-[15px]" />} label="Built-in" count={builtins.length} onClick={() => setFilter('builtin')} />
          <SideRow on={filter === 'mine'} icon={<User size={15} className="text-icon" />} label="My spindles" count={spindles.length} onClick={() => setFilter('mine')}
            title="The spindles and routers you added" />
        </div>
        <div className="flex-1" />
        <p className="p-4 text-label text-tertiary">
          A router whose speeds differ from its chart: duplicate it and type the speeds you measured.
        </p>
        <div className="p-3 pt-0">
          <button className={sideBtn} disabled={!spindles.length} onClick={exportSpindles}
            title={spindles.length ? 'Export your own spindles to a .fkset file, to share or keep' : 'Nothing to export: add a spindle, or duplicate a built-in, first'}>
            <Share size={15} className="text-icon" /> Export spindles
          </button>
        </div>
      </aside>

      {/* ── The spindles ── */}
      <div className="flex-1 min-w-0 flex flex-col bg-raised">
        <div className="flex-1 min-h-0 overflow-auto px-4 pt-2">
          {rows.length === 0 ? (
            <p className="p-4 text-body text-tertiary">No spindles of your own yet. New spindle adds one; Duplicate starts from a built-in.</p>
          ) : (
            <table className="w-full table-fixed border-collapse text-body">
              <thead className="sticky top-0 bg-raised z-[1]">
                <tr className="border-b border-subtle">
                  <th className={th} style={{ width: 36 }} />
                  <th className={th}>Name</th>
                  <th className={th} style={{ width: 96 }}>Speed set</th>
                  <th className={cx(th, 'max-[899px]:hidden')} style={{ width: 150 }}>Range rpm</th>
                  <th className={cx(th, 'max-[1239px]:hidden')} style={{ width: 76 }}>Detents</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => {
                  const info = spindleInfo(t)
                  const def = spindles.find((d) => d.id === t)
                  const table = spindleDialTable(t, useWorkpieceStore.getState().customDialRpm)
                  const range = table ? [table[0].rpm, table[table.length - 1].rpm] : def ? [def.minRpm, def.maxRpm] : null
                  const sel = t === selected
                  return (
                    <tr key={t} onClick={() => setSelectedId(t)}
                      className={cx('h-10 cursor-pointer border-b border-subtle',
                        sel ? 'bg-tint-select-bg outline outline-1 -outline-offset-1 outline-tint-select-fg' : 'hover:bg-hover/50')}>
                      <td className="px-2"><Cylinder size={15} className="text-icon" /></td>
                      <td className="px-2 truncate text-primary" title={info.label}>
                        {info.label}
                        {t === inUse && <span className="ml-2 text-label text-tint-ok-text">in use</span>}
                        {def && <span className="ml-2 text-label text-tertiary">yours</span>}
                      </td>
                      <td className="px-2 text-secondary">{KIND_LABEL[info.kind]}</td>
                      <td className="px-2 font-mono text-[12px] tabular-nums text-secondary max-[899px]:hidden">
                        {range ? `${thousands(range[0])} – ${thousands(range[1])}` : 'as in the machine profile'}
                      </td>
                      <td className="px-2 font-mono text-[12px] tabular-nums text-secondary max-[1239px]:hidden">
                        {info.kind === 'dial' ? (def?.dialRpm?.length ?? table?.length ?? '—') : '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ── The selected spindle ── */}
      <aside className="w-[320px] flex-shrink-0 border-l border-subtle bg-panel overflow-y-auto">
        {selected ? (
          <SpindleDetail key={selected} id={selected}
            onCopied={(id) => { setSelectedId(id); setFilter('mine') }}
            onDeleted={() => setSelectedId(inUse)} />
        ) : (
          <p className="p-5 text-body text-tertiary">Select a spindle to see its speeds.</p>
        )}
      </aside>
    </Sheet>
  )
}

/** A built-in as a library spindle to start from: its chart, or the range set in the machine profile. */
function builtinAsDef(t: BuiltinSpindle): Omit<SpindleDef, 'id'> {
  const w = useWorkpieceStore.getState()
  const info = SPINDLE_INFO[t]
  const table = spindleDialTable(t, w.customDialRpm)
  if (table) {
    const dialRpm = table.map((d) => d.rpm)
    return { name: info.label, kind: 'dial', minRpm: dialRpm[0], maxRpm: dialRpm[dialRpm.length - 1], dialRpm }
  }
  return { name: info.label, kind: info.kind === 'dial' ? 'fixed' : info.kind, minRpm: w.minSpindleRpm, maxRpm: w.maxSpindleRpm }
}

function SpindleDetail({ id, onCopied, onDeleted }: { id: SpindleType; onCopied: (id: string) => void; onDeleted: () => void }) {
  const lib = useSpindleStore()
  const inUse = useWorkpieceStore((s) => s.spindleType)
  const customDialRpm = useWorkpieceStore((s) => s.customDialRpm)
  const def = lib.spindles.find((d) => d.id === id)
  const elsewhere = useMachineLibraryStore((s) => neededBy({ spindle: id }, s))
  const info = spindleInfo(id)
  const table = spindleDialTable(id, customDialRpm)
  const up = (patch: Partial<Omit<SpindleDef, 'id'>>) => def && lib.updateSpindle(def.id, patch)
  const use = () => {
    useWorkpieceStore.getState().setSpindleType(id)
    useUIStore.getState().showStatus(`This machine now runs the ${info.label}.`, 'info')
  }
  const duplicate = () => onCopied(lib.addSpindle(def ?? builtinAsDef(id as BuiltinSpindle)))

  return (
    <div className="p-5 space-y-4">
      <div>
        {def ? (
          <input value={def.name} onChange={(e) => up({ name: e.target.value })} aria-label="Spindle name"
            onBlur={(e) => { if (!e.target.value.trim()) up({ name: 'Spindle' }) }}
            className="w-full -mx-1 px-1 rounded bg-transparent text-title text-primary focus:outline-none focus:bg-app focus:ring-1 focus:ring-strong" />
        ) : (
          <h3 className="text-title text-primary">{info.label}</h3>
        )}
        <p className="text-label text-tertiary">
          {def ? 'Your own spindle' : 'Built-in · duplicate it to change its numbers'}
          {id === inUse ? ' · in use on this machine' : ''}
        </p>
      </div>

      <Labeled label="Speed is set">
        {def ? (
          <Segmented value={def.kind} onChange={(kind) => up({ kind })}
            options={(['vfd', 'dial', 'fixed'] as const).map((k) => ({ value: k, label: KIND_LABEL[k] }))} />
        ) : (
          <span className="text-body text-primary">{KIND_LABEL[info.kind]}</span>
        )}
      </Labeled>
      <p className="-mt-2 text-label text-tertiary">{KIND_HINT[info.kind]}</p>

      {def && def.kind !== 'dial' && (
        <div className="grid grid-cols-2 gap-3">
          <Labeled label="Min speed">
            <NumericInput value={def.minRpm} min={100} step={1000} integer unit="rpm" className={fieldCls} title={NUMERIC_HINT}
              onChange={(v) => up({ minRpm: v, maxRpm: Math.max(v, def.maxRpm) })} />
          </Labeled>
          <Labeled label="Max speed">
            <NumericInput value={def.maxRpm} min={100} step={1000} integer unit="rpm" className={fieldCls} title={NUMERIC_HINT}
              onChange={(v) => up({ maxRpm: v, minRpm: Math.min(v, def.minRpm) })} />
          </Labeled>
        </div>
      )}

      {def?.kind === 'dial' && def.dialRpm && (
        <div className="space-y-2">
          <div className="flex items-center">
            <span className="flex-1 text-label text-secondary">Speed at each dial setting</span>
            <button type="button" disabled={def.dialRpm.length <= MIN_DETENTS} title="Remove the last detent"
              onClick={() => up({ dialRpm: def.dialRpm!.slice(0, -1) })}
              className="p-1 rounded text-icon hover:text-primary hover:bg-hover disabled:opacity-30 disabled:pointer-events-none"><Minus size={14} /></button>
            <button type="button" disabled={def.dialRpm.length >= MAX_DETENTS} title="Add a detent after the last"
              onClick={() => { const r = def.dialRpm!; up({ dialRpm: [...r, r[r.length - 1] + 2000] }) }}
              className="p-1 rounded text-icon hover:text-primary hover:bg-hover disabled:opacity-30 disabled:pointer-events-none"><Plus size={14} /></button>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            {def.dialRpm.map((rpm, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="w-5 text-right font-mono text-label text-tertiary">{i + 1}</span>
                <NumericInput value={rpm} min={100} step={500} integer className={fieldCls} title={`RPM at dial ${i + 1} — ${NUMERIC_HINT}`}
                  onChange={(v) => up({ dialRpm: def.dialRpm!.map((r, j) => (j === i ? v : r)) })} />
              </div>
            ))}
          </div>
          {!dialValid(def.dialRpm) && (
            <p className="text-label text-warn">Each setting must be faster than the one before it. Dial settings are not shown until it is.</p>
          )}
          <p className="text-label text-tertiary">From the speed chart in its manual. Auto Feeds keeps to dial 1 – {def.dialRpm.length}.</p>
        </div>
      )}

      {!def && (
        table ? (
          <div className="rounded-xl border border-subtle overflow-hidden">
            <div className="flex items-center h-9 px-3 bg-raised text-section uppercase text-tertiary">
              <span className="flex-1">Dial</span><span>rpm</span>
            </div>
            {table.map((d) => (
              <div key={d.setting} className="flex items-center h-8 px-3 border-t border-subtle font-mono text-[12px] tabular-nums">
                <span className="flex-1 text-secondary">{d.setting}</span>
                <span className="text-primary">{thousands(d.rpm)}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-body text-secondary">Its speed range is the one set in the machine profile.</p>
        )
      )}

      <div className="flex flex-wrap gap-2">
        {id !== inUse && (
          <Button size="sm" variant="primary" icon={<Check size={14} />} onClick={use} title="The spindle this machine has">
            Use on this machine
          </Button>
        )}
        <Button size="sm" icon={<CopyPlus size={14} />} onClick={duplicate} title="Add a spindle of your own, starting from this one">
          Duplicate
        </Button>
        {def && (
          <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} disabled={id === inUse || !!elsewhere}
            title={id === inUse ? 'This machine runs it — choose another spindle first' : elsewhere ? `In use on ${elsewhere}` : 'Delete this spindle'}
            onClick={() => { lib.deleteSpindle(def.id); onDeleted() }}>
            Delete
          </Button>
        )}
      </div>
    </div>
  )
}
