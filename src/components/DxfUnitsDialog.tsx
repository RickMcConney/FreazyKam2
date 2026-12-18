import { useUIStore } from '../store/uiStore'
import { completeDxfImport } from '../io/importFile'
import type { DxfUnitsChoice } from '../importers/dxfImporter'

// Units prompt for DXF files with no $INSUNITS header. Driven by
// uiStore.pendingDxfImport so any import entry point (toolbar button, canvas
// drop) can open it. Renders nothing when no import is waiting.
export default function DxfUnitsDialog() {
  const pending = useUIStore((s) => s.pendingDxfImport)
  const setPending = useUIStore((s) => s.setPendingDxfImport)
  if (!pending) return null

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div className="bg-panel rounded-lg p-6 shadow-2xl w-80 border border-subtle">
        <h3 className="text-base font-semibold text-primary mb-1">DXF Units</h3>
        <p className="text-body text-tertiary mb-4">
          This DXF file has no unit information. Select the drawing units:
        </p>
        <div className="grid grid-cols-3 gap-2 mb-4">
          {(['mm', 'cm', 'in', 'ft', 'm'] as DxfUnitsChoice[]).map((u) => (
            <button
              key={u}
              onClick={() => completeDxfImport(pending.text, pending.name, u)}
              className="px-3 py-2 rounded bg-raised hover:bg-tint-select-bg text-body font-medium text-primary transition-colors"
            >
              {u}
            </button>
          ))}
        </div>
        <button
          onClick={() => setPending(null)}
          className="w-full text-body text-secondary hover:text-primary transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}
