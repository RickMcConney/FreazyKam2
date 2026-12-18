// ─── Surface form ─────────────────────────────────────────────────────────────
import { FormShell, DepthField, StepDownField, ToolSection, useAutoStepDownMM, defaultsFor, stepDownValue, GenerateBtn, useSessionOps, toolsOfType, pickToolId, FormError, useSingleGenerate } from './shared'
import { ToolPicker } from './ToolPicker'
import { useState } from 'react'
import { useToolStore } from '../../store/toolStore'
import { type SurfaceOperation } from '../../store/toolpathStore'
import { useFormDefaultsStore, mergeWithDefaults } from '../../store/formDefaultsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { seedStepDownMM } from '../../cam/feeds'
import { SURFACE_TOOL_TYPES, surfaceFormDefaults } from './opDefaults'

interface SurfaceFormState {
  toolId: string
  depthMM: number
  stepDownMM: number
  /** The step-down was typed over the auto one (see BaseOperation.stepDownManual). */
  stepDownManual: boolean
  stepoverPercent: number
  passAngleDeg: number
}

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
      toolId: editOp.toolId, depthMM: editOp.depthMM, stepDownMM: editOp.stepDownMM, stepDownManual: editOp.stepDownManual ?? false,
      stepoverPercent: editOp.stepoverPercent, passAngleDeg: editOp.passAngleDeg,
    } : mergeWithDefaults(load('surface'), surfaceFormDefaults(defaultTool), tools)
    return { ...base, stepDownManual: editOp ? base.stepDownManual : false, toolId: pickToolId(base.toolId, endMills) }
  })
  const session = useSessionOps()
  const { generating, errorMsg, generate } = useSingleGenerate<SurfaceFormState>('surface', 'surface', session)
  const selectedTool = tools.find((t) => t.id === form.toolId)
  const updating = !editOp && !!session.liveOpId('surface')

  function handleToolChange(toolId: string) {
    const t = tools.find((x) => x.id === toolId)
    if (t) setForm((f) => ({ ...f, toolId, stepDownMM: seedStepDownMM(t), stepDownManual: false }))
  }

  function up<K extends keyof SurfaceFormState>(k: K, v: SurfaceFormState[K]) {
    setForm((f) => ({ ...f, [k]: v }))
  }

  function handleGenerate() {
    if (!selectedTool) return
    // Re-Generate after this form already made a surface op updates it in place.
    void generate({
      key: 'surface',
      name: `Surface (${selectedTool.name})`,
      settings: {
        toolId: form.toolId, depthMM: form.depthMM, stepDownMM: form.stepDownMM, stepDownManual: form.stepDownManual,
        stepoverPercent: form.stepoverPercent, passAngleDeg: form.passAngleDeg,
      },
      editOp,
    }, form)
  }

  const toDefault = defaultsFor<SurfaceFormState>(form, surfaceFormDefaults(selectedTool), up)
  const autoStepMM = useAutoStepDownMM(selectedTool, form.stepDownMM, form.depthMM)

  return (
    <FormShell title={editOp ? 'Edit Surface' : 'New Surface'} onClose={onClose}>
      <div className="text-label text-gray-600 dark:text-neutral-400 bg-gray-50 dark:bg-neutral-900 rounded px-2 py-1.5">
        Covers stock: {fmtLen(widthMM, units)} × {fmtLen(heightMM, units)}
      </div>
      <DepthField depthMM={form.depthMM} onDepth={(v) => up('depthMM', v)} maxDepthMM={selectedTool?.maxDepthMM} />
      <ToolSection id="surface-tool" title="Tool" pickerId="surface-tool-pick"
        picker={<ToolPicker id="surface-tool-pick" tools={endMills} value={form.toolId} onChange={handleToolChange} />}
        values={!selectedTool ? [] : [
          stepDownValue({ valueMM: form.stepDownMM, manual: form.stepDownManual, autoMM: autoStepMM, freshMM: seedStepDownMM(selectedTool), units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('stepDownMM', v) }),
          { label: 'Stepover', value: `${form.stepoverPercent}%`, changed: toDefault('stepoverPercent', (v) => `${v}%`) },
          { label: 'Angle', value: `${form.passAngleDeg}°`, changed: toDefault('passAngleDeg', (v) => `${v}°`) },
        ]}>
        <StepDownField stepDownMM={form.stepDownMM} onStep={(v) => up('stepDownMM', v)}
          autoMM={autoStepMM} manual={form.stepDownManual} onManual={(v) => up('stepDownManual', v)} />
        <div>
          <label htmlFor="surface-stepover" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">
            Stepover <span className="text-gray-500 dark:text-neutral-400 normal-case">{form.stepoverPercent}%</span>
          </label>
          <input id="surface-stepover"
            type="range" min={10} max={90} step={5}
            value={form.stepoverPercent}
            onChange={(e) => up('stepoverPercent', parseInt(e.target.value))}
            className="w-full accent-blue-500"
          />
        </div>
        <div>
          <label htmlFor="surface-angle" className="block text-label text-gray-600 dark:text-neutral-400 uppercase tracking-wider mb-1">
            Angle <span className="text-gray-500 dark:text-neutral-400 normal-case">{form.passAngleDeg}°</span>
          </label>
          <input id="surface-angle"
            type="range" min={0} max={180} step={5}
            value={form.passAngleDeg}
            onChange={(e) => up('passAngleDeg', parseInt(e.target.value))}
            className="w-full accent-blue-500"
          />
        </div>
      </ToolSection>
      <FormError msg={errorMsg} />
      <GenerateBtn
        disabled={!selectedTool || generating || form.depthMM <= 0}
        generating={generating}
        onClick={handleGenerate}
        label={editOp ? 'Regenerate Toolpath' : updating ? 'Update Toolpath' : 'Generate Toolpath'}
      />
    </FormShell>
  )
}
