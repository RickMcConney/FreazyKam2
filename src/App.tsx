import { useEffect, lazy, Suspense } from 'react'
import { preloadFonts, loadFont, SINGLE_LINE_FONT_FAMILY } from './shapes/textGenerator'
import Toolbar from './components/Toolbar'
import Sidebar from './components/Sidebar'
import StatusBar from './components/StatusBar'
import ToolLibraryPanel from './panels/ToolLibraryPanel'
import PostProcessorPanel from './panels/PostProcessorPanel'
import { useUIStore, type WorkspaceTab } from './store/uiStore'
import { usePostProcessorStore } from './store/postProcessorStore'
import { activeSpindleReversed, opsWithSpindleHand } from './cam/spindleHand'
import { usePathsStore } from './store/pathsStore'
import { openProjectFile, requestNewProject, clearDocumentStock, reloadWouldLoseWork } from './io/projectLoad'
import { triggerProjectSave } from './io/fileSystem'
import SaveDialog from './components/SaveDialog'
import EscapementInfoPanel from './panels/EscapementInfoPanel'
import ClockInfoPanel from './panels/ClockInfoPanel'
import MachineControlPanel from './panels/MachineControlPanel'
import { useMachineStore } from './machine/machineStore'
import { useWorkpieceStore } from './store/workpieceStore'
import { useToolpathStore, pathIdsOf, type AnyOperation } from './store/toolpathStore'
import { useTabStore } from './store/tabStore'
import { useToolStore } from './store/toolStore'
import { useTimelineStore } from './timeline/timelineStore'
import { regenerateOperation, regenerateMany } from './cam/regenerate'
import { opsWithStaleStepDown } from './cam/feedDependents'
import { opsAffectedByStockChange } from './cam/stockDependents'
import { useSimStore } from './store/simStore'
import { installSimAutoReload } from './sim/simAutoReload'
import { installRegistrationSync } from './tools/registrationOps'
import { installPathClipboard } from './io/pathClipboard'
import { HelpMode, HelpModeBanner } from './help/HelpMode'
import { helpAttr, type HelpTopic } from './help/helpTopics'
import { installAutosave, armAutosave, readSnapshot, clearSnapshot, applySnapshot, pruneSnapshots, tabWasDiscarded } from './io/autosave'
import { token } from './tokens'
import { setActiveTheme } from './colors'

const CanvasStage = lazy(() => import('./canvas/CanvasStage'))
const ThreeView = lazy(() => import('./three/ThreeView'))
const TimelinePanel = lazy(() => import('./panels/TimelinePanel'))

const WORKSPACE_TABS: { id: WorkspaceTab; label: string; help: HelpTopic }[] = [
  { id: '2d', label: '2D View', help: 'view-2d' },
  { id: '3d', label: '3D View', help: 'view-3d' },
  { id: 'tools', label: 'Tool Library', help: 'tool-library' },
  { id: 'postprocessor', label: 'Post-Processor', help: 'post-processor' },
  { id: 'machine', label: 'Machine', help: 'machine-tab' },
]

function MainWorkspace() {
  // Individual selectors — whole-store destructuring re-rendered the entire
  // workspace on every uiStore change (bugs.md H5).
  const workspaceTab = useUIStore((s) => s.workspaceTab)
  const setWorkspaceTab = useUIStore((s) => s.setWorkspaceTab)
  const machineConnected = useMachineStore((s) => s.link === 'connected')

  return (
    <main className="flex-1 flex flex-col overflow-hidden">
      {/* Tab bar */}
      <div className="flex border-b border-default bg-hover flex-shrink-0">
        {WORKSPACE_TABS.map((tab) => (
          <button
            key={tab.id}
            {...helpAttr(tab.help)}
            onClick={() => setWorkspaceTab(tab.id)}
            className={[
              'px-4 py-1.5 text-body border-r border-default transition-colors',
              workspaceTab === tab.id
                ? 'bg-raised text-primary border-b-2 border-b-tint-select-fg -mb-px'
                : 'text-secondary hover:text-primary hover:bg-hover',
            ].join(' ')}
          >
            {tab.label}
            {/* The connection outlives the tab, so the tab shows that it is up. */}
            {tab.id === 'machine' && machineConnected && (
              <span className="inline-block w-2 h-2 ml-1.5 rounded-full bg-green-500 align-middle" title="Connected" />
            )}
          </button>
        ))}
      </div>

      {/* Content area (flex-col: canvas takes remaining space, viewer is fixed-height below) */}
      <div className="flex-1 flex flex-col overflow-hidden bg-canvas">
        {/* Canvas + overlays */}
        <div className="flex-1 relative overflow-hidden">
          <HelpModeBanner />
          {workspaceTab === '2d' && (
            <Suspense fallback={<div className="w-full h-full flex items-center justify-center text-secondary text-body">Loading canvas…</div>}>
              <CanvasStage />
            </Suspense>
          )}

          {workspaceTab === '3d' && (
            <Suspense fallback={<div className="w-full h-full flex items-center justify-center text-secondary text-body">Loading 3D view…</div>}>
              <ThreeView />
            </Suspense>
          )}
          {workspaceTab === 'tools' && <div className="contents" {...helpAttr('tool-library')}><ToolLibraryPanel /></div>}
          {workspaceTab === 'postprocessor' && <div className="contents" {...helpAttr('post-processor')}><PostProcessorPanel /></div>}
          {workspaceTab === 'machine' && <div className="contents" {...helpAttr('machine-tab')}><MachineControlPanel /></div>}
        </div>

        {workspaceTab === '2d' && (
          <div className="contents" {...helpAttr('objects-strip')}>
            <Suspense fallback={null}>
              <TimelinePanel />
            </Suspense>
          </div>
        )}
      </div>
    </main>
  )
}

function useKeyboardShortcuts() {
  // No store subscriptions: the handler reads getState() at keypress time, so
  // App no longer re-renders its whole subtree on every path edit / selection
  // change / history push (bugs.md H5).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const inInput =
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      if (inInput && !e.ctrlKey && !e.metaKey) return

      const mod = e.ctrlKey || e.metaKey

      if (mod && (e.key === 's' || e.key === 'S')) { e.preventDefault(); void triggerProjectSave(); return }
      if (mod && e.key === 'o') { e.preventDefault(); void openProjectFile(); return }
      if (mod && e.key === 'n') { e.preventDefault(); requestNewProject(); return }

      if (inInput) return

      if (mod && e.key === 'z') {
        e.preventDefault()
        // Local (node-edit/pen/drill) undo only while it has something to undo;
        // otherwise fall through to timeline undo — e.g. a cross-path join clears
        // the local stack and is undone via the timeline event it wrote.
        const { nodeEditUndo, nodeEditCanUndo } = useUIStore.getState()
        if (nodeEditUndo && nodeEditCanUndo) { nodeEditUndo(); return }
        useTimelineStore.getState().undo()
        return
      }
      if (mod && (e.key === 'y' || e.key === 'Z')) {
        e.preventDefault()
        const { nodeEditRedo, nodeEditCanRedo } = useUIStore.getState()
        if (nodeEditRedo && nodeEditCanRedo) { nodeEditRedo(); return }
        useTimelineStore.getState().redo()
        return
      }
      // Duplicate is a STAMP: copies follow the cursor and each click places one (useStampTool);
      // Cmd+D again, Esc or another tool ends it.
      if (mod && e.key === 'd') { e.preventDefault(); useUIStore.getState().toggleStamp(usePathsStore.getState().selectedIds); return }
      // Group / Ungroup. Shift+G arrives as 'G' on most layouts, so both are tested.
      if (mod && (e.key === 'g' || e.key === 'G')) {
        e.preventDefault()
        const ps = usePathsStore.getState()
        if (e.shiftKey) ps.ungroupSelected(); else ps.groupSelected()
        return
      }

      // EVERYTHING BELOW IS A BARE LETTER, so a held modifier disqualifies it.
      // Without this line the single-key tool shortcuts also fired for the
      // browser's own chords: Ctrl+C / Cmd+C copied the selection AND toggled
      // the Constrain tool on the way past.
      if (mod) return

      if (e.code === 'Space') {
        const sim = useSimStore.getState()
        if (sim.gcode) { e.preventDefault(); sim.playing ? sim.pause() : sim.play(); return }
      }
      if (e.key === 's' || e.key === 'S') { useUIStore.getState().toggleSnap(); return }
      if (e.key === 'l' || e.key === 'L') { useUIStore.getState().toggleMoveLock(); return }
      // C enters (and leaves) the Constrain tool. Escape also leaves it, so this
      // is the shortcut for turning it ON without the toolbar.
      if (e.key === 'c' || e.key === 'C') {
        const ui = useUIStore.getState()
        ui.setActiveTool(ui.activeTool === 'constrain' ? 'select' : 'constrain')
        return
      }
      // M enters (and leaves) the Measure tool.
      if (e.key === 'm' || e.key === 'M') {
        const ui = useUIStore.getState()
        ui.setActiveTool(ui.activeTool === 'measure' ? 'select' : 'measure')
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (!useUIStore.getState().nodeEditPathId) usePathsStore.getState().deleteSelected()
        return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

function useStockDependentSync() {
  useEffect(() => {
    return useWorkpieceStore.subscribe((state, prev) => {
      if (
        state.widthMM === prev.widthMM &&
        state.heightMM === prev.heightMM &&
        state.thicknessMM === prev.thicknessMM &&
        state.origin === prev.origin
      ) return
      // Held cuts: tabs on their paths, or the sheet's strips — which any profile may cross.
      const tabbed = new Set(useTabStore.getState().tabs.map((t) => t.pathId))
      // (A 3D Profile is held by its model's tabs only: the strips are for 2D cuts.)
      const isHeld = (op: AnyOperation) => pathIdsOf(op).some((id) => tabbed.has(id))
        || (op.type !== 'profile3d' && !!state.bridges)
      const stale = opsAffectedByStockChange(useToolpathStore.getState().operations, prev, state, isHeld)
      // The loaded program was cut for the OLD stock, and the 3D view rebuilds its stock on
      // this same change — re-carving that program into it, only to carve again when the
      // regenerate lands. Drop it now (as a path edit does, regenerateAffectedMany) so the
      // simulator carves once, from the new toolpaths; it stays armed to reload them.
      if (stale.length > 0) useSimStore.getState().invalidateSim()
      for (const op of stale) regenerateOperation(op.id)
    })
  }, [])
  // …and the auto step-downs: they are worked out from the material's hardness, the
  // machine's rigidity and the Auto Feeds switch, and baked into the toolpath — so a change
  // to any of them regenerates the toolpaths whose step-down it actually moves.
  useEffect(() => {
    return useWorkpieceStore.subscribe((state, prev) => {
      if (state.material === prev.material && state.machineRigidity === prev.machineRigidity &&
        state.autoFeedEnabled === prev.autoFeedEnabled) return
      const stale = opsWithStaleStepDown(useToolpathStore.getState().operations, useToolStore.getState().tools)
      if (stale.length > 0) regenerateMany(stale)
    })
  }, [])
}

// …and the spindle's sense. Every profile, pocket and trochoidal (and a one-hand 3D Profile)
// is generated for the way the spindle turns, read off the active post's spindle-on line
// (cam/spindleHand.ts): switch to a post that says M4, or edit M3 to M4, and their climb is
// the other way round. Nothing else regenerates on a post change, so this one has to.
function useSpindleHandSync() {
  useEffect(() => {
    return usePostProcessorStore.subscribe((state, prev) => {
      if (state.profiles === prev.profiles && state.activeId === prev.activeId) return
      if (activeSpindleReversed(state) === activeSpindleReversed(prev)) return
      const handed = opsWithSpindleHand(useToolpathStore.getState().operations)
      if (handed.length > 0) regenerateMany(handed)
    })
  }, [])
}

// While the simulator is up, keep it in step with the program — see sim/simAutoReload.ts.
function useSimAutoReload() {
  useEffect(() => installSimAutoReload(), [])
}

// A double-sided or tiled job's holes drill themselves — see tools/registrationOps.ts.
function useRegistrationSync() {
  useEffect(() => installRegistrationSync(), [])
}

// Ctrl+C / Ctrl+V on the document, carrying paths as the app's own objects so a
// gear pasted into another project is still a gear — see io/pathClipboard.ts.
function usePathClipboard() {
  useEffect(() => installPathClipboard(), [])
}

// Crash / tab-discard recovery — see io/autosave.ts for why this exists.
//
// UNSAVED WORK IS PUT BACK, NEVER OFFERED BACK. This asked first, in a modal, and
// the question had only one answer: the snapshot exists because the session
// ended without the user's say-so, so the choice on the table was between their
// own work and an empty screen. A dialog in front of that is a step to get past,
// not a decision — and the way to an empty screen was never the dialog anyway,
// it is New Project, which is one keystroke away.
//
// New Project itself DOES ask, for the opposite reason: it resets the timeline, so it is
// the one action here that is not undoable, and a slipped Ctrl+N cost a user their work.
// See requestNewProject (io/projectLoad.ts).
//
// Order still matters: installAutosave() subscribes immediately but writes
// nothing until armed, and arming waits on the boot-time read. Otherwise the
// empty document this mounts over would overwrite the snapshot before it is
// read back.
function useAutosave() {
  useEffect(() => {
    const dispose = installAutosave()
    void (async () => {
      const snap = await readSnapshot()
      // A snapshot of a document that WAS saved is just a stale mirror of a file
      // on disk: it is on disk under its own name, so it is dropped rather than
      // reopened behind the user's back.
      if (snap && snap.dirty && (snap.pathCount > 0 || snap.opCount > 0)) {
        const ok = applySnapshot(snap)
        // SAID OUT LOUD, because the one thing a silent restore could hide is
        // that this document is not saved anywhere. The wording separates the
        // two ways a session ends: a discard is the browser's doing and worth
        // naming, anything else the user may have half-expected.
        useUIStore.getState().showStatus(
          ok
            ? `Restored ${snap.name} — unsaved work from ${tabWasDiscarded()
                ? 'before the browser put this tab to sleep'
                : 'your last session'}. Ctrl+N for an empty project.`
            : 'Could not restore the last session — the backup was unreadable.',
          ok ? 'info' : 'error',
        )
      } else {
        if (snap) await clearSnapshot()
        // Nothing came back, so nothing of the last document may stay either: its strips,
        // tiling and double-sided setting are persisted with the stock (projectLoad
        // `clearDocumentStock`). Each of those writes records an undo step, so the log is
        // restarted after them — Ctrl+Z must not bring the old strips back.
        clearDocumentStock()
        useTimelineStore.getState().resetToCurrentState()
      }
      armAutosave()
      // Last, and unawaited: the records of tabs that closed weeks ago are
      // landfill, and clearing them must never delay the project appearing.
      void pruneSnapshots()
    })()
    return dispose
  }, [])
}

// ASK BEFORE A RELOAD THROWS THE UNDO HISTORY AWAY. The drawing survives a reload (the
// autosave, or the file it was saved to) but the history does not, and a reload is easy to
// hit by mistake. The browser shows its own "Leave site?" dialog — a page can ask for it,
// not word it — and only once the user has interacted with the page. It also asks on
// closing the tab, and on the dev server's full reload, which loses the history just the
// same. A tab DISCARD fires no beforeunload, which is what the autosave is for.
function useLeaveGuard() {
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!reloadWouldLoseWork()) return
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])
}

// A preset the user never edited moves to the new version by itself (postProcessorStore), and
// its next export can differ from the last, so it is said rather than done quietly.
function useBuiltinUpdateNotice() {
  useEffect(() => {
    const names = usePostProcessorStore.getState().updatedBuiltins
    if (names.length) useUIStore.getState().showStatus(`Post-processor updated: ${names.join(', ')}`)
  }, [])
}

// The theme is an attribute on <html> that tokens.css keys on; app/index.html sets it before
// the first paint from the same persisted preference, so a light-theme reload doesn't flash.
function useTheme() {
  const darkMode = useUIStore((s) => s.darkMode)
  setActiveTheme(darkMode ? 'dark' : 'light')
  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light'
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', token('bg/app', darkMode ? 'dark' : 'light'))
  }, [darkMode])
}

export default function App() {
  useKeyboardShortcuts()
  useStockDependentSync()
  useSpindleHandSync()
  useSimAutoReload()
  useRegistrationSync()
  usePathClipboard()
  useAutosave()
  useLeaveGuard()
  useBuiltinUpdateNotice()
  useTheme()
  const activeTool = useUIStore(s => s.activeTool)
  useEffect(() => {
    if (activeTool === 'text') preloadFonts()
    // A gear carries its tooth count in the single-stroke face, so fetch just
    // that one when the gear tool is picked — it is needed before the first gear
    // is drawn, not after.
    if (activeTool === 'gear') loadFont(SINGLE_LINE_FONT_FAMILY)
  }, [activeTool])
  return (
    <div className="h-screen w-screen flex flex-col bg-raised text-primary overflow-hidden">
      <Toolbar />
      <div className="flex flex-1 overflow-hidden">
        <Sidebar />
        <MainWorkspace />
      </div>
      <div className="contents" {...helpAttr('status-bar')}><StatusBar /></div>
      <SaveDialog />
      <HelpMode />
      {/* Floats over everything and takes no focus — it is a readout being
          watched while a spinner is held down, not a dialog. */}
      <EscapementInfoPanel />
      <ClockInfoPanel />
    </div>
  )
}
