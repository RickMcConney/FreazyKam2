import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { RefreshCw } from 'lucide-react'
import { useUIStore, showsCanvas } from '../store/uiStore'
import { useCanvasStore } from '../store/canvasStore'
import { usePathsStore } from '../store/pathsStore'
import { useWorkpieceStore, MM_PER_INCH, lenValue } from '../store/workpieceStore'
import { materialInfo, materialColors, useMaterialLibrary } from '../store/materialStore'
import { openProjectSettings } from '../design/openProjectSettings'
import { usePostProcessorStore } from '../store/postProcessorStore'
import { rigidityInfo } from '../rigidity'
import { originWorldXY } from '../canvas/layers/WorkpieceLayer'
import { BUILD_DATE } from '../version'
import { shapeDisplayName, type ShapeType } from '../shapes/shapeGenerators'
import { majorStepMM, minorStepMM, formatRulerLabel } from '../canvas/gridUtils'
import { useRealScale, scaleLabel } from '../canvas/screenScale'
import { useMachineStore } from '../machine/machineStore'
import { useAppUpdate } from '../pwa/updateStore'
import { helpAttr } from '../help/helpTopics'

function modeLabel(activeTool: string, nodeEditPathId: string | null): string {
  if (nodeEditPathId) return 'Edit Points'
  if (activeTool === 'select') return 'Select'
  if (activeTool === 'pen') return 'Pen'
  if (activeTool === 'drill') return 'Drill'
  if (activeTool === 'constrain') return 'Constrain'
  if (activeTool === 'region') return 'Region'
  if (activeTool === 'measure') return 'Measure'
  if (activeTool === 'stamp') return 'Duplicate'
  return shapeDisplayName(activeTool as ShapeType)
}

// A new version, once one has downloaded. Says how to get it while it cannot be had yet,
// rather than vanishing and leaving a job's end with nothing to say it was ever there.
function UpdateButton() {
  const ready = useAppUpdate((s) => s.ready)
  const apply = useAppUpdate((s) => s.apply)
  const linked = useMachineStore((s) => s.link !== 'disconnected')
  if (!ready) return null
  return (
    <button
      className="flex-shrink-0 whitespace-nowrap flex items-center gap-1 font-medium text-tint-select-fg hover:text-tint-select-fg disabled:text-tertiary"
      disabled={linked}
      title={linked
        ? 'Reloading would drop the machine connection. Disconnect first; a job keeps running but the app could not reconnect until it ends.'
        : 'Reload into the new version of FreazyKam'}
      onClick={apply}
    >
      <RefreshCw size={14} />
      {linked ? 'Update ready, disconnect to install' : 'Update ready, reload'}
    </button>
  )
}

// One line on what the pointer does in this mode (01 Design › StatusBar).
function modeHint(activeTool: string, nodeEditPathId: string | null, selected: boolean, locked: boolean): string {
  if (nodeEditPathId) return 'Drag a point to move it · Click a segment to add one · Esc to finish'
  switch (activeTool) {
    case 'select':
      if (selected && locked) return 'Dragging locked (L) · Shift-drag to move · arrow keys nudge'
      if (selected) return 'Drag to move · corner handles scale (Shift keeps proportions) · rotate handle turns · Shift+middle handle skews'
      return 'Click a part to select it · drag across the canvas to select several'
    case 'pen': return 'Click to add points · Drag for a curve · Double-click to finish'
    case 'text': return 'Click where the text goes'
    case 'constrain': return 'Click a point on one part, then a point on another'
    case 'measure': return 'Click two points to measure between them (a corner, a point on an outline, a centre) · click inside a part to measure from it, then hover another for the gaps'
    case 'stamp': return 'Click to place a copy · Esc to finish'
    default: return 'Drag to draw · Shift keeps proportions'
  }
}

export default function StatusBar() {
  const showCanvas = useUIStore((s) => showsCanvas(s))
  const activeTool = useUIStore((s) => s.activeTool)
  const inSimulate = useUIStore((s) => s.step === 'simulate')
  const inMachine = useUIStore((s) => s.step === 'machine')
  const nodeEditPathId = useUIStore((s) => s.nodeEditPathId)
  const statusMessage = useUIStore((s) => s.statusMessage)
  const clearStatus = useUIStore((s) => s.clearStatus)
  const snapEnabled = useUIStore((s) => s.snapEnabled)
  const moveLocked = useUIStore((s) => s.moveLocked)
  const hasSelection = usePathsStore((s) => s.selectedIds.length > 0)
  const cursorMM = useCanvasStore((s) => s.cursorMM)
  // Stored under the name zoomPct, but the value is the viewport scale in px/mm.
  const viewScale = useCanvasStore((s) => s.zoomPct)
  const setScreenCalibrationOpen = useUIStore((s) => s.setScreenCalibrationOpen)
  const { pxPerMM: realPx } = useRealScale()
  const { units, origin, widthMM, heightMM, thicknessMM, material, machineRigidity, machineName } = useWorkpieceStore(useShallow((s) => ({ units: s.units, origin: s.origin, widthMM: s.widthMM, heightMM: s.heightMM, thicknessMM: s.thicknessMM, material: s.material, machineRigidity: s.machineRigidity, machineName: s.machineName })))
  useMaterialLibrary()
  const link = useMachineStore((s) => s.link)
  const wpos = useMachineStore((s) => s.position.wpos)
  const post = usePostProcessorStore((s) => s.profiles.find((p) => p.id === s.activeId)?.name ?? '')

  const orgWorld = originWorldXY(origin, widthMM, heightMM)
  const cnc = cursorMM ? { x: cursorMM.x - orgWorld.x, y: cursorMM.y - orgWorld.y } : null
  const coord = (mm: number) => (units === 'in' ? mm / MM_PER_INCH : mm).toFixed(2)
  const rig = rigidityInfo(machineRigidity)
  // The stock as W × H × T in the active units, the unit once; the swatch is the stock's colour.
  const n = (mm: number) => String(Number(lenValue(mm, units, 2)))
  const dims = `${n(widthMM)} × ${n(heightMM)} × ${n(thicknessMM)} ${units === 'in' ? 'in' : 'mm'}`
  const swatch = materialColors(material).light

  const gridStepMM = minorStepMM(majorStepMM(viewScale, units), units)
  const gridLabel = formatRulerLabel(gridStepMM, units, false) + (units === 'in' ? '"' : ' mm')

  // Auto-dismiss transient messages; errors/warnings linger longer. Keyed on
  // seq so re-showing the same text restarts the timer.
  useEffect(() => {
    if (!statusMessage) return
    const ms = statusMessage.kind === 'info' ? 5000 : 10000
    const t = setTimeout(clearStatus, ms)
    return () => clearTimeout(t)
  }, [statusMessage, clearStatus])

  const msgColor =
    statusMessage?.kind === 'error' ? 'text-danger'
    : statusMessage?.kind === 'warn' ? 'text-warn'
    : 'text-info'

  const linkText = link === 'connected' ? 'connected' : link === 'connecting' ? 'connecting' : 'not connected'

  return (
    <footer className="h-7 flex items-center gap-4 px-3 bg-app border-t border-subtle text-label text-tertiary select-none flex-shrink-0">
      <div className="flex-1 min-w-0 flex items-center gap-3">
        <span className="text-secondary font-medium whitespace-nowrap">{inSimulate ? 'Simulate' : inMachine ? 'Machine' : modeLabel(activeTool, nodeEditPathId)}</span>
        {statusMessage ? (
          <span className={`${msgColor} truncate min-w-0 cursor-pointer`} title={statusMessage.text} onClick={clearStatus}>
            {statusMessage.text}
          </span>
        ) : (showCanvas || inSimulate || inMachine) && (
          <span className="truncate min-w-0">{inMachine
            ? 'Arrows jog X Y · Page Up/Down jog Z · Esc is feed hold · click the bed to move there'
            : inSimulate
            ? 'Space play/pause · ← / → previous/next operation · drag the timeline to scrub · click a G-code line to go there'
            : modeHint(activeTool, nodeEditPathId, hasSelection, moveLocked)}</span>
        )}
      </div>

      <div className="flex items-center gap-3 flex-shrink-0 whitespace-nowrap">
        {showCanvas && (
          <span className="font-mono text-secondary tabular-nums" title="Pointer position from the origin">
            X <span className="inline-block min-w-[7ch] text-right">{cnc ? coord(cnc.x) : '–'}</span>
            &nbsp;&nbsp;Y <span className="inline-block min-w-[7ch] text-right">{cnc ? coord(cnc.y) : '–'}</span> {units}
          </span>
        )}
        {inMachine && link === 'connected' && (
          <span className="font-mono text-secondary tabular-nums" title="Where the tool is, in work coordinates">
            WPos&nbsp;&nbsp;X {coord(wpos[0])}&nbsp;&nbsp;Y {coord(wpos[1])}&nbsp;&nbsp;Z {coord(wpos[2])}
          </span>
        )}
        {showCanvas && (
          <span className="font-mono" title={`Grid square at this zoom — ${snapEnabled ? 'points snap to it (G turns snapping off)' : 'snapping is off (G)'}`}>
            Grid <span className="inline-block min-w-[6ch] text-right">{gridLabel}</span>
          </span>
        )}
        {/* The 1:1 button zooms against real size; this shows how close the view is to it, and
            recalibrates — on a display never calibrated it is the way in. */}
        {showCanvas && (
          <button className="font-mono hover:text-primary" {...helpAttr('actual-size')}
            title={realPx === null ? 'Calibrate this screen so the 1:1 button shows parts at real size' : 'Zoom against real size on this screen — click to recalibrate'}
            onClick={() => setScreenCalibrationOpen(true)}>
            {realPx === null ? 'Calibrate' : <>Scale <span className="inline-block min-w-[5ch] text-right">{scaleLabel(viewScale, realPx)}</span></>}
          </button>
        )}
        <span className="w-px h-3 bg-default" />
        {/* The stock, in view in every step (the tool list's stock row is Design's only): a
            click opens the project settings. From Rick's icon-panel. */}
        <button type="button" onClick={openProjectSettings} title="Stock material and size: open the project settings"
          className="flex items-center gap-1.5 hover:text-primary">
          <span className="inline-block w-3 h-3 rounded-sm border border-strong"
            style={{ background: `linear-gradient(${swatch}, color-mix(in srgb, ${swatch} 78%, black))` }} />
          <span>{materialInfo(material).label}</span>
          <span className="font-mono">{dims}</span>
        </button>
        <span className="w-px h-3 bg-default" />
        {/* The machine's rigidity, as the stock beside it: a click opens where it is set. */}
        <button type="button" onClick={() => useUIStore.getState().setSheet('machine')} {...helpAttr('machine-profile')}
          title={`Machine rigidity ${machineRigidity} of 5 · ${rig.label}. Sets how aggressive auto feeds & speeds are: open the machine profile`}
          className="flex items-center gap-1.5 hover:text-primary">
          <rig.Icon size={14} className={rig.color} />
          <span>{rig.label}</span>
        </button>
        <span className="w-px h-3 bg-default" />
        <span className="flex items-center gap-1.5" title="Machine name, when it has one, post-processor, and the machine link">
          <span className={link === 'connected' ? 'w-1.5 h-1.5 rounded-full bg-ok' : 'w-1.5 h-1.5 rounded-full bg-tertiary'} />
          {machineName && `${machineName} · `}{post} · {linkText}
        </span>
        <span className="w-px h-3 bg-default" />
        <UpdateButton />
        <span>FreazyKam {BUILD_DATE}</span>
      </div>
    </footer>
  )
}
