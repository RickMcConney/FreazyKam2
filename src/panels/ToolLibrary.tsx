// THE TOOL LIBRARY (05 Tool library): one sheet, two uses.
//
// Opened from the top bar it is the library itself: folders and a type filter down the
// left, the tools in the middle, and the selected tool's numbers on the right to edit,
// with what Auto Feeds would cut it at in each material.
//
// Opened from a form's tool picker ("Browse library…") it is the same sheet as a chooser:
// every tool is listed, but only the ones this operation can cut with can be picked — the
// rest are dimmed — and the footer says what chip the picked one would cut, with Cancel
// and Use. Editing a tool there edits the library, as it would from the top bar.

import { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, CircleHelp, CopyPlus, Folder, FolderInput, FolderOpen, FolderPlus, Import, ListRestart, Plus, Search, Share, Trash2, Pencil } from 'lucide-react'
import { openContextMenu, RowMenuButton } from '../ui/contextMenu'
import { NumericInput } from '../components/NumericInput'
import { NUMERIC_HINT } from '../components/parseNumeric'
import { RestoreToolsButton } from '../components/RestoreButtons'
import ToolImportDialog from '../components/ToolImportDialog'
import ConfirmSettingsDialog from '../components/ConfirmSettingsDialog'
import { applyDeleteFolder, exportToolFolder, pickToolFile, planDeleteFolder, type FolderDeletePlan, type ToolFileImport } from '../io/settingsFile'
import { toolIdsOf } from '../io/toolMerge'
import { useUIStore } from '../store/uiStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useToolStore, asToolType, folderNames, folderOf, MY_TOOLS, type Tool, type ToolType, type ToolSortKey } from '../store/toolStore'
import { useWorkpieceStore, toMM, fromMM, feedFromMM, feedToMM, feedStep, feedUnit as feedUnitOf, type Material, type Units } from '../store/workpieceStore'
import { spindleInfo, spindleDialSetting, spindleHasDial } from '../store/spindle'
import { aimChipLoad, autoFeedsIn, feedsForTool, toolChipCeilingMM, CHIP_HEAVY_RATIO, CHIP_RUBBING_RATIO } from '../cam/feeds'
import { TOOL_TYPE_ICON, TOOL_TYPE_LABEL, TYPE_ORDER } from './toolTypes'
import { Button, Menu, Sheet, cx, type MenuItem } from '../ui'
import { helpAttr } from '../help/helpTopics'
import { materialInfo, useMaterialLibrary } from '../store/materialStore'
import { Labeled, fieldCls, th, thousands } from './libraryParts'
import { LibraryTabs } from './LibraryTabs'
import MaterialLibrarySheet from './MaterialLibrary'
import SpindleLibrarySheet from './SpindleLibrary'

export interface ToolChooser {
  /** The tools the operation can cut with: the only ones Use accepts. */
  tools: Tool[]
  value: string
  onPick: (id: string) => void
  /** What the tool is for, for the title: "Choose a tool for V-Carve". */
  purpose?: string
}

const byName = (a: Tool, b: Tool) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
const COMPARE: Record<ToolSortKey, (a: Tool, b: Tool) => number> = {
  name: byName,
  type: (a, b) => (TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type)) || byName(a, b),
  // Two cutters of one nominal size stay grouped by type, so a diameter sort reads as a rack.
  diameter: (a, b) => (a.diameterMM - b.diameterMM) || (TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type)) || byName(a, b),
}

// The materials the feeds table lists, after the stock's own: a softwood, a hardwood, the
// sheet goods and the plastics people cut most.
const FEED_MATERIALS: Material[] = ['pine', 'oak', 'mdf', 'plywood', 'acrylic', 'hdpe', 'aluminum']


export default function ToolLibrarySheet({ open, onClose, chooser }: { open: boolean; onClose: () => void; chooser?: ToolChooser }) {
  const tab = useUIStore((s) => s.libraryTab)
  if (!open) return null
  // Choosing a tool for a form is the Tools tab alone.
  if (!chooser && tab === 'materials') return <MaterialLibrarySheet onClose={onClose} />
  if (!chooser && tab === 'spindles') return <SpindleLibrarySheet onClose={onClose} />
  return <ToolLibrary onClose={onClose} chooser={chooser} />
}

function ToolLibrary({ onClose, chooser }: { onClose: () => void; chooser?: ToolChooser }) {
  useMaterialLibrary()
  const allTools = useToolStore((s) => s.tools)
  const store = useToolStore()
  const units = useWorkpieceStore((s) => s.units)
  const ft = useWorkpieceStore((s) => s.feedTime)
  const material = useWorkpieceStore((s) => s.material)
  const rigidity = useWorkpieceStore((s) => s.machineRigidity)
  const operations = useToolpathStore((s) => s.operations)
  const folders = useMemo(() => folderNames(allTools), [allTools])
  const fmtD = (mm: number) => fromMM(mm, units).toFixed(units === 'in' ? 3 : 2)
  const feedN = (mm: number) => thousands(feedFromMM(mm, units, ft))

  // ── Which tools show ──
  const usable = useMemo(() => chooser ? new Set(chooser.tools.map((t) => t.id)) : null, [chooser])
  const current = chooser ? allTools.find((t) => t.id === chooser.value) : undefined
  // Choosing keeps its own folder and selection, so the library's are as they were after.
  const [pickFolder, setPickFolder] = useState(current ? folderOf(current) : '')
  const [pickSel, setPickSel] = useState<string | null>(chooser?.value ?? null)
  const wantFolder = chooser ? pickFolder : store.openFolder
  const openFolder = wantFolder && folders.includes(wantFolder) ? wantFolder : ''
  const setFolder = (f: string) => { if (chooser) setPickFolder(f); else store.setOpenFolder(f) }
  const selectedId = chooser ? pickSel : store.selectedToolId
  const select = (id: string | null) => { if (chooser) setPickSel(id); else store.selectTool(id) }

  // Choosing starts with only the types the operation can use ticked; the library with all.
  const [types, setTypes] = useState<Set<ToolType>>(() => new Set(chooser ? chooser.tools.map((t) => t.type) : TYPE_ORDER))
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const sortBy = store.sortBy
  const clickSort = (key: ToolSortKey) =>
    store.setSortBy(sortBy?.key !== key ? { key, dir: 'asc' } : sortBy.dir === 'asc' ? { key, dir: 'desc' } : null)

  // A search looks in every folder: finding a bit is the point, not knowing where it is.
  const rows = useMemo(() => {
    const list = allTools.filter((t) => types.has(t.type) && (q
      ? `${t.name} ${folderOf(t)} ${TOOL_TYPE_LABEL[t.type]} ${fmtD(t.diameterMM)}`.toLowerCase().includes(q)
      : folderOf(t) === openFolder))
    const sorted = sortBy ? [...list].sort(COMPARE[sortBy.key]) : list
    // Choosing: the tools that can be picked first, the dimmed ones after them.
    const ordered = sortBy?.dir === 'desc' ? sorted.reverse() : sorted
    return usable ? [...ordered.filter((t) => usable.has(t.id)), ...ordered.filter((t) => !usable.has(t.id))] : ordered
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTools, types, q, openFolder, sortBy, usable, units])
  const dimmed = usable ? rows.filter((t) => !usable.has(t.id)).length : 0
  const selected = allTools.find((t) => t.id === selectedId) ?? null

  const usedBy = useMemo(() => {
    const n = new Map<string, number>()
    for (const op of operations) for (const id of new Set(toolIdsOf(op))) n.set(id, (n.get(id) ?? 0) + 1)
    return n
  }, [operations])

  // ── Dialogs over the sheet ──
  const [importing, setImporting] = useState<ToolFileImport | null>(null)
  const [deleting, setDeleting] = useState<FolderDeletePlan | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  // A tool waiting for the name of the folder it is moving into ("New folder…").
  const [newFolderFor, setNewFolderFor] = useState<string | null>(null)

  const addTool = () => {
    // The new tool goes in the folder shown, as a copy of the selected tool if it is there.
    if (chooser) { useToolStore.setState({ openFolder, selectedToolId: pickSel }) }
    store.addTool()
    if (chooser) setPickSel(useToolStore.getState().selectedToolId)
  }
  const canUse = !!selected && (!usable || usable.has(selected.id))
  const use = (id: string) => { chooser?.onPick(id); onClose() }

  const title = chooser ? `Choose a tool${chooser.purpose ? ` for ${chooser.purpose}` : ''}` : 'Tool library'
  const actions = (
    <>
      <label className="flex items-center gap-2 w-[260px] min-w-0 h-9 px-3 rounded-lg bg-app border border-default focus-within:border-strong">
        <Search size={15} className="text-icon flex-shrink-0" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, size or folder"
          onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery('') } }}
          className="min-w-0 flex-1 bg-transparent text-body text-primary placeholder:text-tertiary focus:outline-none" />
      </label>
      <Button icon={<Import size={15} />} onClick={async () => { const f = await pickToolFile(); if (f) setImporting(f) }}
        title="Import a tool set — a .fkset or a Fusion 360 tool library (.json) — into a folder of its own; your tools are not touched">
        Import
      </Button>
      <Button icon={<Plus size={15} />} onClick={addTool}
        title={selected && folderOf(selected) === openFolder ? `Add a copy of "${selected.name}"` : 'Add a new end mill to this folder'}>
        New tool
      </Button>
    </>
  )

  const footer = chooser ? (
    <>
      <span className="flex-1 min-w-0 truncate text-body text-secondary">{selected && canUse ? chipSentence(selected) : selected ? `${selected.name} cannot cut this operation.` : 'Pick a tool.'}</span>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!canUse} onClick={() => selected && use(selected.id)}>
        {selected && canUse ? `Use ${selected.name}` : 'Use'}
      </Button>
    </>
  ) : undefined

  function chipSentence(t: Tool): string {
    const f = feedsForTool(t)
    if (t.type === 'drill' || f.rpm <= 0) return `${thousands(f.rpm)} rpm, plunging at ${feedN(f.plungeMmMin)} ${feedUnitOf(units, ft)}`
    const chip = f.xyFeedMmMin / (Math.max(1, t.fluteCount) * f.rpm)
    const aim = aimChipLoad(t.type, t.diameterMM, material, rigidity, toolChipCeilingMM(t))
    const band = chip < aim * CHIP_RUBBING_RATIO ? 'too thin — it will rub' : chip < aim * 0.9 ? 'on the light side'
      : chip <= aim * CHIP_HEAVY_RATIO ? 'in the sweet spot' : 'heavy'
    const c = units === 'in' ? `${(chip / 25.4).toFixed(4)} in` : `${chip.toFixed(3)} mm`
    return `Chip load at ${thousands(f.rpm)} rpm and ${feedN(f.xyFeedMmMin)} ${feedUnitOf(units, ft)}: ${c}, ${band} for ${materialInfo(material).label.toLowerCase()}`
  }

  return (
    <Sheet open onClose={onClose} title={chooser ? title : 'Library'} tabs={chooser ? undefined : <LibraryTabs />} width={1200} actions={actions} footer={footer}
      subtitle={chooser ? "Tool library · saved with the project and in this browser" : "Tools · saved with the project and in this browser"}>
      {importing && <ToolImportDialog file={importing} onClose={() => setImporting(null)} />}
      {deleting && (
        <ConfirmSettingsDialog title={`Delete the folder "${deleting.folder}"?`} confirmLabel="Delete folder"
          intro={`Its tools are removed from the library. ${MY_TOOLS} and your other folders are not touched.`}
          groups={[
            { heading: `Deleted (${deleting.removed.length})`, items: deleting.removed.map((t) => t.name), tone: 'remove' },
            { heading: `Kept — the open project cuts with ${deleting.kept.length === 1 ? 'it' : 'them'} (${deleting.kept.length})`, items: deleting.kept.map((t) => t.name), tone: 'keep' },
          ]}
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            const ok = applyDeleteFolder(deleting)
            const kept = deleting.kept.length ? ` — ${deleting.kept.length} the open project cuts with kept` : ''
            useUIStore.getState().showStatus(ok
              ? `Deleted ${deleting.removed.length} tool${deleting.removed.length === 1 ? '' : 's'} from "${deleting.folder}"${kept}.`
              : `"${deleting.folder}" holds every tool in the library — add one to ${MY_TOOLS} before deleting it.`, ok ? 'info' : 'warn')
          }} />
      )}

      {/* ── Folders and types ── */}
      <aside className="w-[200px] max-[899px]:w-[160px] flex-shrink-0 flex flex-col border-r border-subtle bg-app overflow-y-auto">
        <div className="px-4 pt-4 pb-2 text-section uppercase text-tertiary">Folders</div>
        <div className="px-2 space-y-0.5">
          {['', ...folders].map((f) => {
            const isOpen = !q && f === openFolder
            const n = allTools.filter((t) => folderOf(t) === f).length
            if (renaming !== null && f !== '' && f === renaming) return (
              <input key={f} autoFocus defaultValue={f}
                onBlur={(e) => { if (e.target.value.trim()) store.renameFolder(f, e.target.value); setRenaming(null) }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null) }
                }}
                className={fieldCls + ' font-sans'} />
            )
            return (
              <div key={f || '(mine)'} className={cx('group/f flex items-center h-8 rounded-md', isOpen ? 'bg-hover text-primary' : 'text-secondary hover:bg-hover/60')}>
                <button onClick={() => { setFolder(f); setQuery('') }} onDoubleClick={() => { if (f && !chooser) setRenaming(f) }}
                  title={f ? (chooser ? f : `${f} — double-click to rename`) : 'Your own tools'}
                  className={cx('flex-1 min-w-0 flex items-center gap-2 pl-2.5 h-full text-body text-left', isOpen && 'font-medium')}>
                  {isOpen ? <FolderOpen size={15} className="text-icon-strong flex-shrink-0" /> : <Folder size={15} className="text-icon flex-shrink-0" />}
                  <span className="truncate">{f || MY_TOOLS}</span>
                </button>
                {f && !chooser && (
                  <button onClick={() => setRenaming(f)} title={`Rename the folder "${f}"`}
                    className="p-1 touch:hidden rounded text-icon hover:text-primary opacity-0 group-hover/f:opacity-100 focus:opacity-100">
                    <Pencil size={13} />
                  </button>
                )}
                {f && !chooser && (
                  <button onClick={() => setDeleting(planDeleteFolder(f))} title={`Delete the folder "${f}" and its tools`}
                    className="p-1 touch:hidden rounded text-icon hover:text-danger opacity-0 group-hover/f:opacity-100 focus:opacity-100">
                    <Trash2 size={13} />
                  </button>
                )}
                {f && !chooser && isOpen && <RowMenuButton onOpen={(e) => openContextMenu(e, [
                  { label: 'Rename', icon: <Pencil size={14} />, onSelect: () => setRenaming(f) },
                  { label: 'Delete', icon: <Trash2 size={14} />, danger: true, onSelect: () => setDeleting(planDeleteFolder(f)) },
                ], 'Folder')} />}
                <span className="w-7 pr-2.5 text-right font-mono text-label text-tertiary tabular-nums">{n}</span>
              </div>
            )
          })}
          {newFolderFor && (
            <div className="flex items-center gap-2 pl-2.5">
              <FolderPlus size={15} className="text-icon flex-shrink-0" />
              <input autoFocus placeholder="New folder name"
                onBlur={(e) => {
                  const name = e.target.value.trim()
                  const tool = allTools.find((t) => t.id === newFolderFor)
                  if (name && tool) {
                    store.moveToFolder(tool.id, name)
                    useUIStore.getState().showStatus(`Moved "${tool.name}" to ${name}.`, 'info')
                  }
                  setNewFolderFor(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  if (e.key === 'Escape') { e.stopPropagation(); (e.target as HTMLInputElement).value = ''; (e.target as HTMLInputElement).blur() }
                }}
                className={fieldCls + ' font-sans'} />
            </div>
          )}
        </div>

        <div className="px-4 pt-5 pb-2 text-section uppercase text-tertiary">Type</div>
        <div className="px-4 space-y-2">
          {TYPE_ORDER.map((ty) => (
            <label key={ty} className="flex items-center gap-2.5 text-body text-secondary cursor-pointer hover:text-primary">
              <input type="checkbox" checked={types.has(ty)} className="w-3.5 h-3.5 accent-[rgb(var(--text-primary))]"
                onChange={(e) => setTypes((prev) => { const n = new Set(prev); if (e.target.checked) n.add(ty); else n.delete(ty); return n })} />
              {TOOL_TYPE_LABEL[ty]}
            </label>
          ))}
        </div>

        <div className="flex-1" />
        {chooser ? (
          <p className="px-4 pb-4 text-label text-tertiary">Only tools that can cut this operation are selectable.</p>
        ) : (
          <div className="p-3 space-y-1">
            <button onClick={() => exportToolFolder(openFolder)} className="w-full flex items-center gap-2 h-8 px-2.5 rounded-md text-body text-secondary hover:bg-hover hover:text-primary"
              title={`Export the tools in "${openFolder || MY_TOOLS}" to a .fkset file, to share or keep`}>
              <Share size={15} className="text-icon" /> Export folder
            </button>
            <RestoreToolsButton className="w-full flex items-center gap-2 h-8 px-2.5 rounded-md text-body text-secondary hover:bg-hover hover:text-primary"
              title="Put back the tools FreazyKam comes with in My Tools — imported folders are not touched; shows what will be removed and kept first">
              <ListRestart size={15} className="text-icon" /> Restore defaults
            </RestoreToolsButton>
          </div>
        )}
      </aside>

      {/* ── The tools ── */}
      <div className="flex-1 min-w-0 flex flex-col bg-raised" {...helpAttr('tool-library')}>
        <div className="flex-1 min-h-0 overflow-auto px-4 pt-2">
          {rows.length === 0 ? (
            <p className="p-4 text-body text-tertiary">{q ? `No tool matches "${query.trim()}".` : 'No tool of the ticked types in this folder.'}</p>
          ) : (
            // Too narrow for every column: what goes is in the panel beside the list.
            <table className="w-full table-fixed border-collapse text-body">
              <thead className="sticky top-0 bg-raised z-[1]">
                <tr className="border-b border-subtle">
                  <th className={th} style={{ width: 36 }} />
                  <SortTh label="Name" k="name" sortBy={sortBy} onSort={clickSort} />
                  <SortTh label="Type" k="type" sortBy={sortBy} onSort={clickSort} width={112} className="max-[1239px]:hidden" />
                  <SortTh label={`Ø ${units}`} k="diameter" sortBy={sortBy} onSort={clickSort} width={84} />
                  <th className={cx(th, 'max-[1239px]:hidden')} style={{ width: 60 }}>Flutes</th>
                  <th className={cx(th, 'max-[899px]:hidden')} style={{ width: 72 }}>RPM</th>
                  <th className={cx(th, 'max-[899px]:hidden')} style={{ width: 72 }} title={feedUnitOf(units, ft)}>Feed</th>
                  <th className={cx(th, 'max-[1239px]:hidden')} style={{ width: 80 }} title={`Rated chip load, ${units} per tooth`}>Chip load</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => {
                  const off = !!usable && !usable.has(t.id)
                  const sel = t.id === selectedId
                  return (
                    <tr key={t.id}
                      onClick={() => select(sel && !chooser ? null : t.id)}
                      onDoubleClick={() => { if (chooser && !off) use(t.id) }}
                      title={off ? `${t.name} cannot cut this operation` : chooser ? `Double-click to use ${t.name}` : undefined}
                      className={cx('h-10 cursor-pointer border-b border-subtle', off && 'opacity-45',
                        sel ? 'bg-tint-select-bg outline outline-1 -outline-offset-1 outline-tint-select-fg' : 'hover:bg-hover/50')}>
                      <td className="px-2"><img src={TOOL_TYPE_ICON[t.type]} alt="" className="h-5 w-5 object-contain" /></td>
                      <td className="px-2 truncate text-primary" title={t.name}>
                        {t.name}
                        {q && <span className="ml-2 text-label text-tertiary">{folderOf(t) || MY_TOOLS}</span>}
                      </td>
                      <td className="px-2 truncate text-secondary max-[1239px]:hidden">{TOOL_TYPE_LABEL[t.type]}</td>
                      <td className="px-2 font-mono text-[12px] tabular-nums text-primary whitespace-nowrap">{fmtD(t.diameterMM)}{t.type === 'taper' ? ' tip' : ''}</td>
                      <td className="px-2 font-mono text-[12px] tabular-nums text-secondary max-[1239px]:hidden">{t.fluteCount}</td>
                      <td className="px-2 font-mono text-[12px] tabular-nums text-secondary max-[899px]:hidden">{thousands(t.rpm)}</td>
                      <td className="px-2 font-mono text-[12px] tabular-nums text-secondary max-[899px]:hidden">{t.type === 'drill' ? '—' : feedN(t.xyFeedMmMin)}</td>
                      <td className="px-2 font-mono text-[12px] tabular-nums text-secondary max-[1239px]:hidden">
                        {t.type === 'drill' || t.chipLoadMM === undefined ? '—' : units === 'in' ? (t.chipLoadMM / 25.4).toFixed(4) : t.chipLoadMM.toFixed(3)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
        {dimmed > 0 && (
          <div className="flex items-center gap-2 mx-4 mb-4 mt-2 px-3 h-9 rounded-lg bg-app border border-subtle text-body text-secondary">
            <CircleHelp size={15} className="text-icon flex-shrink-0" />
            {dimmed} tool{dimmed === 1 ? ' is' : 's are'} dimmed: {dimmed === 1 ? 'it cannot' : 'they cannot'} cut this operation.
          </div>
        )}
      </div>

      {/* ── The selected tool ── */}
      <aside className="w-[320px] flex-shrink-0 border-l border-subtle bg-panel overflow-y-auto">
        {selected ? (
          <ToolDetail key={selected.id} tool={selected} units={units} usedBy={usedBy.get(selected.id) ?? 0}
            folders={['', ...folders]} canDelete={allTools.length > 1}
            onNewFolder={setNewFolderFor}
            onCopied={(id) => select(id)}
            onDeleted={() => select(null)} />
        ) : (
          <p className="p-5 text-body text-tertiary">Select a tool to see and change its numbers.</p>
        )}
      </aside>
    </Sheet>
  )
}

function SortTh({ label, k, sortBy, onSort, width, className }: {
  label: string; k: ToolSortKey; sortBy: { key: ToolSortKey; dir: 'asc' | 'desc' } | null; onSort: (k: ToolSortKey) => void; width?: number; className?: string
}) {
  const on = sortBy?.key === k
  return (
    <th className={cx(th, 'cursor-pointer hover:text-primary', on && 'text-secondary', className)} style={width ? { width } : undefined}
      onClick={() => onSort(k)} title="Click to sort — a third click returns to the order they were added in">
      {label}
      {on && (sortBy!.dir === 'asc' ? <ChevronUp size={12} className="inline ml-0.5 -mt-0.5" /> : <ChevronDown size={12} className="inline ml-0.5 -mt-0.5" />)}
    </th>
  )
}


function ToolDetail({ tool, units, usedBy, folders, canDelete, onNewFolder, onCopied, onDeleted }: {
  tool: Tool; units: Units; usedBy: number; folders: string[]; canDelete: boolean
  onNewFolder: (id: string) => void; onCopied: (id: string) => void; onDeleted: () => void
}) {
  const { updateTool, deleteTool, copyToMyTools, moveToFolder } = useToolStore()
  const ft = useWorkpieceStore((s) => s.feedTime)
  const material = useWorkpieceStore((s) => s.material)
  const autoFeeds = useWorkpieceStore((s) => s.autoFeedEnabled)
  const spindleType = useWorkpieceStore((s) => s.spindleType)
  const customDialRpm = useWorkpieceStore((s) => s.customDialRpm)
  // Re-read when the machine changes: the per-material feeds depend on it.
  useWorkpieceStore((s) => `${s.machineRigidity}|${s.maxFeedMmMin}|${s.minSpindleRpm}|${s.maxSpindleRpm}`)
  const up = (u: Partial<Omit<Tool, 'id'>>) => updateTool(tool.id, u)
  const lenUnit = units === 'in' ? 'in' : 'mm'
  const fUnit = feedUnitOf(units, ft)
  const angled = tool.type === 'vbit' || tool.type === 'taper'
  const dial = spindleHasDial(spindleType) ? spindleDialSetting(spindleType, tool.rpm, customDialRpm) : null

  const len = (valueMM: number, onMM: (mm: number) => void, minMM: number, stepMM: number, title?: string) => (
    <NumericInput value={fromMM(valueMM, units)} min={fromMM(minMM, units)} step={units === 'in' ? 0.001 : stepMM}
      onChange={(v) => onMM(toMM(v, units))} unit={lenUnit} className={fieldCls} title={title ? `${title} — ${NUMERIC_HINT}` : NUMERIC_HINT} />
  )
  const feed = (valueMM: number, onMM: (mm: number) => void, minMM: number) => (
    <NumericInput value={feedFromMM(valueMM, units, ft)} min={feedFromMM(minMM, units, ft)} step={feedStep(10, units, ft)}
      onChange={(v) => onMM(feedToMM(v, units, ft))} unit={fUnit} className={fieldCls} title={NUMERIC_HINT} />
  )

  const mats = [material, ...FEED_MATERIALS.filter((m) => m !== material)]
  const fmtF = (mm: number) => thousands(feedFromMM(mm, units, ft))

  const moveItems: MenuItem[] = [
    ...folders.filter((f) => f !== folderOf(tool)).map((f) => ({
      label: f || MY_TOOLS, icon: <Folder size={14} />,
      onSelect: () => { moveToFolder(tool.id, f); useUIStore.getState().showStatus(`Moved "${tool.name}" to ${f || MY_TOOLS}.`, 'info') },
    })),
    { kind: 'separator' as const },
    { label: 'New folder…', icon: <FolderPlus size={14} />, onSelect: () => onNewFolder(tool.id) },
  ]

  return (
    <div className="p-5 space-y-4">
      <div>
        <input value={tool.name} onChange={(e) => up({ name: e.target.value })} aria-label="Tool name"
          className="w-full -mx-1 px-1 rounded bg-transparent text-title text-primary focus:outline-none focus:bg-app focus:ring-1 focus:ring-strong" />
        <p className="text-label text-tertiary">{folderOf(tool) || MY_TOOLS} · {usedBy ? `used by ${usedBy} operation${usedBy === 1 ? '' : 's'}` : 'not used in this project'}</p>
      </div>

      <div className="flex items-center justify-center h-[150px] rounded-xl bg-app border border-subtle">
        <img src={TOOL_TYPE_ICON[tool.type]} alt={TOOL_TYPE_LABEL[tool.type]} className="h-24 w-24 object-contain" />
        <div className="ml-4 font-mono text-label text-secondary space-y-1">
          <div>Ø {fromMM(tool.diameterMM, units).toFixed(units === 'in' ? 3 : 2)}{tool.type === 'taper' ? ' tip' : ''}</div>
          {angled && <div>{tool.vbitAngleDeg ?? (tool.type === 'taper' ? 5 : 60)}°{tool.type === 'taper' ? ' / side' : ''}</div>}
          <div className="text-tertiary">max depth {fromMM(tool.maxDepthMM, units).toFixed(units === 'in' ? 3 : 2)}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Labeled label="Type">
          <select value={tool.type} className={fieldCls + ' font-sans'}
            onChange={(e) => up(asToolType(tool, e.target.value as ToolType))}>
            {TYPE_ORDER.map((ty) => <option key={ty} value={ty}>{TOOL_TYPE_LABEL[ty]}</option>)}
          </select>
        </Labeled>
        <Labeled label={tool.type === 'taper' ? 'Tip diameter' : 'Diameter'}>
          {len(tool.diameterMM, (mm) => up({ diameterMM: mm }), 0.1, 0.001, tool.type === 'taper' ? 'Tip diameter — the ball ground on the tip' : undefined)}
        </Labeled>
        {angled && (
          // One field, two conventions, as the two bits are sold: a V-bit by its included
          // angle, a taper by its angle per side.
          <Labeled label={tool.type === 'taper' ? 'Angle per side' : 'Included angle'}>
            <NumericInput value={tool.vbitAngleDeg ?? (tool.type === 'taper' ? 5 : 60)}
              min={tool.type === 'taper' ? 0.5 : 5} max={tool.type === 'taper' ? 60 : 175} step={tool.type === 'taper' ? 1 : 5}
              onChange={(vbitAngleDeg) => up({ vbitAngleDeg })} unit="°" className={fieldCls} title={NUMERIC_HINT} />
          </Labeled>
        )}
        {tool.type === 'bullnose' && (
          <Labeled label="Corner radius" title="0 is a flat end mill, half the Ø a ball nose">
            {len(tool.cornerRadiusMM ?? 0, (mm) => up({ cornerRadiusMM: Math.min(mm, tool.diameterMM / 2) }), 0, 0.5)}
          </Labeled>
        )}
        <Labeled label="Flutes">
          <NumericInput value={tool.fluteCount} min={1} step={1} integer onChange={(fluteCount) => up({ fluteCount })} className={fieldCls} title={NUMERIC_HINT} />
        </Labeled>
        <Labeled label="Max depth">{len(tool.maxDepthMM, (mm) => up({ maxDepthMM: mm }), 0.01, 0.5)}</Labeled>
        <Labeled label={dial !== null ? `RPM · dial ${dial}` : 'RPM'}
          title={dial !== null ? `Speed dial setting on the ${spindleInfo(spindleType).label}, to the half detent` : undefined}>
          <NumericInput value={tool.rpm} min={0} step={100} onChange={(rpm) => up({ rpm })} className={fieldCls} title={NUMERIC_HINT} />
        </Labeled>
        {tool.type !== 'drill' && (
          <Labeled label="Rated chip load"
            title="The maker's chip load per tooth. Auto Feeds never goes above it, and the chip check judges your feed and RPM against it. Clear it for no rating.">
            <NumericInput value={fromMM(tool.chipLoadMM ?? 0, units)} isEmpty={tool.chipLoadMM === undefined} placeholder="—"
              onEmpty={() => up({ chipLoadMM: undefined })} min={0.0001} step={units === 'in' ? 0.0001 : 0.001}
              onChange={(v) => up({ chipLoadMM: toMM(v, units) })} unit={lenUnit} className={fieldCls} title={NUMERIC_HINT} />
          </Labeled>
        )}
        <Labeled label="Feed">{feed(tool.xyFeedMmMin, (mm) => up({ xyFeedMmMin: mm }), 0)}</Labeled>
        <Labeled label="Plunge">{feed(tool.zFeedMmMin, (mm) => up({ zFeedMmMin: mm }), 1)}</Labeled>
      </div>

      {/* What Auto Feeds would cut this tool at, per material, on this machine. Read-only. */}
      <div className="rounded-xl border border-subtle overflow-hidden">
        <div className="flex items-center h-9 px-3 bg-raised text-section uppercase text-tertiary">
          <span className="flex-1">Material</span>
          <span title={fUnit}>Feed / plunge</span>
        </div>
        {mats.map((m) => {
          const f = autoFeedsIn(tool, m)
          return (
            <div key={m} className="flex items-center h-9 px-3 border-t border-subtle text-body">
              <span className={cx('flex-1', m === material ? 'text-primary font-medium' : 'text-secondary')}>
                {materialInfo(m).label}
                {m === material && <span className="ml-2 text-label text-tint-ok-text">current stock</span>}
              </span>
              <span className="font-mono text-[12px] tabular-nums text-primary">{fmtF(f.xyFeedMmMin)} / {fmtF(f.plungeMmMin)}</span>
            </div>
          )
        })}
        <p className="px-3 py-2 border-t border-subtle text-label text-tertiary">
          {autoFeeds ? `As Auto Feeds sets them on this machine, in ${fUnit}.` : `What Auto Feeds would set, in ${fUnit}. It is off: this project cuts with the tool's own feed.`}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Menu trigger={<><FolderInput size={14} /> Move to…</>} items={moveItems} align="left"
          buttonClassName="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-default text-body text-secondary hover:bg-hover hover:text-primary" />
        {folderOf(tool) !== '' && (
          <Button size="sm" icon={<CopyPlus size={14} />} title={`Copy to ${MY_TOOLS} — this folder keeps its own`}
            onClick={() => { const id = copyToMyTools(tool.id); if (id) onCopied(id) }}>
            Copy to {MY_TOOLS}
          </Button>
        )}
        <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} disabled={!canDelete}
          title={canDelete ? 'Delete tool' : 'Cannot delete the last tool'}
          onClick={() => { deleteTool(tool.id); onDeleted() }}>
          Delete
        </Button>
      </div>
    </div>
  )
}
