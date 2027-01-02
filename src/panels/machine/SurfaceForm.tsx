// ─── Surface form ─────────────────────────────────────────────────────────────
import { useOpForm, OpFormFooter } from './opForm'
import type { SingleGenerate } from '../../ops/batchGenerate'
import { FormShell, DepthField, StepDownField, ToolSection, useAutoStepDownMM, defaultsFor, stepDownValue, useSessionOps, useFeedOp, toolsOfType, pickToolId, useSingleGenerate, StepoverField, ToggleRow, PASS_DIRECTIONS, PASS_DIRECTION_LABEL, noteCls } from './shared'
import { ToolPicker } from './ToolPicker'
import InfoPopover from '../../components/InfoPopover'
import { useMemo } from 'react'
import { useToolStore, type PassDirection } from '../../store/toolStore'
import { type SurfaceOperation } from '../../store/toolpathStore'
import { usePathsStore } from '../../store/pathsStore'
import { useFormDefaultsStore } from '../../store/formDefaultsStore'
import { useWorkpieceStore, fmtLen } from '../../store/workpieceStore'
import { seedStepDownMM } from '../../cam/feeds'
import { SURFACE_TOOL_TYPES, surfaceBoundaryFields, surfaceFormDefaults, newOpForm } from '../../ops/opDefaults'
import { isOpenPath } from '../../ops/containment'

const BOUNDARY_HELP = `Stock: the whole top of the stock.

A shape: only inside that closed shape. The cutter stays inside the line, so an inside corner keeps the bit's radius; draw the shape a little larger where that matters. A hole in the shape is left standing.`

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
  /** The whole stock, or the inside of one closed shape. */
  boundary: 'stock' | 'path'
  boundaryPathId: string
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
  const { form, setForm, up, setTool, selectedTool } = useOpForm<SurfaceFormState>(() => {
    const base = editOp ? {
      toolId: editOp.toolId, depthMM: editOp.depthMM, depthPercent: editOp.depthPercent, stepDownMM: editOp.stepDownMM, stepDownManual: editOp.stepDownManual ?? false,
      stepoverPercent: editOp.stepoverPercent, passAngleDeg: editOp.passAngleDeg, direction: editOp.direction ?? 'mixed',
      boundary: editOp.boundary ?? 'stock', boundaryPathId: editOp.boundaryPathId ?? '',
    // A new one always starts at the whole stock: a shape kept from the last one made would
    // leave the rest of the board uncut, unasked.
    } : { ...newOpForm(load('surface'), surfaceFormDefaults(defaultTool), tools), boundary: 'stock' as const, boundaryPathId: '' }
    return { ...base, toolId: pickToolId(base.toolId, endMills) }
  })
  const session = useSessionOps()
  const feedOp = useFeedOp(editOp, session, 'surface')
  const { generating, errorMsg, generate, reasonFor } = useSingleGenerate<SurfaceFormState>('surface', 'surface', session)
  const updating = !editOp && !!session.liveOpId('surface')

  // The closed shapes it can be held to, the selected ones first. Only offered: a selection left
  // over from the last cut does not make a Surface smaller by itself.
  const paths = usePathsStore((s) => s.paths)
  const selectedIds = usePathsStore((s) => s.selectedIds)
  const shapes = useMemo(() => {
    const closed = paths.filter((p) => !p.stlSrc && !p.imageSrc && !isOpenPath(p))
    const picked = new Set(selectedIds)
    return [...closed.filter((p) => picked.has(p.id)), ...closed.filter((p) => !picked.has(p.id))]
  }, [paths, selectedIds])
  const shape = form.boundary === 'path' ? shapes.find((p) => p.id === form.boundaryPathId) : undefined
  const needsShape = form.boundary === 'path' && !shape

  function generateArgs(): SingleGenerate | null {
    if (!selectedTool || needsShape) return null
    const held = surfaceBoundaryFields(shape, selectedTool)
    // Re-Generate after this form already made a surface op updates it in place.
    return {
      key: 'surface',
      name: held.name,
      settings: {
        toolId: form.toolId, depthMM: form.depthMM, depthPercent: form.depthPercent, stepDownMM: form.stepDownMM, stepDownManual: form.stepDownManual,
        stepoverPercent: form.stepoverPercent, passAngleDeg: form.passAngleDeg, direction: form.direction,
        ...held.settings,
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
      <div>
        <div className="flex items-center gap-1.5 mb-1">
          <label htmlFor="surface-boundary" className="text-section uppercase text-tertiary">Boundary</label>
          <InfoPopover text={BOUNDARY_HELP} />
        </div>
        <select id="surface-boundary"
          value={form.boundary === 'path' ? `path:${form.boundaryPathId}` : 'stock'}
          onChange={(e) => {
            const v = e.target.value
            setForm((f) => (v.startsWith('path:') ? { ...f, boundary: 'path', boundaryPathId: v.slice(5) } : { ...f, boundary: 'stock', boundaryPathId: '' }))
          }}
          className="w-full h-[1.875rem] bg-app border border-default rounded-md px-2.5 text-label text-primary focus:outline-none focus:border-strong"
        >
          <option value="stock">Stock ({fmtLen(widthMM, units)} × {fmtLen(heightMM, units)})</option>
          {needsShape && <option value={`path:${form.boundaryPathId}`} disabled>Pick a shape</option>}
          {shapes.map((p) => (
            <option key={p.id} value={`path:${p.id}`}>{p.name}</option>
          ))}
        </select>
        {needsShape && <p className="text-label text-warn mt-0.5">The shape it was held to is gone. Pick another, or Stock.</p>}
        {shape && <p className={`${noteCls} mt-1`}>The cutter stays inside the shape: an inside corner keeps the bit's radius.</p>}
      </div>
      <DepthField depthMM={form.depthMM} percent={form.depthPercent} onDepth={(mm, pct) => setForm((f) => ({ ...f, depthMM: mm, depthPercent: pct }))} maxDepthMM={selectedTool?.maxDepthMM} />
      <ToolSection id="surface-tool" feedsOf={feedOp && selectedTool && { op: feedOp, tool: selectedTool }} title="Tool" pickerId="surface-tool-pick"
        picker={<ToolPicker id="surface-tool-pick" tools={endMills} value={form.toolId} onChange={setTool} />}
        values={!selectedTool ? [] : [
          { label: 'Stepover', value: `${form.stepoverPercent}%`, changed: toDefault('stepoverPercent', (v) => `${v}%`) },
          stepDownValue({ valueMM: form.stepDownMM, manual: form.stepDownManual, autoMM: autoStepMM, freshMM: seedStepDownMM(selectedTool), units, onManual: (v) => up('stepDownManual', v), onStep: (v) => up('stepDownMM', v) }),
          { label: 'Angle', value: `${form.passAngleDeg}°`, changed: toDefault('passAngleDeg', (v) => `${v}°`) },
          { label: 'Direction', value: PASS_DIRECTION_LABEL[form.direction], changed: toDefault('direction', (v) => PASS_DIRECTION_LABEL[v]), wide: form.direction === 'conventional' },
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
          labels={PASS_DIRECTION_LABEL} onChange={(v) => up('direction', v)} />
        {form.direction !== 'mixed' && (
          <p className={`${noteCls} -mt-1`}>Every pass is cut the same way, lifting and going back to start the next. Mixed zigzags with no lift.</p>
        )}
      </ToolSection>
      <OpFormFooter errorMsg={errorMsg} disabled={!selectedTool || needsShape || form.depthMM <= 0} generating={generating}
        onGenerate={handleGenerate} editing={!!editOp} updating={updating} reason={reasonFor(generateArgs())} />
    </FormShell>
  )
}
