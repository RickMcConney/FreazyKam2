// The DOCUMENT list: paths, their visibility and their SVG import groups.
//
// Toolpaths are its sibling view in the same sidebar tab (panels/ToolpathsPanel.tsx),
// which shows them in true program order. They once lived in the bottom half of this
// panel, grouped by tool id regardless of their actual order — so a list running A, B, A
// drew two tidy groups while the machine performed three tool changes.
//
// On a MULTI-SHEET drawing the list is folders, one per sheet (cam/sheets), as the
// Toolpaths list is: each path under the sheet it LIES on, so a group spread over two
// sheets by a nest shows under both, with its members on each. One sheet: no sheet folders.
//
// Hovering a row or any folder lights its paths up on the canvas (`uiStore.hoverPathIds`,
// HoverHighlightLayer). The pencil renames a path or a top-level folder in place
// (tools/renamePaths — a path's toolpaths are renamed with it).
import { useEffect, useLayoutEffect, useRef, useState, useMemo, createContext, useContext } from 'react'
import { ICON } from '../theme'
import { Eye, EyeOff, Trash2, Layers, ChevronRight, ChevronDown, FolderOpen, Folder, Image, Box, Pencil, SlidersHorizontal } from 'lucide-react'
import { usePathsStore, groupKeyOf, outerGroupOf, type ImportedPath } from '../store/pathsStore'
import { useUIStore } from '../store/uiStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { cellKey, sameCell, type Cell } from '../cam/sheets'
import { pathCell, sheetName, useActiveSheet } from '../canvas/useSheets'
import { renamePath, renameGroup } from '../tools/renamePaths'
import { OpTags, useOpsByPath } from '../design/OpTags'
import { pathVisual, buildChips, activateChip, chipDeleter, type ObjectChip } from './TimelinePanel'
import type { AnyOperation } from '../store/toolpathStore'
import { sourceTree, type SourceItem } from './sourceTree'
import { selectionItems } from '../design/CanvasContextMenu'
import { openContextMenu } from '../ui/contextMenu'

// A row's buttons show on hover — and STAY while the row is selected, since a tablet has no
// hover: there a tap selects the row, and its buttons are then there to be tapped.
const reveal = (shown: boolean) => (shown ? 'opacity-100' : 'opacity-0 group-hover:opacity-100')
const iconBtn = (shown: boolean) => `${reveal(shown)} p-0.5 rounded hover:bg-hover text-tertiary hover:text-primary transition-opacity`
const deleteBtn = (shown: boolean) => `${reveal(shown)} p-0.5 rounded hover:bg-danger/40 text-tertiary hover:text-danger transition-opacity`
// The list is ALPHABETICAL at every level, folders before rows — natural order, so
// "Part 2" comes before "Part 10". Document order still lives in the Objects strip.
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare
function sortItems(items: SourceItem[]): SourceItem[] {
  const nameOf = (it: SourceItem) => (it.kind === 'path' ? it.path.name : it.name)
  return [...items].sort((a, b) =>
    (a.kind === 'folder' ? 0 : 1) - (b.kind === 'folder' ? 0 : 1) || byName(nameOf(a), nameOf(b)))
}

const hover = (ids: string[]) => useUIStore.getState().setHoverPathIds(ids)

/**
 * A name that can be edited in place: the text, or — while `editing` — a field holding it.
 * Enter or leaving the field commits, Escape gives up. The row it sits in selects on click,
 * so the field keeps its clicks and keys to itself.
 */
function NameField({ name, editing, onDone, onRename, className }: {
  name: string; editing: boolean; onDone: (name: string | null) => void; onRename: () => void; className: string
}) {
  const [draft, setDraft] = useState(name)
  useEffect(() => { if (editing) setDraft(name) }, [editing, name])
  if (!editing) return (
    <span className={`min-w-0 truncate ${className}`} title={`${name} — double-click to rename`}
      onDoubleClick={(e) => { e.stopPropagation(); onRename() }}>{name}</span>
  )
  return (
    <input autoFocus value={draft} aria-label="Name"
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') onDone(draft)
        else if (e.key === 'Escape') onDone(null)
      }}
      onBlur={() => onDone(draft)}
      className="flex-1 min-w-0 px-1 h-5 rounded border border-tint-select-fg bg-panel text-body text-primary focus:outline-none select-text" />
  )
}

function RenameButton({ onClick, shown }: { onClick: () => void; shown: boolean }) {
  return (
    <button title="Rename" onClick={(e) => { e.stopPropagation(); onClick() }} className={iconBtn(shown)}>
      <Pencil size={ICON.sm} />
    </button>
  )
}

/** One path: a row of a folder, or a loose one at the top level. */
// The selection as a Set, built once per selectedIds array and shared by every row's
// selector: each row running `selectedIds.includes` was O(rows × selection) per
// selection change — ~800k comparisons for a select-all on the Charizard sheet.
const selectedSets = new WeakMap<string[], Set<string>>()
function selectedSet(ids: string[]): Set<string> {
  let set = selectedSets.get(ids)
  if (!set) { set = new Set(ids); selectedSets.set(ids, set) }
  return set
}

// Operations by path, for the tags on each row (design/OpTags); computed once per list.
const OpsCtx = createContext<Map<string, AnyOperation[]>>(new Map())

// What made a path, as the row's grey second word ("offset", "text", "pen path").
function metaOf(p: ImportedPath): string {
  const k = p.definition?.kind
  if (k === 'fill') return 'nest'
  if (k) return k === 'along' ? 'on path' : k
  if (p.shapeParams?.type === 'text') return 'text'
  if (p.id.startsWith('pen')) return 'pen path'
  if (p.stlSrc) return 'STL'
  if (p.imageSrc) return 'image'
  return ''
}

/** A row's right click: what it stands for becomes the selection (unless it is in it
 *  already), and the canvas's selection menu opens on it, with Rename where it has one. */
function rowMenu(e: React.MouseEvent, ids: string[], rename?: () => void) {
  const ps = usePathsStore.getState()
  if (!ids.every((id) => ps.selectedIds.includes(id))) ps.setSelectedIds(ids)
  openContextMenu(e, selectionItems(rename ? [{ label: 'Rename', icon: <Pencil size={14} />, onSelect: rename }] : []), 'Object')
}

// The row last clicked without Shift: where a Shift-click's range starts.
let anchorRow: string | null = null

/** A click on a row of the list. Plain: `plain` (the row's own selection). Shift: every row
 *  shown from the anchor to this one, folders with all they hold, becomes the selection.
 *  ⌘/Ctrl: the row's paths join the selection, or leave it when all are in it already.
 *  Rows carry data-row (their key) and data-ids; the list's root carries data-objects. */
function clickRow(e: React.MouseEvent<HTMLElement>, ids: string[], plain: () => void) {
  // A double-click's second click: the first one has chosen already (a double-click on
  // a name renames it, and should not toggle its row out of the selection first).
  if (e.detail > 1) return
  const ps = usePathsStore.getState()
  const row = e.currentTarget
  if (e.shiftKey && anchorRow) {
    const rows = [...(row.closest('[data-objects]')?.querySelectorAll<HTMLElement>('[data-row]') ?? [])]
    const a = rows.findIndex((r) => r.dataset.row === anchorRow), b = rows.indexOf(row)
    if (a >= 0 && b >= 0) {
      const [lo, hi] = a < b ? [a, b] : [b, a]
      ps.setSelectedIds([...new Set(rows.slice(lo, hi + 1).flatMap((r) => (r.dataset.ids ?? '').split(' ').filter(Boolean)))])
      return
    }
  }
  anchorRow = row.dataset.row ?? null
  if (e.shiftKey || e.metaKey || e.ctrlKey) {
    const sel = selectedSet(ps.selectedIds)
    ps.setSelectedIds(ids.every((id) => sel.has(id))
      ? ps.selectedIds.filter((id) => !ids.includes(id))
      : [...ps.selectedIds, ...ids.filter((id) => !sel.has(id))])
    return
  }
  plain()
}

const RANGE_HINT = 'shift-click selects the rows between; ⌘/Ctrl-click adds or removes'

function PathRow({ p }: { p: ImportedPath }) {
  const byPath = useContext(OpsCtx)
  const selected = usePathsStore((s) => selectedSet(s.selectedIds).has(p.id))
  const onlySelected = usePathsStore((s) => s.selectedIds.length === 1)
  const { selectPath, toggleVisibility, deletePath, showPath } = usePathsStore.getState()
  const [renaming, setRenaming] = useState(false)
  return (
    <li data-row={`p:${p.id}`} data-ids={p.id}
      className={[
        'flex items-center gap-2 h-8 pl-2.5 pr-2 rounded-md cursor-pointer group border select-none',
        p.hidden || !p.visible ? 'opacity-50' : '',
        // Selected in the app's selection tint (as on the canvas and the lit toggles), with a
        // bar down its left edge: a grey a shade off the hover read as hovered, not chosen.
        selected ? 'bg-tint-select-bg border-transparent shadow-[inset_3px_0_0_rgb(var(--tint-select-fg))]' : 'border-transparent hover:bg-hover/60',
      ].join(' ')}
      onMouseEnter={() => hover([p.id])} onMouseLeave={() => hover([])}
      onClick={(e) => clickRow(e, [p.id], () => selectPath(selected && onlySelected ? null : p.id))}
      onContextMenu={(e) => rowMenu(e, [p.id], () => setRenaming(true))}
    >
      <PathIcon p={p} selected={selected} />
      <NameField name={p.name} editing={renaming}
        onRename={() => { selectPath(p.id); setRenaming(true) }} className={selected ? 'text-body text-primary font-semibold' : 'text-body text-primary'}
        onDone={(name) => { setRenaming(false); if (name !== null) renamePath(p.id, name) }} />
      {!renaming && metaOf(p) && <span className="text-label text-tertiary truncate flex-shrink min-w-0">{metaOf(p)}</span>}
      <span className="flex-1" />
      {!renaming && <span className="group-hover:hidden flex"><OpTags ids={[p.id]} byPath={byPath} selected={selected} /></span>}
      {!renaming && <span className="hidden group-hover:flex items-center gap-0.5 flex-shrink-0">
      <RenameButton shown onClick={() => setRenaming(true)} />
      {p.hidden ? (
        <button title="Restore (un-hide from boolean op)"
          onClick={(e) => { e.stopPropagation(); showPath(p.id) }}
          className={`${reveal(true)} p-0.5 rounded hover:bg-hover text-warn transition-opacity`}>
          <Eye size={ICON.sm} />
        </button>
      ) : (
        <button title={p.visible ? 'Hide path' : 'Show path'}
          onClick={(e) => { e.stopPropagation(); toggleVisibility(p.id) }} className={iconBtn(true)}>
          {p.visible ? <Eye size={ICON.sm} /> : <EyeOff size={ICON.sm} />}
        </button>
      )}
      <button title="Delete path" onClick={(e) => { e.stopPropagation(); deletePath(p.id) }} className={deleteBtn(true)}>
        <Trash2 size={ICON.sm} />
      </button>
      </span>}
    </li>
  )
}

/**
 * The inside of an import folder: the file's own groups as folders (see sourceTree). They
 * start CLOSED — a sheet of 127 parts open would bury everything below it — and clicking
 * the name selects the whole part, which is the everyday reason to look for one here.
 * Their names are the file's (what labels and assembly go by) and are not renamed here.
 */
function SourceItems({ items, open, onToggle }: {
  items: SourceItem[]
  open: ReadonlySet<string>
  onToggle: (id: string) => void
}) {
  const sel = usePathsStore((s) => selectedSet(s.selectedIds))
  const { setSelectedIds, setPathsVisible, applyPathEdit } = usePathsStore.getState()
  return (
    <ul className="ml-5 space-y-0.5 mt-0.5">
      {sortItems(items).map((it) => {
        if (it.kind === 'path') return <PathRow key={it.path.id} p={it.path} />
        const isOpen = open.has(it.id)
        const ids = it.paths.map((p) => p.id)
        const allVisible = it.paths.every((p) => p.visible)
        const anySelected = ids.some((id) => sel.has(id))
        return (
          <li key={it.id}>
            <div data-row={`s:${it.id}`} data-ids={ids.join(' ')}
              className={[
                'flex items-center gap-1 px-1 py-1 rounded cursor-pointer group select-none',
                anySelected ? 'bg-tint-select-bg/60' : 'hover:bg-hover/50',
              ].join(' ')}
              title={`Click to select this group's paths; ${RANGE_HINT}`}
              onMouseEnter={() => hover(ids)} onMouseLeave={() => hover([])}
              onClick={(e) => clickRow(e, ids, () => setSelectedIds(ids))}
              onContextMenu={(e) => rowMenu(e, ids)}
            >
              <button title={isOpen ? 'Collapse' : 'Expand'}
                onClick={(e) => { e.stopPropagation(); onToggle(it.id) }}
                className="text-secondary flex-shrink-0">
                {isOpen ? <ChevronDown size={ICON.sm} /> : <ChevronRight size={ICON.sm} />}
              </button>
              <span className="text-secondary flex-shrink-0">
                {isOpen ? <FolderOpen size={ICON.sm} /> : <Folder size={ICON.sm} />}
              </span>
              <span className="flex-1 text-body truncate text-secondary" title={it.name}>{it.name}</span>
              <span className="text-xs text-secondary flex-shrink-0 mr-1">{it.paths.length}</span>
              <button title={allVisible ? 'Hide group' : 'Show group'}
                onClick={(e) => { e.stopPropagation(); setPathsVisible(ids, !allVisible) }} className={iconBtn(anySelected)}>
                {allVisible ? <Eye size={ICON.sm} /> : <EyeOff size={ICON.sm} />}
              </button>
              <button title="Delete group" onClick={(e) => { e.stopPropagation(); applyPathEdit({ deleteIds: ids }) }} className={deleteBtn(anySelected)}>
                <Trash2 size={ICON.sm} />
              </button>
            </div>
            {isOpen && <SourceItems items={it.items} open={open} onToggle={onToggle} />}
          </li>
        )
      })}
    </ul>
  )
}

/** A top-level folder: an import, a multi-part shape, or a group the user tied together. */
function PathIcon({ p, selected }: { p: ImportedPath; selected: boolean }) {
  if (p.stlSrc) return <Box size={16} className="flex-shrink-0 text-icon" />
  if (p.imageSrc) return <Image size={16} className="flex-shrink-0 text-icon" />
  const { Icon } = pathVisual(p)
  return <span className={selected ? 'text-tint-select-fg flex-shrink-0' : 'text-icon flex-shrink-0'}><Icon size={16} /></span>
}

function GroupFolder({ groupId, name, members, openSource, toggleSource }: {
  groupId: string; name: string; members: ImportedPath[]
  openSource: ReadonlySet<string>; toggleSource: (id: string) => void
}) {
  const byPath = useContext(OpsCtx)
  const collapsed = usePathsStore((s) => s.collapsedGroups.has(groupId))
  // Only whether ANY member is selected: subscribing to the whole selection re-rendered
  // every folder, and rebuilt its sourceTree, on every click anywhere.
  const anySelected = usePathsStore((s) => { const sel = selectedSet(s.selectedIds); return members.some((p) => sel.has(p.id)) })
  const { toggleGroupCollapsed, setPathsVisible, applyPathEdit, setSelectedIds } = usePathsStore.getState()
  const [renaming, setRenaming] = useState(false)
  // Acting on the members SHOWN: under a sheet folder that is the part of the group on
  // that sheet, which is what its eye and its delete are seen to be beside.
  const ids = members.map((p) => p.id)
  const allVisible = members.every((p) => p.visible)
  const tree = useMemo(() => (collapsed ? [] : sourceTree(members)), [collapsed, members])
  return (
    <li>
      <div data-row={`g:${groupId}`} data-ids={ids.join(' ')}
        className={[
          'flex items-center gap-1.5 h-8 pl-1 pr-2 rounded-md border border-transparent cursor-pointer group select-none',
          // A member selected: the selection tint, lighter than a selected row's.
          anySelected ? 'bg-tint-select-bg/60' : 'hover:bg-hover/60',
        ].join(' ')}
        title={`Click to select this group's paths; ${RANGE_HINT}`}
        onMouseEnter={() => hover(ids)} onMouseLeave={() => hover([])}
        // The row selects, as a file's own groups inside it do (SourceItems): selecting the
        // whole import is the everyday reason to click it. Only the chevron opens it.
        onClick={(e) => clickRow(e, ids, () => setSelectedIds(ids))}
        onContextMenu={(e) => rowMenu(e, ids, () => setRenaming(true))}
      >
        <button title={collapsed ? 'Expand' : 'Collapse'}
          onClick={(e) => { e.stopPropagation(); toggleGroupCollapsed(groupId) }}
          className="text-secondary flex-shrink-0">
          {collapsed ? <ChevronRight size={ICON.sm} /> : <ChevronDown size={ICON.sm} />}
        </button>
        <span className="text-secondary flex-shrink-0">
          {collapsed ? <Folder size={ICON.sm} /> : <FolderOpen size={ICON.sm} />}
        </span>
        <NameField name={name} editing={renaming}
          onRename={() => { setSelectedIds(ids); setRenaming(true) }} className="text-body text-secondary font-medium"
          onDone={(n) => { setRenaming(false); if (n !== null) renameGroup(groupId, n) }} />
        <span className="text-label text-tertiary flex-shrink-0 mr-1">×{members.length}</span>
        <span className="flex-1" />
        {/* The tags, or on hover the buttons in their place: as a path's row has them, so
            the tags of a folder and of its members end at the same edge. */}
        {!renaming && <span className="group-hover:hidden flex"><OpTags ids={ids} byPath={byPath} /></span>}
        {!renaming && <span className="hidden group-hover:flex items-center gap-0.5 flex-shrink-0">
        <RenameButton shown onClick={() => setRenaming(true)} />
        <button title={allVisible ? 'Hide group' : 'Show group'}
          onClick={(e) => { e.stopPropagation(); setPathsVisible(ids, !allVisible) }} className={iconBtn(true)}>
          {allVisible ? <Eye size={ICON.sm} /> : <EyeOff size={ICON.sm} />}
        </button>
        <button title="Delete group" onClick={(e) => { e.stopPropagation(); applyPathEdit({ deleteIds: ids }) }} className={deleteBtn(true)}>
          <Trash2 size={ICON.sm} />
        </button>
        </span>}
      </div>
      {/* Member paths, in the file's own groups where it had any */}
      {!collapsed && <SourceItems items={tree} open={openSource} onToggle={toggleSource} />}
    </li>
  )
}

/**
 * ONE FOLDER PER USER OPERATION that made several objects, as the old timeline had one chip
 * per click (TimelinePanel buildChips): a Duplicate of a selection, a Pattern, an Offset of
 * several paths, a Weld, a clock's parts. Without it every copy was a row of its own, and
 * clearing them away was a delete per row. Pure. From Rick's icon-panel.
 */
export function operationFolders(paths: ImportedPath[]): { key: string; label: string; paths: ImportedPath[]; chip?: ObjectChip; clockChip?: ObjectChip }[] {
  const byId = new Map(paths.map((p) => [p.id, p]))
  const out: { key: string; label: string; paths: ImportedPath[]; chip?: ObjectChip; clockChip?: ObjectChip }[] = []
  const taken = new Set<string>()
  const chips = buildChips(paths, [])
  // A clock is many shapes from one designer: all its parts in one folder.
  const clocks = new Map<string, ImportedPath[]>()
  for (const p of paths) if (p.clockId) { const l = clocks.get(p.clockId); if (l) l.push(p); else clocks.set(p.clockId, [p]) }
  for (const [id, members] of clocks) {
    if (members.length < 2) continue
    out.push({ key: `clock:${id}`, label: 'Clock', paths: members, clockChip: chips.find((c) => c.key === `clock:${id}`) })
    for (const m of members) taken.add(m.id)
  }
  for (const c of chips) {
    if (c.family !== 'path' || !/^(copy:|weld:|def:|tile-pins)/.test(c.key)) continue
    const members = c.pathIds.filter((id) => !taken.has(id)).map((id) => byId.get(id)).filter((p): p is ImportedPath => !!p)
    if (members.length < 2) continue
    out.push({ key: c.key, label: c.label, paths: members, chip: c })
    for (const m of members) taken.add(m.id)
  }
  return out
}

/** A folder for one user operation (operationFolders): closed unless opened, one delete for all. */
function OperationFolder({ folder, openSource, toggleSource }: {
  folder: ReturnType<typeof operationFolders>[number]; openSource: ReadonlySet<string>; toggleSource: (id: string) => void
}) {
  const byPath = useContext(OpsCtx)
  const openKey = `op:${folder.key}`
  const open = openSource.has(openKey)
  const ids = folder.paths.map((p) => p.id)
  const anySelected = usePathsStore((s) => { const sel = selectedSet(s.selectedIds); return ids.some((id) => sel.has(id)) })
  const { setPathsVisible, setSelectedIds } = usePathsStore.getState()
  const allVisible = folder.paths.every((p) => p.visible)
  const del = folder.chip ? chipDeleter(folder.chip) : null
  return (
    <li>
      <div data-row={openKey} data-ids={ids.join(' ')}
        className={['flex items-center gap-1.5 h-8 pl-1 pr-2 rounded-md border border-transparent cursor-pointer group select-none',
          // A member selected: the selection tint, lighter than a selected row's.
          anySelected ? 'bg-tint-select-bg/60' : 'hover:bg-hover/60'].join(' ')}
        title={`Click to select everything this made; ${RANGE_HINT}`}
        onMouseEnter={() => hover(ids)} onMouseLeave={() => hover([])}
        onClick={(e) => clickRow(e, ids, () => setSelectedIds(ids))}
        onContextMenu={(e) => rowMenu(e, ids)}>
        <button title={open ? 'Collapse' : 'Expand'} onClick={(e) => { e.stopPropagation(); toggleSource(openKey) }} className="text-secondary flex-shrink-0">
          {open ? <ChevronDown size={ICON.sm} /> : <ChevronRight size={ICON.sm} />}
        </button>
        <span className="text-secondary flex-shrink-0">{open ? <FolderOpen size={ICON.sm} /> : <Folder size={ICON.sm} />}</span>
        <span className="text-body text-secondary font-medium truncate">{folder.label}</span>
        {folder.clockChip && <span className="text-label text-tertiary flex-shrink-0">×{folder.paths.length}</span>}
        <span className="flex-1" />
        <span className="group-hover:hidden flex"><OpTags ids={ids} byPath={byPath} /></span>
        <span className="hidden group-hover:flex items-center gap-0.5 flex-shrink-0">
        {/* Settings, not a rename (the pencil renames): reopen what made the set. */}
        {folder.clockChip && (
          <button title="Edit the clock in its designer" onClick={(e) => { e.stopPropagation(); activateChip(folder.clockChip!) }} className={iconBtn(true)}>
            <SlidersHorizontal size={ICON.sm} />
          </button>
        )}
        {folder.chip?.editPathId && (
          <button title={`Edit the settings this ${folder.label} was made with`}
            onClick={(e) => { e.stopPropagation(); activateChip(folder.chip!) }} className={iconBtn(true)}>
            <SlidersHorizontal size={ICON.sm} />
          </button>
        )}
        <button title={allVisible ? 'Hide all' : 'Show all'}
          onClick={(e) => { e.stopPropagation(); setPathsVisible(ids, !allVisible) }} className={iconBtn(true)}>
          {allVisible ? <Eye size={ICON.sm} /> : <EyeOff size={ICON.sm} />}
        </button>
        <button title={`Delete all ${folder.paths.length}`}
          onClick={(e) => { e.stopPropagation(); if (del) del(); else usePathsStore.getState().applyPathEdit({ deleteIds: ids }) }} className={deleteBtn(true)}>
          <Trash2 size={ICON.sm} />
        </button>
        </span>
      </div>
      {open && <ul className="ml-5 space-y-0.5 mt-0.5"><PathTree paths={folder.paths} openSource={openSource} toggleSource={toggleSource} nested /></ul>}
    </li>
  )
}

/** `paths` as the list draws them, in CREATION ORDER — oldest at the top, newest at the
 *  bottom, as the old object timeline ran: a folder per user operation that made several
 *  objects, a group folder, or a single path, each where its first member was made. */
function PathTree({ paths, openSource, toggleSource, nested = false }: {
  paths: ImportedPath[]; openSource: ReadonlySet<string>; toggleSource: (id: string) => void; nested?: boolean
}) {
  const folders = useMemo(() => (nested ? [] : operationFolders(paths)), [paths, nested])
  // Where each path was made: the document keeps paths in the order they were added.
  const order = new Map(usePathsStore.getState().paths.map((p, i) => [p.id, i]))
  const at = (ps: ImportedPath[]) => Math.min(...ps.map((p) => order.get(p.id) ?? Infinity))
  const inFolder = new Set(folders.flatMap((f) => f.paths.map((p) => p.id)))
  // Either axis makes a group folder: an import/shape group, or a group the user tied
  // together — and a path in both is listed under the user's, which is the outer one
  // (groupKeyOf).
  const groupMap = new Map<string, ImportedPath[]>()
  const ungrouped: ImportedPath[] = []
  for (const p of paths) {
    if (inFolder.has(p.id)) continue
    const key = groupKeyOf(p)
    if (!key) { ungrouped.push(p); continue }
    const g = groupMap.get(key)
    if (g) g.push(p); else groupMap.set(key, [p])
  }
  // A user group has no name of its own unless the user gave it one (`groupLabels`): it
  // is whatever was put in it, so it is labelled for what it is, its count beside it.
  const groupNameOf = (groupId: string) => {
    const first = groupMap.get(groupId)![0]
    return outerGroupOf(first) === groupId ? first.groupLabels?.[groupId] ?? 'Group' : first.groupName ?? groupId
  }
  const items: { at: number; node: React.ReactNode }[] = [
    ...folders.map((f) => ({ at: at(f.paths), node: <OperationFolder key={f.key} folder={f} openSource={openSource} toggleSource={toggleSource} /> })),
    ...[...groupMap.entries()].map(([groupId, members]) => ({ at: at(members), node: (
      <GroupFolder key={groupId} groupId={groupId} name={groupNameOf(groupId)} members={members}
        openSource={openSource} toggleSource={toggleSource} />
    ) })),
    ...ungrouped.map((p) => ({ at: order.get(p.id) ?? Infinity, node: <PathRow key={p.id} p={p} /> })),
  ]
  items.sort((a, b) => a.at - b.at)
  return <>{items.map((it) => it.node)}</>
}

/** The document's paths as a tree. `embedded`: the Objects section of the left panel, which
 *  owns the heading and the scrolling. */
export default function PathsPanel({ embedded = false }: { embedded?: boolean }) {
  const paths = usePathsStore((s) => s.paths)
  const byPath = useOpsByPath()
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  const doubleSided = useWorkpieceStore((s) => s.doubleSided)
  const { cells, cell: activeCell } = useActiveSheet()
  // The selection stays in view: picked on the canvas it may be far down the list, and
  // picked here near the foot the Properties opening under the list can cover it. The first
  // selected row the list shows (or the folded folder holding it) is scrolled into view,
  // once the panel has laid out again; a row already in view does not move.
  const selectedIds = usePathsStore((s) => s.selectedIds)
  const rootRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (selectedIds.length === 0) return
    const frame = requestAnimationFrame(() => {
      const rows = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])]
      const sel = new Set(selectedIds)
      const own = rows.find((r) => r.dataset.row?.startsWith('p:') && sel.has(r.dataset.ids ?? ''))
      const row = own ?? rows.find((r) => (r.dataset.ids ?? '').split(' ').some((id) => sel.has(id)))
      row?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [selectedIds])
  // Which of the file's own groups are open — closed unless opened, and per session.
  const [openSource, setOpenSource] = useState<ReadonlySet<string>>(new Set())
  const toggleSource = (id: string) => setOpenSource((s) => {
    const next = new Set(s)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  // Folded sheets, by cell key. View state only.
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set())
  const toggleFold = (key: string) => setFolded((f) => {
    const next = new Set(f)
    if (next.has(key)) next.delete(key); else next.add(key)
    return next
  })
  // The highlight never outlives the list (a click on a tab swaps it for another view).
  useEffect(() => () => hover([]), [])

  // The paths by the sheet each lies on, in the sheets' reading order. A sheet holding
  // only hidden paths is not one of `cells` (hidden paths claim no sheet) and comes last.
  const stock = { widthMM, heightMM }
  const bySheet = new Map<string, { cell: Cell; paths: ImportedPath[] }>()
  for (const p of paths) {
    const cell = pathCell(p, stock), key = cellKey(cell)
    const g = bySheet.get(key)
    if (g) g.paths.push(p); else bySheet.set(key, { cell, paths: [p] })
  }
  const numberOf = (c: Cell) => cells.findIndex((x) => sameCell(x, c))
  const sheets = [...bySheet.entries()].map(([key, g]) => ({ key, ...g, k: numberOf(g.cell) }))
    .sort((a, b) => (a.k < 0 ? Infinity : a.k) - (b.k < 0 ? Infinity : b.k))
  const { setPathsVisible } = usePathsStore.getState()

  return (
    <OpsCtx.Provider value={byPath}>
    <div ref={rootRef} className={embedded ? 'flex flex-col' : 'flex flex-col h-full overflow-y-auto'}>
      {!embedded && <p className="px-3 pt-2 pb-1 text-label font-semibold text-secondary uppercase tracking-wider">Paths</p>}

      {paths.length === 0 ? (
        <div className="px-3 py-6 text-body text-tertiary text-center">
          <Layers size={ICON.lg} className="mx-auto mb-2 opacity-30" />
          Nothing drawn yet. Draw with the tools on the left, or import a file.
        </div>
      ) : sheets.length <= 1 ? (
        <ul data-objects className={embedded ? 'space-y-0.5' : 'px-2 pb-2 space-y-0.5'} onMouseLeave={() => hover([])}>
          <PathTree paths={paths} openSource={openSource} toggleSource={toggleSource} />
        </ul>
      ) : (
        <ul data-objects className={embedded ? 'space-y-1' : 'px-2 pb-2 space-y-1'} onMouseLeave={() => hover([])}>
          {sheets.map((g) => {
            const name = g.k >= 0 ? sheetName(g.cell, g.k, doubleSided) : 'Hidden, off the sheets'
            const open = !folded.has(g.key)
            const ids = g.paths.map((p) => p.id)
            const n = ids.length
            const allVisible = g.paths.every((p) => p.visible)
            const active = sameCell(g.cell, activeCell)
            return (
              <li key={g.key}>
                <div onClick={() => toggleFold(g.key)}
                  onMouseEnter={() => hover(ids)} onMouseLeave={() => hover([])}
                  title={`${name} — ${n} path${n === 1 ? '' : 's'}${active ? '. The sheet Simulate plays.' : ''}\nClick to ${open ? 'fold' : 'unfold'}`}
                  className="group flex items-center gap-1 h-7 px-1 rounded cursor-pointer select-none bg-hover/70 hover:bg-hover text-primary">
                  {open ? <ChevronDown size={ICON.sm} className="flex-shrink-0" /> : <ChevronRight size={ICON.sm} className="flex-shrink-0" />}
                  {open ? <FolderOpen size={ICON.sm} className="flex-shrink-0 text-tertiary" /> : <Folder size={ICON.sm} className="flex-shrink-0 text-tertiary" />}
                  <span className={`flex-1 min-w-0 truncate text-[12px] ${active ? 'font-bold' : 'font-semibold'}`}>{name}</span>
                  <span className="text-xs text-secondary flex-shrink-0 mr-1">{n}</span>
                  <button title={allVisible ? `Hide all ${n} on ${name}` : `Show all ${n} on ${name}`}
                    onClick={(e) => { e.stopPropagation(); setPathsVisible(ids, !allVisible) }} className={iconBtn(false)}>
                    {allVisible ? <Eye size={ICON.sm} /> : <EyeOff size={ICON.sm} />}
                  </button>
                </div>
                {open && (
                  <ul className="pl-2 mt-0.5 space-y-0.5">
                    <PathTree paths={g.paths} openSource={openSource} toggleSource={toggleSource} />
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}

    </div>
    </OpsCtx.Provider>
  )
}
