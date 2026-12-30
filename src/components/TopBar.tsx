// THE TOP BAR (01 Design workspace › TopBar): the project on the left, the four workflow
// steps in the middle, and undo, units, theme, help and Export on the right. Everything the
// old toolbar did has a place here or in the File and Workshop menus; snap, lock and the sheet picker
// moved to the canvas, measure to the tool rail.
import { useEffect, useState } from 'react'
import {
  ChevronDown, DraftingCompass, Box, Joystick, Undo2, Redo2, Moon, Sun, CircleHelp, Download, Search,
  FilePlus, FolderOpen, Save, Import, Share, Pencil, Plug, Wrench, FileCode2, Check, Gauge, SlidersHorizontal,
  Layers, Ellipsis, Sparkles,
} from 'lucide-react'
import { useUIStore, type Step, type LibraryTab } from '../store/uiStore'
import { useTimelineStore } from '../timeline/timelineStore'
import { undo, redo } from '../timeline/undoRedo'
import { useToolpathStore } from '../store/toolpathStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useMachineStore } from '../machine/machineStore'
import { useMcpBridgeStore } from '../mcp/bridgeClient'
import { useSaveDialogStore } from '../store/saveDialogStore'
import { triggerProjectSave, triggerProjectSaveAs, triggerGcodeExport, triggerGcodeExportSplit } from '../io/fileSystem'
import { buildExportPreflight, checkExport, type ExportPreflight } from '../cam/exportPreflight'
import { pickImportFile } from '../io/importFile'
import { requestNewProject } from '../io/projectLoad'
import { importSettings, openOpenedFile, openProjectFile } from '../io/openFile'
import { exportSettings } from '../io/settingsFile'
import { useCurrentFile } from '../io/currentFile'
import { desktop } from '../desktop/bridge'
import { openPalette } from './CommandPalette'
import { goSimulate } from '../sim/startSimulation'
import ExportPreflightDialog, { ExportPreflightChecking } from './ExportPreflightDialog'
import DxfUnitsDialog from './DxfUnitsDialog'
import SvgUnitsDialog from './SvgUnitsDialog'
import { optimizeStartPoints } from '../cam/startOptimizer'
import { willReachProgram } from '../cam/programOps'
import ConfirmDiscardDialog from './ConfirmDiscardDialog'
import ScreenCalibrationDialog from './ScreenCalibrationDialog'
import HelpPanel from '../panels/HelpPanel'
import { McpDialog, DOT } from '../panels/McpPanel'
import { helpAttr, WHATS_NEW } from '../help/helpTopics'
import { openHelp } from '../help/HelpMode'
import { useMedia } from '../util/useMedia'
import Logo from './Logo'
import { openProjectSettings } from '../design/openProjectSettings'
import { useProjectStore } from '../store/projectStore'
import { shortcutLabel } from '../shortcuts'
import { IconButton, Menu, Segmented, Divider, cx, type MenuItem } from '../ui'

const STEPS: { id: Step; label: string; Icon: typeof DraftingCompass; help: Parameters<typeof helpAttr>[0] }[] = [
  { id: 'design', label: 'Design', Icon: DraftingCompass, help: 'view-2d' },
  { id: 'simulate', label: 'Simulate', Icon: Box, help: 'simulate' },
  { id: 'machine', label: 'Machine', Icon: Joystick, help: 'machine-tab' },
]

function Workflow() {
  const step = useUIStore((s) => s.step)
  const setStep = useUIStore((s) => s.setStep)
  const link = useMachineStore((s) => s.link)
  const go = (id: Step) => (id === 'simulate' ? goSimulate() : setStep(id))
  return (
    <nav className="flex items-center gap-0.5 p-[3px] rounded-lg bg-panel border border-subtle" aria-label="Workflow">
      {STEPS.map(({ id, label, Icon, help }) => {
        const active = step === id
        return (
          // Below 1280 px the labels go and the icons stay (with the label as a tooltip); from
          // 1280 to 1440 the labels stay and the icons go. Either way the steps never run into
          // the menus or the Export button on a laptop.
          <button key={id} type="button" {...helpAttr(help)} onClick={() => go(id)} aria-current={active ? 'step' : undefined}
            title={label} aria-label={label}
            className={cx('flex items-center gap-2 h-7 px-2.5 xl:pl-3 xl:pr-3.5 rounded-md text-body transition-colors',
              active ? 'bg-hover text-primary font-semibold' : 'text-secondary hover:text-primary')}>
            <Icon size={16} className={cx('xl:hidden min-[1440px]:block', active ? 'text-icon-strong' : 'text-icon')} />
            <span className="hidden xl:inline">{label}</span>
            {id === 'machine' && (
              <span title={link === 'connected' ? 'Connected' : 'Not connected'}
                className={cx('w-1.5 h-1.5 rounded-full', link === 'connected' ? 'bg-ok' : 'bg-tertiary')} />
            )}
          </button>
        )
      })}
    </nav>
  )
}

function SavedState() {
  const dirty = useTimelineStore((s) => s.cursor !== s.savedSeq)
  // The desktop app saves to files like any program: there is no browser to keep the work in.
  const files = !!desktop?.files
  const words = files ? (dirty ? 'Edited' : '') : dirty ? 'Kept locally' : 'Saved locally'
  const changed = files ? `Press ${shortcutLabel('save')} to save.` : 'Kept in this browser until you save it to a file.'
  return (
    <span className="flex items-center gap-1.5 text-label text-tertiary whitespace-nowrap"
      title={dirty ? `Changed since the last save. ${changed}` : 'Nothing changed since the last save'}>
      <span className={cx('w-1.5 h-1.5 rounded-full', dirty ? 'bg-warn' : 'bg-ok')} />
      {/* The words only where they clear the workflow tabs in the middle; the dot says it anyway. */}
      <span className="hidden 2xl:inline">{words}</span>
    </span>
  )
}

// The FILE and WORKSHOP menus sit apart from the project's name, which is only the name:
// click it to rename. (One menu under the name read as the name's own options, and testers
// looked for Open and Import elsewhere.) The project's settings, saved with the file, are
// under File, as Document Setup is in a drawing program (ProjectSettings).
const menuBtnCls = 'h-7 px-2 gap-1 text-body text-secondary hover:text-primary'

/** The desktop app's recent projects but the open one. (Its menu bar has them too, but on
 *  Windows and Linux that is hidden.) */
function useRecentProjects() {
  const file = useCurrentFile((s) => s.file)
  const [recent, setRecent] = useState<{ id: string; name: string; folder: string }[]>([])
  useEffect(() => { void desktop?.files?.recent().then(setRecent) }, [file])
  return recent.filter((r) => r.id !== file?.id).slice(0, 5)
}

function FileMenu() {
  const files = desktop?.files
  const recent = useRecentProjects()
  const items: MenuItem[] = [
    { label: 'New project', icon: <FilePlus size={14} />, shortcut: shortcutLabel('new'), onSelect: requestNewProject },
    { label: 'Open…', icon: <FolderOpen size={14} />, shortcut: shortcutLabel('open'), onSelect: () => void openProjectFile() },
    ...(files ? [
      { label: 'Save', icon: <Save size={14} />, shortcut: shortcutLabel('save'), onSelect: () => void triggerProjectSave() },
      { label: 'Save as…', shortcut: shortcutLabel('save-as'), onSelect: () => void triggerProjectSaveAs() },
    ] : [
      { label: 'Save as…', icon: <Save size={14} />, shortcut: shortcutLabel('save'), onSelect: () => void triggerProjectSave() },
    ]),
    { kind: 'separator' },
    { label: 'Import file…', icon: <Import size={14} />, title: 'SVG, DXF, STL, image or G-code', onSelect: pickImportFile },
    { label: 'Export SVG or DXF…', icon: <Share size={14} />, title: 'The selected paths, or all of them', help: helpAttr('export-drawing'), onSelect: () => useSaveDialogStore.getState().openSaveDialog('drawing') },
    { kind: 'separator' },
    { label: 'Project settings…', icon: <SlidersHorizontal size={14} />, title: 'Name, stock and job: saved with the project', onSelect: openProjectSettings },
    ...(files && recent.length ? [
      { kind: 'separator' as const },
      { kind: 'label' as const, label: 'Recent' },
      ...recent.map((r) => ({ label: r.name.replace(/\.fkam$/i, ''), title: `${r.name}, in ${r.folder}`, onSelect: () => void files.openRecent(r.id).then(openOpenedFile) })),
    ] : []),
  ]
  return (
    <Menu items={items} title="File: new, open, save, import, export, project settings" help={helpAttr('project-file')}
      buttonClassName={menuBtnCls} trigger={<>File<ChevronDown size={14} className="text-icon" /></>} />
  )
}

function WorkshopMenu() {
  const lib = (tab: LibraryTab) => () => useUIStore.getState().openLibrary(tab)
  const items: MenuItem[] = [
    { label: 'Tool library', icon: <Wrench size={14} />, onSelect: lib('tools') },
    { label: 'Materials', icon: <Layers size={14} />, title: 'The material library: what you cut, and the numbers Auto Feeds works from', onSelect: lib('materials') },
    { label: 'Spindles', icon: <Gauge size={14} />, title: 'Your spindles and routers, and their speed dials', onSelect: lib('spindles') },
    { kind: 'separator' },
    { label: 'Machines', icon: <Joystick size={14} />, title: 'Your routers: limits, spindle and motion. Kept in this browser, not in projects.', onSelect: () => useUIStore.getState().setSheet('machine') },
    { label: 'Post-processor', icon: <FileCode2 size={14} />, onSelect: () => useUIStore.getState().setSheet('post') },
    { kind: 'separator' },
    { label: 'Export all settings…', icon: <Share size={14} />, title: 'Save everything this browser keeps in one .fkset file: a backup, or to move to another computer', onSelect: exportSettings },
    { label: 'Import settings…', icon: <Import size={14} />, title: 'Open a .fkset file and choose which of its settings to bring in', onSelect: () => void importSettings() },
  ]
  return (
    <Menu items={items} title="Workshop: your tools, materials, spindles, machines and post-processor — kept in this browser, not in projects" help={helpAttr('tool-library')}
      buttonClassName={menuBtnCls} trigger={<>Workshop<ChevronDown size={14} className="text-icon" /></>} />
  )
}

function ProjectName({ onRename }: { onRename: () => void }) {
  const name = useProjectStore((s) => s.name)
  return (
    <button type="button" onClick={onRename} title="Rename the project"
      className="group h-7 flex items-center gap-1.5 px-2 rounded-md text-body text-primary hover:bg-hover min-w-0">
      <span className="app-project-name max-w-[80px] min-[1120px]:max-w-[140px] min-[1366px]:max-w-[220px] truncate">{name}</span>
      <Pencil size={12} className="text-icon max-[899px]:hidden opacity-0 group-hover:opacity-100 touch:opacity-100 transition-opacity flex-shrink-0" />
    </button>
  )
}

function McpButton({ onClick }: { onClick: () => void }) {
  const mcp = useMcpBridgeStore((s) => s.state)
  return (
    <IconButton label="AI assistant (MCP)" {...helpAttr('mcp')} size={28} onClick={onClick} className="relative">
      <Plug size={16} />
      <span className={cx('absolute top-1 right-1 w-1.5 h-1.5 rounded-full', DOT[mcp])} />
    </IconButton>
  )
}

function RenameField({ onDone }: { onDone: () => void }) {
  const name = useProjectStore((s) => s.name)
  const setName = useProjectStore((s) => s.setName)
  const [draft, setDraft] = useState(name)
  const commit = () => { setName(draft.trim() || 'Untitled Project'); onDone() }
  return (
    <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.target.select()}
      onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') onDone() }}
      className="h-7 w-56 px-2 rounded-md bg-raised border border-strong text-body text-primary focus:outline-none" />
  )
}

function Units() {
  const units = useWorkpieceStore((s) => s.units)
  const setUnits = useWorkpieceStore((s) => s.setUnits)
  const feedTime = useWorkpieceStore((s) => s.feedTime)
  const setFeedTime = useWorkpieceStore((s) => s.setFeedTime)
  const u = units === 'in' ? 'in' : 'mm'
  return (
    <div className="flex items-center" {...helpAttr('units')}>
      <Segmented size="sm" value={units} onChange={setUnits} title="Units"
        options={[{ value: 'mm', label: 'mm' }, { value: 'in', label: 'in' }]} />
      {/* Feeds per minute or per second: display only, the G-code is always per minute. */}
      <Menu align="right" title={`Feeds shown in ${u}/${feedTime === 's' ? 's' : 'min'}`} help={helpAttr('feed-time')}
        buttonClassName="h-7 w-5 justify-center text-icon"
        trigger={<ChevronDown size={14} />}
        items={[
          { kind: 'label', label: 'Feeds shown per' },
          { label: `${u}/min`, icon: feedTime !== 's' ? <Check size={14} /> : null, onSelect: () => setFeedTime('min') },
          { label: `${u}/s`, icon: feedTime === 's' ? <Check size={14} /> : null, onSelect: () => setFeedTime('s'), title: 'Display only: the G-code is always per minute' },
        ]} />
    </div>
  )
}

/** On a narrow bar (a tablet, a small window) what is set once and left alone is one menu, so
 *  Undo and Export G-code always fit. */
function MoreMenu({ onMcp, search }: { onMcp: () => void; search: boolean }) {
  const units = useWorkpieceStore((s) => s.units)
  const feedTime = useWorkpieceStore((s) => s.feedTime)
  const darkMode = useUIStore((s) => s.darkMode)
  const { setUnits, setFeedTime } = useWorkpieceStore.getState()
  const u = units === 'in' ? 'in' : 'mm'
  const items: MenuItem[] = [
    ...(search ? [{ label: 'Search', icon: <Search size={14} />, title: 'Search commands, objects, operations and tools', shortcut: shortcutLabel('palette'), onSelect: openPalette }] : []),
    { kind: 'label', label: 'Units' },
    { label: 'Millimetres', checked: units !== 'in', help: helpAttr('units'), onSelect: () => setUnits('mm') },
    { label: 'Inches', checked: units === 'in', help: helpAttr('units'), onSelect: () => setUnits('in') },
    { kind: 'label', label: 'Feeds shown per' },
    { label: `${u}/min`, checked: feedTime !== 's', help: helpAttr('feed-time'), onSelect: () => setFeedTime('min') },
    { label: `${u}/s`, checked: feedTime === 's', help: helpAttr('feed-time'), title: 'Display only: the G-code is always per minute', onSelect: () => setFeedTime('s') },
    { kind: 'separator' },
    { label: 'AI assistant (MCP)', icon: <Plug size={14} />, help: helpAttr('mcp'), onSelect: onMcp },
    { label: darkMode ? 'Light theme' : 'Dark theme', icon: darkMode ? <Sun size={14} /> : <Moon size={14} />, help: helpAttr('theme'), onSelect: () => useUIStore.getState().toggleDarkMode() },
    { kind: 'separator' },
    { label: 'Help', icon: <CircleHelp size={14} />, title: 'Then click any button or panel to read about it', onSelect: () => useUIStore.getState().setHelpMode(true) },
    { label: "What's new", icon: <Sparkles size={14} />, onSelect: () => openHelp(WHATS_NEW) },
  ]
  return <Menu align="right" title="More: units, assistant, theme, help" buttonClassName="h-7 w-7 justify-center text-icon hover:text-primary"
    items={items} trigger={<Ellipsis size={16} />} />
}

export default function TopBar() {
  // Below xl, where the step names go too; on a touch screen always, its controls being bigger.
  const compact = useMedia('(max-width: 1279.98px), (pointer: coarse)')
  // An upright tablet: Search goes in the menu as well.
  const tight = useMedia('(max-width: 899.98px)')
  const darkMode = useUIStore((s) => s.darkMode)
  const toggleDarkMode = useUIStore((s) => s.toggleDarkMode)
  const helpMode = useUIStore((s) => s.helpMode)
  const setHelpMode = useUIStore((s) => s.setHelpMode)
  const nodeEditUndo = useUIStore((s) => s.nodeEditUndo)
  const nodeEditRedo = useUIStore((s) => s.nodeEditRedo)
  const nodeEditCanUndo = useUIStore((s) => s.nodeEditCanUndo)
  const nodeEditCanRedo = useUIStore((s) => s.nodeEditCanRedo)
  const canUndo = useTimelineStore((s) => s.cursor > 0)
  const canRedo = useTimelineStore((s) => s.cursor < s.events.length)
  const hasToolpaths = useToolpathStore((s) => s.operations.some((o) => (o.status === 'done' && o.visible) || willReachProgram(o)))
  const exportOpen = useUIStore((s) => s.exportOpen)
  const setExportOpen = useUIStore((s) => s.setExportOpen)
  // Built when the dialog opens, not on every render: it generates, times and carves the
  // whole program — seconds on a big 3D job, unless the preflight line has just done it. The
  // dialog opens at once on a spinner, the check runs beside it, and is dropped if the dialog
  // is closed meanwhile.
  const [preflight, setPreflightState] = useState<ExportPreflight | null>(null)
  useEffect(() => {
    if (!exportOpen) { setPreflightState(null); return }
    let live = true
    // What is out of date is brought up to date first, as writing the file would: reviewed as it
    // stood, a job with nothing else in it had no figures and could not be exported at all.
    const stale = useToolpathStore.getState().operations.some((o) => o.status === 'needs-update' && willReachProgram(o))
    const ready = stale ? optimizeStartPoints() : Promise.resolve()
    ready.then(() => checkExport(() => live))
      // No worker to be had: better a held page than a review that never comes.
      .catch(() => (live ? buildExportPreflight() : null))
      .then((report) => { if (live && report) setPreflightState(report) })
    return () => { live = false }
  }, [exportOpen])
  const setPreflight = (_: null) => setExportOpen(false)
  const [mcpOpen, setMcpOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)

  const localUndo = nodeEditUndo !== null && nodeEditCanUndo
  const localRedo = nodeEditRedo !== null && nodeEditCanRedo

  return (
    // Three columns: the steps stay centred while both sides fit beside them, and move over
    // rather than run under a side on a narrow window.
    <header className="app-titlebar relative h-12 grid grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)] items-center gap-3 px-3 max-[899px]:gap-1.5 max-[899px]:px-2 bg-app border-b border-subtle flex-shrink-0 select-none">
      <div className="flex items-center gap-2.5 min-w-0">
        <Logo size={22} className="text-primary flex-shrink-0 max-[899px]:hidden" />
        <span className="app-wordmark hidden xl:inline text-body font-semibold text-primary">FreazyKam</span>
        <Divider vertical className="max-[899px]:hidden" />
        <FileMenu />
        <WorkshopMenu />
        <Divider vertical />
        {renaming ? <RenameField onDone={() => setRenaming(false)} /> : <ProjectName onRename={() => setRenaming(true)} />}
        <SavedState />
      </div>

      <Workflow />

      <div className="flex items-center justify-end gap-1">
        <IconButton label={`Undo (${shortcutLabel('undo')})`} {...helpAttr('undo-redo')} size={28}
          onClick={undo} disabled={!localUndo && !canUndo}><Undo2 size={16} /></IconButton>
        <IconButton label={`Redo (${shortcutLabel('redo')})`} {...helpAttr('undo-redo')} size={28}
          onClick={redo} disabled={!localRedo && !canRedo}><Redo2 size={16} /></IconButton>
        {!tight && <Divider vertical className="mx-1.5" />}
        {!tight && <IconButton label={`Search commands, objects, operations and tools (${shortcutLabel('palette')})`} size={28} onClick={openPalette}><Search size={16} /></IconButton>}
        {compact ? <MoreMenu search={tight} onMcp={() => setMcpOpen(true)} /> : <>
        <Units />
        <McpButton onClick={() => setMcpOpen(true)} />
        <IconButton label={darkMode ? 'Light theme' : 'Dark theme'} {...helpAttr('theme')} size={28} onClick={toggleDarkMode}>
          {/* The theme a click switches to, as its label says. */}
          {darkMode ? <Sun size={16} /> : <Moon size={16} />}
        </IconButton>
        {/* Help mode: the next click on any control opens its help page (help/HelpMode.tsx).
            The mode's own control, so it gets through while the mode is on — and turns it off. */}
        <span className="contents" data-help-ui>
          <IconButton label={helpMode ? 'Leave help mode (Esc)' : 'Help (?) — then click any button or panel to read about it'}
            active={helpMode} size={28} onClick={() => setHelpMode(!helpMode)}><CircleHelp size={16} /></IconButton>
        </span>
        </>}
        <span className="w-1 xl:w-3" />
        <button type="button" {...helpAttr('export-gcode')} onClick={() => setExportOpen(true)}
          title={hasToolpaths ? 'Export G-code' : 'Export G-code (no toolpaths yet)'}
          className="flex items-center gap-2 h-8 px-3 rounded-md bg-inverse text-on-inverse text-body font-semibold hover:bg-inverse/90 transition-colors">
          <Download size={16} />
          {compact ? 'Export' : 'Export G-code'}
        </button>
      </div>

      <HelpPanel />
      {mcpOpen && <McpDialog onClose={() => setMcpOpen(false)} />}
      {exportOpen && !preflight && <ExportPreflightChecking onCancel={() => setPreflight(null)} />}
      {exportOpen && preflight && (
        <ExportPreflightDialog
          report={preflight}
          onCancel={() => setPreflight(null)}
          onConfirm={(splitByTool, prefix) => {
            const sheets = preflight.job.sheets
            setPreflight(null)
            void (splitByTool || sheets > 1 ? triggerGcodeExportSplit(prefix, splitByTool) : triggerGcodeExport())
          }}
        />
      )}
      <DxfUnitsDialog />
      <SvgUnitsDialog />
      <ConfirmDiscardDialog />
      <ScreenCalibrationDialog />
    </header>
  )
}
