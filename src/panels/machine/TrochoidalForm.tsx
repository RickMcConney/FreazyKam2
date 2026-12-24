// ─── Trochoidal form ──────────────────────────────────────────────────────────
import { generateReason, type FormGenerateArgs } from './batchGenerate'
import { FormShell, ToggleRow, DepthField, StepDownField, ToolSection, useAutoStepDownMM, defaultsFor, stepDownValue, directionValue, capital, noteCls, onOff, type SectionValue, GenerateBtn, useSessionOps, toolsOfType, pickToolId, LengthInput, FormError, FormNotice, useBatchGenerate, generateLabel, pathIndex, NoPathBanner, CheckRow, BatchPathList, OpSummary } from './shared'
import { reviseBatch } from './reviseBatch'
import { useRegionPicking } from './useRegionPicking'
import { skipOpenPaths, skippedOpenMsg } from './containment'
import { ToolPicker } from './ToolPicker'
import { useState } from 'react'
import { useToolStore, type CuttingDirection } from '../../store/toolStore'
import { useToolpathStore, batchOf, type CutSide, type TrochoidalOperation } from '../../store/toolpathStore'
import { useFormDefaultsStore, mergeWithDefaults } from '../../store/formDefaultsStore'
import { usePathsStore, type ImportedPath } from '../../store/pathsStore'
import { useSelectedPathsInOrder } from '../../store/pathsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { trochoidalEngagementFraction, seedStepDownMM } from '../../cam/feeds'
import { TROCHOIDAL_TOOL_TYPES, trochoidalFormDefaults, trochoidalToolSeeds } from './opDefaults'

interface TrochoidalFormState {
  toolId: string
  side: CutSide
  depthMM: number
  /** The depth as a % of the stock (BaseOperation.depthPercent); `depthMM` follows it. */
  depthPercent?: number
  stepDownMM: number
  /** The step-down was typed over the auto one (see BaseOperation.stepDownManual). */
  stepDownManual: boolean
  direction: CuttingDirection
  trochStepMM: number
  trochRadiusMM: number
  finishingPass: boolean
  rampIn: boolean
}

export function TrochoidalForm({ onClose, editOp }: { onClose: () => void; editOp?: TrochoidalOperation }) {
  // Individual selectors, not whole-store destructuring — see DrillForm.
  const tools = useToolStore((s) => s.tools)
  const paths = usePathsStore((s) => s.paths)
  // PICK ORDER, not z-order: operations are cut in the order they were created
  // (see cam/startOptimizer), so the order the paths were clicked in IS the order the
  // machine will run them. Selecting three circles 1, 2, 3 cuts them 1, 2, 3.
  const allSelPaths = useSelectedPathsInOrder()
  // Region picking, as in the Pocket form: a click inside an area that separate lines
  // enclose makes a closed path of it to cut inside or outside — see useRegionPicking.
  useRegionPicking('trochoidal')
  const operations = useToolpathStore((s) => s.operations)
  const load = useFormDefaultsStore((s) => s.load)
  const thicknessMM = useWorkpieceStore((s) => s.thicknessMM)
  const units = useWorkpieceStore((s) => s.units)

  // Trochoidal cuts with the side of the tool — see TROCHOIDAL_TOOL_TYPES.
  const cutters = toolsOfType(tools, TROCHOIDAL_TOOL_TYPES)
  const defaultTool = cutters[0]
  const [form, setForm] = useState<TrochoidalFormState>(() => {
    const base = editOp ? {
      toolId: editOp.toolId, side: editOp.side, depthMM: editOp.depthMM, depthPercent: editOp.depthPercent,
      stepDownMM: editOp.stepDownMM, stepDownManual: editOp.stepDownManual ?? false, direction: editOp.direction,
      trochStepMM: editOp.trochStepMM, trochRadiusMM: editOp.trochRadiusMM,
      finishingPass: editOp.finishingPass, rampIn: editOp.rampIn ?? false,
    } : mergeWithDefaults(load('trochoidal'), trochoidalFormDefaults(defaultTool, thicknessMM), tools)
    return { ...base, stepDownManual: editOp ? base.stepDownManual : false, toolId: pickToolId(base.toolId, cutters) }
  })
  // A sided cut needs an interior to be on a side of, so open paths in the selection (a
  // label inside each part) are left out rather than failing their operations — see
  // skipOpenPaths. A centerline cut follows a stroke, so it keeps them.
  const { closed: selPaths, skipped: skippedOpen } = form.side === 'centerline'
    ? { closed: allSelPaths, skipped: 0 }
    : skipOpenPaths(allSelPaths)
  const { generating, errorMsg, generate } = useBatchGenerate('trochoidal', 'trochoidal')
  const session = useSessionOps()

  // Editing covers every operation created by the same Generate click — see PocketForm.
  const editBatch = editOp ? (batchOf(editOp, operations) as TrochoidalOperation[]) : []
  const editPairs = editBatch.flatMap((op) => {
    const path = pathIndex(paths).get(op.pathId)
    return path ? [{ op, path }] : []
  })
  // While a batch is open for editing the canvas selection is the set of paths it cuts —
  // see ProfileForm and reviseBatch. Only the Regenerate click below acts on it.
  const rev = reviseBatch(editPairs, (e) => e.path, editOp ? selPaths : [])
  const selectedPaths = editOp ? [...rev.keep.map((e) => e.path), ...rev.add] : selPaths
  const addedIds = new Set(rev.add.map((p) => p.id))
  const selectedTool = tools.find((t) => t.id === form.toolId)
  const updating = !editOp && selectedPaths.length > 0 && selectedPaths.every((p) => session.liveOpId(p.id))

  function handleToolChange(toolId: string) {
    const t = tools.find((x) => x.id === toolId)
    if (t) setForm((f) => ({
      ...f, toolId,
      stepDownMM: seedStepDownMM(t),
      stepDownManual: false,
      ...trochoidalToolSeeds(t),
    }))
  }

  function up<K extends keyof TrochoidalFormState>(k: K, v: TrochoidalFormState[K]) {
    setForm((f) => ({ ...f, [k]: v }))
  }

  // What Generate would write — also asked on every render, for whether it would change anything.
  function generateArgs(): FormGenerateArgs | null {
    if (selectedPaths.length === 0 || !selectedTool) return null
    const tool = selectedTool
    const { toolId, side, depthMM, depthPercent, stepDownMM, stepDownManual, direction, trochStepMM, trochRadiusMM, finishingPass, rampIn } = form
    const item = (path: ImportedPath, op?: TrochoidalOperation) =>
      ({ key: path.id, op, name: `Trochoidal: ${path.name} (${tool.name})`, fields: { pathId: path.id } })
    return {
      settings: { toolId, side, depthMM, depthPercent, stepDownMM, stepDownManual, direction, trochStepMM, trochRadiusMM, finishingPass, rampIn },
      items: editOp
        ? [...rev.keep.map(({ op, path }) => item(path, op)), ...rev.add.map((path) => item(path))]
        : selectedPaths.map((path) => item(path)),
      session, editOp, dropIds: rev.drop.map((e) => e.op.id),
    }
  }

  async function handleGenerate() {
    const args = generateArgs()
    if (args) await generate(args, form)
  }

  const fresh = { ...trochoidalFormDefaults(selectedTool, 0), ...(selectedTool ? trochoidalToolSeeds(selectedTool) : {}) } as TrochoidalFormState
  const toDefault = defaultsFor<TrochoidalFormState>(form, fresh, up)
  const autoStepMM = useAutoStepDownMM(selectedTool, form.stepDownMM, form.depthMM,
    selectedTool ? trochoidalEngagementFraction(selectedTool, form.trochStepMM) : undefined)
  const mm2 = (v: number) => fmtLen(v, units, 2)
  // The seeds are rounded to a micron, the very first form's are not.
  const loopSize = (label: string, k: 'trochRadiusMM' | 'trochStepMM'): SectionValue =>
    ({ label, value: mm2(form[k]), changed: Math.abs(form[k] - fresh[k]) > 0.001 && toDefault(k, mm2) })

  return (
    <FormShell title={editOp ? `Edit Trochoidal${selectedPaths.length > 1 ? ` — ${selectedPaths.length} paths` : ''}` : 'New Trochoidal'} onClose={onClose}>
      {selectedPaths.length === 0 && <NoPathBanner editing={!!editOp} />}
      <ToggleRow label="Cut Side" options={['inside', 'outside', 'centerline'] as CutSide[]} value={form.side} onChange={(v) => up('side', v)} />
      <DepthField depthMM={form.depthMM} percent={form.depthPercent} onDepth={(mm, pct) => setForm((f) => ({ ...f, depthMM: mm, depthPercent: pct }))} maxDepthMM={selectedTool?.maxDepthMM} />
      <ToolSection id="troch-tool" feedsOf={editOp && selectedTool && { op: editOp, tool: selectedTool }} title="Tool" pickerId="troch-tool-pick"
        picker={<ToolPicker id="troch-tool-pick" tools={cutters} value={form.toolId} onChange={handleToolChange} />}
        values={!selectedTool ? [] : [
          loopSize('Amplitude', 'trochRadiusMM'),
          loopSize('Step / Loop', 'trochStepMM'),
          stepDownValue({ valueMM: form.stepDownMM, manual: form.stepDownManual, autoMM: autoStepMM, freshMM: seedStepDownMM(selectedTool), units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('stepDownMM', v) }),
          directionValue(form.direction, toDefault('direction', capital)),
          { label: 'Finishing', value: onOff(form.finishingPass), changed: toDefault('finishingPass', onOff) },
          { label: 'Ramp In', value: onOff(form.rampIn), changed: toDefault('rampIn', onOff) },
        ]}>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="troch-loop-amplitude" className="block text-section uppercase text-tertiary mb-1">Amplitude</label>
            <LengthInput id="troch-loop-amplitude" valueMM={form.trochRadiusMM} minMM={0.1} stepMM={0.1}
              onChangeMM={(v) => up('trochRadiusMM', v)} />
          </div>
          <div>
            <label htmlFor="troch-step-loop" className="block text-section uppercase text-tertiary mb-1">Step / Loop</label>
            <LengthInput id="troch-step-loop" valueMM={form.trochStepMM} minMM={0.01} stepMM={0.05}
              onChangeMM={(v) => up('trochStepMM', v)} />
          </div>
        </div>
        <p className={`${noteCls} -mt-1`}>
          Loops cut {fmtLen(form.trochRadiusMM * 2, units)} wide · {selectedTool ? Math.round(form.trochStepMM / selectedTool.diameterMM * 100) : '—'}% tool dia per loop
        </p>
        <StepDownField stepDownMM={form.stepDownMM} onStep={(v) => up('stepDownMM', v)}
          autoMM={autoStepMM} manual={form.stepDownManual} onManual={(v) => up('stepDownManual', v)} />
        <ToggleRow label="Direction" options={['climb', 'conventional'] as CuttingDirection[]} value={form.direction} onChange={(v) => up('direction', v)} />
        <CheckRow id="troch-finishing" checked={form.finishingPass} onChange={(v) => up('finishingPass', v)}
          label="Finishing Pass" hint="clean sweep after loops" />
        <CheckRow id="troch-ramp-in" checked={form.rampIn} onChange={(v) => up('rampIn', v)}
          label="Ramp In" hint="spiral down over 2× dia, 50% feed" />
      </ToolSection>
      <FormNotice msg={skippedOpenMsg(skippedOpen, `an ${form.side} trochoidal cut`)} />
      <FormError msg={errorMsg} />
      <OpSummary />
      <BatchPathList groups={selectedPaths.map((boundary) => ({ boundary, islands: [] }))}
        addedIds={addedIds} removed={rev.drop.map((e) => e.path)} editing={!!editOp} />
      <GenerateBtn
        disabled={selectedPaths.length === 0 || !selectedTool || generating || form.depthMM <= 0}
        generating={generating}
        onClick={handleGenerate}
        label={generateLabel(!!editOp, updating)}
        reason={generateReason(generateArgs())}
      />
    </FormShell>
  )
}
