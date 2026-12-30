// THE MATERIAL LIBRARY: the Tool library sheet's Materials tab.
//
// Every material stock can be cut from, with the numbers Auto Feeds works from: how hard
// it is to cut (the cutting resistance: the step-down), the chip a 6 mm end mill should take in it, and how fast its
// edge may run before it melts or burns. The built-ins can be edited — Restore default
// puts one back — and the user can add their own, blank or as a copy of another.

import { useMemo, useState } from 'react'
import { Check, CopyPlus, Import, Layers, ListRestart, Plus, RotateCcw, Search, Share, Trash2, User } from 'lucide-react'
import { NumericInput } from '../components/NumericInput'
import { NUMERIC_HINT } from '../components/parseNumeric'
import ConfirmSettingsDialog from '../components/ConfirmSettingsDialog'
import ImportPreviewDialog from '../components/ImportPreviewDialog'
import { exportMaterials, pickSectionFile } from '../io/settingsFile'
import type { SettingsFile } from '../io/settingsMerge'
import { useUIStore } from '../store/uiStore'
import { useToolStore } from '../store/toolStore'
import { useWorkpieceStore, BUILTIN_MATERIALS, MATERIAL_INFO, isBuiltinMaterial, feedFromMM, feedUnit as feedUnitOf, type BuiltinMaterial, type Material, type MaterialKind } from '../store/workpieceStore'
import { useMaterialStore, materialInfo, materialGroups, materialLook, materialColors } from '../store/materialStore'
import { autoFeedsIn } from '../cam/feeds'
import { Button, Segmented, Sheet, cx } from '../ui'
import { LibraryTabs } from './LibraryTabs'
import { Labeled, MaterialSwatch, SideRow, fieldCls, sideBtn, th, thousands } from './libraryParts'

type Filter = 'all' | MaterialKind | 'mine'
const KIND_LABEL: Record<MaterialKind, string> = { wood: 'Wood', plastic: 'Plastic', metal: 'Metal' }
const KINDS: MaterialKind[] = ['wood', 'plastic', 'metal']
// Surface speed in the unit a chart in the user's units gives it: m/min, or feet (SFM).
const FT_PER_M = 3.28084

export default function MaterialLibrarySheet({ onClose }: { onClose: () => void }) {
  const lib = useMaterialStore()
  const units = useWorkpieceStore((s) => s.units)
  const stock = useWorkpieceStore((s) => s.material)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<Material | null>(stock)
  const [restoring, setRestoring] = useState(false)
  const [importing, setImporting] = useState<SettingsFile | null>(null)
  const q = query.trim().toLowerCase()

  const rows = useMemo(() => {
    const list = materialGroups(lib).flatMap((g) => g.materials)
    return list.filter((m) => {
      const info = materialInfo(m, lib)
      if (q) return `${info.label} ${KIND_LABEL[info.kind]}`.toLowerCase().includes(q)
      return filter === 'all' || (filter === 'mine' ? !isBuiltinMaterial(m) : info.kind === filter)
    })
  }, [lib, filter, q])
  const count = (f: Filter) => f === 'all' ? BUILTIN_MATERIALS.length + lib.custom.length
    : f === 'mine' ? lib.custom.length
      : [...BUILTIN_MATERIALS, ...lib.custom.map((m) => m.id)].filter((m) => materialInfo(m, lib).kind === f).length
  const edited = BUILTIN_MATERIALS.filter((m) => lib.overrides[m])
  const selected = selectedId && (isBuiltinMaterial(selectedId) || lib.custom.some((m) => m.id === selectedId)) ? selectedId : null

  const add = () => {
    const id = lib.addMaterial(selected ?? undefined)
    setSelectedId(id)
    setFilter('mine')
    setQuery('')
  }
  const chip = (mm: number) => units === 'in' ? (mm / 25.4).toFixed(4) : mm.toFixed(3)

  const actions = (
    <>
      <label className="flex items-center gap-2 w-[220px] min-w-0 h-9 px-3 rounded-lg bg-app border border-default focus-within:border-strong">
        <Search size={15} className="text-icon flex-shrink-0" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search materials"
          onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery('') } }}
          className="min-w-0 flex-1 bg-transparent text-body text-primary placeholder:text-tertiary focus:outline-none" />
      </label>
      <Button icon={<Import size={15} />} onClick={async () => { const f = await pickSectionFile('materials'); if (f) setImporting(f) }}
        title="Import materials from a .fkset file — added beside yours, never over them">
        Import
      </Button>
      <Button icon={<Plus size={15} />} onClick={add}
        title={selected ? `Add a material of your own, starting as a copy of ${materialInfo(selected, lib).label}` : 'Add a material of your own'}>
        New material
      </Button>
    </>
  )

  return (
    <Sheet open onClose={onClose} title="Library" tabs={<LibraryTabs />} width={1200} actions={actions}
      subtitle="Materials · kept in this browser; a project carries the one it cuts">
      {importing && <ImportPreviewDialog file={importing} sectionKey="materials" onClose={() => setImporting(null)} />}
      {restoring && (
        <ConfirmSettingsDialog title="Restore the built-in materials?" confirmLabel="Restore"
          intro="The built-in materials go back to the numbers FreazyKam ships with. Your own materials are not touched."
          groups={[{ heading: `Restored (${edited.length})`, items: edited.map((m) => `${materialInfo(m, lib).label} → ${MATERIAL_INFO[m].label}`), tone: 'change' }]}
          onClose={() => setRestoring(false)}
          onConfirm={() => {
            useMaterialStore.setState({ overrides: {} })
            useUIStore.getState().showStatus(`Restored ${edited.length} built-in material${edited.length === 1 ? '' : 's'}.`, 'info')
          }} />
      )}

      {/* ── Groups ── */}
      <aside className="w-[200px] max-[899px]:w-[160px] flex-shrink-0 flex flex-col border-r border-subtle bg-app overflow-y-auto">
        <div className="px-4 pt-4 pb-2 text-section uppercase text-tertiary">Materials</div>
        <div className="px-2 space-y-0.5">
          <SideRow on={!q && filter === 'all'} icon={<Layers size={15} className="text-icon" />} label="All" count={count('all')} onClick={() => { setFilter('all'); setQuery('') }} />
          {KINDS.map((k) => (
            <SideRow key={k} on={!q && filter === k} label={KIND_LABEL[k]} count={count(k)} onClick={() => { setFilter(k); setQuery('') }}
              icon={<span className="w-[15px]" />} />
          ))}
          <SideRow on={!q && filter === 'mine'} icon={<User size={15} className="text-icon" />} label="My materials" count={count('mine')}
            onClick={() => { setFilter('mine'); setQuery('') }} title="The materials you added" />
        </div>
        <div className="flex-1" />
        <div className="p-3 space-y-1">
          <button className={sideBtn} disabled={!lib.custom.length && !edited.length} onClick={exportMaterials}
            title={lib.custom.length || edited.length
              ? 'Export your own materials and your edits to the built-ins to a .fkset file, to share or keep'
              : 'Nothing to export: add a material, or edit a built-in, first'}>
            <Share size={15} className="text-icon" /> Export materials
          </button>
          <button className={sideBtn} disabled={!edited.length} onClick={() => setRestoring(true)}
            title={edited.length ? `Put the ${edited.length} edited built-in material${edited.length === 1 ? '' : 's'} back as they ship — shows which first` : 'No built-in material has been edited'}>
            <ListRestart size={15} className="text-icon" /> Restore defaults
          </button>
        </div>
      </aside>

      {/* ── The materials ── */}
      <div className="flex-1 min-w-0 flex flex-col bg-raised">
        <div className="flex-1 min-h-0 overflow-auto px-4 pt-2">
          {rows.length === 0 ? (
            <p className="p-4 text-body text-tertiary">
              {q ? `No material matches "${query.trim()}".` : filter === 'mine' ? 'No materials of your own yet. New material adds one — a copy of the selected material, to change from there.' : 'None here.'}
            </p>
          ) : (
            <table className="w-full table-fixed border-collapse text-body">
              <thead className="sticky top-0 bg-raised z-[1]">
                <tr className="border-b border-subtle">
                  <th className={th} style={{ width: 36 }} />
                  <th className={th}>Name</th>
                  <th className={cx(th, 'max-[1239px]:hidden')} style={{ width: 84 }}>Kind</th>
                  <th className={th} style={{ width: 104 }} title="Cutting resistance: how hard the material is to cut, relative to MDF at 0.8 (oak 1.4, aluminium 2.5). Set from cutting experience, not from a hardness test.">Resistance</th>
                  <th className={cx(th, 'max-[899px]:hidden')} style={{ width: 96 }} title={`Chip load for a 6 mm end mill, ${units} per tooth`}>Chip load</th>
                  <th className={cx(th, 'max-[1239px]:hidden')} style={{ width: 96 }} title="Cutting-speed ceiling">{units === 'in' ? 'Max SFM' : 'Max m/min'}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => {
                  const info = materialInfo(m, lib)
                  const sel = m === selected
                  return (
                    <tr key={m} onClick={() => setSelectedId(m)}
                      className={cx('h-10 cursor-pointer border-b border-subtle',
                        sel ? 'bg-tint-select-bg outline outline-1 -outline-offset-1 outline-tint-select-fg' : 'hover:bg-hover/50')}>
                      <td className="px-2"><MaterialSwatch id={m} /></td>
                      <td className="px-2 truncate text-primary" title={info.label}>
                        {info.label}
                        {m === stock && <span className="ml-2 text-label text-tint-ok-text">current stock</span>}
                        {lib.overrides[m as BuiltinMaterial] && <span className="ml-2 text-label text-tertiary">edited</span>}
                        {!isBuiltinMaterial(m) && <span className="ml-2 text-label text-tertiary">yours</span>}
                      </td>
                      <td className="px-2 text-secondary max-[1239px]:hidden">{KIND_LABEL[info.kind]}</td>
                      <td className="px-2 font-mono text-[12px] tabular-nums text-secondary">{info.hardness.toFixed(2)}</td>
                      <td className="px-2 font-mono text-[12px] tabular-nums text-secondary max-[899px]:hidden">{chip(info.chipLoadMM)}</td>
                      <td className="px-2 font-mono text-[12px] tabular-nums text-secondary max-[1239px]:hidden">
                        {info.maxSurfaceSpeedMMin ? thousands(units === 'in' ? info.maxSurfaceSpeedMMin * FT_PER_M : info.maxSurfaceSpeedMMin) : '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ── The selected material ── */}
      <aside className="w-[320px] flex-shrink-0 border-l border-subtle bg-panel overflow-y-auto">
        {selected ? (
          <MaterialDetail key={selected} id={selected}
            onCopied={(id) => { setSelectedId(id); setFilter('mine') }}
            onDeleted={() => setSelectedId(stock)} />
        ) : (
          <p className="p-5 text-body text-tertiary">Select a material to see and change its numbers.</p>
        )}
      </aside>
    </Sheet>
  )
}

function MaterialDetail({ id, onCopied, onDeleted }: { id: Material; onCopied: (id: string) => void; onDeleted: () => void }) {
  const lib = useMaterialStore()
  const info = materialInfo(id, lib)
  const units = useWorkpieceStore((s) => s.units)
  const ft = useWorkpieceStore((s) => s.feedTime)
  const stock = useWorkpieceStore((s) => s.material)
  const tools = useToolStore((s) => s.tools)
  // Re-read when the machine changes: the example feeds depend on it.
  useWorkpieceStore((s) => `${s.machineRigidity}|${s.maxFeedMmMin}|${s.minSpindleRpm}|${s.maxSpindleRpm}`)
  const builtin = isBuiltinMaterial(id)
  const edited = builtin && !!lib.overrides[id]
  const up = (patch: Parameters<typeof lib.updateMaterial>[1]) => lib.updateMaterial(id, patch)
  const lenUnit = units === 'in' ? 'in' : 'mm'
  const colors = materialColors(id, lib)

  // The user's end mill nearest 6 mm — the size the chip load is given for — as the example.
  const example = useMemo(() => tools.filter((t) => t.type === 'endmill' && t.diameterMM > 0)
    .sort((a, b) => Math.abs(a.diameterMM - 6) - Math.abs(b.diameterMM - 6))[0], [tools])
  const f = example ? autoFeedsIn(example, id) : null
  const fUnit = feedUnitOf(units, ft)

  return (
    <div className="p-5 space-y-4">
      <div>
        <input value={info.label} onChange={(e) => up({ label: e.target.value })} aria-label="Material name"
          onBlur={(e) => { if (!e.target.value.trim()) up({ label: builtin ? MATERIAL_INFO[id].label : 'New material' }) }}
          className="w-full -mx-1 px-1 rounded bg-transparent text-title text-primary focus:outline-none focus:bg-app focus:ring-1 focus:ring-strong" />
        <p className="text-label text-tertiary">
          {builtin ? (edited ? 'Built-in · edited' : 'Built-in') : 'Your own material'}
          {id === stock ? ' · the stock of this project' : ''}
        </p>
      </div>

      <Labeled label="Kind" title="How thin a chip the material tolerates: a plastic melts on a thin chip, a metal needs one">
        <Segmented value={info.kind} onChange={(kind) => up({ kind })}
          options={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))} />
      </Labeled>

      <div className="grid grid-cols-2 gap-3">
        <Labeled label="Cutting resistance" title="Cutting resistance: how hard the material is to cut, relative to MDF at 0.8 (oak 1.4, aluminium 2.5). Set from cutting experience, not from a hardness test. Sets the step-down — higher, shallower passes — and above 1 it lowers the feed too.">
          <NumericInput value={info.hardness} min={0.1} max={10} step={0.05} onChange={(hardness) => up({ hardness })} className={fieldCls} title={NUMERIC_HINT} />
        </Labeled>
        <Labeled label="Chip load (6 mm)" title="The chip per tooth a maker's chart gives for a 6 mm carbide end mill. Auto Feeds scales it for other sizes and tool types.">
          <NumericInput value={units === 'in' ? info.chipLoadMM / 25.4 : info.chipLoadMM} min={units === 'in' ? 0.0001 : 0.001} step={units === 'in' ? 0.0001 : 0.005}
            onChange={(v) => up({ chipLoadMM: units === 'in' ? v * 25.4 : v })} unit={lenUnit} className={fieldCls} title={NUMERIC_HINT} />
        </Labeled>
        <Labeled label="Max surface speed" title="How fast the cutting edge may run before the material melts or burns; caps the spindle speed on bigger bits. Clear it for no limit (most woods).">
          <NumericInput value={info.maxSurfaceSpeedMMin ? (units === 'in' ? info.maxSurfaceSpeedMMin * FT_PER_M : info.maxSurfaceSpeedMMin) : 0}
            isEmpty={!info.maxSurfaceSpeedMMin} placeholder="none"
            onEmpty={() => up({ maxSurfaceSpeedMMin: undefined })} min={1} step={units === 'in' ? 50 : 10}
            onChange={(v) => up({ maxSurfaceSpeedMMin: units === 'in' ? v / FT_PER_M : v })} unit={units === 'in' ? 'SFM' : 'm/min'} className={fieldCls} title={NUMERIC_HINT} />
        </Labeled>
        <Labeled label="Texture" title="Whose grain or finish the 3D view shows the stock with. Drawing only: it never changes how it is cut.">
          <select value={materialLook(id)} onChange={(e) => up({ look: e.target.value as BuiltinMaterial })} className={fieldCls + ' font-sans'}>
            {BUILTIN_MATERIALS.map((m) => <option key={m} value={m}>{m === 'other' ? 'Plain' : MATERIAL_INFO[m].label}</option>)}
          </select>
        </Labeled>
        <Labeled label="Colour" title="The stock's colour, over the texture's own: black MDF, a dyed plywood, red acrylic. Drawing only.">
          <div className="flex items-center gap-2 h-8">
            <input type="color" value={colors.light} onChange={(e) => up({ color: e.target.value })} aria-label="Material colour"
              className="w-10 h-7 p-0.5 rounded-md border border-default bg-app cursor-pointer" />
            {info.color
              ? <button type="button" onClick={() => up({ color: undefined })} className="text-label text-secondary hover:text-primary underline-offset-2 hover:underline">Back to the texture's colour</button>
              : <span className="text-label text-tertiary">The texture's colour</span>}
          </div>
        </Labeled>
      </div>

      {example && f && (
        <div className="rounded-xl border border-subtle px-3 py-2.5 space-y-1">
          <div className="text-section uppercase text-tertiary">With your {example.name}</div>
          <div className="font-mono text-[12px] tabular-nums text-primary">
            {thousands(f.rpm)} rpm · {thousands(feedFromMM(f.xyFeedMmMin, units, ft))} / {thousands(feedFromMM(f.plungeMmMin, units, ft))} {fUnit}
          </div>
          <p className="text-label text-tertiary">What Auto Feeds sets on this machine: speed, feed / plunge.</p>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {id !== stock && (
          <Button size="sm" variant="primary" icon={<Check size={14} />} onClick={() => useWorkpieceStore.getState().setMaterial(id)}
            title="Cut this project's stock from this material">
            Use for this project
          </Button>
        )}
        <Button size="sm" icon={<CopyPlus size={14} />} title="Add a material of your own, starting from this one"
          onClick={() => onCopied(lib.addMaterial(id))}>
          Duplicate
        </Button>
        {edited && (
          <Button size="sm" icon={<RotateCcw size={14} />} onClick={() => lib.resetBuiltin(id)}
            title={`Back to the numbers ${MATERIAL_INFO[id].label} ships with`}>
            Restore default
          </Button>
        )}
        {!builtin && (
          <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} disabled={id === stock}
            title={id === stock ? 'The open project cuts this material — choose another for its stock first' : 'Delete this material'}
            onClick={() => { lib.deleteMaterial(id); onDeleted() }}>
            Delete
          </Button>
        )}
      </div>
    </div>
  )
}
