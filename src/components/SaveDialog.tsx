import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useSaveDialogStore } from '../store/saveDialogStore'
import { useProjectStore } from '../store/projectStore'
import { saveProject } from '../io/projectSave'
import { exportGcode } from '../io/gcodeExport'
import { sanitizeFileName } from '../io/filename'
import { exportDrawing, DRAWING_FORMATS, type DrawingFormat } from '../io/drawingExport'
import { pathsForExport } from '../io/svgExport'

const META = {
  project: { title: 'Save Project', ext: '.fkam', verb: 'Save' },
  gcode:   { title: 'Export G-code', ext: '.gcode', verb: 'Export' },
  drawing: { title: 'Export Drawing', ext: '', verb: 'Export' },
} as const

// Filename prompt shown before a project save, a G-code export or a drawing
// export. Pre-fills the current project name, lets the user rename, and confirms
// with Enter. For a project save the chosen name also becomes the project name in
// the toolbar. A drawing export also picks its format, SVG or DXF.
export default function SaveDialog() {
  const { open, kind, closeSaveDialog, drawingFormat, setDrawingFormat } = useSaveDialogStore()
  const projectName = useProjectStore((s) => s.name)
  const [draft, setDraft] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setDraft(projectName === 'Untitled Project' ? '' : projectName)
    setTimeout(() => inputRef.current?.select(), 0)
  }, [open, projectName])

  if (!open) return null
  const meta = META[kind]
  const ext = kind === 'drawing' ? DRAWING_FORMATS[drawingFormat].ext : meta.ext
  // What a drawing export will take — read once per render; the dialog is modal,
  // so the selection cannot change underneath it.
  const going = kind === 'drawing' ? pathsForExport() : null

  function confirm() {
    const name = sanitizeFileName(draft, kind === 'drawing' ? 'drawing' : 'project')
    if (kind === 'project') {
      saveProject(name) // updates the project name (toolbar header) and downloads .fkam
    } else if (kind === 'drawing') {
      exportDrawing(name, drawingFormat)
    } else {
      void exportGcode(name)
    }
    closeSaveDialog()
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); confirm() }
    if (e.key === 'Escape') { e.preventDefault(); closeSaveDialog() }
  }

  return (
    <div
      className="fixed inset-0 bg-black/60 flex items-center justify-center z-50"
      onClick={closeSaveDialog}
    >
      <div
        className="bg-panel rounded-lg shadow-2xl border border-subtle w-[420px] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-subtle">
          <h2 className="text-base font-semibold text-primary">{meta.title}</h2>
          <button
            onClick={closeSaveDialog}
            className="text-secondary hover:text-primary transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 flex flex-col gap-2">
          <label htmlFor="save-file-name" className="text-body text-secondary">File name</label>
          <div className="flex items-center">
            <input
              id="save-file-name"
              ref={inputRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={kind === 'drawing' ? 'drawing' : 'project'}
              className="flex-1 text-body bg-raised text-primary rounded-l px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-tint-select-fg"
              autoFocus
            />
            <span className="text-body text-tertiary bg-hover px-2.5 py-1.5 rounded-r border-l border-default">
              {ext}
            </span>
          </div>
          {kind === 'drawing' && (
            <>
              <span className="text-body text-secondary mt-2">Format</span>
              <div role="radiogroup" aria-label="Format" className="flex flex-col gap-1">
                {(Object.keys(DRAWING_FORMATS) as DrawingFormat[]).map((f) => (
                  <label key={f} className="flex items-baseline gap-2 text-body text-primary cursor-pointer">
                    <input
                      type="radio"
                      name="drawing-format"
                      checked={drawingFormat === f}
                      onChange={() => setDrawingFormat(f)}
                      onKeyDown={onKeyDown}
                    />
                    <span className="font-medium w-9">{DRAWING_FORMATS[f].label}</span>
                    <span className="text-xs text-tertiary">{DRAWING_FORMATS[f].hint}</span>
                  </label>
                ))}
              </div>
              {going && (
                <p className="text-xs text-tertiary mt-1">
                  {going.paths.length} path{going.paths.length === 1 ? '' : 's'}
                  {going.fromSelection ? ' from the selection' : ', everything visible'}, in mm
                  {going.skipped > 0 && ` — ${going.skipped} image/STL path${going.skipped > 1 ? 's' : ''} left out`}
                </p>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-subtle">
          <button
            onClick={closeSaveDialog}
            className="px-3 py-1.5 text-body rounded text-secondary hover:bg-hover transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={confirm}
            disabled={going?.paths.length === 0}
            className="px-3 py-1.5 text-body rounded bg-inverse hover:bg-inverse text-on-inverse transition-colors disabled:opacity-50 disabled:pointer-events-none"
          >
            {meta.verb}
          </button>
        </div>
      </div>
    </div>
  )
}
