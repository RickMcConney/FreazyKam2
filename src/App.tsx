import { FileCode, PanelLeftOpen } from 'lucide-react'
import { useEffect, lazy, Suspense } from 'react'
import { loadFont } from './shapes/textGenerator'
import { SINGLE_LINE_FONT_FAMILY } from './shapes/fontLibrary'
import TopBar from './components/TopBar'
import UpdateBar from './components/UpdateBar'
import { reportTheme } from './desktop/bridge'
import { installMenuCommands } from './desktop/menuCommands'
import { undo, redo } from './timeline/undoRedo'
import { ProjectSheet } from './components/ProjectSettings'
import { selectAllOnSheet } from './canvas/useSheets'
import { Sheet, IconButton } from './ui'
import LeftPanel from './design/LeftPanel'
import ToolRail from './design/ToolRail'
import StartPanel from './design/StartPanel'
import SimulatePanel, { SimViewBar, showSimControls } from './design/SimulatePanel'
import GcodeViewer from './panels/GcodeViewer'
import SdCardPanel from './panels/SdCardPanel'
import StatusBar from './components/StatusBar'
import ToolLibrarySheet from './panels/ToolLibrary'
import { SpindleLink } from './panels/SpindleLibrary'
import PostProcessorPanel from './panels/PostProcessorPanel'
import { MachineSettings, MachineNameField } from './panels/WorkpiecePanel'
import { useUIStore, showsCanvas } from './store/uiStore'
import { openGroupMenuAtSelection, showToolGroup } from './design/toolMenus'
import { usePostProcessorStore } from './store/postProcessorStore'
import { activeSpindleReversed, opsWithSpindleHand } from './cam/spindleHand'
import { usePathsStore } from './store/pathsStore'
import { requestNewProject, clearDocumentStock, reloadWouldLoseWork } from './io/projectLoad'
import { installBackGuard, leavingByChoice } from './io/backGuard'
import { triggerProjectSave, triggerProjectSaveAs } from './io/fileSystem'
import { openProjectFile } from './io/openFile'
import { connectDocument } from './desktop/document'
import OpenedSettingsDialog from './components/OpenedSettingsDialog'
import SaveDialog from './components/SaveDialog'
import EscapementInfoPanel from './panels/EscapementInfoPanel'
import ClockInfoPanel from './panels/ClockInfoPanel'
import MachineControlPanel from './panels/MachineControlPanel'
import { useWorkpieceStore } from './store/workpieceStore'
import { useToolpathStore, pathIdsOf, type AnyOperation } from './store/toolpathStore'
import { useTabStore } from './store/tabStore'
import { useToolStore } from './store/toolStore'
import { useTimelineStore } from './timeline/timelineStore'
import { regenerateMany } from './cam/regenerate'
import { opsWithStaleStepDown } from './cam/feedDependents'
import { opsWithOldToolShape, reshapedTools } from './cam/toolShapes'
import { safeHeightDrifted } from './cam/programOps'
import { useMaterialStore, materialInfo, sameMaterial } from './store/materialStore'
import { useSpindleStore } from './store/spindleStore'
import { migrateCustomSpindle, syncActiveSpindleRange } from './store/spindleMigrate'
import { installMachineLibrary } from './store/machineSwitch'
import { ImportMachines, MachineList, MachineLookPicker } from './panels/MachineList'
import { opsAffectedByStockChange } from './cam/stockDependents'
import { useSimStore } from './store/simStore'
import { installSimAutoReload } from './sim/simAutoReload'
import { installRotarySeat } from './store/rotarySeat'
import { useSimClock } from './sim/useSimClock'
import { installRegistrationSync } from './tools/registrationOps'
import { installPathClipboard } from './io/pathClipboard'
import { HelpMode, HelpModeBanner } from './help/HelpMode'
import { helpAttr } from './help/helpTopics'
import { installAutosave, armAutosave, readSnapshot, clearSnapshot, applySnapshot, pruneSnapshots, tabWasDiscarded } from './io/autosave'
import { token } from './tokens'
import { matchShortcut } from './shortcuts'
import { ContextMenuHost } from './ui/contextMenu'
import { dialogOpen, modalOpen } from './ui/layers'
import { stepProgram } from './design/stepProgram'
import { usePanelFold } from './design/panelRoom'
import { installWakeLock } from './machine/wakeLock'
import { isPhone } from './util/phone'
import { PhoneMachine, PhoneNotice } from './components/PhoneNotice'
import { CommandPalette, togglePalette } from './components/CommandPalette'
import { setActiveTheme } from './colors'

const CanvasStage = lazy(() => import('./canvas/CanvasStage'))
const ThreeView = lazy(() => import('./three/ThreeView'))

function MainWorkspace() {
  // Individual selectors — whole-store destructuring re-rendered the entire
  // workspace on every uiStore change (bugs.md H5).
  const step = useUIStore((s) => s.step)
  const simView = useUIStore((s) => s.simView)
  const canvas = useUIStore((s) => showsCanvas(s))

  return (
    <main className="flex-1 min-w-0 flex flex-col overflow-hidden bg-canvas">
      <div className="flex-1 relative overflow-hidden">
        <HelpModeBanner />
        {/* ONE canvas for Design and Simulate in 2D: it stays mounted between
            them, so the zoom and the view survive a step change. */}
        {canvas && (
          <Suspense fallback={<div className="w-full h-full flex items-center justify-center text-secondary text-body">Loading canvas…</div>}>
            <CanvasStage />
          </Suspense>
        )}
        {step === 'simulate' && simView === '3d' && (
          <Suspense fallback={<div className="w-full h-full flex items-center justify-center text-secondary text-body">Loading 3D view…</div>}>
            <ThreeView />
          </Suspense>
        )}
        {step === 'simulate' && <SimViewBar />}
        {step === 'machine' && <div className="contents" {...helpAttr('machine-tab')}>{isPhone() ? <PhoneMachine /> : <MachineControlPanel />}</div>}
      </div>
    </main>
  )
}

// What sits LEFT of the main view in each step: in Design the tool list, or in its place, while
// something new is being set up, the start panel (design/StartPanel); in Simulate
// the G-code; on the Machine the card's files.
function LeftColumn() {
  const step = useUIStore((s) => s.step)
  const hasGcode = useSimStore((s) => !!s.gcode)
  const { folded, setFolded: fold } = usePanelFold('left')
  const column = 'flex-shrink-0 flex flex-col bg-panel border-r border-subtle min-h-0 overflow-hidden'
  if (step === 'machine' && isPhone()) return null
  if (step === 'machine') return <aside className={`w-[280px] xl:w-[320px] ${column}`} aria-label="Machine and job"><SdCardPanel /></aside>
  if (step === 'simulate') {
    if (!hasGcode) return null
    return folded ? (
      <aside className={`w-12 items-center pt-2.5 gap-1 ${column}`} aria-label="G-code (folded)">
        <IconButton label="Show the G-code" size={28} onClick={() => fold(false)}><PanelLeftOpen size={16} /></IconButton>
        <span className="w-6 h-px bg-default my-1" />
        <IconButton label="G-code" size={36} onClick={() => fold(false)}><FileCode size={18} /></IconButton>
      </aside>
    ) : <aside className={`w-[320px] ${column}`} aria-label="G-code"><GcodeViewer onFold={() => fold(true)} /></aside>
  }
  return <><ToolRail /><StartPanel /></>
}

// What sits RIGHT of the main view: in Design the one panel (design/LeftPanel) — the project,
// and in its place whatever is being edited; in Simulate the run's panel.
function RightColumn() {
  const step = useUIStore((s) => s.step)
  if (step === 'simulate') return <SimulatePanel />
  if (step !== 'design') return null
  return <LeftPanel />
}

// The Tool library, the post-processor, the machine profile and the project settings open as
// sheets over whatever step is on show.
function Sheets() {
  const sheet = useUIStore((s) => s.sheet)
  const setSheet = useUIStore((s) => s.setSheet)
  const close = useUIStore((s) => s.closeSheet)
  return (
    <>
      <ToolLibrarySheet open={sheet === 'tools'} onClose={close} />
      <ProjectSheet />
      <Sheet open={sheet === 'post'} onClose={close} title="Post-processor" width={1100} actions={<SpindleLink />}>
        <div className="flex-1 min-w-0 flex flex-col" {...helpAttr('post-processor')}><PostProcessorPanel /></div>
      </Sheet>
      {/* The router on the desk (issue #7): this browser's, never a project's. A sheet, so the
          Machine step, the Workshop menu and the link under an operation's feeds all open it
          where they are. */}
      <Sheet open={sheet === 'machine'} onClose={close} width={1080}
        title={<span className="flex items-center gap-3 mb-1.5">Machine:<MachineLookPicker /><MachineNameField /></span>}
        subtitle="The machine in use. Kept in this browser, not in projects."
        actions={<><ImportMachines /><button type="button" onClick={() => setSheet('post')}
          className="inline-flex items-center gap-2 h-8 px-3 rounded-md border border-default text-body text-tint-select-fg whitespace-nowrap hover:bg-hover">
          Post-processor…</button></>}>
        <div className="flex-1 min-w-0 flex" {...helpAttr('machine-profile')}><MachineList /><MachineSettings /></div>
      </Sheet>
    </>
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

      const ui = useUIStore.getState()
      const sc = matchShortcut(e, { step: ui.step, canvas: showsCanvas(ui) && !modalOpen() })
      if (!sc) return
      // A dialog takes every key until it is answered. The file shortcuts are still kept from
      // the browser, whose own ⌘S and ⌘O would open over it.
      if (dialogOpen()) {
        if (['save', 'save-as', 'open', 'new', 'palette'].includes(sc.id)) e.preventDefault()
        if (sc.id === 'palette') togglePalette()
        return
      }
      // In a field only the file shortcuts work; undo there is the field's own.
      if (inInput && !['save', 'save-as', 'open', 'new', 'palette'].includes(sc.id)) return

      const toggleTool = (tool: 'pen' | 'text' | 'measure' | 'constrain') =>
        ui.pickTool(ui.activeTool === tool ? 'select' : tool)

      switch (sc.id) {
        case 'palette': e.preventDefault(); togglePalette(); return
        case 'save': e.preventDefault(); void triggerProjectSave(); return
        case 'save-as': e.preventDefault(); void triggerProjectSaveAs(); return
        case 'open': e.preventDefault(); void openProjectFile(); return
        case 'new': e.preventDefault(); requestNewProject(); return
        case 'undo': e.preventDefault(); undo(); return
        case 'redo': case 'redo-alt': e.preventDefault(); redo(); return
        // Duplicate is a STAMP: copies follow the cursor and each click places one (useStampTool);
        // Cmd+D again, Esc or another tool ends it.
        case 'duplicate': e.preventDefault(); ui.toggleStamp(usePathsStore.getState().selectedIds); return
        case 'group': e.preventDefault(); usePathsStore.getState().groupSelected(); return
        case 'select-all': e.preventDefault(); selectAllOnSheet(); return
        case 'deselect': e.preventDefault(); usePathsStore.getState().selectPath(null); return
        case 'ungroup': e.preventDefault(); usePathsStore.getState().ungroupSelected(); return
        case 'play': {
          const sim = useSimStore.getState()
          if (sim.gcode) { e.preventDefault(); sim.playing ? sim.pause() : sim.play() }
          return
        }
        case 'sim-controls': e.preventDefault(); showSimControls(!ui.simControls); return
        case 'prev-op': case 'next-op': if (stepProgram(sc.id === 'next-op' ? 1 : -1)) e.preventDefault(); return
        case 'hide-op': {
          const id = ui.machineFormActive ? ui.editOpId : null
          const op = id ? useToolpathStore.getState().operations.find((o) => o.id === id) : undefined
          if (!op) return
          e.preventDefault()
          useToolpathStore.getState().toggleVisibility(op.id)
          ui.showStatus(`${op.name} ${op.visible ? 'hidden — left out of the exported G-code' : 'shown again'}.`)
          return
        }
        case 'select': ui.pickTool('select'); return
        // Modify and Add toolpath: the tool list's group as a small menu beside the selection.
        case 'path-tools': openGroupMenuAtSelection('pathtools'); return
        case 'add-toolpath': openGroupMenuAtSelection('toolpaths'); return
        case 'pen': toggleTool('pen'); return
        case 'text': toggleTool('text'); return
        case 'shapes': showToolGroup('shapes'); return
        case 'snap': ui.toggleSnap(); return
        case 'lock': ui.toggleMoveLock(); return
        // C and M enter and leave their tool; Escape also leaves it.
        case 'constrain': toggleTool('constrain'); return
        case 'measure': toggleTool('measure'); return
        case 'delete':
          if (!ui.nodeEditPathId) usePathsStore.getState().deleteSelected()
          return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

// The desktop app's menu bar.
function useMenuCommands() {
  useEffect(() => installMenuCommands(), [])
}

function useStockDependentSync() {
  useEffect(() => {
    return useWorkpieceStore.subscribe((state, prev) => {
      if (
        state.widthMM === prev.widthMM &&
        state.heightMM === prev.heightMM &&
        state.thicknessMM === prev.thicknessMM &&
        state.origin === prev.origin &&
        state.rotary === prev.rotary
      ) return
      // Held cuts: tabs on their paths, or the sheet's strips — which any profile may cross.
      const tabbed = new Set(useTabStore.getState().tabs.map((t) => t.pathId))
      // (A 3D Profile is held by its model's tabs only: the strips are for 2D cuts.)
      const isHeld = (op: AnyOperation) => pathIdsOf(op).some((id) => tabbed.has(id))
        || (op.type !== 'profile3d' && !!state.bridges)
      // Depths given as a percentage of the thickness first: the rest is judged on the new ones.
      const moved = new Set(state.thicknessMM !== prev.thicknessMM ? useToolpathStore.getState().followStockThickness() : [])
      const { operations } = useToolpathStore.getState()
      const affected = new Set(opsAffectedByStockChange(operations, prev, state, isHeld))
      const stale = operations.filter((op) => moved.has(op.id) || affected.has(op))
      // The loaded program was cut for the OLD stock, and the 3D view rebuilds its stock on
      // this same change — re-carving that program into it, only to carve again when the
      // regenerate lands. Drop it now (as a path edit does, regenerateAffectedMany) so the
      // simulator carves once, from the new toolpaths; it stays armed to reload them.
      if (stale.length > 0) useSimStore.getState().invalidateSim()
      regenerateMany(stale)
    })
  }, [])
  // The safe height is in every toolpath, 3D ones included, but only as the Z of its travel
  // moves: they are moved, and nothing is generated again (but for a height that cannot be told
  // from the approach's).
  useEffect(() => useWorkpieceStore.subscribe((state, prev) => {
    if (state.safeHeightMM === prev.safeHeightMM) return
    if (!useToolpathStore.getState().operations.some((op) => safeHeightDrifted(op, state.safeHeightMM))) return
    useSimStore.getState().invalidateSim()
    const left = useToolpathStore.getState().restateSafeHeight()
    if (left.length > 0) regenerateMany(left)
  }), [])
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
  // The same goes for editing the stock's material in the material library: new numbers
  // under the same id move the auto step-downs just as switching to another material does.
  useEffect(() => {
    return useMaterialStore.subscribe((state, prev) => {
      const id = useWorkpieceStore.getState().material
      if (sameMaterial(materialInfo(id, state), materialInfo(id, prev))) return
      const stale = opsWithStaleStepDown(useToolpathStore.getState().operations, useToolStore.getState().tools)
      if (stale.length > 0) regenerateMany(stale)
    })
  }, [])
}

// …and the bits themselves. A toolpath is made for the shape of its cutter, so a new angle,
// diameter or corner in the tool library regenerates what cuts with it (its feed and speed do
// not: the G-code writer reads those). After a pause: the library's fields write as they are typed.
const TOOL_EDIT_SETTLE_MS = 800
function useToolShapeSync() {
  useEffect(() => {
    const reshaped = new Set<string>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = useToolStore.subscribe((state, prev) => {
      if (state.tools === prev.tools) return
      const ids = reshapedTools(prev.tools, state.tools)
      if (ids.length === 0) return
      for (const id of ids) reshaped.add(id)
      clearTimeout(timer)
      timer = setTimeout(() => {
        const old = opsWithOldToolShape(useToolpathStore.getState().operations, useToolStore.getState().tools, reshaped)
        reshaped.clear()
        if (old.length === 0) return
        useSimStore.getState().invalidateSim()
        regenerateMany(old)
      }, TOOL_EDIT_SETTLE_MS)
    })
    return () => { off(); clearTimeout(timer) }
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

// The spindle library: a router from before it existed moves in, and editing the spindle
// in use moves the speed range Auto Feeds works in (store/spindleMigrate.ts). And the list of
// machines, which keeps up with every edit to the one in use (store/machineSwitch.ts).
function useWorkshopSync() {
  useEffect(() => {
    // The list of machines first: it says which machine's spindle this is.
    const offMachines = installMachineLibrary()
    migrateCustomSpindle()
    const offSpindles = useSpindleStore.subscribe((state, prev) => {
      if (state.spindles !== prev.spindles) syncActiveSpindleRange(prev.spindles)
    })
    return () => { offSpindles(); offMachines() }
  }, [])
}

// The screen stays on while a job runs — see machine/wakeLock.ts.
function useWakeLock() {
  useEffect(() => installWakeLock(), [])
}

// While the simulator is up, keep it in step with the program — see sim/simAutoReload.ts.
function useSimAutoReload() {
  useEffect(() => installSimAutoReload(), [])
  // Before anything reads them: the models of a restored project are already seated in it.
  useEffect(() => installRotarySeat(), [])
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
    let disconnect: (() => void) | undefined, gone = false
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
      if (!gone) disconnect = connectDocument()
      // Last, and unawaited: the records of tabs that closed weeks ago are
      // landfill, and clearing them must never delay the project appearing.
      void pruneSnapshots()
    })()
    return () => { gone = true; disconnect?.(); dispose() }
  }, [])
}

// ASK BEFORE A RELOAD THROWS THE UNDO HISTORY AWAY. The drawing survives a reload (the
// autosave, or the file it was saved to) but the history does not, and a reload is easy to
// hit by mistake. The browser shows its own "Leave site?" dialog — a page can ask for it,
// not word it — and only once the user has interacted with the page. Back is caught before it
// comes to that, and asks in our own (io/backGuard). It also asks on
// closing the tab, and on the dev server's full reload, which loses the history just the
// same. A tab DISCARD fires no beforeunload, which is what the autosave is for.
function useLeaveGuard() {
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (leavingByChoice() || !reloadWouldLoseWork()) return
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    const offBack = installBackGuard()
    return () => { offBack(); window.removeEventListener('beforeunload', onBeforeUnload) }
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
    reportTheme(darkMode ? 'dark' : 'light')
  }, [darkMode])
}

export default function App() {
  useSimClock()
  useKeyboardShortcuts()
  useMenuCommands()
  useStockDependentSync()
  useToolShapeSync()
  useSpindleHandSync()
  useWorkshopSync()
  useSimAutoReload()
  useWakeLock()
  useRegistrationSync()
  usePathClipboard()
  useAutosave()
  useLeaveGuard()
  useBuiltinUpdateNotice()
  useTheme()
  const activeTool = useUIStore(s => s.activeTool)
  useEffect(() => {
    // A gear carries its tooth count in the single-stroke face, so fetch just
    // that one when the gear tool is picked — it is needed before the first gear
    // is drawn, not after.
    if (activeTool === 'gear') loadFont(SINGLE_LINE_FONT_FAMILY)
  }, [activeTool])
  return (
    <div className="h-dvh w-screen flex flex-col bg-app text-primary overflow-hidden">
      <div className="top-edge" aria-hidden />
      <TopBar />
      <UpdateBar />
      <div className="flex flex-1 overflow-hidden">
        <LeftColumn />
        <MainWorkspace />
        <RightColumn />
      </div>
      <div className="contents" {...helpAttr('status-bar')}><StatusBar /></div>
      <Sheets />
      <SaveDialog />
      <OpenedSettingsDialog />
      <PhoneNotice />
      <HelpMode />
      {/* Floats over everything and takes no focus — it is a readout being
          watched while a spinner is held down, not a dialog. */}
      <EscapementInfoPanel />
      <ClockInfoPanel />
      {/* The one right-click menu, and no browser menu where the app has none. */}
      <ContextMenuHost />
      <CommandPalette />
    </div>
  )
}
