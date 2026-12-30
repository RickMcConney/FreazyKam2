// ⌘K / Ctrl+K: ONE SEARCH FOR EVERYTHING (issue #18). Type to find a command (add a Pocket,
// open the tool library, export the G-code…), an object in the drawing, an operation in the
// program or a tool in the library, then Enter. Every entry is something a button already
// does; the palette is a shortcut to it for whoever knows its name, never the only way.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  Search, DraftingCompass, PenTool, Type, Shapes, Settings2, Ruler, Link2, MousePointer2, Route, Spline, Wrench, Layers, Gauge,
  Joystick, FileCode2, Download, Save, FolderOpen, FilePlus, Moon, CircleHelp, Magnet, Lock, Maximize, Box,
  ClipboardList, Play, Compass, Import, Share, Undo2, Redo2, BoxSelect,
} from 'lucide-react'
import { create } from 'zustand'
import { useUIStore, openForm, goDesign, showsCanvas } from '../store/uiStore'
import { machineLabel, useMachineLibraryStore } from '../store/machineLibraryStore'
import { switchMachine } from '../store/machineSwitch'
import { useWorkpieceStore } from '../store/workpieceStore'
import { showToolGroup } from '../design/toolMenus'
import { usePathsStore } from '../store/pathsStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useToolStore } from '../store/toolStore'
import { useCanvasStore, visibleRectMM, fitViewTo } from '../store/canvasStore'
import { wrongStock } from '../cam/rotary'
import { TOOLPATH_LIST, PATH_TOOL_LIST, HOLD_DOWN_LIST, JOB_LIST } from '../design/AddToolpaths'
import { OP_ICONS, PATH_TOOL_ICONS, HOLD_DOWN_ICONS } from '../icons/registry'
import { openHoldDown, type HoldDownForm } from '../design/openHoldDown'
import { openOperation } from '../design/OpTags'
import { openProjectSettings } from '../design/openProjectSettings'
import { goSimulate } from '../sim/startSimulation'
import { triggerProjectSave, triggerProjectSaveAs } from '../io/fileSystem'
import { importSettings, openProjectFile } from '../io/openFile'
import { exportSettings } from '../io/settingsFile'
import { desktop } from '../desktop/bridge'
import { pickImportFile } from '../io/importFile'
import { useSaveDialogStore } from '../store/saveDialogStore'
import { selectAllOnSheet } from '../canvas/useSheets'
import { undo, redo } from '../timeline/undoRedo'
import { requestNewProject } from '../io/projectLoad'
import { onCanvas } from '../canvas/pathHit'
import { getBBox } from '../canvas/selectionUtils'
import { pathVisual } from '../panels/pathVisual'
import { compactOpName } from '../design/format'
import { shortcutLabel } from '../shortcuts'
import { cx } from '../ui'
import { useLayer, dialogOpen, modalOpen } from '../ui/layers'

type Item = { id: string; label: string; group: string; icon?: ReactNode; hint?: string; keywords?: string; /** Not listed until it is searched for. */ hidden?: boolean; run: () => void }

const usePalette = create<{ open: boolean; set: (open: boolean) => void }>((set) => ({ open: false, set: (open) => set({ open }) }))
export const openPalette = () => usePalette.getState().set(true)
/** Closes it, or opens it — not over a dialog, whose question comes first. */
export const togglePalette = () => { const { open, set } = usePalette.getState(); if (open || !dialogOpen()) set(!open) }

const I = (C: typeof Search) => <C size={15} />
const inDesign = (f: () => void, carryForm = false) => () => { if (goDesign(carryForm)) f() }

/** A tool this stock cannot use: left out of the list until it is searched for, and then said why.
 *  Picking it says so too (uiStore's form gate). */
const stockHint = (id: string): Pick<Item, 'hint' | 'hidden'> => {
  const rotary = !!useWorkpieceStore.getState().rotary
  return wrongStock(id, rotary) ? { hint: rotary ? 'flat board only' : 'rotary stock only', hidden: true } : {}
}

/** Selecting is for the drawing on show, as its key is (`where: 'edit'` in shortcuts.ts). */
const onDrawing = (f: () => void) => () => {
  const ui = useUIStore.getState()
  if (ui.step === 'design' && showsCanvas(ui) && !modalOpen()) f()
}

/** Every command by name: what ⌘K lists, and what the desktop app's menu bar picks from. */
export function commands(): Item[] {
  const ui = useUIStore.getState()
  const tool = (id: 'select' | 'pen' | 'text' | 'measure' | 'constrain') => inDesign(() => useUIStore.getState().pickTool(id))
  return [
    { id: 'go-design', label: 'Design', group: 'Go to', icon: I(DraftingCompass), run: () => ui.setStep('design') },
    { id: 'go-simulate', label: 'Simulate', group: 'Go to', icon: I(Play), run: () => goSimulate() },
    { id: 'go-machine', label: 'Machine', group: 'Go to', icon: I(Joystick), run: () => ui.setStep('machine') },
    { id: 'export', label: 'Export G-code…', group: 'File', icon: I(Download), run: () => ui.setExportOpen(true) },
    { id: 'save', label: 'Save project', group: 'File', icon: I(Save), hint: shortcutLabel('save'), run: () => void triggerProjectSave() },
    ...(desktop?.files ? [{ id: 'save-as', label: 'Save project as…', group: 'File', icon: I(Save), hint: shortcutLabel('save-as'), run: () => void triggerProjectSaveAs() }] : []),
    { id: 'open', label: 'Open project…', group: 'File', icon: I(FolderOpen), hint: shortcutLabel('open'), run: () => void openProjectFile() },
    { id: 'new', label: 'New project', group: 'File', icon: I(FilePlus), hint: shortcutLabel('new'), run: () => requestNewProject() },
    { id: 'import', label: 'Import file…', group: 'File', icon: I(Import), keywords: 'svg dxf stl image picture g-code', run: pickImportFile },
    { id: 'export-drawing', label: 'Export SVG or DXF…', group: 'File', icon: I(Share), run: () => useSaveDialogStore.getState().openSaveDialog('drawing') },
    { id: 'undo', label: 'Undo', group: 'Edit', icon: I(Undo2), hint: shortcutLabel('undo'), run: undo },
    { id: 'redo', label: 'Redo', group: 'Edit', icon: I(Redo2), hint: shortcutLabel('redo'), run: redo },
    { id: 'select-all', label: 'Select all on sheet', group: 'Edit', icon: I(BoxSelect), hint: shortcutLabel('select-all'), run: onDrawing(selectAllOnSheet) },
    { id: 'palette', label: 'Search', group: 'File', hidden: true, icon: I(Search), hint: shortcutLabel('palette'), run: openPalette },
    { id: 'stock', label: 'Stock', group: 'Setup', icon: I(Box), keywords: 'size material origin thickness', run: openProjectSettings },
    { id: 'job', label: 'Job', group: 'Setup', icon: I(ClipboardList), keywords: 'safe height auto feeds hold-down', run: openProjectSettings },
    { id: 'select', label: 'Select', group: 'Draw', icon: I(MousePointer2), hint: shortcutLabel('select'), run: tool('select') },
    { id: 'pen', label: 'Pen', group: 'Draw', icon: I(PenTool), hint: shortcutLabel('pen'), run: tool('pen') },
    { id: 'text', label: 'Text', group: 'Draw', icon: I(Type), hint: shortcutLabel('text'), run: tool('text') },
    { id: 'shapes', label: 'Shapes…', group: 'Draw', icon: I(Shapes), hint: shortcutLabel('shapes'), keywords: 'rectangle circle star polygon', run: inDesign(() => showToolGroup('shapes')) },
    { id: 'parts', label: 'Parts…', group: 'Draw', icon: I(Settings2), keywords: 'gear clock box joint', run: inDesign(() => showToolGroup('parts')) },
    { id: 'measure', label: 'Measure', group: 'Draw', icon: I(Ruler), hint: shortcutLabel('measure'), run: tool('measure') },
    { id: 'constrain', label: 'Constrain', group: 'Draw', icon: I(Link2), hint: shortcutLabel('constrain'), run: tool('constrain') },
    ...TOOLPATH_LIST.map((e): Item => {
      const Icon = OP_ICONS[e.id] ?? Route
      return { id: `op-${e.id}`, label: e.label, ...stockHint(e.id), group: 'Add toolpath', icon: <Icon size={15} />, keywords: e.desc, run: inDesign(() => openForm(e.id, undefined, 'left')) }
    }),
    ...PATH_TOOL_LIST.map((e): Item => {
      const Icon = PATH_TOOL_ICONS[e.id] ?? Spline
      return { id: `pt-${e.id}`, label: e.label, ...stockHint(e.id), group: 'Modify', icon: <Icon size={15} />, keywords: e.desc, run: inDesign(() => openForm(e.id, 'pathtools', 'left')) }
    }),
    ...HOLD_DOWN_LIST.map((e): Item => {
      const Icon = HOLD_DOWN_ICONS[e.id] ?? Route
      return { id: `hd-${e.id}`, label: e.label, ...stockHint(e.id), group: 'Hold-down', icon: <Icon size={15} />, keywords: e.desc, run: inDesign(() => openHoldDown(e.id as HoldDownForm, undefined, 'left')) }
    }),
    // Nest is among the path tools above already.
    ...JOB_LIST.filter((e) => !PATH_TOOL_LIST.includes(e)).map((e): Item => {
      const Icon = HOLD_DOWN_ICONS[e.id] ?? Route
      return { id: `job-${e.id}`, label: e.label, ...stockHint(e.id), group: 'Job', icon: <Icon size={15} />, keywords: e.desc, run: inDesign(() => openForm(e.id, undefined, 'left')) }
    }),
    { id: 'lib-tools', label: 'Tool library', group: 'Workshop', icon: I(Wrench), keywords: 'bits cutters end mill', run: () => ui.openLibrary('tools') },
    { id: 'lib-materials', label: 'Materials', group: 'Workshop', icon: I(Layers), keywords: 'wood mdf plywood feeds', run: () => ui.openLibrary('materials') },
    { id: 'lib-spindles', label: 'Spindles', group: 'Workshop', icon: I(Gauge), keywords: 'router rpm dial', run: () => ui.openLibrary('spindles') },
    { id: 'machine', label: 'Machines', group: 'Workshop', icon: I(Joystick), keywords: `machine profile limits rigidity motion settings ${useWorkpieceStore.getState().machineName}`, run: () => ui.setSheet('machine') },
    ...useMachineLibraryStore.getState().machines.filter((m) => m.id !== useMachineLibraryStore.getState().activeId).map((m): Item => (
      { id: `machine-${m.id}`, label: `Switch to ${machineLabel(m)}`, group: 'Workshop', icon: I(Joystick), keywords: 'machine router use', run: () => { switchMachine(m.id) } })),
    { id: 'post', label: 'Post-processor', group: 'Workshop', icon: I(FileCode2), keywords: 'grbl fluidnc mach3 dialect', run: () => ui.setSheet('post') },
    { id: 'export-settings', label: 'Export all settings…', group: 'Workshop', icon: I(Share), keywords: 'backup back up save move computer fkset', run: exportSettings },
    { id: 'import-settings', label: 'Import settings…', group: 'Workshop', icon: I(Import), keywords: 'backup restore load move computer fkset', run: () => void importSettings() },
    { id: 'snap', label: ui.snapEnabled ? 'Snap to grid: turn off' : 'Snap to grid: turn on', group: 'Canvas', icon: I(Magnet), hint: shortcutLabel('snap'), run: () => ui.toggleSnap() },
    { id: 'lock', label: ui.moveLocked ? 'Lock dragging: turn off' : 'Lock dragging: turn on', group: 'Canvas', icon: I(Lock), hint: shortcutLabel('lock'), run: () => ui.toggleMoveLock() },
    { id: 'fit', label: 'Zoom to fit', group: 'Canvas', icon: I(Maximize), run: inDesign(() => useCanvasStore.getState().requestFit(), true) },
    { id: 'theme', label: ui.darkMode ? 'Light theme' : 'Dark theme', group: 'View', icon: I(Moon), run: () => ui.toggleDarkMode() },
    { id: 'help', label: 'Help mode', group: 'View', icon: I(CircleHelp), keywords: 'explain what is this', run: () => ui.setHelpMode(true) },
    // Also in the Help menu, but Windows and Linux hide the menu bar.
    ...(desktop?.checkForUpdate ? [{ id: 'check-for-update', label: 'Check for a new desktop version…', group: 'View', icon: I(Download), keywords: 'update', run: () => desktop?.checkForUpdate?.() }] : []),
  ]
}

/** Run one of `commands()` by name. Unknown names do nothing: a newer desktop app may have more. */
export function runCommand(id: string): void {
  commands().find((c) => c.id === id)?.run()
}

/** The drawing's objects, the program's operations and the library's tools. */
function things(): Item[] {
  const { paths } = usePathsStore.getState()
  const ops = useToolpathStore.getState().operations
  const tools = useToolStore.getState().tools
  const objects = paths.filter((p) => onCanvas(p)).map((p): Item => {
    const vis = pathVisual(p)
    const Icon = vis.Icon
    return {
      id: `obj-${p.id}`, label: p.name || vis.label, group: 'Object', icon: <Icon size={15} />, hint: vis.label !== p.name ? vis.label : undefined,
      run: inDesign(() => {
        usePathsStore.getState().setSelectedIds([p.id])
        // Off screen: bring it into view, with room around it.
        const b = getBBox(p.d), v = visibleRectMM()
        if (b && v && (b.minX < v.minX || b.maxX > v.maxX || b.minY < v.minY || b.maxY > v.maxY)) {
          const m = Math.max(b.width, b.height) * 0.5 + 10
          fitViewTo({ minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m })
        }
      }),
    }
  })
  const operations = ops.filter((o) => o.type !== 'gcode').map((o): Item => {
    const Icon = OP_ICONS[o.type] ?? Route
    return { id: `run-${o.id}`, label: compactOpName(o, tools.find((t) => t.id === o.toolId)), group: 'Operation', icon: <Icon size={15} />, keywords: o.name, run: () => openOperation(o) }
  })
  const library = tools.map((t): Item => ({
    id: `tool-${t.id}`, label: t.name, group: 'Tool library', icon: I(Wrench), hint: `Ø${t.diameterMM}`, run: () => useUIStore.getState().openLibrary('tools'),
  }))
  return [...objects, ...operations, ...library]
}

/** Every word typed somewhere in the entry; a label that starts with the query first. Pure. */
export function rank(items: Item[], query: string): Item[] {
  const q = query.trim().toLowerCase()
  if (!q) return items
  const words = q.split(/\s+/)
  const scored: { it: Item; s: number }[] = []
  for (const it of items) {
    const label = it.label.toLowerCase()
    const hay = `${label} ${it.group.toLowerCase()} ${(it.keywords ?? '').toLowerCase()} ${(it.hint ?? '').toLowerCase()}`
    if (!words.every((w) => hay.includes(w))) continue
    const s = label.startsWith(q) ? 3 : label.split(/[\s·:-]+/).some((w) => w.startsWith(words[0])) ? 2 : label.includes(words[0]) ? 1 : 0
    scored.push({ it, s })
  }
  return scored.sort((a, b) => b.s - a.s).map((x) => x.it)
}

const MAX_SHOWN = 60

export function CommandPalette() {
  const open = usePalette((s) => s.open)
  if (!open) return null
  return <Palette onClose={() => usePalette.getState().set(false)} />
}

function Palette({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  useLayer(true, 'dialog', onClose)
  // Built once per opening: what the drawing and the program hold right now.
  const all = useMemo(() => [...commands(), ...things()], [])
  const cmds = useMemo(() => all.filter((i) => !i.hidden && !['Object', 'Operation', 'Tool library'].includes(i.group)), [all])
  const shown = useMemo(() => (query.trim() ? rank(all, query) : cmds).slice(0, MAX_SHOWN), [all, cmds, query])
  useEffect(() => setAt(0), [query])
  useEffect(() => { list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' }) }, [at])
  const run = (it: Item | undefined) => { if (!it) return; onClose(); it.run() }
  return createPortal(
    <div className="fixed inset-0 z-[60] bg-black/30 flex justify-center items-start pt-[12vh]" onPointerDown={onClose}>
      <div role="dialog" aria-modal aria-label="Search" onPointerDown={(e) => e.stopPropagation()}
        className="w-[560px] max-w-[calc(100vw-32px)] rounded-xl bg-raised border border-default shadow-[0_16px_48px_rgb(0_0_0/0.45)] overflow-hidden">
        <div className="flex items-center gap-2.5 h-12 px-4 border-b border-subtle">
          <Search size={16} className="text-icon flex-shrink-0" />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search commands, objects, operations and tools"
            role="combobox" aria-expanded aria-controls="palette-list"
            placeholder="Search commands, objects, operations, tools…"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setAt((a) => Math.min(shown.length - 1, a + 1)) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => Math.max(0, a - 1)) }
              else if (e.key === 'Enter') { e.preventDefault(); run(shown[at]) }
            }}
            className="flex-1 min-w-0 bg-transparent text-body text-primary placeholder:text-tertiary focus:outline-none" />
          <kbd className="text-label text-tertiary font-mono">Esc</kbd>
        </div>
        <div ref={list} id="palette-list" role="listbox" className="max-h-[min(420px,60vh)] overflow-y-auto py-1">
          {shown.length === 0 && <div className="px-4 py-6 text-center text-label text-tertiary">Nothing found for “{query.trim()}”</div>}
          {shown.map((it, i) => (
            <button key={it.id} type="button" role="option" aria-selected={i === at} data-i={i}
              onMouseMove={() => setAt(i)} onClick={() => run(it)}
              className={cx('w-full flex items-center gap-3 h-9 px-4 text-left', i === at ? 'bg-hover' : '')}>
              <span className="w-4 flex justify-center text-icon flex-shrink-0">{it.icon ?? <Compass size={15} />}</span>
              <span className="flex-1 min-w-0 truncate text-body text-primary">{it.label}</span>
              {it.hint && <span className="text-label text-tertiary font-mono flex-shrink-0">{it.hint}</span>}
              <span className="text-label text-tertiary flex-shrink-0 w-[92px] text-right truncate">{it.group}</span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  )
}
