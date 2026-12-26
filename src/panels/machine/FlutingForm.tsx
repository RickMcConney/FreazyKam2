// ─── Fluting form ─────────────────────────────────────────────────────────────
import { useOpForm, usePathBatch, OpFormFooter } from './opForm'
import { type FormGenerateArgs } from '../../ops/batchGenerate'
import { FormShell, DepthField, StepDownField, ToolSection, useAutoStepDownMM, stepDownValue, noteCls, toolsOfType, pickToolId, NoPathBanner, CheckRow, BatchPathList, StartRow, useStartZ } from './shared'
import { ToolPicker } from './ToolPicker'
import { useMemo } from 'react'
import { useToolStore } from '../../store/toolStore'
import { type FlutingOperation } from '../../store/toolpathStore'
import { useFormDefaultsStore } from '../../store/formDefaultsStore'
import { type ImportedPath } from '../../store/pathsStore'
import { useSelectedPathsInOrder } from '../../store/pathsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { seedStepDownMM } from '../../cam/feeds'
import { toolRadiusAtHeight } from '../../cam/geom'
import type { FluteBreakpoint } from '../../cam/fluting'
import { strokeFootprintD, type StartFrom } from '../../cam/startHeight'
import { FLUTING_TOOL_TYPES, flutingFormDefaults, flutingProfileOf, newOpForm } from '../../ops/opDefaults'
import { FluteProfileEditor } from './FluteProfileEditor'

interface FlutingFormState {
  toolId: string
  depthMM: number
  /** The depth as a % of the stock (BaseOperation.depthPercent); `depthMM` follows it. */
  depthPercent?: number
  stepDownMM: number
  /** The step-down was typed over the auto one (see BaseOperation.stepDownManual). */
  stepDownManual: boolean
  profile: FluteBreakpoint[]
  smooth: boolean
  reverse: boolean
  startFrom: StartFrom
}

export function FlutingForm({ onClose, editOp }: { onClose: () => void; editOp?: FlutingOperation }) {
  // Individual selectors, not whole-store destructuring — see DrillForm.
  const tools = useToolStore((s) => s.tools)
  // PICK ORDER is cut order — see TrochoidalForm.
  const selPaths = useSelectedPathsInOrder()
  const load = useFormDefaultsStore((s) => s.load)
  const units = useWorkpieceStore((s) => s.units)

  const cutters = toolsOfType(tools, FLUTING_TOOL_TYPES)
  const { form, setForm, up, setTool, selectedTool } = useOpForm<FlutingFormState>(() => {
    const base = editOp ? {
      toolId: editOp.toolId, depthMM: editOp.depthMM, depthPercent: editOp.depthPercent, stepDownMM: editOp.stepDownMM,
      stepDownManual: editOp.stepDownManual ?? false, profile: editOp.profile,
      smooth: editOp.smooth, reverse: editOp.reverse ?? false,
      startFrom: editOp.startFrom ?? { mode: 'stock' as const },
    } : newOpForm(load('fluting'), flutingFormDefaults(cutters[0]), tools)
    return { ...base, profile: flutingProfileOf(base.profile), toolId: pickToolId(base.toolId, cutters) }
  })
  const batch = usePathBatch<FlutingOperation, FlutingFormState>('fluting', 'fluting', editOp, selPaths)
  const { selectedPaths, selfOpId } = batch
  // The ground the first flute covers — what generation asks about too.
  const footprintD = useMemo(() => strokeFootprintD(selectedPaths[0]?.d ?? '', selectedTool), [selectedPaths[0]?.d, selectedTool])
  const startZ = useStartZ(form.startFrom, footprintD, 0, selfOpId)

  // What Generate would write — also asked on every render, for whether it would change anything.
  function generateArgs(): FormGenerateArgs | null {
    if (selectedPaths.length === 0 || !selectedTool) return null
    const tool = selectedTool
    const { toolId, depthMM, depthPercent, stepDownMM, stepDownManual, profile, smooth, reverse, startFrom } = form
    const item = (path: ImportedPath, op?: FlutingOperation) =>
      ({ key: path.id, op, name: `Fluting: ${path.name} (${tool.name})`, fields: { pathId: path.id } })
    return {
      settings: { toolId, depthMM, depthPercent, stepDownMM, stepDownManual, profile, smooth, reverse, startFrom },
      items: batch.items(item), session: batch.session, editOp, dropIds: batch.dropIds,
    }
  }

  async function handleGenerate() {
    const args = generateArgs()
    if (args) await batch.generate(args, form)
  }

  // Width of the groove at its deepest, which is what shows on the finished face.
  const widestMM = selectedTool ? 2 * toolRadiusAtHeight(selectedTool, form.depthMM) : 0

  const autoStepMM = useAutoStepDownMM(selectedTool, form.stepDownMM, form.depthMM)

  return (
    <FormShell title={editOp ? `Edit Fluting${selectedPaths.length > 1 ? ` — ${selectedPaths.length} paths` : ''}` : 'New Fluting'} onClose={onClose}>
      {selectedPaths.length === 0 && <NoPathBanner editing={!!editOp} />}
      <DepthField depthMM={form.depthMM} percent={form.depthPercent} onDepth={(mm, pct) => setForm((f) => ({ ...f, depthMM: mm, depthPercent: pct }))} maxDepthMM={selectedTool?.maxDepthMM} />
      <FluteProfileEditor profile={form.profile} smooth={form.smooth} depthMM={form.depthMM}
        onChange={(p) => up('profile', p)} />
      <CheckRow id="flute-smooth" checked={form.smooth} onChange={(v) => up('smooth', v)}
        label="Smooth" hint="curve through the points, never past them" />
      <CheckRow id="flute-reverse" checked={form.reverse} onChange={(v) => up('reverse', v)}
        label="Reverse" hint="profile starts at the path's end" />
      <StartRow brief value={form.startFrom} onChange={(v) => up('startFrom', v)} resolved={startZ} opId={selfOpId} />
      <ToolSection id="flute-tool" feedsOf={batch.feedOp && selectedTool && { op: batch.feedOp, tool: selectedTool }} title="Tool" pickerId="flute-tool-pick"
        picker={<ToolPicker id="flute-tool-pick" tools={cutters} value={form.toolId} onChange={setTool} />}
        values={!selectedTool ? [] : [
          stepDownValue({ valueMM: form.stepDownMM, manual: form.stepDownManual, autoMM: autoStepMM, freshMM: seedStepDownMM(selectedTool), units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('stepDownMM', v) }),
          // Read off the tool and the depth, so there is no default to differ from.
          { label: 'Width', value: fmtLen(widestMM, units, 2) },
        ]}>
        <p className={noteCls}>Groove {fmtLen(widestMM, units)} wide at full depth.</p>
        <StepDownField stepDownMM={form.stepDownMM} onStep={(v) => up('stepDownMM', v)}
          autoMM={autoStepMM} manual={form.stepDownManual} onManual={(v) => up('stepDownManual', v)} />
      </ToolSection>
      <OpFormFooter errorMsg={batch.errorMsg}
        list={<BatchPathList groups={selectedPaths.map((boundary) => ({ boundary, islands: [] }))} addedIds={batch.addedIds} removed={batch.removed} editing={!!editOp} />}
        disabled={selectedPaths.length === 0 || !selectedTool || form.depthMM <= 0} generating={batch.generating}
        onGenerate={handleGenerate} editing={!!editOp} updating={batch.updating} args={generateArgs} />
    </FormShell>
  )
}
