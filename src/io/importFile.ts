import { workOriginXY } from '../cam/rotary'
import { pickFile } from './pickFile'
import { importSvg } from '../importers/svgImporter'
import { importDxf, describeSkipped, type DxfUnitsChoice, type DxfImportResult } from '../importers/dxfImporter'
import { importStl } from '../importers/stlImporter'
import { getMultiBBox } from '../canvas/selectionUtils'
import { sheetLayoutNow } from '../canvas/useSheets'
import { sameCell, STOCK_CELL } from '../cam/sheets'
import { placeImported } from './importPlacement'
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useUIStore, showDrawing } from '../store/uiStore'
import { useSimStore, parseGcodeForDrawing } from '../store/simStore'
import { useProjectStore } from '../store/projectStore'
import { useToolpathStore, GCODE_IMPORT_TOOL_ID, type GcodeOperation, type MotionSegment } from '../store/toolpathStore'
import { useTimelineStore } from '../timeline/timelineStore'
import { serializeOp } from '../timeline/events'
import { uid } from '../uid'
import { centredRectD } from '../util/rectD'

// Shared file-import entry point used by both the toolbar Import button and
// drag-and-drop onto the canvas. Handles every supported format; anything else
// gets a status-bar hint instead of silently doing nothing (tofix.md B8).


// Leave a vector import selected, so a pocket/profile can be generated straight away
// instead of making the user re-select what they just brought in. Replaces the selection
// rather than extending it — importing a second file is a new subject, not an addition to
// whatever was highlighted before. This also matches what scrubbing the timeline to the
// import event already does (paths.add records selectionAfter with the same ids).
function selectImported(paths: { id: string }[]) {
  if (paths.length > 0) usePathsStore.getState().setSelectedIds(paths.map((p) => p.id))
}

/** Put an import on the canvas, where imports land (importPlacement.ts), as one undo step. Returns
 *  what to tell the user when that is not the stock itself. */
function addImported(paths: ImportedPath[], label: string): string | undefined {
  const cell = placeImported(paths)
  usePathsStore.getState().addPaths(paths, { source: 'import', label })
  if (sameCell(cell, STOCK_CELL)) return undefined
  const k = sheetLayoutNow().findIndex((c) => sameCell(c, cell))
  return `No room left on the stock, so it is ${k < 0 ? 'beside it' : `on Sheet ${k + 1}`}.`
}

/** A file the user opened or dropped is in: show it, from whatever step or sheet they were on.
 *  Not part of the imports below, which the MCP bridge shares: Claude adding a part must not take
 *  the Machine step off the screen under a running job. */
export function showImported(r: TextImportResult): void {
  if (r.pathIds.length > 0) showDrawing()
}

/** What an import added, or why it added nothing — for a caller that is not a person watching the
 *  status bar (the MCP bridge). A `problem` beside paths is what to know about them. The status bar
 *  is told either way. */
export interface TextImportResult { pathIds: string[]; problem?: string }

/** Import an SVG's text: placed as every import is, one group, selected. `ppi`: drawing units to the inch,
 *  for a file that does not state a real size. Without it such a file is not imported but handed to
 *  `ask`, with how big its drawing comes out at 96 to the inch. */
export function importSvgText(text: string, fileName: string, ppi: number | undefined, ask: (sizeAt96: { widthMM: number; heightMM: number }) => void): TextImportResult {
  try {
    const gn = fileName.replace(/\.svg$/i, '')
    const result = importSvg(text, { ppi }, gn)
    if (result.paths.length > 0) {
      if (result.needsUnits) {
        const bbox = getMultiBBox(result.paths.map(p => p.d))
        ask({ widthMM: bbox?.width ?? 0, heightMM: bbox?.height ?? 0 })
        return { pathIds: [], problem: 'the file does not say how big it is' }
      }
      const elsewhere = addImported(result.paths, `Import SVG (${fileName})`)
      usePathsStore.getState().toggleGroupCollapsed(result.groupId)
      selectImported(result.paths)
      useUIStore.setState({ activeTool: 'select' })
      if (elsewhere) useUIStore.getState().showStatus(elsewhere)
      return { pathIds: result.paths.map((p) => p.id), ...(elsewhere ? { problem: elsewhere } : {}) }
    }
    useUIStore.getState().showStatus('SVG import failed — no usable paths in the file', 'warn')
    return { pathIds: [], problem: 'no usable paths in the file' }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unknown error'
    useUIStore.getState().showStatus(`SVG import failed — ${msg}`, 'error')
    return { pathIds: [], problem: msg }
  }
}

/**
 * Import a picture from its data URL: sized at 96 DPI and scaled down to fit 80% of the
 * stock, placed as every import is. Resolves once the picture has decoded and its path is added.
 */
export function importImageDataUrl(src: string, fileName: string): Promise<TextImportResult> {
  return new Promise((resolve) => {
    const img = new window.Image()
    img.onload = () => {
      const { widthMM, heightMM } = useWorkpieceStore.getState()
      // Convert natural pixels → mm at 96 DPI, then scale to fit 80% of workpiece
      const PX_TO_MM = 25.4 / 96
      const naturalW = img.naturalWidth * PX_TO_MM
      const naturalH = img.naturalHeight * PX_TO_MM
      const scl = Math.min((widthMM * 0.8) / naturalW, (heightMM * 0.8) / naturalH, 1)
      const imgW = naturalW * scl
      const imgH = naturalH * scl
      const d = centredRectD(0, 0, imgW / 2, imgH / 2)
      const id = uid('img')
      const elsewhere = addImported([{
        id,
        name: fileName.replace(/\.[^.]+$/, ''),
        d,
        visible: true,
        color: '#94a3b8',
        imageSrc: src,
      }], `Import image (${fileName})`)
      if (elsewhere) useUIStore.getState().showStatus(elsewhere)
      useUIStore.setState({ activeTool: 'select' })
      resolve({ pathIds: [id], ...(elsewhere ? { problem: elsewhere } : {}) })
    }
    img.onerror = () => {
      useUIStore.getState().showStatus(`Image import failed — could not decode ${fileName}`, 'error')
      resolve({ pathIds: [], problem: `could not decode ${fileName}` })
    }
    img.src = src
  })
}

// Finish a DXF import once units are known — either straight from the file's
// $INSUNITS or from the units-prompt dialog (DxfUnitsDialog) after the user
// picks. Exported for that dialog.
// `parsed`: the file already run through importDxf with no units override, as `importFile`
// does to learn whether it must ask for the units. Handing it over saves parsing and
// expanding the whole file a second time when it need not ask.

/** The DXF parsed as an import with no units override would parse it — pass the result to
 *  `completeDxfImport` unless it `needsUnitsPrompt`, and the file is parsed only once. */
export function parseDxfForImport(text: string, fileName: string): DxfImportResult {
  return importDxf(text, fileName)
}

export function completeDxfImport(text: string, fileName: string, units?: DxfUnitsChoice, parsed?: DxfImportResult): TextImportResult {
  useUIStore.getState().setPendingDxfImport(null)
  const result = parsed && !units ? parsed : importDxf(text, fileName, units)
  if (result.paths.length > 0) {
    const elsewhere = addImported(result.paths, `Import DXF (${fileName})`)
    usePathsStore.getState().toggleGroupCollapsed(result.groupId)
    selectImported(result.paths)
    useUIStore.setState({ activeTool: 'select' })
    // Text, hatches and dimensions have no outline to cut, so they are not imported —
    // but leaving them out without a word reads as a lost part of the drawing.
    const left = describeSkipped(result.skipped)
    if (left) {
      useUIStore.getState().showStatus(
        `Imported ${result.paths.length} path${result.paths.length === 1 ? '' : 's'}. Not imported: ${left} — convert text to outlines (explode) in your CAD program to cut it.${elsewhere ? ` ${elsewhere}` : ''}`, 'warn')
    } else if (elsewhere) {
      useUIStore.getState().showStatus(elsewhere)
    }
    const problem = [left && `not imported: ${left} — text has to be exploded to outlines in the CAD program`, elsewhere].filter(Boolean).join('. ')
    return { pathIds: result.paths.map((p) => p.id), ...(problem ? { problem } : {}) }
  } else if (result.error) {
    useUIStore.getState().showStatus(`DXF import failed — ${result.error}`, 'error')
    return { pathIds: [], problem: result.error }
  } else if (!result.needsUnitsPrompt) {
    const left = describeSkipped(result.skipped)
    useUIStore.getState().showStatus(`DXF import failed — no supported geometry in the file${left ? ` (found only: ${left})` : ''}`, 'warn')
    return { pathIds: [], problem: `no supported geometry in the file${left ? ` (found only: ${left})` : ''}` }
  }
  return { pathIds: [], problem: 'the file does not say what units it is in' }
}

// G-code imports run one at a time, in the order they were started: dropping a split-by-tool
// set starts every file.text() at once, and the set's program order must be the drop order,
// not whichever read happens to finish first.
let gcodeImportQueue: Promise<void> = Promise.resolve()
// Files of the current drop still in the queue: the simulator is loaded with the whole
// imported set once, when the last of them lands. Loading it after EACH file parsed the
// set again every time — N(N+1)/2 parses for an N-file split-by-tool drop.
let gcodeImportsPending = 0

/** Load every visible imported G-code file into the simulator as ONE program, in operation
 *  order — the machine running them back to back. Plain concatenation is exact: the parser
 *  ignores M30, and each app-generated file's header restates units, spindle and its tool
 *  comment (an external file without tool comments keeps the previous file's tool).
 *  Returns the files loaded; loads nothing when there are none. */
export function loadImportedGcode(): GcodeOperation[] {
  const imported = useToolpathStore.getState().operations.filter(
    (o): o is GcodeOperation => o.type === 'gcode' && o.visible && o.status === 'done' && !!o.gcode)
  if (imported.length > 0) {
    // autoReload:false — regenerating operations can't rebuild an imported program.
    useSimStore.getState().loadGcode(imported.map((o) => o.gcode).join('\n'), { autoReload: false })
  }
  return imported
}

/** The answer for the first SVG waiting on its size (SvgUnitsDialog): units to the inch, or null to
 *  leave it out. Several dropped at once wait in line, each asked about in turn. */
export function answerSvgUnits(ppi: number | null): void {
  const [first, ...rest] = useUIStore.getState().pendingSvgImports
  useUIStore.setState({ pendingSvgImports: rest })
  if (first && ppi !== null) showImported(importSvgText(first.text, first.name, ppi, () => {}))
}

/** Units to the inch for "one drawing unit is one of these". */
export const unitsPerInch = { mm: 25.4, cm: 2.54, in: 1, ft: 1 / 12, m: 0.0254 } as const

export function importFile(file: File): void {
  const ui = useUIStore.getState()

  // A file that can't be read at all (moved after drag, cloud placeholder,
  // permissions) must still surface in the status bar (bugs.md B7).
  const readFailed = () =>
    useUIStore.getState().showStatus(`Import failed — could not read ${file.name}`, 'error')

  if (/\.(gcode|nc|ngc|tap)$/i.test(file.name)) {
    gcodeImportsPending++
    gcodeImportQueue = gcodeImportQueue.then(() => file.text()).then((text) => {
      // Parse this file ON ITS OWN, as the simulator would hold it, for the operation's
      // segments; the simulator is loaded with the whole imported set once the drop is in.
      // (autoReload:false there — this program came from a file, not from the operations,
      // so regenerating them must not rebuild over it. See sim/simAutoReload.ts.)
      // Convert parsed SimSegments (machine coords) → MotionSegments (workpiece coords)
      const { widthMM, heightMM, origin, rotary } = useWorkpieceStore.getState()
      const org = workOriginXY(origin, widthMM, heightMM, rotary)
      const simSegs = parseGcodeForDrawing(text).segments
      const motionSegs: MotionSegment[] = simSegs.map((s) => ({
        x: s.x + org.x,
        y: s.y + org.y,
        z: s.z,
        rapid: s.rapid,
      }))

      // Replace an earlier import of the SAME file (re-importing an edited program) and keep
      // the rest: a split-by-tool export is several files meant to run in sequence.
      const tpStore = useToolpathStore.getState()
      const isSameFile = (o: { type: string; filename?: string }) => o.type === 'gcode' && o.filename === file.name
      const oldGcodeIds = tpStore.operations.filter(isSameFile).map((o) => o.id)
      tpStore.replaceOperations(
        tpStore.operations.filter((o) => !isSameFile(o))
      )
      if (oldGcodeIds.length > 0) {
        useTimelineStore.getState().record({ kind: 'op.delete', opIds: oldGcodeIds }, { label: 'Replace imported G-code' })
      }
      const filename = file.name
      const opName = filename.replace(/\.(gcode|nc|ngc|tap)$/i, '')
      // record:false — the op.add event is recorded manually below AFTER segments
      // are attached; a G-code op's segments live in the event (they can't be
      // regenerated from settings like other op types).
      const opId = tpStore.addOperation({
        type: 'gcode',
        name: opName,
        toolId: GCODE_IMPORT_TOOL_ID,
        filename,
        gcode: text,
      }, { record: false })
      useToolpathStore.getState().setSegments(opId, motionSegs)
      const gcodeOp = useToolpathStore.getState().operations.find((o) => o.id === opId)
      if (gcodeOp) {
        useTimelineStore.getState().record(
          { kind: 'op.add', op: serializeOp(gcodeOp) },
          { label: `Import G-code (${filename})` },
        )
      }

      // A project that is only this file takes its name. One with work of its own keeps the name it
      // had: renamed, its whole design went to the machine's card over the file it was split into.
      const own = usePathsStore.getState().paths.length > 0 || useToolpathStore.getState().operations.some((o) => o.id !== opId)
      if (!own && useProjectStore.getState().name === 'Untitled Project') useProjectStore.getState().setName(opName)

      // Open the G-code viewer so the user sees the imported code immediately
      const simState = useSimStore.getState()
      if (!simState.gcodeViewerOpen) simState.toggleGcodeViewer()

      useUIStore.setState({ activeTool: 'select' })
      showDrawing()
    }).catch(readFailed).finally(() => {
      // Show the whole imported set, every file of the drop appended to any already loaded.
      if (--gcodeImportsPending === 0) loadImportedGcode()
    })
    return
  }

  if (file.name.toLowerCase().endsWith('.svg') || file.type === 'image/svg+xml') {
    const reader = new FileReader()
    reader.onload = (ev) => {
      const text = ev.target?.result as string
      showImported(importSvgText(text, file.name, undefined, (size) =>
        useUIStore.setState((s) => ({ pendingSvgImports: [...s.pendingSvgImports, { text, name: file.name, ...size }] }))))
    }
    reader.onerror = readFailed
    reader.readAsText(file)
    return
  }

  if (file.name.toLowerCase().endsWith('.dxf')) {
    const reader = new FileReader()
    reader.onload = (ev) => {
      const text = ev.target?.result as string
      const fileName = file.name.replace(/\.dxf$/i, '')
      // Parsed ONCE: when the file states its units this is
      // the import, and only a file that needs asking is parsed again with the answer.
      const result = parseDxfForImport(text, fileName)
      if (result.needsUnitsPrompt) {
        useUIStore.getState().setPendingDxfImport({ text, name: fileName })
      } else {
        showImported(completeDxfImport(text, fileName, undefined, result))
      }
    }
    reader.onerror = readFailed
    reader.readAsText(file)
    return
  }

  if (file.name.toLowerCase().endsWith('.stl')) {
    const reader = new FileReader()
    reader.onload = (ev) => {
      const buffer = ev.target?.result as ArrayBuffer
      try {
        const path = importStl(buffer, file.name.replace(/\.stl$/i, ''))
        const elsewhere = addImported([path], `Import STL (${file.name})`)
        if (elsewhere) useUIStore.getState().showStatus(elsewhere)
        usePathsStore.getState().selectPath(path.id)
        useUIStore.setState({ activeTool: 'select' })
        showDrawing()
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'unknown error'
        useUIStore.getState().showStatus(`STL import failed — ${msg}`, 'error')
      }
    }
    reader.onerror = readFailed
    reader.readAsArrayBuffer(file)
    return
  }

  if (/\.(png|jpe?g|webp)$/i.test(file.name) || file.type.startsWith('image/')) {
    const reader = new FileReader()
    reader.onload = (ev) => { void importImageDataUrl(ev.target?.result as string, file.name).then(showImported) }
    reader.onerror = readFailed
    reader.readAsDataURL(file)
    return
  }

  ui.showStatus(`Unsupported file type: ${file.name} — supported: SVG, DXF, STL, image, G-code`, 'warn')
}

/** The kinds of file Import takes. */
export const IMPORT_ACCEPT = '.svg,.dxf,.stl,.png,.jpg,.jpeg,.webp,.gcode,.nc,.ngc,.tap'

/** Import from anywhere: the browser's file picker, then importFile on the file chosen. */
export function pickImportFile(): void {
  void pickFile(IMPORT_ACCEPT).then((f) => { if (f) importFile(f) })
}
