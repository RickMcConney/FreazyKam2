// ─── Fluting form ─────────────────────────────────────────────────────────────
import { generateReason, type FormGenerateArgs } from './batchGenerate'
import { FormShell, DepthField, StepDownField, ToolSection, useAutoStepDownMM, stepDownValue, noteCls, GenerateBtn, useSessionOps, toolsOfType, pickToolId, FormError, useBatchGenerate, generateLabel, NoPathBanner, CheckRow, BatchPathList, OpSummary, StartRow, useStartZ } from './shared'
import { reviseBatch } from './reviseBatch'
import { ToolPicker } from './ToolPicker'
import { useMemo, useState } from 'react'
import { useToolStore } from '../../store/toolStore'
import { useToolpathStore, batchOf, type FlutingOperation } from '../../store/toolpathStore'
import { useFormDefaultsStore, mergeWithDefaults } from '../../store/formDefaultsStore'
import { usePathsStore, type ImportedPath } from '../../store/pathsStore'
import { useSelectedPathsInOrder } from '../../store/pathsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { seedStepDownMM } from '../../cam/feeds'
import { toolRadiusAtHeight } from '../../cam/geom'
import type { FluteBreakpoint } from '../../cam/fluting'
import { strokeFootprintD, type StartFrom } from '../../cam/startHeight'
import { FLUTING_TOOL_TYPES, flutingFormDefaults, flutingProfileOf } from './opDefaults'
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
  const paths = usePathsStore((s) => s.paths)
  // PICK ORDER is cut order — see TrochoidalForm.
  const selPaths = useSelectedPathsInOrder()
  const operations = useToolpathStore((s) => s.operations)
  const load = useFormDefaultsStore((s) => s.load)
  const units = useWorkpieceStore((s) => s.units)

  const cutters = toolsOfType(tools, FLUTING_TOOL_TYPES)
  const [form, setForm] = useState<FlutingFormState>(() => {
    const base = editOp ? {
      toolId: editOp.toolId, depthMM: editOp.depthMM, depthPercent: editOp.depthPercent, stepDownMM: editOp.stepDownMM,
      stepDownManual: editOp.stepDownManual ?? false, profile: editOp.profile,
      smooth: editOp.smooth, reverse: editOp.reverse ?? false,
      startFrom: editOp.startFrom ?? { mode: 'stock' as const },
      // A new one always resolves its own start: one pinned on the last job is not one for this.
    } : { ...mergeWithDefaults(load('fluting'), flutingFormDefaults(cutters[0]), tools), startFrom: { mode: 'auto' as const } }
    return {
      ...base, profile: flutingProfileOf(base.profile),
      stepDownManual: editOp ? base.stepDownManual : false, toolId: pickToolId(base.toolId, cutters),
    }
  })
  const { generating, errorMsg, generate } = useBatchGenerate('fluting', 'fluting')
  const session = useSessionOps()

  // Editing covers every operation created by the same Generate click — see PocketForm.
  const editBatch = editOp ? (batchOf(editOp, operations) as FlutingOperation[]) : []
  const editPairs = editBatch.flatMap((op) => {
    const path = paths.find((p) => p.id === op.pathId)
    return path ? [{ op, path }] : []
  })
  // While a batch is open for editing the canvas selection is the set of paths it cuts —
  // see ProfileForm and reviseBatch.
  const rev = reviseBatch(editPairs, (e) => e.path, editOp ? selPaths : [])
  const selectedPaths = editOp ? [...rev.keep.map((e) => e.path), ...rev.add] : selPaths
  const addedIds = new Set(rev.add.map((p) => p.id))
  const selectedTool = tools.find((t) => t.id === form.toolId)
  // The ground the first flute covers — what generation asks about too. See PocketForm on `selfOpId`.
  const selfOpId = editOp?.id ?? session.firstLiveOpId()
  const footprintD = useMemo(() => strokeFootprintD(selectedPaths[0]?.d ?? '', selectedTool), [selectedPaths[0]?.d, selectedTool])
  const startZ = useStartZ(form.startFrom, footprintD, 0, selfOpId)
  const updating = !editOp && selectedPaths.length > 0 && selectedPaths.every((p) => session.liveOpId(p.id))

  function handleToolChange(toolId: string) {
    const t = tools.find((x) => x.id === toolId)
    if (t) setForm((f) => ({ ...f, toolId, stepDownMM: seedStepDownMM(t), stepDownManual: false }))
  }

  function up<K extends keyof FlutingFormState>(k: K, v: FlutingFormState[K]) {
    setForm((f) => ({ ...f, [k]: v }))
  }

  // What Generate would write — also asked on every render, for whether it would change anything.
  function generateArgs(): FormGenerateArgs | null {
    if (selectedPaths.length === 0 || !selectedTool) return null
    const tool = selectedTool
    const { toolId, depthMM, depthPercent, stepDownMM, stepDownManual, profile, smooth, reverse, startFrom } = form
    const item = (path: ImportedPath, op?: FlutingOperation) =>
      ({ key: path.id, op, name: `Fluting: ${path.name} (${tool.name})`, fields: { pathId: path.id } })
    return {
      settings: { toolId, depthMM, depthPercent, stepDownMM, stepDownManual, profile, smooth, reverse, startFrom },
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
      <ToolSection id="flute-tool" feedsOf={editOp && selectedTool && { op: editOp, tool: selectedTool }} title="Tool" pickerId="flute-tool-pick"
        picker={<ToolPicker id="flute-tool-pick" tools={cutters} value={form.toolId} onChange={handleToolChange} />}
        values={!selectedTool ? [] : [
          stepDownValue({ valueMM: form.stepDownMM, manual: form.stepDownManual, autoMM: autoStepMM, freshMM: seedStepDownMM(selectedTool), units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('stepDownMM', v) }),
          // Read off the tool and the depth, so there is no default to differ from.
          { label: 'Width', value: fmtLen(widestMM, units, 2) },
        ]}>
        <p className={noteCls}>Groove {fmtLen(widestMM, units)} wide at full depth.</p>
        <StepDownField stepDownMM={form.stepDownMM} onStep={(v) => up('stepDownMM', v)}
          autoMM={autoStepMM} manual={form.stepDownManual} onManual={(v) => up('stepDownManual', v)} />
      </ToolSection>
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
