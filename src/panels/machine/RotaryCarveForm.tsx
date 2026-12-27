// ─── Rotary Carve form ────────────────────────────────────────────────────────
// Every model on the bar, carved all round in one operation (cam/rotaryCarve).
import { useState } from 'react'
import { AlertCircle, Import } from 'lucide-react'
import { OpFormFooter } from './opForm'
import type { SingleGenerate } from '../../ops/batchGenerate'
import { FormShell, StepDownField, useSessionOps, useFeedOp, toolsOfType, pickToolId, LengthInput, useSingleGenerate, ToggleRow, ToolSection, inSteps, defaultsFor, stepDownValue, noteCls, StepoverField } from './shared'
import { ToolPicker } from './ToolPicker'
import { ICON } from '../../theme'
import { useToolStore, type CuttingDirection } from '../../store/toolStore'
import type { Rotary3dOperation } from '../../store/toolpathStore'
import { useFormDefaultsStore } from '../../store/formDefaultsStore'
import { usePathsStore } from '../../store/pathsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { effectiveStepDownMM } from '../../cam/feeds'
import { rotarySweptRadiusMM } from '../../cam/rotary'
import { pickImportFile } from '../../io/importFile'
import { newOpForm, PROFILE3D_FINISH_TOOL_TYPES, PROFILE3D_ROUGH_TOOL_TYPES, rotary3dFormDefaults, rotary3dOpFields, rotary3dSettingsOf, type Rotary3dSettings } from '../../ops/opDefaults'

const DIRECTIONS: readonly Rotary3dSettings['direction'][] = ['around', 'along']
const DIRECTION_NOTE = {
  around: 'The stock turns steadily while the bit creeps along: a spiral, like a lathe. Best for round pieces.',
  along: 'The bit runs the length of the piece, and the stock turns a step between passes: with the grain.',
}
const HANDS: readonly CuttingDirection[] = ['conventional', 'climb']
const HAND_NOTE = {
  conventional: 'The cut pushes against the way the bar turns, which holds any play in the rotary to one side.',
  climb: 'The bar turns the other way. Often leaves less fuzz, but the cut pulls the bar along: best kept to light cuts.',
}
const HAND_LABEL = { conventional: 'Conventional', climb: 'Climb' }
const TOOL_BOXES = ['rotary-finishing', 'rotary-roughing'] as const

export function RotaryCarveForm({ onClose, editOp }: { onClose: () => void; editOp?: Rotary3dOperation }) {
  const tools = useToolStore((s) => s.tools)
  const load = useFormDefaultsStore((s) => s.load)
  const autoFeedEnabled = useWorkpieceStore((s) => s.autoFeedEnabled)
  const units = useWorkpieceStore((s) => s.units)
  const rotary = useWorkpieceStore((s) => s.rotary)
  const allPaths = usePathsStore((s) => s.paths)
  const models = allPaths.filter((p) => p.rotaryPlace && p.visible && !p.hidden)
    .sort((a, b) => a.rotaryPlace!.atMM - b.rotaryPlace!.atMM)

  const finishTools = toolsOfType(tools, PROFILE3D_FINISH_TOOL_TYPES)
  const roughTools = toolsOfType(tools, PROFILE3D_ROUGH_TOOL_TYPES)
  // A tapered ball reaches down beside a tall piece and still cuts fine detail.
  const defaultFinish = finishTools.find((t) => t.type === 'taper') ?? finishTools.find((t) => t.type === 'ballnose') ?? finishTools[0]
  const defaultRough = roughTools.find((t) => t.type === 'endmill') ?? roughTools[0]
  const [form, setForm] = useState<Rotary3dSettings>(() => {
    const base = editOp ? rotary3dSettingsOf(editOp)
      : newOpForm(load('rotary3d'), { ...rotary3dFormDefaults(defaultFinish, defaultRough) }, tools)
    return { ...base, toolId: pickToolId(base.toolId, finishTools), roughingToolId: base.roughingToolId === '' ? '' : pickToolId(base.roughingToolId, roughTools) }
  })
  const session = useSessionOps()
  const feedOp = useFeedOp(editOp, session, 'bar')
  const { generating, errorMsg, generate, reasonFor } = useSingleGenerate<Rotary3dSettings>('rotary3d', 'rotary3d', session)
  const up = <K extends keyof Rotary3dSettings>(k: K, v: Rotary3dSettings[K]) => setForm((f) => ({ ...f, [k]: v }))

  const tool = finishTools.find((t) => t.id === form.toolId)
  const roughing = form.roughingToolId ? roughTools.find((t) => t.id === form.roughingToolId) : undefined

  const args = (): SingleGenerate | null => {
    if (!tool || models.length === 0) return null
    const { name, ...settings } = rotary3dOpFields(form, models, tool, roughing)
    return { key: 'bar', name, settings, editOp }
  }
  const onGenerate = () => { const a = args(); if (a) void generate(a, form) }

  const fresh = rotary3dFormDefaults(tool, roughing)
  const toDefault = defaultsFor<Rotary3dSettings>(form, fresh, up)
  const autoStepMM = autoFeedEnabled && roughing && rotary ? effectiveStepDownMM(roughing, form.roughingStepDownMM, rotary.sizeMM / 2) : null
  // From the outside of the turning stock down to the stems: the reach a bit needs beside a piece.
  const deepestMM = rotary ? rotarySweptRadiusMM(rotary) - form.stemMM / 2 : 0
  const short = [tool, roughing].filter((t, i, l) => t && t.maxDepthMM < deepestMM && l.indexOf(t) === i)

  // Passes along the bar go both ways, so they have no hand to choose.
  const around = form.direction === 'around'
  const handValue = (k: 'finishDirection' | 'roughingDirection') => (!around ? [] : [{ label: 'Direction', value: HAND_LABEL[form[k]], changed: toDefault(k, (v) => HAND_LABEL[v]) }])
  const handField = (k: 'finishDirection' | 'roughingDirection') => around && (
    <>
      <ToggleRow label="Direction" options={HANDS} value={form[k]} onChange={(v) => up(k, v)} />
      <p className={`${noteCls} -mt-1`}>{HAND_NOTE[form[k]]}</p>
    </>
  )

  return (
    <FormShell title={editOp ? 'Edit Rotary Carve' : 'New Rotary Carve'} onClose={onClose}>
      <div>
        <span className="block text-section uppercase text-tertiary mb-1">On the bar</span>
        {models.length === 0 ? (
          <div className="flex flex-col gap-2">
            <p className="text-body text-warn flex items-center gap-1"><AlertCircle size={ICON.sm} /> Import an STL first</p>
            <button type="button" onClick={pickImportFile}
              className="flex items-center justify-center gap-1.5 py-1 text-body rounded border bg-raised border-strong text-secondary hover:text-primary">
              <Import size={ICON.sm} />Import STL…
            </button>
          </div>
        ) : (
          <>
            <ul className="flex flex-col gap-0.5">
              {models.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => usePathsStore.getState().selectPath(p.id)} title="Select it, to turn, scale or move it"
                    className="w-full text-left text-body text-primary truncate hover:underline">{p.name}</button>
                </li>
              ))}
            </ul>
            <p className={noteCls}>All of them are carved. Hide one to leave it out.</p>
          </>
        )}
      </div>

      <ToggleRow label="Passes" options={DIRECTIONS} labels={{ around: 'Around', along: 'Along' }} value={form.direction} onChange={(v) => up('direction', v)} />
      <p className={`${noteCls} -mt-1`}>{DIRECTION_NOTE[form.direction]}</p>

      <div>
        <label htmlFor="rotary-stem" className="block text-section uppercase text-tertiary mb-1">Stem Diameter</label>
        <LengthInput id="rotary-stem" valueMM={form.stemMM} minMM={1} maxMM={rotary ? rotary.sizeMM * 0.9 : 50} stepMM={0.5} onChangeMM={(v) => up('stemMM', v)} />
        <p className={noteCls}>{rotary?.tailstock === false
          ? 'Holds each piece at its chuck end, and all that is past it: with no tailstock, make it thick. The last piece has none on its top.'
          : 'What holds each piece at both ends. Saw it off afterwards.'}</p>
      </div>

      <ToolSection id="rotary-finishing" oneOf={TOOL_BOXES} title="Finishing" pickerId="rotary-tool"
        feedsOf={feedOp && tool && { op: feedOp, tool }}
        picker={<ToolPicker id="rotary-tool" tools={finishTools} value={form.toolId} onChange={(id) => up('toolId', id)} />}
        values={[{ label: 'Stepover', value: `${form.stepoverPercent}%`, short: `${form.stepoverPercent}% stepover`, changed: toDefault('stepoverPercent', (v) => `${v}%`) }, ...handValue('finishDirection')]}>
        <StepoverField id="rotary-stepover" percent={form.stepoverPercent} onPercent={(v) => up('stepoverPercent', v)} minPct={1} maxPct={100} toolDiaMM={tool?.diameterMM} />
        {handField('finishDirection')}
      </ToolSection>

      <ToolSection id="rotary-roughing" oneOf={TOOL_BOXES} title={roughing ? 'Roughing — cuts first' : 'Roughing'} pickerId="rotary-rough-tool"
        feedsOf={feedOp && roughing && { op: feedOp, tool: roughing, roughing: roughing !== tool }}
        picker={<ToolPicker id="rotary-rough-tool" tools={roughTools} value={form.roughingToolId}
          onChange={(id) => { up('roughingToolId', id); up('stepDownManual', false) }} none={{ value: '', label: 'None — already roughed' }} />}
        values={!roughing ? [] : [
          { label: 'Stepover', value: `${form.roughingStepoverPercent}%`, short: `${form.roughingStepoverPercent}% stepover`, changed: toDefault('roughingStepoverPercent', (v) => `${v}%`) },
          inSteps(stepDownValue({ valueMM: form.roughingStepDownMM, manual: form.stepDownManual, autoMM: autoStepMM, freshMM: fresh.roughingStepDownMM, units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('roughingStepDownMM', v) })),
          { label: 'Allowance', value: fmtLen(form.roughingStockAllowanceMM, units, 2), short: `Allowance ${fmtLen(form.roughingStockAllowanceMM, units, 2)}`, changed: toDefault('roughingStockAllowanceMM', (v) => fmtLen(v, units, 2)) },
          ...handValue('roughingDirection'),
        ]}>
        <p className={noteCls}>Takes the bar down in layers, leaving the allowance for the finish.</p>
        <StepoverField id="rotary-rough-stepover" percent={form.roughingStepoverPercent} onPercent={(v) => up('roughingStepoverPercent', v)} minPct={5} maxPct={90} toolDiaMM={roughing?.diameterMM} />
        <StepDownField stepDownMM={form.roughingStepDownMM} onStep={(v) => up('roughingStepDownMM', v)} minMM={0.1} maxMM={50}
          autoMM={autoStepMM} manual={form.stepDownManual} onManual={(v) => up('stepDownManual', v)} />
        <div>
          <label htmlFor="rotary-allowance" className="block text-section uppercase text-tertiary mb-1">Stock Allowance</label>
          <LengthInput id="rotary-allowance" valueMM={form.roughingStockAllowanceMM} minMM={0} maxMM={2} stepMM={0.1} onChangeMM={(v) => up('roughingStockAllowanceMM', v)} />
        </div>
        {handField('roughingDirection')}
      </ToolSection>

      {short.map((t) => (
        <p key={t!.id} className="text-label text-warn flex items-start gap-1">
          <AlertCircle size={10} className="shrink-0 mt-0.5" />
          <span>{t!.name} cuts {fmtLen(t!.maxDepthMM, units)} deep, and the stems lie {fmtLen(deepestMM, units)} in: check that its shank or the collet clears the stock.</span>
        </p>
      ))}

      <OpFormFooter errorMsg={errorMsg} disabled={!tool || models.length === 0 || !rotary} generating={generating}
        onGenerate={onGenerate} editing={!!editOp} updating={!!session.liveOpId('bar')} reason={reasonFor(args())} />
    </FormShell>
  )
}
