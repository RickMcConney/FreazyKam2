// ─── Weld form ───────────────────────────────────────────────────────────────
import { useMemo, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { FormShell, FormNotice, PathChip, PathListSection, GenerateBtn, LengthInput } from './shared'
import { ICON } from '../../theme'
import { useFormDefaultsStore } from '../../store/formDefaultsStore'
import { useSelectedPaths, usePathsStore } from '../../store/pathsStore'
import { useUIStore } from '../../store/uiStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { weldPaths } from '../../tools/weldOp'
import { createWeld, weldOthers, WELD_DEFAULTS } from '../../tools/pathToolActions'

const shapesText = (n: number) => `${n} closed shape${n === 1 ? '' : 's'}`

export function WeldForm({ onClose }: { onClose: () => void }) {
  const selPaths = useSelectedPaths()
  const paths = usePathsStore((s) => s.paths)
  const units = useWorkpieceStore((s) => s.units)
  const load = useFormDefaultsStore((s) => s.load)
  const save = useFormDefaultsStore((s) => s.save)
  const [maxGapMM, setMaxGapMM] = useState<number>(() => {
    const saved = load('weld')?.maxGapMM
    return typeof saved === 'number' && saved > 0 ? saved : WELD_DEFAULTS.maxGapMM
  })
  const [error, setError] = useState<string | null>(null)

  // Worked out live, so the gap can be set by watching the count.
  const result = useMemo(() => weldPaths(selPaths.map((p) => p.d), maxGapMM, weldOthers(selPaths, paths).map((p) => p.d)), [selPaths, paths, maxGapMM])
  const count = result.shapes.length
  const left = result.openLeft
  const canWeld = result.rest.size > 0

  function handleApply() {
    const r = createWeld(selPaths, maxGapMM)
    if ('error' in r) { setError(r.error); return }
    setError(null)
    save('weld', { maxGapMM })
    useUIStore.getState().showStatus(r.paths.length > 0 ? `Weld made ${shapesText(r.paths.length)}` : 'Duplicate lines removed', 'info')
  }

  return (
    <FormShell title="Weld" onClose={onClose}>
      {selPaths.length === 0 && (
        <p className="text-body text-amber-600 dark:text-amber-400 flex items-center gap-1">
          <AlertCircle size={ICON.sm} /> Select the paths to join
        </p>
      )}
      <div>
        <label htmlFor="weld-gap" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">Max Gap</label>
        <LengthInput id="weld-gap" valueMM={maxGapMM} minMM={0.01} stepMM={0.1} onChangeMM={setMaxGapMM} />
        <p className="text-label text-gray-600 dark:text-neutral-400 mt-0.5">Ends this close are joined.</p>
      </div>
      {count > 0 && <p className="text-body text-gray-700 dark:text-neutral-300">Makes {shapesText(count)}.</p>}
      {result.retraced > 0 && (
        <p className="text-body text-gray-700 dark:text-neutral-300">Removes duplicate lines over {shapesText(result.retraced)}.</p>
      )}
      {selPaths.length > 0 && !canWeld && left === 0 && (
        <p className="text-body text-gray-700 dark:text-neutral-300">The selected paths are already closed.</p>
      )}
      <FormNotice msg={left === 0 ? null : `${left} path${left === 1 ? '' : 's'} won't close.${result.nextGapMM !== null ? ` Next gap: ${fmtLen(result.nextGapMM, units, 2)}.` : ''}`} />
      {error && <p className="text-body text-red-600 dark:text-red-400 flex items-start gap-1.5"><AlertCircle size={ICON.sm} className="mt-0.5 shrink-0" />{error}</p>}
      <GenerateBtn disabled={!canWeld} generating={false} onClick={handleApply} label="Weld Paths" />
      <PathListSection count={selPaths.length} toggle>
        {selPaths.map((p) => <PathChip key={p.id} path={p} />)}
      </PathListSection>
    </FormShell>
  )
}
