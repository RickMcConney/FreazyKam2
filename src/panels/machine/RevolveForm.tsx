// ─── Revolve form ────────────────────────────────────────────────────────────
// A line drawn beside the bar's centreline, turned about it into a model (tools/revolve).
import { useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { FormShell, PathChip, PathListSection, GenerateBtn, noteCls } from './shared'
import { ICON } from '../../theme'
import { useSelectedPaths } from '../../store/pathsStore'
import { useUIStore } from '../../store/uiStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { revolveBounds } from '../../cam/revolve'
import { createRevolve, planRevolve } from '../../tools/revolve'

export function RevolveForm({ onClose }: { onClose: () => void }) {
  const selection = useSelectedPaths()
  const units = useWorkpieceStore((s) => s.units)
  const rotary = useWorkpieceStore((s) => s.rotary)
  const [error, setError] = useState<string | null>(null)
  const plan = planRevolve(selection)
  const size = 'error' in plan ? null : revolveBounds(plan.profile)
  const tooBig = !!size && !!rotary && size.maxX > rotary.sizeMM / 2 + 1e-6

  function handleApply() {
    const r = createRevolve(selection)
    if ('error' in r) { setError(r.error); return }
    onClose()
    useUIStore.getState().showStatus('Made a model from the line. Edit the line and the model follows.', 'info')
  }

  return (
    <FormShell title="Revolve" onClose={onClose}>
      <p className={noteCls}>
        Draw half the outline with the Pen, on one side of the bar's centreline. It is turned about the centreline into a solid. An end that does not reach it is closed with a flat face.
      </p>
      {'error' in plan && (
        <p className="text-body text-warn flex items-start gap-1.5"><AlertCircle size={ICON.sm} className="mt-0.5 shrink-0" />{plan.error}</p>
      )}
      {size && (
        <p className="text-body text-secondary">Makes a model Ø{fmtLen(2 * size.maxX, units)} and {fmtLen(size.maxZ - size.minZ, units)} long.</p>
      )}
      {tooBig && (
        <p className="text-body text-warn flex items-start gap-1.5"><AlertCircle size={ICON.sm} className="mt-0.5 shrink-0" />It reaches past the stock: what is outside is not cut.</p>
      )}
      {error && <p className="text-body text-danger flex items-start gap-1.5"><AlertCircle size={ICON.sm} className="mt-0.5 shrink-0" />{error}</p>}
      <GenerateBtn disabled={'error' in plan} generating={false} onClick={handleApply} label="Revolve" />
      <PathListSection count={selection.length} toggle>
        {selection.map((p) => <PathChip key={p.id} path={p} />)}
      </PathListSection>
    </FormShell>
  )
}
