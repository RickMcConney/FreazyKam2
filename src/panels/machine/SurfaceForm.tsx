// ─── Surface form ─────────────────────────────────────────────────────────────
import type { SingleGenerate } from './batchGenerate'
import { FormShell, DepthField, StepDownField, ToolSection, useAutoStepDownMM, defaultsFor, stepDownValue, GenerateBtn, useSessionOps, toolsOfType, pickToolId, FormError, useSingleGenerate, StepoverField, ToggleRow, noteCls, OpSummary } from './shared'
import { ToolPicker } from './ToolPicker'
import { useState } from 'react'
import { useToolStore, type PassDirection } from '../../store/toolStore'
import { type SurfaceOperation } from '../../store/toolpathStore'
import { useFormDefaultsStore, mergeWithDefaults } from '../../store/formDefaultsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { seedStepDownMM } from '../../cam/feeds'
import { SURFACE_TOOL_TYPES, surfaceFormDefaults } from './opDefaults'

interface SurfaceFormState {
  toolId: string
  depthMM: number
  /** The depth as a % of the stock (BaseOperation.depthPercent); `depthMM` follows it. */
  depthPercent?: number
  stepDownMM: number
  /** The step-down was typed over the auto one (see BaseOperation.stepDownManual). */
  stepDownManual: boolean
  stepoverPercent: number
  passAngleDeg: number
  /** Which way every pass cuts; mixed zigzags (cam/surfacing). */
  direction: PassDirection
}

const PASS_DIRECTIONS: readonly PassDirection[] = ['mixed', 'climb', 'conventional']
const DIRECTION_LABEL: Record<PassDirection, string> = { mixed: 'Mixed', climb: 'Climb', conventional: 'Conventional' }

export function SurfaceForm({ onClose, editOp }: { onClose: () => void; editOp?: SurfaceOperation }) {
  // Individual selectors, not whole-store destructuring — see DrillForm.
  const tools = useToolStore((s) => s.tools)
  const widthMM = useWorkpieceStore((s) => s.widthMM)
  const heightMM = useWorkpieceStore((s) => s.heightMM)
  const units = useWorkpieceStore((s) => s.units)
  const load = useFormDefaultsStore((s) => s.load)

  // A flat face across the whole slab — see SURFACE_TOOL_TYPES.
  const endMills = toolsOfType(tools, SURFACE_TOOL_TYPES)
  const defaultTool = endMills[0]
  const [form, setForm] = useState<SurfaceFormState>(() => {
    const base = editOp ? {
      toolId: editOp.toolId, depthMM: editOp.depthMM, depthPercent: editOp.depthPercent, stepDownMM: editOp.stepDownMM, stepDownManual: editOp.stepDownManual ?? false,
      stepoverPercent: editOp.stepoverPercent, passAngleDeg: editOp.passAngleDeg, direction: editOp.direction ?? 'mixed',
    } : mergeWithDefaults(load('surface'), surfaceFormDefaults(defaultTool), tools)
    return { ...base, stepDownManual: editOp ? base.stepDownManual : false, toolId: pickToolId(base.toolId, endMills) }
  })
  const session = useSessionOps()
  const { generating, errorMsg, generate, reasonFor } = useSingleGenerate<SurfaceFormState>('surface', 'surface', session)
  const selectedTool = tools.find((t) => t.id === form.toolId)
  const updating = !editOp && !!session.liveOpId('surface')

  function handleToolChange(toolId: string) {
    const t = tools.find((x) => x.id === toolId)
    if (t) setForm((f) => ({ ...f, toolId, stepDownMM: seedStepDownMM(t), stepDownManual: false }))
  }

  function up<K extends keyof SurfaceFormState>(k: K, v: SurfaceFormState[K]) {
    setForm((f) => ({ ...f, [k]: v }))
  }

  function generateArgs(): SingleGenerate | null {
    if (!selectedTool) return null
    // Re-Generate after this form already made a surface op updates it in place.
    return {
      key: 'surface',
      name: `Surface (${selectedTool.name})`,
      settings: {
        toolId: form.toolId, depthMM: form.depthMM, depthPercent: form.depthPercent, stepDownMM: form.stepDownMM, stepDownManual: form.stepDownManual,
        stepoverPercent: form.stepoverPercent, passAngleDeg: form.passAngleDeg, direction: form.direction,
      },
      editOp,
    }
  }

  function handleGenerate() {
    const args = generateArgs()
    if (args) void generate(args, form)
  }

  const toDefault = defaultsFor<SurfaceFormState>(form, surfaceFormDefaults(selectedTool), up)
  const autoStepMM = useAutoStepDownMM(selectedTool, form.stepDownMM, form.depthMM)

  return (
    <FormShell title={editOp ? 'Edit Surface' : 'New Surface'} onClose={onClose}>
      <div className="text-label text-secondary bg-raised rounded px-2 py-1.5">
        Covers stock: {fmtLen(widthMM, units)} × {fmtLen(heightMM, units)}
      </div>
      <DepthField depthMM={form.depthMM} percent={form.depthPercent} onDepth={(mm, pct) => setForm((f) => ({ ...f, depthMM: mm, depthPercent: pct }))} maxDepthMM={selectedTool?.maxDepthMM} />
      <ToolSection id="surface-tool" title="Tool" pickerId="surface-tool-pick"
        picker={<ToolPicker id="surface-tool-pick" tools={endMills} value={form.toolId} onChange={handleToolChange} />}
        values={!selectedTool ? [] : [
          { label: 'Stepover', value: `${form.stepoverPercent}%`, changed: toDefault('stepoverPercent', (v) => `${v}%`) },
          stepDownValue({ valueMM: form.stepDownMM, manual: form.stepDownManual, autoMM: autoStepMM, freshMM: seedStepDownMM(selectedTool), units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('stepDownMM', v) }),
          { label: 'Angle', value: `${form.passAngleDeg}°`, changed: toDefault('passAngleDeg', (v) => `${v}°`) },
          { label: 'Direction', value: DIRECTION_LABEL[form.direction], changed: toDefault('direction', (v) => DIRECTION_LABEL[v]), wide: form.direction === 'conventional' },
        ]}>
        <StepoverField id="surface-stepover" percent={form.stepoverPercent} onPercent={(v) => up('stepoverPercent', v)}
          minPct={10} maxPct={90} toolDiaMM={selectedTool?.diameterMM} />
        <StepDownField stepDownMM={form.stepDownMM} onStep={(v) => up('stepDownMM', v)}
          autoMM={autoStepMM} manual={form.stepDownManual} onManual={(v) => up('stepDownManual', v)} />
        <div>
          <label htmlFor="surface-angle" className="block text-section uppercase text-tertiary mb-1">
            Angle <span className="text-tertiary normal-case">{form.passAngleDeg}°</span>
          </label>
          <input id="surface-angle"
            type="range" min={0} max={180} step={5}
            value={form.passAngleDeg}
            onChange={(e) => up('passAngleDeg', parseInt(e.target.value))}
            className="w-full accent-tint-select-fg"
          />
        </div>
        <ToggleRow label="Direction" options={PASS_DIRECTIONS} value={form.direction}
          labels={DIRECTION_LABEL} onChange={(v) => up('direction', v)} />
        {form.direction !== 'mixed' && (
          <p className={`${noteCls} -mt-1`}>Every pass is cut the same way, lifting and going back to start the next. Mixed zigzags with no lift.</p>
        )}
      </ToolSection>
      <FormError msg={errorMsg} />
      <OpSummary />
      <GenerateBtn
        disabled={!selectedTool || generating || form.depthMM <= 0}
        generating={generating}
        onClick={handleGenerate}
        label={editOp ? 'Regenerate Toolpath' : updating ? 'Update Toolpath' : 'Generate Toolpath'}
        reason={reasonFor(generateArgs())}
      />
    </FormShell>
  )
}
