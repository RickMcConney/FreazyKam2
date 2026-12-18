// THE TOP BAR (01 Design workspace › TopBar): the project on the left, the four workflow
// steps in the middle, and undo, units, theme, help and Export on the right. Everything the
// old toolbar did has a place here or in the project menu; snap, lock and the sheet picker
// moved to the canvas, measure to the tool rail.
import { useMemo, useRef, useState } from 'react'
import {
  Folder, ChevronDown, PenTool, Route, Box, Joystick, Undo2, Redo2, Moon, Sun, CircleHelp, Download,
  FilePlus, FolderOpen, Save, Upload, Share, Pencil, Plug, Wrench, FileCode2, Check,
  Layers,
} from 'lucide-react'
import { useProjectStore } from '../store/projectStore'
import { useUIStore, type Step } from '../store/uiStore'
import { useTimelineStore } from '../timeline/timelineStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useMachineStore } from '../machine/machineStore'
import { useMcpBridgeStore } from '../mcp/bridgeClient'
import { useSaveDialogStore } from '../store/saveDialogStore'
import { triggerProjectSave, triggerGcodeExport, triggerGcodeExportSplit } from '../io/fileSystem'
import { buildExportPreflight, type ExportPreflight } from '../cam/exportPreflight'
import { importFile } from '../io/importFile'
import { openProjectFile, requestNewProject } from '../io/projectLoad'
import { goSimulate } from '../sim/startSimulation'
import ExportPreflightDialog from './ExportPreflightDialog'
import DxfUnitsDialog from './DxfUnitsDialog'
import ConfirmNewProjectDialog from './ConfirmNewProjectDialog'
import ScreenCalibrationDialog from './ScreenCalibrationDialog'
import HelpPanel from '../panels/HelpPanel'
import { McpDialog, DOT } from '../panels/McpPanel'
import { helpAttr } from '../help/helpTopics'
import Logo from './Logo'
import { shortcutLabel } from '../shortcuts'
import { IconButton, Menu, Segmented, Divider, cx, type MenuItem } from '../ui'

const STEPS: { id: Step; label: string; Icon: typeof PenTool; help: Parameters<typeof helpAttr>[0] }[] = [
  { id: 'design', label: 'Design', Icon: PenTool, help: 'view-2d' },
  { id: 'toolpaths', label: 'Toolpaths', Icon: Route, help: 'toolpaths-list' },
  { id: 'simulate', label: 'Simulate', Icon: Box, help: 'simulate' },
  { id: 'machine', label: 'Machine', Icon: Joystick, help: 'machine-tab' },
]

function Workflow() {
  const step = useUIStore((s) => s.step)
  const setStep = useUIStore((s) => s.setStep)
  const opCount = useToolpathStore((s) => s.operations.length)
  const link = useMachineStore((s) => s.link)
  const go = (id: Step) => (id === 'simulate' ? goSimulate() : setStep(id))
  return (
    <nav className="flex items-center gap-0.5 p-[3px] rounded-lg bg-panel border border-subtle" aria-label="Workflow">
      {STEPS.map(({ id, label, Icon, help }) => {
        const active = step === id
        return (
          // Below 1280 px the labels go and the icons stay (with the label as a tooltip), so the
          // steps never run into the project name or the units on a laptop.
          <button key={id} type="button" {...helpAttr(help)} onClick={() => go(id)} aria-current={active ? 'step' : undefined}
            title={label} aria-label={label}
            className={cx('flex items-center gap-2 h-7 px-2.5 xl:pl-3 xl:pr-3.5 rounded-md text-body transition-colors',
              active ? 'bg-hover text-primary font-semibold' : 'text-secondary hover:text-primary')}>
            <Icon size={16} className={active ? 'text-icon-strong' : 'text-icon'} />
            <span className="hidden xl:inline">{label}</span>
            {id === 'toolpaths' && opCount > 0 && (
              <span className="px-1.5 rounded-[10px] bg-raised font-mono text-[11px] leading-[15px] text-secondary">{opCount}</span>
            )}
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
  return (
    <span className="flex items-center gap-1.5 text-label text-tertiary whitespace-nowrap"
      title={dirty ? 'Changed since the last save. Kept in this browser until you save it to a file.' : 'Nothing changed since the last save'}>
      <span className={cx('w-1.5 h-1.5 rounded-full', dirty ? 'bg-warn' : 'bg-ok')} />
      {dirty ? 'Kept locally' : 'Saved locally'}
    </span>
  )
}

function ProjectMenu({ onRename, onMcp }: { onRename: () => void; onMcp: () => void }) {
  const name = useProjectStore((s) => s.name)
  const importRef = useRef<HTMLInputElement>(null)
  const mcp = useMcpBridgeStore((s) => s.state)
  const setSheet = useUIStore((s) => s.setSheet)
  const items: MenuItem[] = [
    { label: 'New project', icon: <FilePlus size={14} />, shortcut: shortcutLabel('new'), onSelect: requestNewProject },
    { label: 'Open…', icon: <FolderOpen size={14} />, shortcut: shortcutLabel('open'), onSelect: () => void openProjectFile() },
    { label: 'Save as…', icon: <Save size={14} />, shortcut: shortcutLabel('save'), onSelect: () => void triggerProjectSave() },
    { label: 'Rename…', icon: <Pencil size={14} />, onSelect: onRename },
    { kind: 'separator' },
    { label: 'Import file…', icon: <Upload size={14} />, title: 'SVG, DXF, STL, image or G-code', onSelect: () => importRef.current?.click() },
    { label: 'Export SVG or DXF…', icon: <Share size={14} />, title: 'The selected paths, or all of them', onSelect: () => useSaveDialogStore.getState().openSaveDialog('drawing') },
    { kind: 'separator' },
    { label: 'Tool library', icon: <Wrench size={14} />, onSelect: () => useUIStore.getState().openLibrary('tools') },
    { label: 'Materials', icon: <Layers size={14} />, title: 'The material library: what you cut, and the numbers Auto Feeds works from', onSelect: () => useUIStore.getState().openLibrary('materials') },
    { label: 'Post-processor', icon: <FileCode2 size={14} />, onSelect: () => setSheet('post') },
    { kind: 'separator' },
    { label: <span className="flex items-center gap-2">AI assistant (MCP) <span className={cx('w-2 h-2 rounded-full', DOT[mcp])} /></span>, icon: <Plug size={14} />, onSelect: onMcp },
  ]
  return (
    <>
      <input ref={importRef} type="file" data-testid="import-file-input" aria-hidden="true" tabIndex={-1}
        accept=".svg,.dxf,.stl,.png,.jpg,.jpeg,.webp,.gcode,.nc,.ngc,.tap" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f) }} />
      <Menu items={items} title="Project: new, open, save, import, export" help={helpAttr('project-file')}
        buttonClassName="h-7 px-2 gap-1.5 text-body text-primary"
        trigger={<><Folder size={16} className="text-icon" /><span className="max-w-[220px] truncate">{name}</span><ChevronDown size={16} className="text-icon" /></>} />
    </>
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

export default function TopBar() {
  const darkMode = useUIStore((s) => s.darkMode)
  const toggleDarkMode = useUIStore((s) => s.toggleDarkMode)
  const helpMode = useUIStore((s) => s.helpMode)
  const setHelpMode = useUIStore((s) => s.setHelpMode)
  const nodeEditUndo = useUIStore((s) => s.nodeEditUndo)
  const nodeEditRedo = useUIStore((s) => s.nodeEditRedo)
  const nodeEditCanUndo = useUIStore((s) => s.nodeEditCanUndo)
  const nodeEditCanRedo = useUIStore((s) => s.nodeEditCanRedo)
  const mainUndo = useTimelineStore((s) => s.undo)
  const mainRedo = useTimelineStore((s) => s.redo)
  const canUndo = useTimelineStore((s) => s.cursor > 0)
  const canRedo = useTimelineStore((s) => s.cursor < s.events.length)
  const hasToolpaths = useToolpathStore((s) => s.operations.some((o) => o.status === 'done' && o.visible))
  const exportOpen = useUIStore((s) => s.exportOpen)
  const setExportOpen = useUIStore((s) => s.setExportOpen)
  // Built when the dialog opens, not on every render: it generates the whole program.
  const preflight = useMemo<ExportPreflight | null>(() => (exportOpen ? buildExportPreflight() : null), [exportOpen])
  const setPreflight = (_: null) => setExportOpen(false)
  const [renaming, setRenaming] = useState(false)
  const [mcpOpen, setMcpOpen] = useState(false)

  const localUndo = nodeEditUndo !== null && nodeEditCanUndo
  const localRedo = nodeEditRedo !== null && nodeEditCanRedo

  return (
    <header className="relative h-12 flex items-center justify-between px-3 bg-app border-b border-subtle flex-shrink-0 select-none">
      <div className="flex items-center gap-2.5 min-w-0">
        <Logo size={22} className="text-primary flex-shrink-0" />
        <span className="text-body font-semibold text-primary">FreazyKam</span>
        <Divider vertical />
        {renaming ? <RenameField onDone={() => setRenaming(false)} /> : <ProjectMenu onRename={() => setRenaming(true)} onMcp={() => setMcpOpen(true)} />}
        <SavedState />
      </div>

      <div className="absolute left-1/2 -translate-x-1/2">
        <Workflow />
      </div>

      <div className="flex items-center gap-1">
        <IconButton label={`Undo (${shortcutLabel('undo')})`} {...helpAttr('undo-redo')} size={28}
          onClick={localUndo ? nodeEditUndo! : mainUndo} disabled={!localUndo && !canUndo}><Undo2 size={16} /></IconButton>
        <IconButton label={`Redo (${shortcutLabel('redo')})`} {...helpAttr('undo-redo')} size={28}
          onClick={localRedo ? nodeEditRedo! : mainRedo} disabled={!localRedo && !canRedo}><Redo2 size={16} /></IconButton>
        <Divider vertical className="mx-1.5" />
        <Units />
        <IconButton label={darkMode ? 'Light theme' : 'Dark theme'} {...helpAttr('theme')} size={28} onClick={toggleDarkMode}>
          {darkMode ? <Moon size={16} /> : <Sun size={16} />}
        </IconButton>
        {/* Help mode: the next click on any control opens its help page (help/HelpMode.tsx).
            The mode's own control, so it gets through while the mode is on — and turns it off. */}
        <span className="contents" data-help-ui>
          <IconButton label={helpMode ? 'Leave help mode (Esc)' : 'Help (?) — then click any button or panel to read about it'}
            active={helpMode} size={28} onClick={() => setHelpMode(!helpMode)}><CircleHelp size={16} /></IconButton>
        </span>
        <span className="w-3" />
        <button type="button" {...helpAttr('export-gcode')} onClick={() => setExportOpen(true)}
          title={hasToolpaths ? 'Export G-code' : 'Export G-code (no toolpaths yet)'}
          className="flex items-center gap-2 h-8 px-3 rounded-md bg-inverse text-on-inverse text-body font-semibold hover:bg-inverse/90 transition-colors">
          <Download size={16} />
          Export G-code
        </button>
      </div>

      <HelpPanel />
      {mcpOpen && <McpDialog onClose={() => setMcpOpen(false)} />}
      {preflight && (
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
      <ConfirmNewProjectDialog />
      <ScreenCalibrationDialog />
    </header>
  )
}
